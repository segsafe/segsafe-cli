// SPDX-License-Identifier: Apache-2.0
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { generateSynthFixtures } from '@segsafe-cli/core';

const BIN = fileURLToPath(new URL('../dist/segsafe-cli.js', import.meta.url));
const tempRoot = mkdtempSync(join(tmpdir(), 'segsafe-cli-'));

afterAll(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

function run(args: string[], input?: string) {
  return spawnSync(process.execPath, [BIN, ...args], {
    input,
    encoding: 'utf8',
  });
}

function tempDir(name: string): string {
  const dir = join(tempRoot, name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe('segsafe-cli CLI', () => {
  it('generates and validates synthetic fixtures via stdin', () => {
    const synth = run(['synth', '--count', '2']);
    expect(synth.status).toBe(0);
    expect(synth.stdout).toContain('ADT^A01');
    expect(synth.stdout).toContain('ORU^R01');

    const validate = run(['validate', '-'], synth.stdout);
    expect(validate.status).toBe(0);
    expect(validate.stdout).toContain('Valid HL7 v2 message (2 messages)');
  });

  it('scrubs stdin to stdout and is deterministic with --reference-year', () => {
    const fixture = generateSynthFixtures(1)[0];
    const first = run(['scrub', '-', '--reference-year', '2040'], fixture);
    const second = run(['scrub', '-', '--reference-year', '2040'], fixture);

    expect(first.status).toBe(0);
    expect(second.status).toBe(0);
    expect(first.stdout).toBe(second.stdout);
    expect(first.stdout).toContain('\r');
    expect(first.stdout).toContain('[REDACTED]');
    expect(first.stdout).toContain('20400115');
    expect(first.stdout).not.toContain('SYNTHETIC^PATIENT');
    expect(first.stdout).not.toContain('20240115');

    const validate = run(['validate', '-'], first.stdout);
    expect(validate.status).toBe(0);
  });

  it('emits a JSON scrub report with metrics', () => {
    const fixture = generateSynthFixtures(2)[1];
    const result = run(['scrub', '-', '--json'], fixture);

    expect(result.status).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.policy).toBe('hipaa-baseline');
    expect(report.jurisdiction).toBe('US');
    expect(report.output).toContain('[REDACTED]');
    expect(report.metrics.rulesFired).toBeGreaterThan(0);
    expect(report.metrics.obxRedactions).toBe(1);
  });

  it('writes scrubbed output to --out and --out-dir for files', () => {
    const dir = tempDir('single');
    const input = join(dir, 'input.hl7');
    const outFile = join(dir, 'nested', 'out.hl7');
    writeFileSync(input, generateSynthFixtures(1)[0], 'utf8');

    const outResult = run(['scrub', input, '--out', outFile]);
    expect(outResult.status).toBe(0);
    expect(outResult.stdout).toBe('');
    expect(readFileSync(outFile, 'utf8')).toContain('[REDACTED]');

    const outDir = join(dir, 'outdir');
    const dirResult = run(['scrub', input, '--out-dir', outDir]);
    expect(dirResult.status).toBe(0);
    expect(readFileSync(join(outDir, 'input.hl7'), 'utf8')).toContain('[REDACTED]');
  });

  it('validates multiple HL7 messages read from a file', () => {
    const dir = tempDir('validate-multi');
    const input = join(dir, 'multi.hl7');
    const [adt, oru] = generateSynthFixtures(2);
    writeFileSync(input, `${adt}\r${oru}`, 'utf8');

    const text = run(['validate', input]);
    expect(text.status).toBe(0);
    expect(text.stdout).toContain('(2 messages)');

    const json = run(['validate', input, '--json']);
    expect(json.status).toBe(0);
    const report = JSON.parse(json.stdout);
    expect(report.valid).toBe(true);
    expect(report.messageCount).toBe(2);
  });

  it('scrubs multi-message files via --out and --out-dir', () => {
    const dir = tempDir('multi-file');
    const [adt, oru] = generateSynthFixtures(2);
    const input = join(dir, 'multi.hl7');
    const outFile = join(dir, 'nested', 'multi.hl7');
    writeFileSync(input, `${adt}\r${oru}`, 'utf8');

    const outResult = run(['scrub', input, '--out', outFile]);
    expect(outResult.status).toBe(0);
    const outText = readFileSync(outFile, 'utf8');
    expect(outText.match(/MSH\|/g)).toHaveLength(2);
    expect(outText).toContain('[REDACTED]');
    expect(outText).not.toContain('SYNTHETIC^PATIENT');

    const outDir = join(dir, 'outdir');
    const dirResult = run(['scrub', input, '--out-dir', outDir]);
    expect(dirResult.status).toBe(0);
    const dirText = readFileSync(join(outDir, 'multi.hl7'), 'utf8');
    expect(dirText).toBe(outText);

    const validate = run(['validate', outFile]);
    expect(validate.status).toBe(0);
    expect(validate.stdout).toContain('(2 messages)');
  });

  it('scrubs directory inputs lexicographically and filters extensions', () => {
    const dir = tempDir('directory');
    const inputDir = join(dir, 'in');
    const outDir = join(dir, 'out');
    mkdirSync(inputDir);
    const fixtures = generateSynthFixtures(2);
    writeFileSync(join(inputDir, 'b.hl7'), fixtures[1], 'utf8');
    writeFileSync(join(inputDir, 'a.txt'), `${fixtures[0]}\r${fixtures[1]}`, 'utf8');
    writeFileSync(join(inputDir, 'skip.json'), fixtures[0], 'utf8');

    const result = run(['scrub', inputDir, '--out-dir', outDir, '--json']);
    expect(result.status).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.results.map((entry: { input: string }) => entry.input)).toEqual([
      join(inputDir, 'a.txt'),
      join(inputDir, 'b.hl7'),
    ]);
    expect(report.metrics.rulesFired).toBeGreaterThan(0);
    expect(existsSync(join(outDir, 'a.txt'))).toBe(true);
    expect(existsSync(join(outDir, 'b.hl7'))).toBe(true);
    expect(existsSync(join(outDir, 'skip.json'))).toBe(false);

    const aOutput = readFileSync(join(outDir, 'a.txt'), 'utf8');
    expect(aOutput.match(/MSH\|/g)).toHaveLength(2);
    expect(aOutput).toContain('[REDACTED]');
    expect(aOutput).not.toContain('SYNTHETIC^PATIENT');
    const aValidation = run(['validate', join(outDir, 'a.txt')]);
    expect(aValidation.status).toBe(0);
    expect(aValidation.stdout).toContain('(2 messages)');
  });

  it('returns exit code 2 for invalid arguments and conflicts', () => {
    const dir = tempDir('args');
    const inputDir = join(dir, 'in');
    mkdirSync(inputDir);
    writeFileSync(join(inputDir, 'a.hl7'), generateSynthFixtures(1)[0], 'utf8');

    expect(run(['scrub', '-', '--policy', 'x']).status).toBe(2);
    expect(run(['scrub', '-', '--out', 'a', '--out-dir', 'b']).status).toBe(2);
    expect(run(['scrub', inputDir]).status).toBe(2);
    expect(run(['scrub', inputDir, '--out', join(dir, 'x.hl7')]).status).toBe(2);
    expect(run(['scrub', '-', '--reference-year', '20x0']).status).toBe(2);
    expect(run(['synth', '--count', '0']).status).toBe(2);
    expect(run(['synth', '--count', '6']).status).toBe(2);
    expect(run(['synth']).status).toBe(2);
    expect(run(['unknown']).status).toBe(2);
    expect(run([]).status).toBe(2);
  });

  it('returns exit code 1 for validation and processing errors', () => {
    const invalid = run(['validate', '-'], 'not hl7');
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).toContain('error:');

    const invalidJson = run(['validate', '-', '--json'], 'not hl7');
    expect(invalidJson.status).toBe(1);
    const report = JSON.parse(invalidJson.stdout);
    expect(report.valid).toBe(false);
    expect(report.errors.length).toBeGreaterThan(0);

    const missing = run(['validate', join(tempRoot, 'does-not-exist.hl7')]);
    expect(missing.status).toBe(1);

    const emptyDir = tempDir('empty-dir');
    const noFiles = run(['scrub', emptyDir, '--out-dir', join(tempRoot, 'empty-out')]);
    expect(noFiles.status).toBe(1);
  });

  it('supports synth --out and help/version', () => {
    const out = join(tempRoot, 'synth', 'fixtures.hl7');
    const result = run(['synth', '--count', '3', '--out', out]);
    expect(result.status).toBe(0);
    expect(readFileSync(out, 'utf8').match(/MSH\|/g)).toHaveLength(3);

    expect(run(['--help']).status).toBe(0);
    expect(run(['--version']).status).toBe(0);
    expect(run(['scrub', '--help']).status).toBe(0);
  });
});
