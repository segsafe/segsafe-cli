#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  generateSynthFixtures,
  hipaaBaseline,
  scrubMessage,
  validateMessage,
  type ScrubMetrics,
} from '@segsafe-cli/core';

const VERSION = '0.1.0';
const DEFAULT_REFERENCE_YEAR = 2000;

/** Error carrying the CLI exit code for argument or processing failures. */
class CliError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
    this.name = 'CliError';
  }
}

/** Prints usage, commands, options, and exit codes to stdout. */
function printHelp(): void {
  console.log(`segsafe-cli ${VERSION}

Usage:
  segsafe-cli scrub <input|-> [--out <file> | --out-dir <dir>] [--reference-year <YYYY>] [--json]
  segsafe-cli validate <input|-> [--json]
  segsafe-cli synth --count <1-5> [--out <file>]

Commands:
  scrub     De-identify HL7 v2 messages using the bundled US HIPAA baseline policy.
  validate  Validate HL7 v2 structural syntax.
  synth     Generate 1-5 synthetic smoke-test fixtures.

Options:
  -h, --help     Show help
  -v, --version  Show version

Exit codes:
  0  Success
  1  Validation or processing error
  2  Invalid arguments or conflicting flags`);
}

/** Extracts a printable message from an unknown thrown value. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Reads a UTF-8 input path, or stdin when the input is `-`. */
function readInput(input: string, isStdin: boolean): string {
  if (isStdin) {
    return readFileSync(0, 'utf8');
  }
  try {
    return readFileSync(input, 'utf8');
  } catch (error) {
    throw new CliError(1, `Cannot read "${input}": ${errorMessage(error)}`);
  }
}

/** Writes UTF-8 content to a path, creating parent directories as needed. */
function writeOutput(path: string, content: string): void {
  try {
    mkdirSync(dirname(resolve(path)), { recursive: true });
    writeFileSync(path, content, 'utf8');
  } catch (error) {
    throw new CliError(1, `Cannot write "${path}": ${errorMessage(error)}`);
  }
}

/** Parses and validates `--reference-year` as a four-digit year. */
function parseReferenceYear(raw: string | undefined): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!/^\d{4}$/.test(raw)) {
    throw new CliError(2, '--reference-year must be a four-digit year');
  }
  const year = Number(raw);
  if (!Number.isInteger(year) || year < 1 || year > 9999) {
    throw new CliError(2, '--reference-year must be a valid four-digit year');
  }
  return year;
}

/** Prints scrub warnings to stderr. */
function reportWarnings(metrics: ScrubMetrics): void {
  for (const warning of metrics.warnings) {
    console.error(`warning: ${warning}`);
  }
}

/**
 * Writes an HL7 v2 payload to stdout.
 *
 * Interactive terminals display CR-separated segments poorly, so CR is
 * converted to LF only when stdout is a TTY. Pipes, redirects, and file
 * outputs keep the exact raw CR framing.
 */
function writeHl7Stdout(payload: string): void {
  if (payload.length === 0) {
    return;
  }
  const formatted = process.stdout.isTTY ? payload.replace(/\r/g, '\n') : payload;
  process.stdout.write(`${formatted}\n`);
}

/**
 * Runs the `scrub` command for stdin, one file, or a directory of top-level
 * `.hl7`/`.txt` files. Directory mode requires `--out-dir`.
 */
function runScrub(argv: string[]): number {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        out: { type: 'string' },
        'out-dir': { type: 'string' },
        'reference-year': { type: 'string' },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (error) {
    throw new CliError(2, errorMessage(error));
  }

  const { values, positionals } = parsed;
  if (values.help) {
    printHelp();
    return 0;
  }
  if (positionals.length !== 1) {
    throw new CliError(2, 'scrub requires exactly one input path or "-"');
  }

  const out = values.out as string | undefined;
  const outDir = values['out-dir'] as string | undefined;
  const json = values.json as boolean;
  const referenceYear = parseReferenceYear(values['reference-year'] as string | undefined);
  // Report the effective year even when the option was omitted.
  const referenceLabel = referenceYear ?? DEFAULT_REFERENCE_YEAR;

  if (out !== undefined && outDir !== undefined) {
    throw new CliError(2, '--out and --out-dir cannot be used together');
  }

  const input = positionals[0];
  const isStdin = input === '-';
  let isDirectory = false;

  if (!isStdin) {
    let stat;
    try {
      stat = statSync(input);
    } catch (error) {
      throw new CliError(1, `Cannot read "${input}": ${errorMessage(error)}`);
    }
    if (stat.isDirectory()) {
      isDirectory = true;
    } else if (!stat.isFile()) {
      throw new CliError(1, `Input "${input}" is not a regular file`);
    }
  }

  if (isDirectory) {
    if (out !== undefined) {
      throw new CliError(2, '--out cannot be used with a directory input; use --out-dir');
    }
    if (outDir === undefined) {
      throw new CliError(2, 'Directory input requires --out-dir');
    }

    let entries: string[];
    try {
      entries = readdirSync(input, { withFileTypes: true })
        .filter((entry) => {
          if (!entry.isFile()) {
            return false;
          }
          const extension = extname(entry.name).toLowerCase();
          return extension === '.hl7' || extension === '.txt';
        })
        .map((entry) => entry.name)
        .sort();
    } catch (error) {
      throw new CliError(1, `Cannot list "${input}": ${errorMessage(error)}`);
    }

    if (entries.length === 0) {
      throw new CliError(1, `No .hl7 or .txt files found in "${input}"`);
    }

    const aggregate: ScrubMetrics = {
      rulesFired: 0,
      obxRedactions: 0,
      unmappedZSegments: 0,
      warnings: [],
    };
    const results: Array<{
      input: string;
      out: string;
      output: string;
      metrics: ScrubMetrics;
    }> = [];

    for (const name of entries) {
      const source = join(input, name);
      const raw = readInput(source, false);
      const result = scrubMessage(
        raw,
        hipaaBaseline,
        referenceYear === undefined ? undefined : { referenceYear },
      );
      const destination = join(outDir, name);
      writeOutput(destination, result.output);

      aggregate.rulesFired += result.metrics.rulesFired;
      aggregate.obxRedactions += result.metrics.obxRedactions;
      aggregate.unmappedZSegments += result.metrics.unmappedZSegments;
      for (const warning of result.metrics.warnings) {
        aggregate.warnings.push(`${name}: ${warning}`);
      }

      results.push({
        input: source,
        out: destination,
        output: result.output,
        metrics: result.metrics,
      });
    }

    if (json) {
      console.log(
        JSON.stringify(
          {
            command: 'scrub',
            policy: hipaaBaseline.id,
            jurisdiction: hipaaBaseline.jurisdiction,
            referenceYear: referenceLabel,
            input,
            outDir,
            results,
            metrics: aggregate,
          },
          null,
          2,
        ),
      );
    } else {
      console.error(`Scrubbed ${results.length} file(s) -> ${outDir}`);
      reportWarnings(aggregate);
    }
    return 0;
  }

  const raw = readInput(input, isStdin);
  const result = scrubMessage(
    raw,
    hipaaBaseline,
    referenceYear === undefined ? undefined : { referenceYear },
  );

  let outputPath: string | undefined;
  if (out !== undefined) {
    outputPath = out;
  } else if (outDir !== undefined) {
    outputPath = join(outDir, isStdin ? 'stdin.hl7' : basename(input));
  }

  if (outputPath !== undefined) {
    writeOutput(outputPath, result.output);
  }

  if (json) {
    console.log(
      JSON.stringify(
        {
          command: 'scrub',
          policy: hipaaBaseline.id,
          jurisdiction: hipaaBaseline.jurisdiction,
          referenceYear: referenceLabel,
          input,
          out: outputPath ?? null,
          output: result.output,
          metrics: result.metrics,
        },
        null,
        2,
      ),
    );
  } else if (outputPath !== undefined) {
    console.error(
      `Scrubbed ${isStdin ? 'stdin' : input} -> ${outputPath} (${result.metrics.rulesFired} rules fired)`,
    );
    reportWarnings(result.metrics);
  } else {
    writeHl7Stdout(result.output);
    reportWarnings(result.metrics);
  }
  return 0;
}

/**
 * Runs the `validate` command against stdin or a single file.
 *
 * See `README.md` (`segsafe-cli validate`) for the full list of structural
 * validation rules and warnings.
 *
 * @returns `0` when HL7 structural validation succeeds, otherwise `1`.
 */
function runValidate(argv: string[]): number {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (error) {
    throw new CliError(2, errorMessage(error));
  }

  const { values, positionals } = parsed;
  if (values.help) {
    printHelp();
    return 0;
  }
  if (positionals.length !== 1) {
    throw new CliError(2, 'validate requires exactly one input path or "-"');
  }

  const input = positionals[0];
  const isStdin = input === '-';
  if (!isStdin) {
    let stat;
    try {
      stat = statSync(input);
    } catch (error) {
      throw new CliError(1, `Cannot read "${input}": ${errorMessage(error)}`);
    }
    if (stat.isDirectory()) {
      throw new CliError(2, 'validate expects a file or "-"');
    }
    if (!stat.isFile()) {
      throw new CliError(1, `Input "${input}" is not a regular file`);
    }
  }

  const raw = readInput(input, isStdin);
  const result = validateMessage(raw);
  const json = values.json as boolean;

  if (json) {
    console.log(
      JSON.stringify(
        {
          command: 'validate',
          input,
          ...result,
        },
        null,
        2,
      ),
    );
  } else if (result.valid) {
    console.log(
      `Valid HL7 v2 message (${result.messageCount} message${result.messageCount === 1 ? '' : 's'}).`,
    );
    for (const warning of result.warnings) {
      console.error(`warning: ${warning}`);
    }
  } else {
    for (const error of result.errors) {
      console.error(`error: ${error}`);
    }
    for (const warning of result.warnings) {
      console.error(`warning: ${warning}`);
    }
  }

  return result.valid ? 0 : 1;
}

/** Runs the `synth` command to emit 1-5 synthetic ADT^A01 / ORU^R01 fixtures. */
function runSynth(argv: string[]): number {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        count: { type: 'string' },
        out: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (error) {
    throw new CliError(2, errorMessage(error));
  }

  const { values, positionals } = parsed;
  if (values.help) {
    printHelp();
    return 0;
  }
  if (positionals.length !== 0) {
    throw new CliError(2, 'synth does not accept positional arguments');
  }

  const rawCount = values.count as string | undefined;
  if (rawCount === undefined) {
    throw new CliError(2, 'synth requires --count <1-5>');
  }
  if (!/^\d+$/.test(rawCount)) {
    throw new CliError(2, '--count must be an integer between 1 and 5');
  }
  const count = Number(rawCount);
  if (!Number.isInteger(count) || count < 1 || count > 5) {
    throw new CliError(2, '--count must be an integer between 1 and 5');
  }

  const fixtures = generateSynthFixtures(count);
  const payload = fixtures.join('\n');
  const out = values.out as string | undefined;

  if (out !== undefined) {
    writeOutput(out, `${payload}\n`);
    console.error(`Generated ${count} fixture(s) -> ${out}`);
  } else {
    writeHl7Stdout(payload);
  }
  return 0;
}

/** Dispatches a top-level CLI command or global help/version flag. */
function run(argv: string[]): number {
  if (argv.length === 0) {
    printHelp();
    return 2;
  }

  const [command, ...rest] = argv;
  if (command === '--help' || command === '-h') {
    printHelp();
    return 0;
  }
  if (command === '--version' || command === '-v') {
    console.log(`segsafe-cli ${VERSION}`);
    return 0;
  }
  if (command === 'scrub') {
    return runScrub(rest);
  }
  if (command === 'validate') {
    return runValidate(rest);
  }
  if (command === 'synth') {
    return runSynth(rest);
  }
  if (command.startsWith('-')) {
    throw new CliError(2, `Unknown option: ${command}`);
  }
  throw new CliError(2, `Unknown command: ${command}`);
}

/**
 * Executes the CLI and maps thrown errors to documented exit codes:
 * `1` for processing or validation failures, `2` for argument errors.
 */
function main(argv: string[]): number {
  try {
    return run(argv);
  } catch (error) {
    if (error instanceof CliError) {
      if (error.message.length > 0) {
        console.error(`segsafe-cli: ${error.message}`);
      }
      return error.code;
    }
    console.error(`segsafe-cli: ${errorMessage(error)}`);
    return 1;
  }
}

process.exitCode = main(process.argv.slice(2));
