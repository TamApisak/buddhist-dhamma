// Text spots of the site's pages (content/site-text.js, page-text.js, journal-text.js, read by
// js/text-slots.js; DESIGN.md §11.3): the rules the editor UI shares with the Worker, the
// validator, the files as first written, and the API end to end through createApp with the fakes.
// The round trips run on the frozen copies in test/fixtures, never on the live content.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { KINDS, KEY_ORDER, parseContentFile, serializeContentFile } from '../src/codec.js';
import { validateTextSlot } from '../src/validate.js';
import {
  SITE_PAGES, TEXT_FORMATS, TEXT_KINDS, TEXT_PAGES, TEXT_REQUIRED, textLinkProblem, textSlotClean, textSlotProblem,
} from '../public/rules.js';
import { saveProblems } from '../tools/content-format.mjs';
import { createDevAccess } from '../dev/dev-access.mjs';
import { createFakeAudit } from '../dev/fake-audit.mjs';
import { createFakeGitHub } from '../dev/fake-github.mjs';

const fixture = (kind) => readFileSync(fileURLToPath(new URL(`./fixtures/${KINDS[kind].path.slice('content/'.length)}`, import.meta.url)), 'utf8');
const itemsOf = (kind) => parseContentFile(fixture(kind), KINDS[kind].global).items;
const ROOT = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const update = (existing) => ({ existing, id: existing.id, isCreate: false });
const spot = (format, text = '', id = 'some-spot') => ({ id, page: 'home', label: 'ทดสอบ', format, text });

// ---------------------------------------------------------------- the shared rules

test('textSlotClean: a heading keeps at most its own line breaks, a url is one line', () => {
  assert.equal(textSlotClean('line', '  ชมรม \r\n\n  ญาติธรรม  '), 'ชมรม\nญาติธรรม');
  assert.equal(textSlotClean('url', ' https://example.com/a \n'), 'https://example.com/a');
  assert.equal(textSlotClean('paras', 'ก\r\n\r\nข  '), 'ก\n\nข');
});

test('textSlotProblem: length, lines, items and the required spots', () => {
  for (const [format, { max }] of Object.entries(TEXT_FORMATS)) {
    const over = format === 'url' ? `https://example.com/${'a'.repeat(max)}` : 'ก'.repeat(max + 1);
    assert.match(textSlotProblem(format, over), /ไม่เกิน/, format);
  }
  assert.equal(textSlotProblem('line', 'ก\nข\nค'), null);
  assert.match(textSlotProblem('line', 'ก\nข\nค\nง'), /3 บรรทัด/);
  assert.match(textSlotProblem('list', Array.from({ length: 101 }, (_, i) => `ข้อ ${i}`).join('\n')), /100 ข้อ/);
  assert.match(textSlotProblem('pairs', Array.from({ length: 51 }, (_, i) => `หัว ${i}\nค่า`).join('\n\n')), /50 ข้อ/);
  // Empty hides a spot, except a required one and a url.
  assert.equal(textSlotProblem('para', ''), null);
  assert.equal(textSlotProblem('line', '', { required: true }), 'กรุณาใส่ข้อความ');
  assert.equal(textSlotProblem('url', ''), 'กรุณาใส่ข้อความ');
  assert.ok(textSlotProblem('url', 'http://example.com'), 'a url is https only');
  assert.equal(textSlotProblem('nope', 'ก'), 'รูปแบบข้อมูลไม่ถูกต้อง');
  assert.deepEqual(TEXT_REQUIRED, ['site-description']);
});

test('textSlotProblem: a link goes to https, a page of the site, mailto: or the club\'s facebook page', () => {
  const ok = ['https://example.com/a?b=1#c', 'contact.html', 'journal-read.html?id=y1-n2', 'about.html#join',
    'facebook', 'mailto:club@example.com'];
  for (const target of ok) assert.equal(textLinkProblem(target), null, target);
  const bad = ['javascript:alert(1)', 'http://example.com', 'data:text/html,x', '//evil.example', '../x.html', 'x.htm',
    'mailto:', 'Contact.html', 'vbscript:x', 'contact.html?x=<y>',
    // js/text-slots.js takes a query or a fragment, not both (the same pattern as SITE_PATH).
    'journal-read.html?id=y1-n2#p20'];
  for (const target of bad) assert.ok(textLinkProblem(target), target);
  assert.equal(textSlotProblem('para', 'ดู [หน้าติดต่อ](contact.html) และ [เพจ](facebook)'), null);
  assert.match(textSlotProblem('doc', 'ก\n\n[กดที่นี่](javascript:alert(1))'), /ลิงก์ “กดที่นี่” ใช้ไม่ได้/);
  // The site's pages the admin knows include the journal reader.
  assert.ok(SITE_PAGES.includes('journal-read.html'));
});

test('every kind is a text kind of the codec, with the same keys, and every page has a title and a page', () => {
  assert.deepEqual(TEXT_KINDS, ['site-text', 'page-text', 'journal-text']);
  for (const kind of TEXT_KINDS) assert.deepEqual(KEY_ORDER[kind], ['id', 'page', 'label', 'format', 'text'], kind);
  for (const [page, { title, href }] of Object.entries(TEXT_PAGES)) {
    assert.ok(title && /^[a-z-]+\.html$/.test(href), page);
    assert.ok(read(href).includes('js/text-slots.js'), `${href} loads js/text-slots.js`);
  }
});

// ---------------------------------------------------------------- the validator

test('validateTextSlot: only `text` changes, and a spot is never added', () => {
  const v = validateTextSlot('page-text');
  const existing = spot('para', 'เดิม');
  const ok = v({ text: '  ใหม่  ', page: 'contact', label: 'อื่น', format: 'doc' }, update(existing));
  assert.equal(ok.ok, true, JSON.stringify(ok.fields));
  assert.deepEqual(ok.value, { ...existing, text: 'ใหม่' }, 'page, label and format stay as stored');
  const created = v({ text: 'ก' }, { existing: null, id: 'new-spot', isCreate: true });
  assert.equal(created.ok, false);
  assert.match(created.fields.id, /เพิ่มจากระบบผู้ดูแลไม่ได้/);
  assert.equal(v({ text: { a: 1 } }, update(existing)).ok, false);
  assert.equal(v({ text: 'ก\nข\nค\nง' }, update(spot('line'))).ok, false);
  assert.equal(v({ text: '' }, update(spot('line', 'ก', 'site-description'))).ok, false, 'a required spot');
  assert.equal(v({ text: '' }, update(spot('para', 'ก'))).ok, true, 'an empty spot hides it on the site');
});

test('validateTextSlot: a secret in a changed text is refused, an unchanged text is not checked again', () => {
  const v = validateTextSlot('journal-text');
  const secret = ['ghp', '_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
  const result = v({ text: `ก ${secret}` }, update(spot('para', 'ก')));
  assert.equal(result.ok, false);
  assert.ok(result.fields.text);
  const stored = spot('para', `ก ${secret}`);
  assert.equal(v({ text: stored.text }, update(stored)).ok, true);
});

test('the files as first written save unchanged through the admin, in the canonical form', () => {
  const counts = { 'site-text': 4, 'page-text': 80, 'journal-text': 21 };
  for (const kind of TEXT_KINDS) {
    const text = fixture(kind);
    const { header, items } = parseContentFile(text, KINDS[kind].global);
    assert.equal(items.length, counts[kind], kind);
    assert.deepEqual(saveProblems(KINDS[kind].global, items), [], kind);
    assert.equal(serializeContentFile(header, KINDS[kind].global, items), text, `${kind} is canonical`);
    for (const item of items) {
      assert.ok(Object.hasOwn(TEXT_FORMATS, item.format) && Object.hasOwn(TEXT_PAGES, item.page) && item.label, item.id);
    }
  }
});

test('every spot of the files is marked once in its page, and every marked spot has an entry', () => {
  const marked = new Map(); // id -> pages
  for (const page of new Set(Object.values(TEXT_PAGES).map((p) => p.href))) {
    for (const m of read(page).matchAll(/data-text="([a-z0-9-]+)"/g)) {
      assert.ok(!marked.has(m[1]), `${m[1]} is marked twice`);
      marked.set(m[1], page);
    }
  }
  const ids = TEXT_KINDS.filter((k) => k !== 'site-text').flatMap((k) => itemsOf(k).map((i) => i.id));
  assert.deepEqual([...marked.keys()].sort(), ids.sort());
  for (const item of itemsOf('page-text')) assert.equal(marked.get(item.id), TEXT_PAGES[item.page].href, item.id);
  // The site-wide spots replace values of window.SITE (js/text-slots.js SITE_KEYS).
  const renderer = read('js/text-slots.js');
  for (const item of itemsOf('site-text')) assert.ok(renderer.includes(`'${item.id}'`), item.id);
});

// ---------------------------------------------------------------- the API

const TEAM = 'kammathan-page-text-test.cloudflareaccess.com';
const AUD = 'page-text-test-audience-tag';
const ORIGIN = 'https://admin.kammathanclub.com';
const EDITOR = 'editor@example.com';
const access = createDevAccess({ teamDomain: TEAM, audience: AUD });

async function harness() {
  const files = Object.fromEntries(TEXT_KINDS.map((k) => [KINDS[k].path, fixture(k)]));
  const gh = await createFakeGitHub({ owner: 'TamApisak', repo: 'buddhist-dhamma', branch: 'main', files });
  let nowMs = Date.UTC(2026, 11, 13, 6, 0, 0);
  const now = () => nowMs;
  const fetchImpl = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith(`https://${TEAM}/`)) return access.jwksFetch(input, init);
    return gh.fetch(input, init);
  };
  const app = createApp({
    env: {
      GITHUB_OWNER: 'TamApisak', GITHUB_REPO: 'buddhist-dhamma', GITHUB_BRANCH: 'main', SITE_URL: 'https://kammathanclub.com',
      ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, REPO_TOKEN: 'test-token-for-the-fake', EDITOR_EMAILS: EDITOR,
      ASSETS: { fetch: async () => new Response('ui') },
    },
    fetchImpl, now, audit: createFakeAudit({ now }),
  });
  const call = async (method, path, body) => {
    nowMs += 1000;
    const headers = new Headers({ 'cf-access-jwt-assertion': await access.sign({ email: EDITOR }, { nowMs: now() }) });
    if (method !== 'GET') {
      headers.set('x-content-admin', '1');
      headers.set('content-type', 'application/json');
      headers.set('origin', ORIGIN);
      headers.set('sec-fetch-site', 'same-origin');
    }
    const init = { method, headers };
    if (body !== undefined) init.body = JSON.stringify(body);
    const res = await app.fetch(new Request(ORIGIN + path, init));
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const stored = async (kind) => parseContentFile(await gh.readText(KINDS[kind].path), KINDS[kind].global).items;
  return { call, stored, gh };
}

test('API: a spot is listed, changed in place with a Thai commit subject, and never added or deleted', async () => {
  const { call, stored, gh } = await harness();
  const list = await call('GET', '/api/journal-text');
  assert.equal(list.status, 200);
  const fees = list.data.items.find((i) => i.id === 'journal-fees');
  assert.ok(fees && fees.hash && fees.format === 'para');

  const before = await stored('journal-text');
  const saved = await call('PUT', '/api/journal-text/journal-fees',
    { baseHash: fees.hash, item: { text: 'ไม่มีค่าธรรมเนียม ดู [หน้าติดต่อ](contact.html)', format: 'doc', label: 'x' } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const after = await stored('journal-text');
  assert.deepEqual(after.map((i) => i.id), before.map((i) => i.id), 'same spots, same order');
  const changed = after.find((i) => i.id === 'journal-fees');
  assert.deepEqual(changed, { ...before.find((i) => i.id === 'journal-fees'), text: 'ไม่มีค่าธรรมเนียม ดู [หน้าติดต่อ](contact.html)' });
  const [commit] = await gh.commits();
  assert.match(commit.message, /^\[content-admin\] แก้ไขข้อความเกี่ยวกับวารสาร: journal-fees/);
  assert.deepEqual(commit.paths, ['content/journal-text.js']);

  // A new id, a delete and a POST are not routes of these kinds.
  const created = await call('PUT', '/api/page-text/brand-new-spot', { baseHash: fees.hash, item: { text: 'ก' } });
  assert.notEqual(created.status, 200);
  assert.ok(!(await stored('page-text')).some((i) => i.id === 'brand-new-spot'));
  for (const kind of TEXT_KINDS) {
    const id = (await stored(kind))[0].id;
    const del = await call('DELETE', `/api/${kind}/${id}`, { baseHash: 'f'.repeat(32) });
    assert.equal(del.status, 404, `${kind}: DELETE`);
    assert.ok((await stored(kind)).some((i) => i.id === id));
  }
  // A bad link is refused with the field's message.
  const bad = await call('PUT', '/api/journal-text/journal-fees', { baseHash: (await call('GET', '/api/journal-text')).data.items.find((i) => i.id === 'journal-fees').hash, item: { text: '[x](javascript:alert(1))' } });
  assert.equal(bad.status, 400);
  assert.match(JSON.stringify(bad.data), /ลิงก์/);
});
