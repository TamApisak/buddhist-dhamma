#!/usr/bin/env node
// Runs the content admin's tests (test/*.test.mjs) with the built-in Node test runner.
//
// Usage, from any folder:
//   node content-admin/tools/run-tests.mjs                 every test file
//   node content-admin/tools/run-tests.mjs api auth        only files whose name contains "api" or "auth"
//   node content-admin/tools/run-tests.mjs --test-name-pattern=csrf api
//                                                          options starting with --test are passed to node
//
// The files are found here and handed to `node --test` as an explicit list (no glob patterns),
// which behaves the same on Node 20 and Node 22. The exit code is 0 only when every test passes;
// it is 1 when a test fails, when no test file matches, or when the runner cannot start.

import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEST_DIR = join(ROOT, 'test');

const args = process.argv.slice(2);
const nodeOptions = args.filter((a) => a.startsWith('--test'));
const unknownOptions = args.filter((a) => a.startsWith('-') && !a.startsWith('--test'));
const filters = args.filter((a) => !a.startsWith('-'));

if (unknownOptions.length) {
  console.error(`run-tests: unknown option ${unknownOptions.join(' ')} (only --test… options are passed to node)`);
  process.exit(1);
}

const allFiles = existsSync(TEST_DIR)
  ? readdirSync(TEST_DIR, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.test.mjs'))
      .map((entry) => entry.name)
      .sort()
  : [];
const files = filters.length ? allFiles.filter((name) => filters.some((f) => name.includes(f))) : allFiles;

if (!files.length) {
  // Finding nothing is a failure: a CI run that tests nothing must not pass.
  console.error(`run-tests: no test files${filters.length ? ' matching ' + filters.join(', ') : ''} in ${TEST_DIR}`);
  process.exit(1);
}

console.log(`run-tests: ${files.length} file(s) on Node ${process.versions.node}`);
const result = spawnSync(
  process.execPath,
  ['--test', '--test-reporter=spec', ...nodeOptions, ...files.map((name) => join(TEST_DIR, name))],
  { cwd: ROOT, stdio: 'inherit', env: process.env },
);

if (result.error) {
  console.error('run-tests: could not start node --test:', result.error.message);
  process.exit(1);
}
if (result.signal) {
  console.error(`run-tests: node --test stopped by ${result.signal}`);
  process.exit(1);
}
process.exit(result.status === 0 ? 0 : 1);
