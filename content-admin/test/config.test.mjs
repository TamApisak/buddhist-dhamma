// Tests for package.json and wrangler.toml (DESIGN.md §4 and §15).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

test('package.json: ES modules, no dependencies, no install scripts', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.type, 'module', 'src/, dev/ and public/ are ES modules');
  assert.equal(pkg.private, true);
  for (const key of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'bin', 'workspaces', 'overrides']) {
    assert.equal(key in pkg, false, key);
  }
  for (const name of Object.keys(pkg.scripts || {})) {
    assert.doesNotMatch(name, /^(pre|post)?(install|prepare|prepublish|pack|publish)$/, name);
  }
});

test('wrangler.toml: a compatibility date between what the code needs and what wrangler 4.158.0 supports', () => {
  const toml = read('wrangler.toml');
  const date = /^compatibility_date = "(\d{4}-\d{2}-\d{2})"$/m.exec(toml)?.[1];
  assert.ok(date, 'compatibility_date is set');
  // cache_option_enabled (2024-11-11) is needed for fetch's cache: 'no-store'; Durable Object RPC
  // needs 2024-04-03. wrangler 4.158.0 bundles workerd 1.20261104.1, which supports up to 2026-11-04.
  assert.ok(date >= '2024-11-11', date);
  assert.ok(date <= '2026-11-04', date);
  assert.match(toml, /^name = "kammathan-content-admin"$/m);
  assert.match(toml, /^main = "src\/index\.js"$/m);
  assert.match(toml, /^workers_dev = false$/m);
  assert.match(toml, /^run_worker_first = true$/m);
});
