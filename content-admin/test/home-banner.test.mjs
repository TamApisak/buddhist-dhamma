// The home page banner (content/home-banner.js, shown on top of index.html by js/home.js): its
// validator, the rules it shares with the editor UI, and the API end to end with its two image
// files (DESIGN.md §11.2), through createApp with the fakes. The round trips run on
// test/fixtures/home-banner.js, a frozen copy of the file as of 7 Dec 2026, never on the live
// content, so an editor's change cannot block a deploy.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { PHOTO_BODY_LIMIT, WRITE_BODY_LIMIT, createApp } from '../src/app.js';
import { KINDS, entryHash, parseContentFile, serializeContentFile } from '../src/codec.js';
import { validateHomeBanner } from '../src/validate.js';
import { HOME_BANNER, bannerSmallHeight } from '../public/rules.js';
import { bannerProblems, saveProblems } from '../tools/content-format.mjs';
import { createDevAccess } from '../dev/dev-access.mjs';
import { createFakeAudit } from '../dev/fake-audit.mjs';
import { createFakeGitHub } from '../dev/fake-github.mjs';

const FIXTURE = readFileSync(fileURLToPath(new URL('./fixtures/home-banner.js', import.meta.url)), 'utf8');
const { path: FILE, global: GLOBAL } = KINDS['home-banner'];
const STORED = parseContentFile(FIXTURE, GLOBAL).items[0];
const update = (existing) => ({ existing, id: existing.id });
const file = (width) => `assets/images/home/banner-${width}.jpg`;
const [LARGE, SMALL] = HOME_BANNER.files;

/**
 * A JPEG of `size` bytes as far as the server reads one: SOI, a JFIF APP0 segment, a frame header
 * (SOF0) of width × height, a scan header, filler as the image data, and EOI.
 */
function jpeg(width, height, size = 4000, seed = 1) {
  const head = [
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff,
    0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00,
  ];
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * seed + 13) & 0xff;
  bytes.set(head);
  bytes[size - 2] = 0xff;
  bytes[size - 1] = 0xd9;
  return bytes;
}
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const gitBlobSha = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
/** Both banner files as the editor UI sends them (the large one `height` px high), and their bytes. */
function banner(seed = 1, { height = 1000, large = 8000, small = 4000 } = {}) {
  const bytes = { 2000: jpeg(2000, height, large, seed), 1000: jpeg(1000, bannerSmallHeight(height), small, seed) };
  return { body: { image2000: b64(bytes[2000]), image1000: b64(bytes[1000]) }, bytes };
}

// ---------------------------------------------------------------- the shared rules

test('the banner\'s shape: 2,000 and 1,000 px wide, 1.5 to 4 times as wide as high', () => {
  assert.equal(HOME_BANNER.id, 'banner');
  assert.deepEqual(HOME_BANNER.files.map((f) => [f.key, f.width, f.maxBytes]),
    [['image2000', 2000, 450 * 1024], ['image1000', 1000, 180 * 1024]]);
  assert.equal(HOME_BANNER.minHeight, Math.ceil(LARGE.width / 4));
  assert.equal(HOME_BANNER.maxHeight, Math.floor(LARGE.width / 1.5));
  // The small file is half as high, rounded: one height for every large height.
  assert.deepEqual([500, 501, 1000, 1001, 1333].map(bannerSmallHeight), [250, 251, 500, 501, 667]);
  assert.ok(Object.isFrozen(HOME_BANNER) && Object.isFrozen(HOME_BANNER.files) && HOME_BANNER.files.every(Object.isFrozen));
});

// ---------------------------------------------------------------- the validator

test('the alt text is the only input: required, one line, at most 600 characters', () => {
  const ok = validateHomeBanner({ alt: '  ภาพแบนเนอร์\n  ทดสอบ ' }, update(STORED));
  assert.deepEqual(ok, { ok: true, value: { ...STORED, alt: 'ภาพแบนเนอร์ ทดสอบ' } });
  assert.deepEqual(validateHomeBanner({ alt: ' ' }, update(STORED)), { ok: false, fields: { alt: 'กรุณาใส่คำอธิบายภาพ' } });
  assert.deepEqual(validateHomeBanner({}, update(STORED)), { ok: false, fields: { alt: 'กรุณาใส่คำอธิบายภาพ' } });
  assert.deepEqual(validateHomeBanner({ alt: ['x'] }, update(STORED)), { ok: false, fields: { alt: 'รูปแบบข้อมูลไม่ถูกต้อง' } });
  assert.equal(validateHomeBanner({ alt: 'ก'.repeat(600) }, update(STORED)).ok, true);
  assert.deepEqual(validateHomeBanner({ alt: 'ก'.repeat(601) }, update(STORED)),
    { ok: false, fields: { alt: 'ยาวเกินไป ใส่ได้ไม่เกิน 600 ตัวอักษร' } });
  // Secret-looking text is refused, with the message that names the part to remove.
  const token = ['gh', 'p_', 'Ab1Cd2Ef3'.repeat(4)].join('');
  assert.deepEqual(validateHomeBanner({ alt: `ภาพ ${token}` }, update(STORED)).fields,
    { alt: `ข้อความนี้มีส่วนที่ดูเหมือนรหัสลับ (${token.slice(0, 16)}…) กรุณาลบส่วนนั้นออกก่อนบันทึก` });
});

test('width, height and v come from the image files: an update keeps them, whatever the input says', () => {
  const result = validateHomeBanner({ alt: STORED.alt, width: 10, height: 10, v: 'ffffffff', id: 'other' }, update(STORED));
  assert.deepEqual(result, { ok: true, value: STORED });
  assert.deepEqual(Object.keys(result.value), ['id', 'alt', 'width', 'height', 'v']);
});

test('a new banner is always "banner"; its size and version are added with its files (src/app.js)', () => {
  assert.deepEqual(validateHomeBanner({ alt: 'ภาพ' }, { isCreate: true, id: 'banner' }), { ok: true, value: { id: 'banner', alt: 'ภาพ' } });
  assert.deepEqual(validateHomeBanner({ alt: 'ภาพ' }, { isCreate: true, id: 'other' }).fields,
    { id: 'หน้าแรกมีภาพแบนเนอร์ได้ภาพเดียว รหัสต้องเป็น banner' });
  assert.deepEqual(validateHomeBanner({ alt: 'ภาพ' }, { isCreate: true, id: 'Banner' }).fields,
    { id: 'ใช้ได้เฉพาะ a–z ตัวเลข และขีดกลาง ยาว 3–20 ตัวอักษร' });
});

test('the banner as it was on 7 Dec 2026 saves unchanged through the admin', () => {
  const { header, items } = parseContentFile(FIXTURE, GLOBAL);
  assert.deepEqual(items.map((i) => i.id), ['banner']);
  assert.deepEqual(Object.keys(items[0]), ['id', 'alt', 'width', 'height', 'v']);
  assert.deepEqual(saveProblems(GLOBAL, items), []);
  assert.equal(serializeContentFile(header, GLOBAL, items), FIXTURE, 'the file is in the canonical form');
});

// ---------------------------------------------------------------- the API

const TEAM = 'kammathan-home-banner-test.cloudflareaccess.com';
const AUD = 'home-banner-test-audience-tag';
const ORIGIN = 'https://admin.kammathanclub.com';
const SITE = 'https://kammathanclub.com';
const EDITOR = 'editor@example.com';
const access = createDevAccess({ teamDomain: TEAM, audience: AUD });
const SEED = { 2000: jpeg(2000, 1000, 9000, 7), 1000: jpeg(1000, 500, 4500, 7) };

/** The fixture and its two image files; `text` replaces the content file. */
async function harness({ text = FIXTURE } = {}) {
  const files = { [FILE]: text, [file(2000)]: SEED[2000], [file(1000)]: SEED[1000] };
  const gh = await createFakeGitHub({ owner: 'TamApisak', repo: 'buddhist-dhamma', branch: 'main', files });
  let nowMs = Date.UTC(2026, 11, 7, 6, 0, 0);
  const now = () => nowMs;
  const fetchImpl = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith(`https://${TEAM}/`)) return access.jwksFetch(input, init);
    return gh.fetch(input, init);
  };
  const audit = createFakeAudit({ now });
  const app = createApp({
    env: {
      GITHUB_OWNER: 'TamApisak', GITHUB_REPO: 'buddhist-dhamma', GITHUB_BRANCH: 'main', SITE_URL: SITE,
      ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, REPO_TOKEN: 'test-token-for-the-fake', EDITOR_EMAILS: EDITOR,
      ASSETS: { fetch: async () => new Response('ui') },
    },
    fetchImpl, now, audit,
  });
  const initialCommits = (await gh.commits()).length;
  const call = async (method, path, body, { raw } = {}) => {
    nowMs += 1000;
    const headers = new Headers({ 'cf-access-jwt-assertion': await access.sign({ email: EDITOR }, { nowMs: now() }) });
    if (method !== 'GET') {
      headers.set('x-content-admin', '1');
      headers.set('content-type', 'application/json');
      headers.set('origin', ORIGIN);
      headers.set('sec-fetch-site', 'same-origin');
    }
    const init = { method, headers };
    if (raw !== undefined) init.body = raw;
    else if (body !== undefined) init.body = JSON.stringify(body);
    const res = await app.fetch(new Request(ORIGIN + path, init));
    return { status: res.status, data: await res.json() };
  };
  const items = async () => parseContentFile(await gh.readText(FILE), GLOBAL).items;
  const view = async () => (await call('GET', '/api/home-banner')).data.items[0];
  /** The commits made since the harness started, oldest first. */
  const commits = async () => {
    const all = await gh.commits();
    return all.slice(0, all.length - initialCommits).reverse();
  };
  const bytesAt = async (path) => {
    const bytes = await gh.readBytes(path);
    return bytes ? new Uint8Array(bytes) : null;
  };
  /** A save of the stored banner with `changes`, as the editor UI sends it. */
  const save = async (changes = {}, extra = {}) => {
    const { hash, imageUrl, ...stored } = await view();
    return call('PUT', '/api/home-banner/banner', { baseHash: hash, item: { alt: stored.alt, ...changes }, ...extra });
  };
  return { call, items, view, commits, bytesAt, save, gh, audit };
}

test('API: the list has the banner with the small file\'s address on the site and its version', async () => {
  const h = await harness();
  const res = await h.call('GET', '/api/home-banner');
  assert.equal(res.status, 200);
  assert.equal(res.data.items.length, 1);
  const { hash, imageUrl, ...rest } = res.data.items[0];
  assert.deepEqual(rest, STORED);
  assert.equal(hash, await entryHash(STORED));
  // admin=1: the admin never caches an image under the link the home page uses (homeBannerView).
  assert.equal(imageUrl, `${SITE}/assets/images/home/banner-1000.jpg?v=${STORED.v}&admin=1`);
  // Without a version (a file edited by hand), the address has none.
  const { v, ...bare } = STORED;
  const other = await harness({ text: serializeContentFile(parseContentFile(FIXTURE, GLOBAL).header, GLOBAL, [bare]) });
  assert.equal((await other.view()).imageUrl, `${SITE}/assets/images/home/banner-1000.jpg?admin=1`);
});

test('API: a new alt text changes only the file; the image files stay', async () => {
  const h = await harness();
  const res = await h.save({ alt: 'ภาพแบนเนอร์ใหม่' });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(await h.items(), [{ ...STORED, alt: 'ภาพแบนเนอร์ใหม่' }]);
  const [last] = await h.commits();
  assert.equal(last.message, '[content-admin] แก้ไขภาพหน้าแรก: banner');
  assert.deepEqual([last.added, last.modified, last.deleted], [[], [FILE], []]);
  assert.deepEqual(await h.bytesAt(file(2000)), SEED[2000]);
  const [entry] = await h.audit.recent(1);
  assert.deepEqual([entry.kind, entry.id, entry.action], ['home-banner', 'banner', 'update']);
  const history = (await h.call('GET', '/api/history')).data.items;
  assert.deepEqual(history.map((e) => `${e.kind}:${e.action}:${e.id}`), ['home-banner:update:banner']);
});

test('API: a new image is saved with both files in one commit, and gives the entry its size and version', async () => {
  const h = await harness();
  const { body, bytes } = banner(3, { height: 800 });
  const res = await h.save({ alt: 'ภาพใหม่' }, { banner: body });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const v = gitBlobSha(bytes[2000]).slice(0, 8);
  const stored = { id: 'banner', alt: 'ภาพใหม่', width: 2000, height: 800, v };
  assert.deepEqual(await h.items(), [stored]);
  assert.deepEqual(Object.keys((await h.items())[0]), ['id', 'alt', 'width', 'height', 'v']);
  assert.equal(res.data.item.hash, await entryHash(stored));
  assert.equal(res.data.item.imageUrl, `${SITE}/assets/images/home/banner-1000.jpg?v=${v}&admin=1`);
  assert.deepEqual(await h.bytesAt(file(2000)), bytes[2000]);
  assert.deepEqual(await h.bytesAt(file(1000)), bytes[1000]);
  const [last] = await h.commits();
  assert.deepEqual([last.added, last.modified.sort(), last.deleted], [[], [FILE, file(1000), file(2000)].sort(), []]);
  // The same image again with the alt text as stored: nothing to commit.
  const again = await h.save({}, { banner: body });
  assert.deepEqual([again.status, again.data.commitUrl], [200, null]);
  assert.equal((await h.commits()).length, 1);
});

test('API: both files are checked: JPEG, exact widths, a shape within 1.5:1 to 4:1, the small one half as high', async () => {
  const h = await harness();
  const bannerError = async (body) => {
    const res = await h.save({}, { banner: body });
    assert.equal(res.status, 400, JSON.stringify(res.data));
    assert.equal(res.data.error, 'invalid');
    return res.data.fields.banner;
  };
  assert.equal(await bannerError('x'), 'ข้อมูลภาพแบนเนอร์ไม่ถูกต้อง กรุณาเลือกภาพใหม่');
  assert.equal(await bannerError([]), 'ข้อมูลภาพแบนเนอร์ไม่ถูกต้อง กรุณาเลือกภาพใหม่');
  const { body } = banner();
  assert.equal(await bannerError({ image2000: body.image2000 }), 'ภาพแบนเนอร์ขนาดกว้าง 1,000 พิกเซล: กรุณาเลือกรูปภาพ');
  assert.equal(await bannerError({ image1000: body.image1000 }), 'ภาพแบนเนอร์ขนาดกว้าง 2,000 พิกเซล: กรุณาเลือกรูปภาพ');
  const shape = 'ขนาดหรือสัดส่วนของภาพไม่ตรง กรุณาเลือกภาพใหม่';
  assert.equal(await bannerError({ ...body, image2000: b64(jpeg(1999, 1000)) }), `ภาพแบนเนอร์ขนาดกว้าง 2,000 พิกเซล: ${shape}`);
  assert.equal(await bannerError({ ...body, image2000: b64(jpeg(2000, 499)) }), `ภาพแบนเนอร์ขนาดกว้าง 2,000 พิกเซล: ${shape}`);
  assert.equal(await bannerError({ ...body, image2000: b64(jpeg(2000, 1334)) }), `ภาพแบนเนอร์ขนาดกว้าง 2,000 พิกเซล: ${shape}`);
  assert.equal(await bannerError({ ...body, image1000: b64(jpeg(1000, 501)) }), `ภาพแบนเนอร์ขนาดกว้าง 1,000 พิกเซล: ${shape}`);
  assert.equal(await bannerError({ ...body, image1000: b64(jpeg(999, 500)) }), `ภาพแบนเนอร์ขนาดกว้าง 1,000 พิกเซล: ${shape}`);
  assert.equal(await bannerError({ ...body, image2000: b64(jpeg(2000, 2001)) }),
    'ภาพแบนเนอร์ขนาดกว้าง 2,000 พิกเซล: รูปภาพกว้างหรือสูงเกิน 2,000 พิกเซล กรุณาเลือกรูปใหม่');
  const png = new Uint8Array(4000).fill(1);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(await bannerError({ ...body, image1000: b64(png) }), 'ภาพแบนเนอร์ขนาดกว้าง 1,000 พิกเซล: รองรับเฉพาะรูปภาพแบบ JPEG');
  assert.equal(await bannerError({ ...body, image2000: b64(jpeg(2000, 1000, LARGE.maxBytes + 1)) }),
    'ภาพแบนเนอร์ขนาดกว้าง 2,000 พิกเซล: รูปภาพต้องมีขนาดไม่เกิน 450 KB');
  assert.equal(await bannerError({ ...body, image1000: b64(jpeg(1000, 500, SMALL.maxBytes + 1)) }),
    'ภาพแบนเนอร์ขนาดกว้าง 1,000 พิกเซล: รูปภาพต้องมีขนาดไม่เกิน 180 KB');
  assert.equal((await h.commits()).length, 0, 'nothing was committed');
  // The extremes are accepted: 4:1 and 1.5:1, and files of exactly their largest size.
  for (const height of [HOME_BANNER.minHeight, HOME_BANNER.maxHeight]) {
    const res = await h.save({}, { banner: banner(height, { height, large: LARGE.maxBytes, small: SMALL.maxBytes }).body });
    assert.equal(res.status, 200, `${height}: ${JSON.stringify(res.data)}`);
    assert.equal((await h.items())[0].height, height);
  }
});

test('API: the banner is one entry: no other id, no delete; a stale save gets 409', async () => {
  const h = await harness();
  const { hash } = await h.view();
  const other = await h.call('PUT', '/api/home-banner/other', { baseHash: null, item: { alt: 'ภาพ' }, banner: banner().body });
  assert.deepEqual([other.status, other.data.error], [404, 'not_found']);
  const removed = await h.call('DELETE', '/api/home-banner/banner', { baseHash: hash });
  assert.deepEqual([removed.status, removed.data.error], [404, 'not_found']);
  // A create while the banner exists is someone else's: 409 exists.
  const created = await h.call('PUT', '/api/home-banner/banner', { baseHash: null, item: { alt: 'ภาพ' }, banner: banner(2).body });
  assert.deepEqual([created.status, created.data.error], [409, 'exists']);
  // Two editors: the second save from the same version gets 409 conflict, unless it is the same change.
  const first = { baseHash: hash, item: { alt: 'ภาพแรก' }, banner: banner(4).body };
  assert.equal((await h.call('PUT', '/api/home-banner/banner', first)).status, 200);
  const resent = await h.call('PUT', '/api/home-banner/banner', first);
  assert.deepEqual([resent.status, resent.data.commitUrl], [200, null]);
  const second = await h.call('PUT', '/api/home-banner/banner', { ...first, banner: banner(5).body });
  assert.deepEqual([second.status, second.data.error], [409, 'conflict']);
  assert.equal((await h.commits()).length, 1);
});

test('API: a banner file emptied by hand can be set again, with its image', async () => {
  const header = parseContentFile(FIXTURE, GLOBAL).header;
  const h = await harness({ text: serializeContentFile(header, GLOBAL, []) });
  assert.deepEqual((await h.call('GET', '/api/home-banner')).data.items, []);
  const without = await h.call('PUT', '/api/home-banner/banner', { baseHash: null, item: { alt: 'ภาพ' } });
  assert.deepEqual([without.status, without.data.fields], [400, { banner: 'กรุณาเลือกภาพแบนเนอร์' }]);
  const { body, bytes } = banner(6, { height: 700 });
  const res = await h.call('PUT', '/api/home-banner/banner', { baseHash: null, item: { id: 'banner', alt: 'ภาพ' }, banner: body });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.created, true);
  assert.deepEqual(await h.items(), [{ id: 'banner', alt: 'ภาพ', width: 2000, height: 700, v: gitBlobSha(bytes[2000]).slice(0, 8) }]);
  const [last] = await h.commits();
  assert.equal(last.message, '[content-admin] ตั้งภาพหน้าแรก: banner');
});

test('API: a banner save may be as large as a photo; other saves keep their limit', async () => {
  const h = await harness();
  const { hash } = await h.view();
  // The limits count bytes: the Thai alt text is 3 bytes a character.
  const padded = (extra) => JSON.stringify({ baseHash: hash, item: { alt: 'ภาพ', pad: 'x'.repeat(extra) }, banner: banner(8).body });
  const base = Buffer.byteLength(padded(0));
  const exact = padded(PHOTO_BODY_LIMIT - base);
  assert.equal(Buffer.byteLength(exact), PHOTO_BODY_LIMIT);
  assert.ok(PHOTO_BODY_LIMIT > WRITE_BODY_LIMIT);
  const big = await h.call('PUT', '/api/home-banner/banner', undefined, { raw: exact });
  assert.equal(big.status, 200, JSON.stringify(big.data));
  const tooBig = await h.call('PUT', '/api/home-banner/banner', undefined, { raw: padded(PHOTO_BODY_LIMIT + 1 - base) });
  assert.deepEqual([tooBig.status, tooBig.data.error], [413, 'too_large']);
  // A save of another kind without images is refused one byte past WRITE_BODY_LIMIT.
  const text = JSON.stringify({ baseHash: null, item: { pali: 'x'.repeat(WRITE_BODY_LIMIT) } }).slice(0, WRITE_BODY_LIMIT + 1);
  const teaching = await h.call('PUT', '/api/teachings/t-limit', undefined, { raw: text });
  assert.deepEqual([teaching.status, teaching.data.error], [413, 'too_large']);
  assert.equal((await h.commits()).length, 1, 'only the banner save at the limit was committed');
});

test('the largest valid banner save fits PHOTO_BODY_LIMIT with room to spare', () => {
  // Both files at their largest and the alt text at 600 characters of Thai (3 bytes a character):
  // the largest body the editor UI can send for a valid save.
  const input = { alt: 'ก'.repeat(HOME_BANNER.altMax) };
  assert.equal(validateHomeBanner(structuredClone(input), update(STORED)).ok, true);
  const body = { baseHash: 'f'.repeat(32), item: input, banner: banner(1, { height: 1333, large: LARGE.maxBytes, small: SMALL.maxBytes }).body };
  const size = Buffer.byteLength(JSON.stringify(body));
  assert.ok(size < PHOTO_BODY_LIMIT * 0.9, `${size} bytes`);
  // The figure in the comment above PHOTO_BODY_LIMIT (src/app.js) and in DESIGN.md §5.
  assert.equal(Math.round(size / 1000), 862, `${size} bytes`);
});

// ---------------------------------------------------------------- the site

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const HOME_JS = readFileSync(join(ROOT, 'js/home.js'), 'utf8');

/**
 * Runs js/home.js on a stub page that has only the banner's box, with `list` as
 * window.HOME_BANNER (`fontSize`: the page's root font size). Returns the box, the image it got
 * (null when none), the image's listeners, and the order its properties were set in.
 */
function runHome(list, { fontSize = '18px' } = {}) {
  const listeners = {};
  const order = [];
  const target = {
    attrs: {},
    setAttribute(name, value) { this.attrs[name] = String(value); },
    addEventListener(type, fn) { listeners[type] = fn; },
  };
  const img = new Proxy(target, { set(t, key, value) { order.push(key); t[key] = value; return true; } });
  const box = {
    hidden: false,
    children: [],
    props: {},
    style: { setProperty: (name, value) => { box.props[name] = value; } },
    appendChild(child) { this.children.push(child); },
  };
  const window = { HOME_BANNER: list, SITE: { name: 'ชมรมทดสอบ' }, getComputedStyle: () => ({ fontSize }) };
  const document = {
    documentElement: {},
    getElementById: (id) => (id === 'home-banner' ? box : null),
    createElement: (tag) => { assert.equal(tag, 'img'); return img; },
  };
  vm.runInNewContext(HOME_JS, { window, document });
  return { box, img: box.children[0] ? target : null, listeners, order };
}

/** The `sizes` js/home.js gives a banner `ratio` times as wide as high, at a root font of `rem` px. */
const expectedSizes = (ratio, rem = 18) => {
  const cap = `max(${18 * rem}px, calc((100vh - ${10 * rem}px) * ${ratio}))`;
  return `(max-width: 679px) and (orientation: portrait) min(100vw, ${cap}), min(1200px, calc(100vw - ${2.5 * rem}px), ${cap})`;
};

test('site: js/home.js shows the banner entry with both files, its version, size and alt text', () => {
  const { box, img, listeners, order } = runHome([STORED]);
  assert.equal(box.hidden, false);
  const at = (w) => `assets/images/home/banner-${w}.jpg?v=${STORED.v}`;
  assert.equal(img.src, at(1000));
  assert.equal(img.srcset, `${at(1000)} 1000w, ${at(2000)} 2000w`);
  assert.deepEqual([img.width, img.height, img.alt], [STORED.width, STORED.height, STORED.alt]);
  assert.deepEqual([img.decoding, img.attrs.fetchpriority, img.loading], ['async', 'high', undefined]);
  assert.equal(box.props['--banner-ratio'], String(STORED.width / STORED.height));
  // sizes before srcset and src, so the browser picks the right file from the start.
  assert.ok(order.indexOf('sizes') < order.indexOf('srcset') && order.indexOf('srcset') < order.indexOf('src'), order.join());
  // The width css/style.css gives .home-banner, in px of the page's own root font.
  assert.equal(img.sizes, expectedSizes(2));
  assert.equal(runHome([STORED], { fontSize: '22px' }).img.sizes, expectedSizes(2, 22));
  assert.equal(runHome([{ ...STORED, height: 500 }]).img.sizes, expectedSizes(4));
  // An image that cannot be opened hides the box: the page shows as without a banner.
  listeners.error();
  assert.equal(box.hidden, true);
});

test('site: js/home.js picks the entry "banner", and hides the box without a usable one', () => {
  const other = { id: 'old', alt: 'ภาพเก่า', width: 2000, height: 800 };
  assert.equal(runHome([other, STORED]).img.alt, STORED.alt);
  // No version, or not 8 hex digits: the plain file names.
  const { v, ...bare } = STORED;
  assert.equal(runHome([bare]).img.src, 'assets/images/home/banner-1000.jpg');
  assert.equal(runHome([{ ...STORED, v: '../x?y=1' }]).img.src, 'assets/images/home/banner-1000.jpg');
  // No alt text: the club's name.
  assert.equal(runHome([{ ...STORED, alt: ' ' }]).img.alt, 'ชมรมทดสอบ');
  const hidden = [undefined, null, {}, [], [other], [{ ...STORED, width: undefined }], [{ ...STORED, height: '1000' }],
    [{ ...STORED, width: 2000.5 }], [{ ...STORED, height: 0 }], [{ ...STORED, width: 10001 }], [null],
    [{ get id() { throw new Error('a broken entry'); } }]];
  for (const [i, list] of hidden.entries()) {
    const { box, img } = runHome(list);
    assert.deepEqual([box.hidden, img], [true, null], `case ${i}`);
  }
});

test('site: index.html loads the banner data before js/home.js, and css/style.css keeps its space', () => {
  const index = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const css = readFileSync(join(ROOT, 'css/style.css'), 'utf8');
  /** Where index.html loads `src`, which must be deferred (attributes in any order; \s, so data-src is not src). */
  const script = (src) => {
    const tag = new RegExp(`<script\\b[^>]*\\ssrc="${src.replace(/[./]/g, '\\$&')}"[^>]*>`).exec(index);
    assert.ok(tag, `index.html loads ${src}`);
    assert.match(tag[0], /\sdefer(?=[\s=>])/, `${src} is deferred`);
    return tag.index;
  };
  assert.ok(script('content/home-banner.js') < script('js/home.js'), 'content/home-banner.js comes first');
  // The box js/home.js fills (getElementById), with the class css/style.css sizes, nothing that
  // hides it (js/home.js hides it itself when there is no banner), and empty: no space inside,
  // or :empty, which reserves its space, would not match.
  const box = /<div\b[^>]*\sid="home-banner"[^>]*>/.exec(index);
  assert.ok(box, 'the banner box');
  const attrs = Object.fromEntries([...box[0].matchAll(/\s([\w-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], m[2] ?? '']));
  assert.ok((attrs.class || '').split(/\s+/).includes('home-banner'), `class: ${box[0]}`);
  assert.ok(!('hidden' in attrs) && !('style' in attrs), `nothing hides the box: ${box[0]}`);
  assert.ok(index.startsWith('</div>', box.index + box[0].length), 'the box is empty');
  // Without JavaScript the box is hidden and the hero keeps the padding css/style.css gives it.
  const padding = /\.hero-inner \{[^}]*?padding-top: ([^;]+);/.exec(css)[1];
  const noscript = [...index.matchAll(/<noscript><style>([^<]*)<\/style><\/noscript>/g)].map((m) => m[1]).find((s) => s.includes('#home-banner'));
  assert.ok(noscript && noscript.includes('#home-banner { display: none; }'), 'noscript hides the box');
  assert.ok(noscript.includes(`#home-banner + .hero-inner { padding-top: ${padding}; }`), `noscript padding: ${padding}`);
  // The rules bannerSizes in js/home.js copies (expectedSizes above): a change here needs one there.
  const cap = 'max(18rem, (100vh - 10rem) * var(--banner-ratio, 2))';
  for (const rule of [
    '--container: 1200px;',
    `.home-banner {\n  position: relative;\n  z-index: 1;\n  width: min(100% - 2.5rem, var(--container), ${cap});`,
    '.home-banner:empty { aspect-ratio: 2 / 1; }',
    `@media (max-width: 679px) and (orientation: portrait) {\n  .home-banner {\n    width: min(100%, ${cap});`,
  ]) {
    assert.ok(css.includes(rule), `css/style.css: ${rule}`);
  }
});

test('site: a banner saved through the API shows on the home page with its new files', async () => {
  const h = await harness();
  const { body, bytes } = banner(9, { height: 625 });
  assert.equal((await h.save({ alt: 'ภาพใหม่บนหน้าแรก' }, { banner: body })).status, 200);
  const context = { window: {} };
  vm.runInNewContext(await h.gh.readText(FILE), context);
  const { img } = runHome(context.window.HOME_BANNER);
  const v = gitBlobSha(bytes[2000]).slice(0, 8);
  assert.equal(img.srcset, `assets/images/home/banner-1000.jpg?v=${v} 1000w, assets/images/home/banner-2000.jpg?v=${v} 2000w`);
  assert.deepEqual([img.width, img.height, img.alt], [2000, 625, 'ภาพใหม่บนหน้าแรก']);
  // The links name the files the save committed.
  for (const w of [1000, 2000]) assert.deepEqual(await h.bytesAt(file(w)), bytes[w]);
});

// ---------------------------------------------------------------- the deploy check

/**
 * A folder with two banner files made here (never the live ones, which an editor's save changes),
 * and the entry that describes them, for bannerProblems.
 */
function bannerRoot() {
  const root = mkdtempSync(join(tmpdir(), 'home-banner-check-'));
  mkdirSync(join(root, 'assets/images/home'), { recursive: true });
  const large = jpeg(2000, 800, 6000, 11);
  writeFileSync(join(root, file(2000)), large);
  writeFileSync(join(root, file(1000)), jpeg(1000, 400, 3000, 11));
  const entry = { id: 'banner', alt: 'ภาพ', width: 2000, height: 800, v: gitBlobSha(large).slice(0, 8) };
  return { root, entry, large, done: () => rmSync(root, { recursive: true, force: true }) };
}

test('check: bannerProblems (content-format.mjs check) names what the home page would get wrong', () => {
  const { root, entry, large, done } = bannerRoot();
  try {
    assert.deepEqual(bannerProblems([entry], root), []);
    const problems = (list) => bannerProblems(list, root).map((p) => `${p.id}: ${p.problem}`).join('\n');
    // No banner: index.html still has its box, which shows empty while the page loads.
    assert.match(problems([]), /^the file: no entry has the id "banner", so the home page shows no banner, and while it loads it may show an empty box/);
    assert.match(problems([{ id: 'old', alt: 'x', width: 2000, height: 1000 }, entry]), /^the file: it has 2 entries/);
    assert.match(problems([{ ...entry, id: 'other' }]), /^the file: no entry has the id "banner"/);
    assert.match(problems([{ ...entry, height: 801 }]), /^banner: height is 801; it should be 800, the height of assets\/images\/home\/banner-2000\.jpg$/);
    assert.match(problems([{ ...entry, v: 'ffffffff' }]), new RegExp(`^banner: v is "ffffffff"; it should be "${entry.v}"`));
    writeFileSync(join(root, file(1000)), large);
    assert.match(problems([entry]), /^banner: assets\/images\/home\/banner-1000\.jpg is 2000 × 800 px; it should be 1000 × 400/);
    rmSync(join(root, file(1000)));
    assert.match(problems([entry]), /^banner: assets\/images\/home\/banner-1000\.jpg is missing/);
    // A large file that breaks the rules must be replaced: it gives the entry and the small file no values.
    writeFileSync(join(root, file(1000)), jpeg(1000, 400, 3000, 11));
    writeFileSync(join(root, file(2000)), jpeg(1920, 960, 6000, 12));
    assert.equal(problems([entry]), 'banner: assets/images/home/banner-2000.jpg is 1920 × 960 px; it must be 2000 px wide and 500 to 1333 px high'
      + ' (choose the image again in the admin\'s tab "ภาพหน้าแรก")');
    rmSync(join(root, file(2000)));
    assert.match(problems([entry]), /^banner: assets\/images\/home\/banner-2000\.jpg is missing/);
  } finally {
    done();
  }
});

test('check: the banner\'s warnings have their own summary line, which names the hand edit when entries are extra or misnamed', () => {
  // The other content files are the frozen fixtures, which give no WARN.
  const root = mkdtempSync(join(tmpdir(), 'home-banner-cli-'));
  try {
    mkdirSync(join(root, 'content'));
    mkdirSync(join(root, 'assets/images/home'), { recursive: true });
    for (const { path: rel } of Object.values(KINDS)) {
      writeFileSync(join(root, rel), readFileSync(fileURLToPath(new URL(`./fixtures/${rel.slice('content/'.length)}`, import.meta.url))));
    }
    const large = jpeg(2000, 800, 6000, 13);
    writeFileSync(join(root, file(2000)), large);
    writeFileSync(join(root, file(1000)), jpeg(1000, 400, 3000, 13));
    const entry = { id: 'banner', alt: 'ภาพ', width: 2000, height: 800, v: gitBlobSha(large).slice(0, 8) };
    const { header } = parseContentFile(FIXTURE, GLOBAL);
    const check = (items) => {
      writeFileSync(join(root, FILE), serializeContentFile(header, GLOBAL, items));
      const run = spawnSync(process.execPath, [fileURLToPath(new URL('../tools/content-format.mjs', import.meta.url)), 'check', '--root', root], { encoding: 'utf8' });
      assert.equal(run.status, 0, run.stdout + run.stderr);
      return run.stdout;
    };
    assert.ok(!check([entry]).includes('WARN'), 'a banner that matches its files');
    const handEdit = 'ต้องแก้ไฟล์ด้วยมือให้เหลือรายการ "banner" รายการเดียว';
    // "banner" twice: the admin cannot save it, and only a hand edit helps.
    const twice = check([entry, entry]);
    assert.match(twice, /WARN {2}content\/home-banner\.js: banner: the id appears more than once/);
    assert.match(twice, /WARN ของ content\/home-banner\.js ไม่ทำให้การนำเว็บขึ้นหยุด/);
    assert.ok(twice.includes(handEdit), twice);
    assert.ok(!twice.includes('ไม่ทำให้การนำเว็บขึ้นหยุด และเนื้อหายังแสดงบนเว็บไซต์ได้ตามปกติ'), 'no general line: every WARN is the banner\'s');
    // Only a misnamed entry: the home page shows no banner.
    const misnamed = check([{ ...entry, id: 'Banner' }]);
    assert.match(misnamed, /WARN {2}content\/home-banner\.js: Banner: /);
    assert.ok(misnamed.includes(handEdit) && !misnamed.includes('WARN อื่น ๆ'), misnamed);
    // A valid id other than "banner": a new image would add "banner" beside it, so the hand edit is named too.
    const other = check([{ ...entry, id: 'hero' }]);
    assert.match(other, /no entry has the id "banner"/);
    assert.ok(other.includes(handEdit), other);
    // A wrong version alone: a new image fixes it, no hand edit is named.
    const stale = check([{ ...entry, v: 'ffffffff' }]);
    assert.ok(stale.includes('WARN ของ content/home-banner.js') && !stale.includes(handEdit), stale);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
