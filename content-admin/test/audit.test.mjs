// Tests for src/audit.js (AuditCore) and dev/fake-audit.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AuditCore, PRUNE_BATCH, RETENTION_MS, auditKey } from '../src/audit.js';
import { createFakeAudit, createMemoryStorage } from '../dev/fake-audit.mjs';

const T0 = Date.UTC(2026, 10, 30, 6, 0, 0);
const HOUR = 60 * 60 * 1000;

function clock(start = T0) {
  let t = start;
  return {
    now: () => t,
    set: (value) => {
      t = value;
    },
    advance: (ms) => {
      t += ms;
    },
  };
}

/** Wraps storage.list to record every key it returns. */
function spyList(storage) {
  const seen = [];
  const list = storage.list.bind(storage);
  storage.list = async (options) => {
    const page = await list(options);
    seen.push(...page.keys());
    return page;
  };
  return seen;
}

const entry = (overrides = {}) => ({
  email: 'editor@example.com',
  kind: 'teachers',
  id: 'luangpu-mun',
  action: 'update',
  commitSha: 'a'.repeat(40),
  ...overrides,
});

test('append stores the entry under a newest-first key', async () => {
  const storage = createMemoryStorage();
  const c = clock();
  const core = new AuditCore(storage, c.now);
  const stored = await core.append(entry({ email: ' Editor@Example.COM ', note: '  ภาพจากวัด  ' }));
  assert.deepEqual(stored, {
    at: new Date(T0).toISOString(),
    email: 'editor@example.com',
    kind: 'teachers',
    id: 'luangpu-mun',
    action: 'update',
    commitSha: 'a'.repeat(40),
    note: 'ภาพจากวัด',
  });
  const [key] = storage.data.keys();
  assert.match(key, /^e:\d{16}:[0-9a-f]{8}$/);
  assert.equal(key.slice(2, 18), String(9e15 - T0).padStart(16, '0'));
  assert.equal(auditKey(T0, 'deadbeef'), `e:${String(9e15 - T0).padStart(16, '0')}:deadbeef`);
});

test('an empty note is left out, a long one is cut to 300, commitSha may be null', async () => {
  const core = new AuditCore(createMemoryStorage(), clock().now);
  const a = await core.append(entry({ note: '' }));
  assert.equal('note' in a, false);
  const b = await core.append(entry({ note: 'ก'.repeat(400), commitSha: undefined }));
  assert.equal(b.note.length, 300);
  assert.equal(b.commitSha, null);
});

test('append refuses an unknown kind or action', async () => {
  const core = new AuditCore(createMemoryStorage(), clock().now);
  await assert.rejects(core.append(entry({ kind: 'board' })), TypeError);
  for (const kind of ['journals', 'media', 'activities', 'articles', 'teachings', 'club-journal']) await core.append(entry({ kind }));
  await assert.rejects(core.append(entry({ action: 'publish' })), TypeError);
  for (const action of ['create', 'update', 'delete', 'photo', 'photo-delete']) {
    await core.append(entry({ action }));
  }
  assert.equal((await core.recent(20)).length, 11);
});

test('recent returns the newest entries first, up to the limit', async () => {
  const c = clock();
  const core = new AuditCore(createMemoryStorage(), c.now);
  for (let i = 0; i < 5; i++) {
    await core.append(entry({ id: `entry-${i}` }));
    c.advance(1000);
  }
  const all = await core.recent(50);
  assert.deepEqual(all.map((e) => e.id), ['entry-4', 'entry-3', 'entry-2', 'entry-1', 'entry-0']);
  assert.deepEqual((await core.recent(2)).map((e) => e.id), ['entry-4', 'entry-3']);
  assert.equal((await core.recent()).length, 5);
  assert.equal((await core.recent(0)).length, 1);
  assert.equal((await core.recent('x')).length, 5);
});

test('each append prunes entries older than 365 days, at most 100 at a time', async () => {
  const storage = createMemoryStorage();
  const c = clock();
  const core = new AuditCore(storage, c.now);
  // 150 entries from about 13 months ago, one exactly at the edge, one just past it.
  for (let i = 0; i < 150; i++) {
    await storage.put(auditKey(T0 - RETENTION_MS - 30 * 24 * HOUR - i * 1000, i.toString(16).padStart(8, '0')), entry({ id: `old-${i}` }));
  }
  await storage.put(auditKey(T0 - RETENTION_MS, 'e0e0e0e0'), entry({ id: 'edge' }));
  await storage.put(auditKey(T0 - RETENTION_MS - 1, 'e1e1e1e1'), entry({ id: 'just-past' }));
  await storage.put(auditKey(T0 - HOUR, 'f0f0f0f0'), entry({ id: 'recent' }));
  assert.equal(storage.data.size, 153);

  assert.equal(PRUNE_BATCH, 100);
  await core.append(entry({ id: 'new-1' }));
  assert.equal(storage.data.size, 153 + 1 - 100);
  await core.append(entry({ id: 'new-2' }));
  const ids = [...storage.data.values()].map((e) => e.id).sort();
  assert.deepEqual(ids, ['edge', 'new-1', 'new-2', 'recent']);
});

test('an idle log keeps nothing past 365 days: history never shows it, and reads and the alarm delete it', async () => {
  const storage = createMemoryStorage();
  const c = clock();
  const core = new AuditCore(storage, c.now);
  await core.append(entry({ id: 'first', email: 'gone-editor@example.com' }));
  c.advance(10 * 24 * HOUR);
  await core.append(entry({ id: 'second' }));
  // 500 days pass with no save at all.
  c.advance(500 * 24 * HOUR);
  const shown = await core.recent(50);
  assert.deepEqual(shown, [], 'nothing older than 365 days is shown');
  assert.equal(storage.data.size, 0, 'and reading history pruned it');

  // The daily alarm (src/audit-do.js) empties a large backlog in batches.
  for (let i = 0; i < 250; i++) {
    await storage.put(auditKey(c.now() - RETENTION_MS - (i + 1) * 1000, i.toString(16).padStart(8, '0')), entry({ id: `old-${i}` }));
  }
  await storage.put(auditKey(c.now() - HOUR, 'abababab'), entry({ id: 'kept' }));
  assert.equal(await core.pruneAll(), 250);
  assert.deepEqual([...storage.data.values()].map((e) => e.id), ['kept']);
  assert.equal(await core.hasEntries(), true);
  c.advance(RETENTION_MS + HOUR);
  assert.equal(await core.pruneAll(), 1);
  assert.equal(await core.hasEntries(), false);
});

test('countSince counts one email since a time, case-insensitively, including the boundary', async () => {
  const storage = createMemoryStorage();
  const c = clock();
  const core = new AuditCore(storage, c.now);
  c.set(T0 - 2 * HOUR);
  await core.append(entry());
  c.set(T0 - HOUR); // exactly at the boundary
  await core.append(entry());
  c.set(T0 - 30 * 60 * 1000);
  await core.append(entry());
  await core.append(entry({ email: 'other@example.com' }));
  c.set(T0);
  await core.append(entry({ email: 'EDITOR@example.com' }));

  assert.equal(await core.countSince('editor@example.com', T0 - HOUR), 3);
  assert.equal(await core.countSince('Editor@Example.com', T0 - HOUR), 3);
  assert.equal(await core.countSince('other@example.com', T0 - HOUR), 1);
  assert.equal(await core.countSince('editor@example.com', T0 - HOUR + 1), 2);
  assert.equal(await core.countSince('editor@example.com', T0 - 3 * HOUR), 4);
  assert.equal(await core.countSince('nobody@example.com', T0 - 3 * HOUR), 0);
  await assert.rejects(core.countSince('editor@example.com', Number.NaN), TypeError);
});

test('countSince stops at sinceMs and never reads older entries', async () => {
  const storage = createMemoryStorage();
  const c = clock();
  const core = new AuditCore(storage, c.now);
  for (let i = 0; i < 20; i++) {
    c.set(T0 - (i + 1) * 10 * 60 * 1000); // every 10 minutes back
    await core.append(entry({ id: `at-${i}` }));
  }
  const seen = spyList(storage);
  const since = T0 - HOUR;
  assert.equal(await core.countSince('editor@example.com', since), 6);
  assert.ok(seen.length > 0);
  for (const key of seen) {
    const atMs = 9e15 - Number(key.slice(2, 18));
    assert.ok(atMs >= since, `read an entry older than sinceMs: ${new Date(atMs).toISOString()}`);
  }
});

test('countSince pages through many entries', async () => {
  const storage = createMemoryStorage();
  const c = clock();
  const core = new AuditCore(storage, c.now);
  for (let i = 0; i < 600; i++) {
    c.set(T0 - i * 1000);
    await core.append(entry({ email: i % 3 === 0 ? 'other@example.com' : 'editor@example.com' }));
  }
  assert.equal(await core.countSince('editor@example.com', T0 - HOUR), 400);
  assert.equal(await core.countSince('other@example.com', T0 - HOUR), 200);
});

test('the memory storage follows the Durable Object list rules', async () => {
  const storage = createMemoryStorage();
  await storage.put({ 'b': 2, 'a': 1, 'c': 3, 'd': 4 });
  assert.deepEqual([...(await storage.list()).keys()], ['a', 'b', 'c', 'd']);
  assert.deepEqual([...(await storage.list({ start: 'b', end: 'd' })).keys()], ['b', 'c']);
  assert.deepEqual([...(await storage.list({ reverse: true, limit: 2 })).keys()], ['d', 'c']);
  assert.deepEqual([...(await storage.list({ prefix: 'c' })).keys()], ['c']);
  assert.equal(await storage.delete(['a', 'b', 'zz']), 2);
  assert.equal(await storage.delete('c'), true);
  assert.equal(await storage.get('d'), 4);
  assert.deepEqual([...(await storage.get(['d', 'x'])).entries()], [['d', 4]]);
});

test('the fake audit stub has the three methods and returns copies', async () => {
  const c = clock();
  const audit = createFakeAudit({ now: c.now });
  const stored = await audit.append(entry());
  stored.email = 'changed@example.com';
  const [first] = await audit.recent(5);
  assert.equal(first.email, 'editor@example.com');
  first.email = 'changed@example.com';
  assert.equal((await audit.recent(5))[0].email, 'editor@example.com');
  assert.equal(await audit.countSince('editor@example.com', T0 - HOUR), 1);
  assert.equal(typeof createFakeAudit().append, 'function');
});
