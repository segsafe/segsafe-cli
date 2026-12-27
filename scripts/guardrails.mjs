#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.git' || entry === 'dist' || entry === 'coverage') {
      continue;
    }
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full, files);
    } else if (stat.isFile()) {
      files.push(full);
    }
  }
  return files;
}

function checkImports() {
  const coreSrc = join(root, 'packages', 'core', 'src');
  const files = walk(coreSrc).filter((file) => file.endsWith('.ts'));
  const failures = [];

  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const rel = relative(root, file);
    if (/(?:from\s*|import\s*\(\s*|require\s*\(\s*)['"]node:/.test(text)) {
      failures.push(`${rel}: imports a node:* module`);
    }
    if (/\bprocess\b/.test(text)) {
      failures.push(`${rel}: references process`);
    }
  }

  if (failures.length > 0) {
    console.error('Import boundary check failed:');
    for (const failure of failures) console.error(`  - ${failure}`);
    return 1;
  }
  console.log(`Import boundary check passed (${files.length} core files).`);
  return 0;
}

function checkLeakage() {
  const terms = [
    ['hl7-', 'sandbox.html'].join(''),
    ['loadPack', 'FromDisk'].join(''),
    ['build-', 'browser'].join(''),
    ['au-', 'app'].join(''),
    ['uk-', 'nhs'].join(''),
    ['ed', '25519'].join(''),
  ];
  const files = walk(root);
  const failures = [];

  for (const file of files) {
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const lower = text.toLowerCase();
    const rel = relative(root, file);
    for (const term of terms) {
      if (lower.includes(term.toLowerCase())) {
        failures.push(`${rel}: contains a forbidden reference`);
      }
    }
  }

  if (failures.length > 0) {
    console.error('Leakage check failed:');
    for (const failure of failures) console.error(`  - ${failure}`);
    return 1;
  }
  console.log(`Leakage check passed (${files.length} files scanned).`);
  return 0;
}

const mode = process.argv[2];
if (mode === 'imports') {
  process.exitCode = checkImports();
} else if (mode === 'leakage') {
  process.exitCode = checkLeakage();
} else {
  console.error('Usage: node scripts/guardrails.mjs <imports|leakage>');
  process.exitCode = 2;
}
