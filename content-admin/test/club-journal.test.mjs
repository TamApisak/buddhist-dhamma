// The club's own journal (content/club-journal.js, shown on journals.html): its validator, the
// rules it shares with the editor UI, and the API end to end with its two cover files
// (DESIGN.md §11.1), through createApp with the fakes. The round trips run on
// test/fixtures/club-journal.js, a frozen copy of the file as of 7 Dec 2026, never on the live
// content, so an editor's change cannot block a deploy.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { COVER_MAX_BYTES, PHOTO_BODY_LIMIT, WRITE_BODY_LIMIT, createApp } from '../src/app.js';
import { KINDS, entryHash, parseContentFile } from '../src/codec.js';
import { validateClubJournal } from '../src/validate.js';
import {
  CLUB_JOURNAL_MONTHS, RULE_MESSAGES, URL_MAX, assetPathProblem, buddhistYearProblem, clubJournalId, issueLinkProblem,
} from '../public/rules.js';
import { saveProblems } from '../tools/content-format.mjs';
import { createDevAccess } from '../dev/dev-access.mjs';
import { createFakeAudit } from '../dev/fake-audit.mjs';
import { createFakeGitHub } from '../dev/fake-github.mjs';

const FIXTURE = readFileSync(fileURLToPath(new URL('./fixtures/club-journal.js', import.meta.url)), 'utf8');
const { path: FILE, global: GLOBAL } = KINDS['club-journal'];
const create = (id) => ({ isCreate: true, id });
const update = (existing) => ({ existing, id: existing.id });
const cover = (id, width) => `assets/images/journals/${id}-${width}.jpg`;
/** What the form sends for a new issue (text, as typed). */
const NEW_ISSUE = Object.freeze({
  volume: '2', number: '2', year: '2570', months: 'เมษายน–มิถุนายน', scene: 'ภาพปก ทดสอบ', link: '',
});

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
/** Both covers as the editor UI sends them, and their bytes. */
function covers(seed = 1, { large = 6000, small = 3000 } = {}) {
  const bytes = { 906: jpeg(906, 1280, large, seed), 453: jpeg(453, 640, small, seed) };
  return { body: { image906: b64(bytes[906]), image453: b64(bytes[453]) }, bytes };
}
const gitBlobSha = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

// ---------------------------------------------------------------- the shared rules

test('an issue\'s id is y<volume>-n<number>; the year is a Buddhist-era year', () => {
  assert.equal(clubJournalId(2, 1), 'y2-n1');
  assert.equal(clubJournalId(12, 4), 'y12-n4');
  for (const year of [2500, 2569, 2570, 2700]) assert.equal(buddhistYearProblem(year), null, year);
  for (const year of [1900, 2026, 2200]) assert.equal(buddhistYearProblem(year), RULE_MESSAGES.yearCE, year);
  for (const year of [NaN, 0, 257, 2201, 2499, 2701, 25700, 2570.5]) assert.equal(buddhistYearProblem(year), RULE_MESSAGES.year, year);
  assert.deepEqual([...CLUB_JOURNAL_MONTHS], ['มกราคม–มีนาคม', 'เมษายน–มิถุนายน', 'กรกฎาคม–กันยายน', 'ตุลาคม–ธันวาคม']);
});

test('an issue\'s link is an https link or a file of the site under assets/', () => {
  for (const ok of ['assets/journals/y2-n2.pdf', 'assets/a.PDF', 'assets/x_y/z-1.2.pdf']) assert.equal(assetPathProblem(ok), null, ok);
  for (const bad of ['', 'assets/', 'assets/a', '/assets/a.pdf', './assets/a.pdf', 'assets/../a.pdf', 'assets/.hidden.pdf',
    'assets//a.pdf', 'assets/ไฟล์.pdf', 'assets/a b.pdf', 'journals.html', `assets/${'a'.repeat(300)}.pdf`]) {
    assert.equal(assetPathProblem(bad), RULE_MESSAGES.assetPath, bad);
  }
  assert.equal(issueLinkProblem('https://example.org/y2-n2.pdf'), null);
  assert.equal(issueLinkProblem('assets/journals/y2-n2.pdf'), null);
  for (const bad of ['http://example.org/a.pdf', 'javascript:alert(1)', 'data:text/html,x', 'mailto:a@b.c']) {
    assert.equal(issueLinkProblem(bad), RULE_MESSAGES.url, bad);
  }
  assert.equal(issueLinkProblem('journals.html#latest'), RULE_MESSAGES.assetPath);
});

// ---------------------------------------------------------------- the validator

test('a new issue takes its id from its volume and number, and is stored in the file\'s order', () => {
  const result = validateClubJournal({ ...NEW_ISSUE, number: '๒', scene: '  ภาพปก \n ทดสอบ ' }, create('y2-n2'));
  assert.equal(result.ok, true, JSON.stringify(result.fields));
  assert.deepEqual(result.value, {
    id: 'y2-n2', volume: 2, number: 2, year: 2570, months: 'เมษายน–มิถุนายน', scene: 'ภาพปก ทดสอบ', link: '',
  });
  assert.deepEqual(Object.keys(result.value), ['id', 'volume', 'number', 'year', 'months', 'scene', 'link']);
  // Numbers as numbers (another client) are read too.
  assert.equal(validateClubJournal({ ...NEW_ISSUE, volume: 2, number: 2, year: 2570 }, create('y2-n2')).ok, true);
  // The id must be the one the volume and number make.
  assert.deepEqual(validateClubJournal(NEW_ISSUE, create('y2-n3')).fields, { id: 'รหัสฉบับไม่ตรงกับปีที่และฉบับที่ กรุณาโหลดหน้าใหม่' });
  assert.equal(validateClubJournal({ ...NEW_ISSUE, id: 'y9-n9' }, create('y2-n2')).fields.id, 'รหัสไม่ตรงกับรายการที่กำลังบันทึก กรุณาโหลดหน้าใหม่');
});

test('every field of an issue is checked, with the messages the form shows', () => {
  const empty = validateClubJournal({}, create('y2-n2'));
  assert.deepEqual(empty.fields, {
    volume: 'กรุณาใส่ปีที่ของวารสาร เป็นตัวเลข 1–999',
    number: 'กรุณาใส่ฉบับที่ เป็นตัวเลข 1–4',
    year: RULE_MESSAGES.year,
    months: 'กรุณาเลือกช่วงเดือนที่พิมพ์บนปก',
    scene: 'กรุณาบรรยายภาพบนปก',
  });
  const bad = validateClubJournal({ ...NEW_ISSUE, volume: '0', number: '5', year: '2027', scene: 'ก'.repeat(301) }, create('y0-n5'));
  assert.deepEqual(Object.keys(bad.fields).sort(), ['number', 'scene', 'volume', 'year']);
  assert.equal(bad.fields.year, RULE_MESSAGES.yearCE);
  assert.equal(bad.fields.scene, 'ยาวเกินไป ใส่ได้ไม่เกิน 300 ตัวอักษร');
  for (const volume of ['1000', '2.5', 'สอง', '-1']) {
    assert.equal(validateClubJournal({ ...NEW_ISSUE, volume }, create('y2-n2')).fields.volume, 'กรุณาใส่ปีที่ของวารสาร เป็นตัวเลข 1–999', volume);
  }
  assert.equal(validateClubJournal({ ...NEW_ISSUE, year: 'พ.ศ. 2570' }, create('y2-n2')).fields.year, RULE_MESSAGES.year);
  assert.equal(validateClubJournal({ ...NEW_ISSUE, year: '๒๕๗๐' }, create('y2-n2')).value.year, 2570);
});

test('an issue\'s table of contents: rows in order, empty rows dropped, authors and page only when given', () => {
  const contents = [
    { title: '  เรื่องแรก \n', authors: 'ก ข, ค ง และจ ฉ', page: '1' },
    { title: '', authors: '', page: '' },
    { title: 'เรื่องที่สอง', authors: '', page: '' },
    { title: 'เรื่องที่สาม', page: '๑๔' },
  ];
  const result = validateClubJournal({ ...NEW_ISSUE, contents }, create('y2-n2'));
  assert.equal(result.ok, true, JSON.stringify(result.fields));
  assert.deepEqual(result.value.contents, [
    { title: 'เรื่องแรก', authors: 'ก ข, ค ง และจ ฉ', page: '1' },
    { title: 'เรื่องที่สอง' },
    { title: 'เรื่องที่สาม', page: '๑๔' },
  ]);
  assert.deepEqual(Object.keys(result.value), ['id', 'volume', 'number', 'year', 'months', 'scene', 'link', 'contents']);
  // A row needs its title; the parts have their limits; at most 30 rows.
  const bad = validateClubJournal({ ...NEW_ISSUE, contents: [
    { title: '', authors: 'ผู้เขียน', page: '3' },
    { title: 'ก'.repeat(301), authors: 'ข'.repeat(301), page: '1'.repeat(21) },
  ] }, create('y2-n2'));
  assert.deepEqual(bad.fields, {
    'contents.0.title': 'กรุณากรอกชื่อเรื่อง',
    'contents.1.title': 'ยาวเกินไป ใส่ได้ไม่เกิน 300 ตัวอักษร',
    'contents.1.authors': 'ยาวเกินไป ใส่ได้ไม่เกิน 300 ตัวอักษร',
    'contents.1.page': 'ยาวเกินไป ใส่ได้ไม่เกิน 20 ตัวอักษร',
  });
  const many = Array.from({ length: 31 }, (_, i) => ({ title: `เรื่อง ${i + 1}` }));
  assert.ok(validateClubJournal({ ...NEW_ISSUE, contents: many }, create('y2-n2')).fields.contents);
  assert.equal(validateClubJournal({ ...NEW_ISSUE, contents: many.slice(0, 30) }, create('y2-n2')).ok, true);
  assert.ok(validateClubJournal({ ...NEW_ISSUE, contents: 'เรื่องแรก' }, create('y2-n2')).fields.contents);
  // A new issue without contents stores none; an update that empties them stores none either.
  assert.equal(Object.hasOwn(validateClubJournal(NEW_ISSUE, create('y2-n2')).value, 'contents'), false);
  const stored = { id: 'y2-n1', volume: 2, number: 1, year: 2570, months: 'มกราคม–มีนาคม', scene: 'ภาพ', link: '', contents: [{ title: 'เรื่อง' }] };
  const emptied = validateClubJournal({ ...stored, contents: [] }, update(stored));
  assert.equal(emptied.ok, true);
  assert.deepEqual(emptied.value.contents ?? [], []);
  assert.deepEqual(validateClubJournal({ ...stored }, update(stored)).value.contents, [{ title: 'เรื่อง' }]);
});

test('an update keeps the volume and number as stored: they make the id and the cover files\' names', () => {
  const stored = { id: 'y2-n1', volume: 2, number: 1, year: 2570, months: 'มกราคม–มีนาคม', scene: 'ภาพ', link: '' };
  const result = validateClubJournal({ ...stored, volume: '9', number: 'x', scene: 'ภาพใหม่' }, update(stored));
  assert.equal(result.ok, true, JSON.stringify(result.fields));
  assert.deepEqual(result.value, { ...stored, scene: 'ภาพใหม่' });
  // An issue written by hand without a link stays without one; with a link, "" empties it.
  const { link, ...noLink } = stored;
  assert.deepEqual(validateClubJournal({ ...noLink, link: '' }, update(noLink)).value, noLink);
  const linked = { ...stored, link: 'https://example.org/y2-n1.pdf' };
  assert.equal(validateClubJournal({ ...linked, link: '' }, update(linked)).value.link, '');
});

test('months: one of the four periods; a stored period written another way stays while it is sent back', () => {
  const stored = { id: 'y1-n1', volume: 1, number: 1, year: 2569, months: 'มกราคม-มีนาคม', scene: 'ภาพ', link: '' };
  assert.equal(validateClubJournal({ ...stored }, update(stored)).value.months, 'มกราคม-มีนาคม');
  assert.equal(validateClubJournal({ ...stored, months: CLUB_JOURNAL_MONTHS[0] }, update(stored)).value.months, 'มกราคม–มีนาคม');
  assert.equal(validateClubJournal({ ...stored, months: 'มกราคม–เมษายน' }, update(stored)).fields.months, 'กรุณาเลือกช่วงเดือนที่พิมพ์บนปก');
  assert.equal(validateClubJournal({ ...NEW_ISSUE, months: 'มกราคม-มีนาคม' }, create('y2-n2')).fields.months, 'กรุณาเลือกช่วงเดือนที่พิมพ์บนปก');
});

test('link: https or a file of the site; a link kept exactly as stored is not checked again', () => {
  const linkOf = (link, options = create('y2-n2'), base = NEW_ISSUE) => {
    const result = validateClubJournal({ ...base, link }, options);
    return result.ok ? result.value.link : result.fields.link;
  };
  assert.equal(linkOf(' https://example.org/วารสาร/y2-n2.pdf '), 'https://example.org/วารสาร/y2-n2.pdf');
  assert.equal(linkOf('assets/journals/y2-n2.pdf'), 'assets/journals/y2-n2.pdf');
  assert.equal(linkOf('http://example.org/a.pdf'), RULE_MESSAGES.url);
  assert.equal(linkOf('academic.html'), RULE_MESSAGES.assetPath);
  // A secret-looking link is refused, unless it is the stored one (it is published already).
  const token = ['to', 'ken'].join('');
  const secretLink = `https://example.org/a.pdf?${token}=abcdef123456`;
  assert.match(linkOf(secretLink), /รหัสลับ/);
  const stored = { id: 'y1-n1', volume: 1, number: 1, year: 2569, months: CLUB_JOURNAL_MONTHS[0], scene: 'ภาพ', link: 'http://old.example/a.pdf' };
  assert.equal(linkOf('http://old.example/a.pdf', update(stored), stored), 'http://old.example/a.pdf');
  assert.equal(linkOf(secretLink, update({ ...stored, link: secretLink }), stored), secretLink);
});

test('every issue as it was on 7 Dec 2026 saves unchanged through the admin', () => {
  const { items } = parseContentFile(FIXTURE, GLOBAL);
  assert.deepEqual(items.map((i) => i.id), ['y2-n1', 'y1-n4', 'y1-n3', 'y1-n2', 'y1-n1']);
  assert.deepEqual(saveProblems(GLOBAL, items), []);
});

// ---------------------------------------------------------------- the API

const TEAM = 'kammathan-club-journal-test.cloudflareaccess.com';
const AUD = 'club-journal-test-audience-tag';
const ORIGIN = 'https://admin.kammathanclub.com';
const SITE = 'https://kammathanclub.com';
const EDITOR = 'editor@example.com';
const access = createDevAccess({ teamDomain: TEAM, audience: AUD });

/** The fixture with the covers of y2-n1 and y1-n4 (the others have none here), and a PDF. */
async function harness() {
  const files = { [FILE]: FIXTURE, 'assets/journals/y1-n4.pdf': new Uint8Array(100).fill(1) };
  for (const id of ['y2-n1', 'y1-n4']) {
    files[cover(id, 906)] = jpeg(906, 1280, 5000, 7);
    files[cover(id, 453)] = jpeg(453, 640, 2500, 7);
  }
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
  const view = async (id) => (await call('GET', '/api/club-journal')).data.items.find((x) => x.id === id);
  /** The commits made since the harness started, oldest first. */
  const commits = async () => {
    const all = await gh.commits();
    return all.slice(0, all.length - initialCommits).reverse();
  };
  const bytesAt = async (path) => {
    const bytes = await gh.readBytes(path);
    return bytes ? new Uint8Array(bytes) : null;
  };
  return { call, items, view, commits, bytesAt, gh, audit };
}

test('API: the list has every issue with the small cover\'s address on the site', async () => {
  const h = await harness();
  const res = await h.call('GET', '/api/club-journal');
  assert.equal(res.status, 200);
  const stored = await h.items();
  assert.deepEqual(res.data.items.map((x) => x.id), stored.map((x) => x.id));
  for (const [i, item] of res.data.items.entries()) {
    const { hash, coverUrl, ...rest } = item;
    assert.deepEqual(rest, stored[i]);
    assert.equal(hash, await entryHash(stored[i]));
    assert.equal(coverUrl, `${SITE}/assets/images/journals/${item.id}-453.jpg`);
  }
});

test('API: a new issue is saved with both covers in one commit, first in the file', async () => {
  const h = await harness();
  const { body, bytes } = covers(3);
  const res = await h.call('PUT', '/api/club-journal/y2-n2', { baseHash: null, item: { id: 'y2-n2', ...NEW_ISSUE }, cover: body });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.created, true);
  const stored = (await h.items())[0];
  assert.deepEqual(stored, { id: 'y2-n2', volume: 2, number: 2, year: 2570, months: 'เมษายน–มิถุนายน', scene: 'ภาพปก ทดสอบ', link: '' });
  assert.equal(res.data.item.hash, await entryHash(stored));
  assert.equal(res.data.item.coverUrl, `${SITE}/assets/images/journals/y2-n2-453.jpg`);
  assert.deepEqual(await h.bytesAt(cover('y2-n2', 906)), bytes[906]);
  assert.deepEqual(await h.bytesAt(cover('y2-n2', 453)), bytes[453]);
  const commits = await h.commits();
  assert.equal(commits.length, 1);
  const [{ message, added, modified, deleted }] = commits;
  assert.equal(message, '[content-admin] เพิ่มวารสารของชมรม: y2-n2');
  assert.deepEqual({ added: added.sort(), modified, deleted }, {
    added: [cover('y2-n2', 453), cover('y2-n2', 906)], modified: [FILE], deleted: [],
  });
  const [entry] = await h.audit.recent(1);
  assert.deepEqual([entry.kind, entry.id, entry.action], ['club-journal', 'y2-n2', 'create']);
  // The other issues and their covers are untouched.
  assert.deepEqual((await h.items()).slice(1), parseContentFile(FIXTURE, GLOBAL).items);
});

test('API: a new issue needs both covers, each a JPEG of its exact size and at most 300 KB', async () => {
  const h = await harness();
  const put = (cover) => h.call('PUT', '/api/club-journal/y2-n2', { baseHash: null, item: NEW_ISSUE, ...(cover === undefined ? {} : { cover }) });
  const coverError = async (cover) => {
    const res = await put(cover);
    assert.equal(res.status, 400, JSON.stringify(res.data));
    assert.equal(res.data.error, 'invalid');
    return res.data.fields.cover;
  };
  assert.equal(await coverError(undefined), 'กรุณาเลือกภาพปก');
  assert.equal(await coverError(null), 'กรุณาเลือกภาพปก');
  assert.equal(await coverError('x'), 'ข้อมูลภาพปกไม่ถูกต้อง กรุณาเลือกภาพปกใหม่');
  const { body } = covers();
  assert.equal(await coverError({ image906: body.image906 }), 'ภาพปกขนาด 453 × 640 พิกเซล: กรุณาเลือกรูปภาพ');
  assert.equal(await coverError({ ...body, image906: body.image453 }), 'ภาพปกขนาด 906 × 1280 พิกเซล: ขนาดภาพไม่ตรง กรุณาเลือกภาพปกใหม่');
  assert.equal(await coverError({ ...body, image453: b64(jpeg(454, 640)) }), 'ภาพปกขนาด 453 × 640 พิกเซล: ขนาดภาพไม่ตรง กรุณาเลือกภาพปกใหม่');
  const png = new Uint8Array(4000).fill(1);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(await coverError({ ...body, image453: b64(png) }), 'ภาพปกขนาด 453 × 640 พิกเซล: รองรับเฉพาะรูปภาพแบบ JPEG');
  assert.equal(await coverError({ ...body, image906: b64(jpeg(906, 1280, COVER_MAX_BYTES + 1)) }),
    'ภาพปกขนาด 906 × 1280 พิกเซล: รูปภาพต้องมีขนาดไม่เกิน 300 KB');
  assert.equal(await coverError({ ...body, image906: `${body.image906} ` }), 'ภาพปกขนาด 906 × 1280 พิกเซล: ไฟล์รูปภาพไม่ถูกต้อง กรุณาเลือกรูปใหม่');
  // Exactly 300 KB is accepted.
  const largest = covers(5, { large: COVER_MAX_BYTES, small: COVER_MAX_BYTES });
  assert.equal((await put(largest.body)).status, 200);
  assert.equal((await h.commits()).length, 1, 'nothing was committed before');
});

test('API: an update without covers changes only the file; with covers, the covers too, in one commit', async () => {
  const h = await harness();
  const before = { 906: await h.bytesAt(cover('y2-n1', 906)), 453: await h.bytesAt(cover('y2-n1', 453)) };
  const view = await h.view('y2-n1');
  const { hash, coverUrl, ...item } = view;
  const res = await h.call('PUT', '/api/club-journal/y2-n1', { baseHash: hash, item: { ...item, volume: 7, number: 3, scene: 'ภาพปกใหม่' } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual((await h.items())[0], { ...item, scene: 'ภาพปกใหม่' }, 'the volume and number stay as stored');
  let [last] = (await h.commits()).slice(-1);
  assert.equal(last.message, '[content-admin] แก้ไขวารสารของชมรม: y2-n1');
  assert.deepEqual([last.added, last.modified, last.deleted], [[], [FILE], []]);
  assert.deepEqual(await h.bytesAt(cover('y2-n1', 906)), before[906]);

  // Only a new cover: the file is written the same, and the covers change.
  const { body, bytes } = covers(11);
  const again = await h.call('PUT', '/api/club-journal/y2-n1', { baseHash: res.data.item.hash, item: { ...item, scene: 'ภาพปกใหม่' }, cover: body });
  assert.equal(again.status, 200, JSON.stringify(again.data));
  assert.match(again.data.commitUrl, /^https:\/\/github\.com\/TamApisak\/buddhist-dhamma\/commit\/[0-9a-f]{40}$/);
  [last] = (await h.commits()).slice(-1);
  assert.deepEqual([last.added, last.modified.sort(), last.deleted], [[], [cover('y2-n1', 453), cover('y2-n1', 906)], []]);
  assert.deepEqual(await h.bytesAt(cover('y2-n1', 906)), bytes[906]);
  assert.deepEqual(await h.bytesAt(cover('y2-n1', 453)), bytes[453]);
  const history = (await h.call('GET', '/api/history')).data.items;
  assert.deepEqual(history.map((e) => `${e.kind}:${e.action}:${e.id}`), ['club-journal:update:y2-n1', 'club-journal:update:y2-n1']);
  // An issue without cover files gets them.
  const old = await h.view('y1-n2');
  const { hash: oldHash, coverUrl: _, ...oldItem } = old;
  const added = await h.call('PUT', '/api/club-journal/y1-n2', { baseHash: oldHash, item: oldItem, cover: covers(12).body });
  assert.equal(added.status, 200, JSON.stringify(added.data));
  [last] = (await h.commits()).slice(-1);
  assert.deepEqual(last.added.sort(), [cover('y1-n2', 453), cover('y1-n2', 906)]);
});

test('API: a save sent again commits nothing; another one in its place gets 409', async () => {
  const h = await harness();
  const { body } = covers(4);
  const save = { baseHash: null, item: NEW_ISSUE, cover: body };
  assert.equal((await h.call('PUT', '/api/club-journal/y2-n2', save)).status, 200);
  // The same create again (its answer was lost): stored already, so 200 and no commit.
  const repeat = await h.call('PUT', '/api/club-journal/y2-n2', save);
  assert.equal(repeat.status, 200, JSON.stringify(repeat.data));
  assert.deepEqual([repeat.data.commitUrl, repeat.data.created], [null, false]);
  assert.equal((await h.commits()).length, 1);
  // The same issue with other covers is someone else's: 409 exists, and nothing changes.
  const other = await h.call('PUT', '/api/club-journal/y2-n2', { ...save, cover: covers(5).body });
  assert.deepEqual([other.status, other.data.error], [409, 'exists']);
  // An update sent again with a hash that is not current any more: unchanged when its covers are
  // the stored ones, else 409 conflict.
  const { hash, coverUrl, ...item } = await h.view('y2-n2');
  const change = { baseHash: hash, item: { ...item, scene: 'ภาพปก ทดสอบ แก้ไข' }, cover: covers(6).body };
  assert.equal((await h.call('PUT', '/api/club-journal/y2-n2', change)).status, 200);
  const resent = await h.call('PUT', '/api/club-journal/y2-n2', change);
  assert.deepEqual([resent.status, resent.data.commitUrl], [200, null]);
  const stale = await h.call('PUT', '/api/club-journal/y2-n2', { ...change, cover: covers(7).body });
  assert.deepEqual([stale.status, stale.data.error], [409, 'conflict']);
  // Sent with no covers, an unchanged entry is unchanged too.
  const plain = await h.call('PUT', '/api/club-journal/y2-n2', { baseHash: (await h.view('y2-n2')).hash, item: { ...item, scene: 'ภาพปก ทดสอบ แก้ไข' } });
  assert.deepEqual([plain.status, plain.data.commitUrl], [200, null]);
  assert.equal((await h.commits()).length, 2);
});

test('API: a link to a file of the site must name a file that is there', async () => {
  const h = await harness();
  const missing = await h.call('PUT', '/api/club-journal/y2-n2', {
    baseHash: null, item: { ...NEW_ISSUE, link: 'assets/journals/y2-n2.pdf' }, cover: covers().body,
  });
  assert.deepEqual([missing.status, missing.data.fields], [400, { link: 'ไม่พบไฟล์นี้ในเว็บไซต์ กรุณาตรวจที่อยู่ไฟล์ หรือแจ้งผู้ดูแลระบบให้นำไฟล์ขึ้นเว็บไซต์ก่อน' }]);
  const there = await h.call('PUT', '/api/club-journal/y2-n2', {
    baseHash: null, item: { ...NEW_ISSUE, link: 'assets/journals/y1-n4.pdf' }, cover: covers().body,
  });
  assert.equal(there.status, 200, JSON.stringify(there.data));
  assert.equal((await h.items())[0].link, 'assets/journals/y1-n4.pdf');
  // An https link is not looked up.
  const { hash, coverUrl, ...item } = await h.view('y1-n4');
  const https = await h.call('PUT', '/api/club-journal/y1-n4', { baseHash: hash, item: { ...item, link: 'https://example.org/y1-n4.pdf' } });
  assert.equal(https.status, 200, JSON.stringify(https.data));
});

test('API: deleting an issue deletes its covers in the same commit', async () => {
  const h = await harness();
  const view = await h.view('y2-n1');
  const res = await h.call('DELETE', '/api/club-journal/y2-n1', { baseHash: view.hash });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual((await h.items()).map((x) => x.id), ['y1-n4', 'y1-n3', 'y1-n2', 'y1-n1']);
  let [last] = await h.commits();
  assert.equal(last.message, '[content-admin] ลบวารสารของชมรม: y2-n1');
  assert.deepEqual([last.added, last.modified, last.deleted.sort()], [[], [FILE], [cover('y2-n1', 453), cover('y2-n1', 906)]]);
  assert.equal(await h.bytesAt(cover('y1-n4', 906)) !== null, true, 'other covers stay');
  // An issue without cover files is deleted all the same.
  const bare = await h.view('y1-n1');
  assert.equal((await h.call('DELETE', '/api/club-journal/y1-n1', { baseHash: bare.hash })).status, 200);
  [, last] = await h.commits();
  assert.deepEqual([last.modified, last.deleted], [[FILE], []]);
});

test('API: a club journal save may be as large as a photo; other saves keep their limit', async () => {
  const h = await harness();
  const overWrite = WRITE_BODY_LIMIT + 50000;
  const padded = (extra) => JSON.stringify({ baseHash: null, item: { ...NEW_ISSUE, pad: 'x'.repeat(extra) }, cover: covers().body });
  const base = padded(0).length;
  const big = await h.call('PUT', '/api/club-journal/y2-n2', undefined, { raw: padded(overWrite - base) });
  assert.equal(big.status, 200, JSON.stringify(big.data));
  const tooBig = await h.call('PUT', '/api/club-journal/y2-n3', undefined, { raw: padded(PHOTO_BODY_LIMIT + 1 - base) });
  assert.deepEqual([tooBig.status, tooBig.data.error], [413, 'too_large']);
  const other = await h.call('PUT', '/api/teachings/dhp-1', undefined, { raw: JSON.stringify({ baseHash: null, item: { pad: 'x'.repeat(overWrite) } }) });
  assert.deepEqual([other.status, other.data.error], [413, 'too_large']);
});

test('the largest valid club journal save fits PHOTO_BODY_LIMIT with room to spare', () => {
  // Both covers at 300 KB, every field at its maximum in Thai (3 bytes a character), a link of
  // 2,000 characters of Thai and a table of contents of 30 rows, each part at its maximum: the
  // largest body the editor UI can send for a valid save.
  const th = (n) => 'ก'.repeat(n);
  const head = 'https://ตัวอย่าง.ไทย/';
  const contents = Array.from({ length: 30 }, () => ({ title: th(300), authors: th(300), page: th(20) }));
  const input = { volume: '999', number: '4', year: '2700', months: CLUB_JOURNAL_MONTHS[3], scene: th(300), link: head + th(URL_MAX - head.length), contents };
  assert.equal(validateClubJournal(structuredClone(input), create('y999-n4')).ok, true);
  const body = { baseHash: 'f'.repeat(32), item: { id: 'y999-n4', ...input }, cover: covers(1, { large: COVER_MAX_BYTES, small: COVER_MAX_BYTES }).body };
  const size = Buffer.byteLength(JSON.stringify(body));
  assert.ok(size < PHOTO_BODY_LIMIT * 0.9, `${size} bytes`);
  // The figure in the comment above PHOTO_BODY_LIMIT (src/app.js) and in DESIGN.md §5.
  assert.equal(Math.round(size / 1000), 883, `${size} bytes`);
});

test('a cover\'s git blob id is what the folder listing gives, so a cover sent again is seen as stored', async () => {
  const h = await harness();
  const stored = await h.bytesAt(cover('y2-n1', 906));
  const listing = JSON.parse(await (await h.gh.fetch(new Request(
    'https://api.github.com/repos/TamApisak/buddhist-dhamma/contents/assets/images/journals?ref=main',
    { headers: { authorization: 'Bearer test-token-for-the-fake', 'user-agent': 't', 'x-github-api-version': '2022-11-28', accept: 'application/vnd.github+json' } },
  ))).text());
  assert.equal(listing.find((e) => e.name === 'y2-n1-906.jpg').sha, gitBlobSha(stored));
});
