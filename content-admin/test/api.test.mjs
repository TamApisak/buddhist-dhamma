// End-to-end tests for src/app.js through createApp, with the fakes:
// dev/dev-access.mjs (Cloudflare Access), dev/fake-github.mjs (GitHub) and dev/fake-audit.mjs.
// They cover every route and error code, CSRF, the body limits, the rate limit, conflicts,
// photos, the audit log, and what reaches the public repository (no personal data).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, PHOTO_BODY_LIMIT, WRITE_BODY_LIMIT } from '../src/app.js';
import { entryHash, parseContentFile, serializeContentFile } from '../src/codec.js';
import { createRepoClient } from '../src/github.js';
import { ERRORS, ERROR_PAGE_STYLE } from '../src/http.js';
import { createHash } from 'node:crypto';
import { createDevAccess } from '../dev/dev-access.mjs';
import { createFakeAudit } from '../dev/fake-audit.mjs';
import { createFakeGitHub } from '../dev/fake-github.mjs';
import { cleanLine } from '../public/rules.js';

// ---------------------------------------------------------------- fixtures

const OWNER = 'TamApisak';
const REPO = 'buddhist-dhamma';
const BRANCH = 'main';
const TEAM = 'kammathan-api-test.cloudflareaccess.com';
const AUD = 'api-test-audience-tag';
const ORIGIN = 'https://admin.kammathanclub.com';
const SITE = 'https://kammathanclub.com';
const EDITOR = 'editor@example.com';
const SECOND = 'second@example.com';
const T0 = Date.UTC(2026, 10, 30, 6, 30, 15);
const T0_STAMP = '20261130063015';
const HOUR = 60 * 60 * 1000;
const COMMIT_URL = new RegExp(`^https://github\\.com/${OWNER}/${REPO}/commit/[0-9a-f]{40}$`);
const PHOTO_PATH = /^assets\/images\/teachers\/[a-z0-9-]+-\d{14}-[0-9a-f]{6}\.jpg$/;
/** The photo path for `id` at T0 (or `stamp`), with any random 6-hex suffix. */
const photoAt = (id, stamp = T0_STAMP) => new RegExp(`^assets/images/teachers/${id}-${stamp}-[0-9a-f]{6}\\.jpg$`);
const SAO_PHOTO = 'assets/images/teachers/luangpu-sao-20261101000000.jpg';
const LOGO = 'assets/images/logo.png';
const PATHS = { teachers: 'content/teachers.js', academic: 'content/academic.js' };
const GLOBALS = { teachers: 'TEACHERS', academic: 'ACADEMIC' };
const TEACHERS_HEADER = '/* =====\n   ครูบาอาจารย์ (ไฟล์ทดสอบ)\n   ===== */';
const ACADEMIC_HEADER = '/* =====\n   บทความวิชาการ (ไฟล์ทดสอบ)\n   ===== */';

/** The error table of DESIGN.md §6. */
const EXPECTED_ERRORS = {
  not_configured: [503, 'ระบบยังตั้งค่าไม่ครบ กรุณาแจ้งผู้ดูแลระบบ'],
  unauthenticated: [401, 'กรุณาเข้าสู่ระบบใหม่'],
  not_editor: [403, 'บัญชีอีเมลนี้ยังไม่มีสิทธิ์แก้ไขเนื้อหา'],
  csrf: [403, 'คำขอไม่ถูกต้อง กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง'],
  too_large: [413, 'ข้อมูลใหญ่เกินกำหนด'],
  rate_limited: [429, 'บันทึกครบ 60 ครั้งในหนึ่งชั่วโมงแล้ว กรุณารอไม่เกิน 1 ชั่วโมงแล้วลองใหม่'],
  invalid: [400, 'ข้อมูลบางช่องไม่ถูกต้อง'],
  exists: [409, 'มีรายการรหัสนี้อยู่แล้ว'],
  gone: [409, 'รายการนี้ถูกลบไปแล้ว'],
  conflict: [409, 'มีผู้แก้ไขรายการนี้ก่อนคุณ กรุณาโหลดข้อมูลล่าสุด'],
  format: [409, 'ไฟล์เนื้อหาถูกแก้ด้วยมือในรูปแบบที่ระบบอ่านไม่ได้ กรุณาแจ้งผู้ดูแลระบบ'],
  linked: [409, 'หน้าอื่นของเว็บไซต์มีลิงก์มาที่รายการนี้ จึงลบจากระบบนี้ไม่ได้ ถ้าต้องการลบ กรุณาแจ้งผู้ดูแลระบบ'],
  github_auth: [502, 'ระบบบันทึกไม่ได้ เพราะสิทธิ์เข้าถึง GitHub ไม่ถูกต้องหรือหมดอายุ กรุณาแจ้งผู้ดูแลระบบ'],
  github_unavailable: [502, 'GitHub ไม่ตอบสนอง กรุณาลองใหม่อีกครั้ง'],
  busy: [503, 'มีการบันทึกพร้อมกันหลายรายการ ยังไม่ได้บันทึก กรุณากดบันทึกอีกครั้ง'],
  not_found: [404, 'ไม่พบสิ่งที่ขอ'],
  internal: [500, 'เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง'],
};

const UI_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob: https://kammathanclub.com; " +
  "connect-src 'self'; font-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const TEACHER_ORDER = ['id', 'name', 'fullName', 'role', 'born', 'bornPlace', 'ordained', 'died', 'age', 'temple',
  'featured', 'status', 'image', 'summary', 'bio', 'teaching', 'works', 'disciples', 'sources'];

const TEACHERS = [
  {
    id: 'luangpu-mun',
    name: 'หลวงปู่มั่น ภูริทตฺโต',
    fullName: 'พระอาจารย์มั่น ภูริทัตตเถระ',
    role: 'พระบูรพาจารย์ใหญ่',
    born: '20 มกราคม พ.ศ. 2413',
    temple: 'วัดป่าบ้านหนองผือ',
    featured: true,
    status: 'compiled',
    image: null,
    summary: 'พระอาจารย์ใหญ่ฝ่ายวิปัสสนากรรมฐาน',
    bio: '\n      <p>ย่อหน้าแรก มี<em>คำเน้น</em>อยู่</p>\n      <p>ย่อหน้าที่สอง</p>\n    ',
    teaching: '<p>แนวทางคำสอน</p>',
    works: ['มุตโตทัย'],
    disciples: ['หลวงตามหาบัว ญาณสมฺปนฺโน'],
    sources: [{ title: 'แหล่งอ้างอิงตัวอย่าง', url: 'https://example.org/mun' }],
  },
  {
    id: 'luangpu-sao',
    name: 'หลวงปู่เสาร์ กนฺตสีโล',
    temple: 'วัดดอนธาตุ',
    featured: true,
    status: 'compiled',
    image: SAO_PHOTO,
    summary: 'พระอาจารย์ใหญ่ผู้ริเริ่มกองทัพธรรม',
    bio: '<p>ประวัติโดยย่อ</p>',
    sources: [{ title: 'แหล่งอ้างอิง', url: 'https://example.org/sao' }],
  },
  {
    id: 'luangpu-waen',
    name: 'หลวงปู่แหวน สุจิณฺโณ',
    temple: 'วัดดอยแม่ปั๋ง',
    featured: false,
    status: 'pending',
    image: null,
    sample: true,
  },
];

const ACADEMIC = [
  {
    id: 'jmcr-9-3-836',
    type: 'บทความวิชาการ',
    title: 'แนวทางการบูรณาการกิจกรรมชมรม',
    titleEn: 'Guidelines for Integrating Club Activities',
    authors: [{ name: 'อภิภัสร์ ปาสานะเก', affiliation: 'มหาวิทยาลัยศรีปทุม' }],
    journal: 'วารสารวิชาการทดสอบ',
    volume: 9,
    issue: 3,
    issueMonths: 'พฤษภาคม–มิถุนายน',
    pages: '836-850',
    published: '2024-06-30',
    issn: '2730-2601',
    keywords: ['กรรมฐาน'],
    summary: 'สรุปสาระสำคัญด้วยถ้อยคำของชมรม',
    url: 'https://example.org/article/view/1',
    pdf: 'https://example.org/article/view/1/2',
    rights: 'ลิขสิทธิ์ของวารสาร',
  },
  {
    id: 'older-article',
    type: 'บทความวิชาการ',
    title: 'บทความเก่า',
    authors: [{ name: 'ผู้เขียนคนหนึ่ง' }],
    journal: 'วารสารเก่า',
    published: '2019-01-15',
  },
];

/** Names and emails that must never reach a commit message. */
const PERSONAL = [
  EDITOR, SECOND, '@',
  ...TEACHERS.map((t) => t.name),
  'หลวงปู่เทสก์', 'อภิภัสร์', 'ผู้เขียนคนหนึ่ง', 'ผู้แต่งใหม่',
];

function bytesOf(magic, size, seed = 1) {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * seed + 13) & 0xff;
  bytes.set(magic.slice(0, size));
  return bytes;
}
/**
 * A well-formed JPEG of `size` bytes, as far as the server reads one: SOI, a JFIF APP0 segment,
 * a frame header (SOF0) of width × height, a scan header, filler as the image data, and EOI.
 */
function jpeg(size = 3000, seed = 1, { width = 600, height = 750 } = {}) {
  const head = [
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff,
    0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00,
  ];
  const bytes = bytesOf(head, size, seed);
  bytes[size - 2] = 0xff;
  bytes[size - 1] = 0xd9;
  return bytes;
}
const png = (size = 3000, seed = 1) => bytesOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], size, seed);
const webp = (size = 3000, seed = 1) => bytesOf([0x52, 0x49, 0x46, 0x46, 1, 2, 0, 0, 0x57, 0x45, 0x42, 0x50], size, seed);
const b64 = (bytes) => Buffer.from(bytes).toString('base64');

/** A request body stream of `size` bytes in 64 KB chunks, with no Content-Length. */
function streamOf(size) {
  let sent = 0;
  return new ReadableStream({
    pull(controller) {
      if (sent >= size) return controller.close();
      const n = Math.min(65536, size - sent);
      controller.enqueue(new Uint8Array(n).fill(0x20));
      sent += n;
    },
  });
}

/** JSON text of `value` plus a `pad` field, exactly `bytes` long. */
function paddedJson(value, bytes) {
  const empty = JSON.stringify({ ...value, pad: '' });
  const text = JSON.stringify({ ...value, pad: 'x'.repeat(bytes - Buffer.byteLength(empty)) });
  assert.equal(Buffer.byteLength(text), bytes);
  return text;
}

// One Access instance for the whole file; its keys are generated once.
const access = createDevAccess({ teamDomain: TEAM, audience: AUD });

// ---------------------------------------------------------------- harness

/**
 * A fresh app over a fresh fake GitHub. Options:
 * env (overrides), teachers, academic, files (extra or replacing files), omitFiles,
 * audit, repo, verifier (injected), start (clock).
 */
async function harness({ env = {}, teachers = TEACHERS, academic = ACADEMIC, files = {}, omitFiles = [], audit, repo, verifier, start = T0 } = {}) {
  let nowMs = start;
  const now = () => nowMs;
  const seed = {
    [PATHS.teachers]: serializeContentFile(TEACHERS_HEADER, 'TEACHERS', structuredClone(teachers)),
    [PATHS.academic]: serializeContentFile(ACADEMIC_HEADER, 'ACADEMIC', structuredClone(academic)),
    [SAO_PHOTO]: jpeg(2048, 3),
    [LOGO]: png(512),
    ...files,
  };
  for (const path of omitFiles) delete seed[path];
  const gh = await createFakeGitHub({ owner: OWNER, repo: REPO, branch: BRANCH, files: seed });
  const assets = {
    requests: [],
    async fetch(request) {
      this.requests.push(new URL(request.url).pathname);
      return new Response('<!doctype html><title>content admin</title>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=3600', etag: '"asset-etag"' },
      });
    },
  };
  const auditLog = audit || createFakeAudit({ now });
  const fetchImpl = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith(`https://${TEAM}/`)) return access.jwksFetch(input, init);
    return gh.fetch(input, init);
  };
  const fullEnv = {
    GITHUB_OWNER: OWNER,
    GITHUB_REPO: REPO,
    GITHUB_BRANCH: BRANCH,
    SITE_URL: SITE,
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUD: AUD,
    REPO_TOKEN: 'test-token-for-the-fake',
    EDITOR_EMAILS: `${EDITOR}, ${SECOND}`,
    ASSETS: assets,
    ...env,
  };
  const app = createApp({ env: fullEnv, fetchImpl, now, audit: auditLog, repo, verifier });
  const initialCommits = (await gh.commits()).length;
  return {
    app,
    gh,
    audit: auditLog,
    assets,
    env: fullEnv,
    fetchImpl,
    now,
    advance: (ms) => {
      nowMs += ms;
    },
    initialCommits,
  };
}

const WRITES = new Set(['POST', 'PUT', 'DELETE']);

/**
 * Sends one request. Options: body (JSON), rawBody, email (signs a token; null for none),
 * token (raw header value), headers (set), omit (header names to drop), base (origin).
 * Writes get the CSRF headers of the editor UI unless they are overridden or omitted.
 */
async function send(h, method, path, { body, rawBody, email = EDITOR, token, headers = {}, omit = [], base = ORIGIN, ctx } = {}) {
  const hdrs = new Headers();
  if (token !== undefined) {
    if (token) hdrs.set('cf-access-jwt-assertion', token);
  } else if (email) {
    hdrs.set('cf-access-jwt-assertion', await access.sign({ email }, { nowMs: h.now() }));
  }
  if (WRITES.has(method)) {
    hdrs.set('x-content-admin', '1');
    hdrs.set('content-type', 'application/json');
    hdrs.set('origin', new URL(base).origin);
    hdrs.set('sec-fetch-site', 'same-origin');
  }
  for (const [name, value] of Object.entries(headers)) hdrs.set(name, value);
  for (const name of omit) hdrs.delete(name);
  const init = { method, headers: hdrs };
  if (rawBody !== undefined) {
    init.body = rawBody;
    if (rawBody instanceof ReadableStream) init.duplex = 'half';
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
  }
  return readResult(await h.app.fetch(new Request(base + path, init), ctx));
}

/** { status, headers, data (parsed JSON or text), text } of a response. */
async function readResult(response) {
  const text = await response.text();
  const isJson = (response.headers.get('content-type') || '').startsWith('application/json');
  return { status: response.status, headers: response.headers, data: isJson ? JSON.parse(text) : text, text };
}

const get = (h, path, options) => send(h, 'GET', path, options);
const put = (h, path, body, options) => send(h, 'PUT', path, { ...options, body });
const post = (h, path, body, options) => send(h, 'POST', path, { ...options, body });
const del = (h, path, body, options) => send(h, 'DELETE', path, { ...options, body });

async function list(h, kind) {
  const res = await get(h, `/api/${kind}`);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data.items;
}

async function find(h, kind, id) {
  return (await list(h, kind)).find((entry) => entry.id === id);
}

/** The entries in the content file at the branch head. */
async function fileItems(h, kind) {
  return parseContentFile(await h.gh.readText(PATHS[kind]), GLOBALS[kind]).items;
}

async function exists(h, path) {
  return (await h.gh.readBytes(path)) != null;
}

/** The commits made since the harness started, oldest first (gh.commits() is newest first). */
async function newCommits(h) {
  const all = await h.gh.commits();
  return all.slice(0, all.length - h.initialCommits).reverse();
}

const messageOf = (commit) => (typeof commit === 'string' ? commit : commit.message);

async function lastCommit(h) {
  const commits = await newCommits(h);
  return commits[commits.length - 1];
}

async function lastMessage(h) {
  return messageOf(await lastCommit(h));
}

/** The files the newest commit added, modified and deleted. */
async function lastChanges(h) {
  const { added, modified, deleted } = await lastCommit(h);
  return { added, modified, deleted };
}

function assertError(res, code) {
  const [status, message] = EXPECTED_ERRORS[code];
  assert.equal(res.status, status, `expected ${code}, got ${res.status} ${typeof res.data === 'string' ? res.data.slice(0, 200) : JSON.stringify(res.data)}`);
  assert.equal(res.data.error, code);
  assert.equal(res.data.message, message);
  if (code === 'invalid') assert.equal(typeof res.data.fields, 'object');
  else assert.equal('fields' in res.data, false);
  assertApiHeaders(res.headers);
}

function assertApiHeaders(headers) {
  assert.equal(headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(headers.get('cache-control'), 'no-store');
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
  assert.equal(headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'");
  assert.equal(headers.get('x-robots-tag'), 'noindex, nofollow');
}

function assertUiHeaders(headers, { https = true } = {}) {
  assert.equal(headers.get('content-security-policy'), UI_CSP);
  assert.equal(headers.get('x-frame-options'), 'DENY');
  assert.equal(headers.get('referrer-policy'), 'no-referrer');
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
  assert.equal(headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=(), payment=()');
  assert.equal(headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(headers.get('cache-control'), 'no-store');
  assert.equal(headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(headers.get('strict-transport-security'), https ? 'max-age=31536000' : null);
}

/** The CSP of the Thai error page: no script, and only its own style block, allowed by hash. */
const ERROR_PAGE_CSP = "default-src 'none'; style-src 'sha256-" + createHash('sha256').update(ERROR_PAGE_STYLE).digest('base64') +
  "'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** The Thai HTML error page of a UI path: the UI headers, its own CSP, and the styled layout. */
function assertErrorPage(res, { https = true } = {}) {
  assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(res.headers.get('content-security-policy'), ERROR_PAGE_CSP);
  assert.ok(res.text.includes(`<style>${ERROR_PAGE_STYLE}</style>`), 'the style block is exactly the hashed text');
  assert.ok(!/<script|style=|unsafe-inline/i.test(res.text + res.headers.get('content-security-policy')));
  assert.ok(res.text.includes('<html lang="th">') && res.text.includes('name="viewport"'));
  const { 'content-security-policy': _csp, ...others } = Object.fromEntries(res.headers);
  assert.equal(others['x-frame-options'], 'DENY');
  assert.equal(others['referrer-policy'], 'no-referrer');
  assert.equal(others['x-content-type-options'], 'nosniff');
  assert.equal(others['cache-control'], 'no-store');
  assert.equal(others['x-robots-tag'], 'noindex, nofollow');
  assert.equal(others['strict-transport-security'], https ? 'max-age=31536000' : undefined);
}

/** A TeacherInput as the editor UI builds it from a TeacherView. */
function teacherInput(view, changes = {}) {
  const input = {};
  for (const key of ['name', 'fullName', 'role', 'born', 'bornPlace', 'ordained', 'died', 'age', 'temple', 'summary', 'status', 'bioText', 'teachingText']) {
    input[key] = view[key] ?? '';
  }
  input.works = view.works ?? [];
  input.disciples = view.disciples ?? [];
  input.sources = view.sources ?? [];
  return { ...input, ...changes };
}

/** An AcademicInput as the editor UI builds it from an AcademicView (numbers as typed text). */
function academicInput(view, changes = {}) {
  const input = {};
  for (const key of ['type', 'title', 'titleEn', 'journal', 'issueMonths', 'pages', 'published', 'issn', 'summary', 'url', 'pdf', 'rights']) {
    input[key] = view[key] ?? '';
  }
  input.volume = view.volume == null ? '' : String(view.volume);
  input.issue = view.issue == null ? '' : String(view.issue);
  input.authors = view.authors ?? [];
  input.keywords = view.keywords ?? [];
  return { ...input, ...changes };
}

/** Runs `fn` with console.error/warn/log captured; returns the captured lines. */
async function captureConsole(fn) {
  const lines = [];
  const saved = { error: console.error, warn: console.warn, log: console.log };
  for (const name of Object.keys(saved)) console[name] = (...args) => lines.push(args.map(String).join(' '));
  try {
    await fn();
  } finally {
    Object.assign(console, saved);
  }
  return lines;
}

// ---------------------------------------------------------------- configuration and access

test('the server sends the error codes, statuses and Thai messages of DESIGN.md §6', () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(ERRORS).map(([code, e]) => [code, [e.status, e.message]])),
    EXPECTED_ERRORS,
  );
});

test('503 not_configured when a required setting is empty, on API and UI paths', async () => {
  for (const name of ['ACCESS_TEAM_DOMAIN', 'ACCESS_AUD', 'REPO_TOKEN', 'EDITOR_EMAILS']) {
    for (const value of ['', '   ', undefined]) {
      const h = await harness({ env: { [name]: value } });
      assertError(await get(h, '/api/session'), 'not_configured');
      assertError(await put(h, '/api/teachers/luangpu-mun', {}), 'not_configured');
      assertError(await get(h, '/api/session', { email: null }), 'not_configured');
      const page = await get(h, '/');
      assert.equal(page.status, 503);
      assert.match(page.headers.get('content-type'), /^text\/html; charset=utf-8$/);
      assert.ok(page.text.includes(EXPECTED_ERRORS.not_configured[1]));
      assertErrorPage(page);
      assert.equal(h.assets.requests.length, 0);
    }
  }
  const noEmails = await harness({ env: { EDITOR_EMAILS: ' , ;\n' } });
  assertError(await get(noEmails, '/api/session'), 'not_configured');
});

test('production wiring: env.AUDIT.get(idFromName("main")) is required and used', async () => {
  const h = await harness();
  // Without an injected audit and without the AUDIT binding: not configured.
  const bare = createApp({ env: { ...h.env }, fetchImpl: h.fetchImpl, now: h.now });
  assertError(await readResult(await bare.fetch(new Request(ORIGIN + '/api/session'))), 'not_configured');

  const names = [];
  const audit = createFakeAudit({ now: h.now });
  const AUDIT = {
    idFromName(name) {
      names.push(name);
      return { name };
    },
    get(id) {
      assert.deepEqual(id, { name: 'main' });
      return audit;
    },
  };
  const app = createApp({ env: { ...h.env, AUDIT }, fetchImpl: h.fetchImpl, now: h.now });
  const wired = { ...h, app, audit };
  const mun = await find(wired, 'teachers', 'luangpu-mun');
  const res = await put(wired, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { role: 'บทบาทใหม่' }) });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.ok(names.length >= 2 && names.every((name) => name === 'main'));
  assert.equal((await audit.recent(5))[0].action, 'update');

  // Without GitHub coordinates (and no injected repo): not configured.
  const noRepo = createApp({ env: { ...h.env, AUDIT, GITHUB_OWNER: '' }, fetchImpl: h.fetchImpl, now: h.now });
  assertError(await readResult(await noRepo.fetch(new Request(ORIGIN + '/api/session'))), 'not_configured');
});

test('createApp accepts an injected verifier and repo', async () => {
  const gh = await createFakeGitHub({
    owner: OWNER,
    repo: REPO,
    branch: BRANCH,
    files: { [PATHS.teachers]: serializeContentFile(TEACHERS_HEADER, 'TEACHERS', structuredClone(TEACHERS)) },
  });
  const repo = createRepoClient({ token: 'test-token', owner: OWNER, repo: REPO, branch: BRANCH, fetchImpl: gh.fetch });
  const verifier = {
    async verify(token) {
      if (token !== 'trusted-test-token') throw new Error('rejected');
      return { email: 'Editor@Example.com', sub: 'user-1' };
    },
  };
  const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, REPO_TOKEN: 'x', EDITOR_EMAILS: EDITOR, SITE_URL: SITE };
  const app = createApp({ env, verifier, repo, audit: createFakeAudit() });
  const ok = await app.fetch(new Request(ORIGIN + '/api/teachers', { headers: { 'cf-access-jwt-assertion': 'trusted-test-token' } }));
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).items.length, 3);
  const session = await app.fetch(new Request(ORIGIN + '/api/session', { headers: { 'cf-access-jwt-assertion': 'trusted-test-token' } }));
  assert.deepEqual(await session.json(), { email: EDITOR, siteUrl: SITE });
  let bad;
  await captureConsole(async () => {
    bad = await app.fetch(new Request(ORIGIN + '/api/teachers', { headers: { 'cf-access-jwt-assertion': 'other' } }));
  });
  assert.equal(bad.status, 401);
});

test('401 unauthenticated without a valid token in Cf-Access-Jwt-Assertion', async () => {
  const h = await harness();
  const valid = await access.sign({ email: EDITOR }, { nowMs: h.now() });
  await captureConsole(async () => {
    assertError(await get(h, '/api/session', { email: null }), 'unauthenticated');
    assertError(await get(h, '/api/session', { token: 'not-a-token' }), 'unauthenticated');
    // The CF_Authorization cookie is never read.
    assertError(await get(h, '/api/session', { email: null, headers: { cookie: `CF_Authorization=${valid}` } }), 'unauthenticated');
    assertError(await get(h, '/api/session', { token: await access.sign({ email: EDITOR, aud: ['another-app'] }, { nowMs: h.now() }) }), 'unauthenticated');
    assertError(await get(h, '/api/session', { token: await access.sign({ email: EDITOR }, { nowMs: h.now() - 2 * HOUR }) }), 'unauthenticated');
    assertError(await get(h, '/api/session', { token: await access.sign({ email: undefined }, { nowMs: h.now() }) }), 'unauthenticated');
    const stranger = createDevAccess({ teamDomain: TEAM, audience: AUD });
    assertError(await get(h, '/api/session', { token: await stranger.sign({ email: EDITOR }, { nowMs: h.now() }) }), 'unauthenticated');
    assertError(await put(h, '/api/teachers/luangpu-mun', {}, { email: null }), 'unauthenticated');
    // A UI path gets the Thai page and never reaches the assets.
    const page = await get(h, '/', { email: null });
    assert.equal(page.status, 401);
    assert.ok(page.text.includes(EXPECTED_ERRORS.unauthenticated[1]));
    assertErrorPage(page);
    assert.equal(h.assets.requests.length, 0);
  });
  assert.equal((await get(h, '/api/session', { token: valid })).status, 200);
});

test('403 not_editor for an email outside EDITOR_EMAILS (case-insensitive)', async () => {
  const h = await harness({ env: { EDITOR_EMAILS: ' First@Example.org\neditor@EXAMPLE.com ; second@example.com ' } });
  assertError(await get(h, '/api/session', { email: 'other@example.com' }), 'not_editor');
  assertError(await put(h, '/api/teachers/luangpu-mun', {}, { email: 'other@example.com' }), 'not_editor');
  assertError(await get(h, '/api/session', { email: 'editor@example.com.evil.org' }), 'not_editor');
  const page = await get(h, '/', { email: 'other@example.com' });
  assert.equal(page.status, 403);
  assert.ok(page.text.includes(EXPECTED_ERRORS.not_editor[1]));
  assert.ok(page.text.includes('/cdn-cgi/access/logout'));
  assertErrorPage(page);
  assert.equal(h.assets.requests.length, 0);
  for (const email of ['EDITOR@example.com', 'first@example.org', 'Second@Example.com']) {
    const res = await get(h, '/api/session', { email });
    assert.equal(res.status, 200);
    assert.equal(res.data.email, email.toLowerCase());
  }
});

test('GET /api/session returns the email and the site URL, with the API headers', async () => {
  const h = await harness({ env: { SITE_URL: 'https://kammathanclub.com/' } });
  const res = await get(h, '/api/session', { email: 'Editor@Example.com' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data, { email: EDITOR, siteUrl: SITE });
  assertApiHeaders(res.headers);
});

test('other paths come from ASSETS with the UI headers; HSTS only over https', async () => {
  const h = await harness();
  const res = await get(h, '/');
  assert.equal(res.status, 200);
  assert.deepEqual(h.assets.requests, ['/']);
  assertUiHeaders(res.headers);
  assert.equal(res.headers.get('etag'), '"asset-etag"');
  assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');

  const dev = await get(h, '/app.js', { base: 'http://localhost:8797' });
  assert.equal(dev.status, 200);
  assertUiHeaders(dev.headers, { https: false });

  const withoutAssets = await harness({ env: { ASSETS: undefined } });
  const missing = await get(withoutAssets, '/');
  assert.equal(missing.status, 404);
  assertErrorPage(missing);
});

test('404 not_found for unknown /api paths and methods', async () => {
  const h = await harness();
  for (const [method, path] of [
    ['GET', '/api'],
    ['GET', '/api/'],
    ['GET', '/api/unknown'],
    ['GET', '/api/teachers/luangpu-mun'],
    ['GET', '/api/teachers/luangpu-mun/photo'],
    ['GET', '/api/session/extra'],
    ['GET', '/api/academic/jmcr-9-3-836/photo'],
    ['POST', '/api/teachers'],
    ['PUT', '/api/teachers'],
    ['PUT', '/api/teachers/luangpu-mun/photo'],
    ['POST', '/api/academic/jmcr-9-3-836/photo'],
    ['DELETE', '/api/history'],
    ['PATCH', '/api/teachers/luangpu-mun'],
    ['HEAD', '/api/unknown'],
    ['GET', '/api/teachers/luangpu-mun/photo/extra'],
  ]) {
    const res = await send(h, method, path, WRITES.has(method) ? { body: {} } : {});
    if (method === 'HEAD') {
      assert.equal(res.status, 404);
      continue;
    }
    assertError(res, 'not_found');
  }
  assert.equal(h.assets.requests.length, 0);
  assert.equal((await newCommits(h)).length, 0);
});

// ---------------------------------------------------------------- CSRF and body limits

test('CSRF: writes need X-Content-Admin: 1, JSON, and same-origin Origin and Sec-Fetch-Site', async () => {
  const h = await harness();
  const path = '/api/teachers/luangpu-mun';
  // The body {} passes CSRF and then fails validation, so "passes" is 400 invalid.
  const passes = async (options) => assertError(await put(h, path, {}, options), 'invalid');
  const blocked = async (options) => assertError(await put(h, path, {}, options), 'csrf');

  await passes({});
  await blocked({ omit: ['x-content-admin'] });
  await blocked({ headers: { 'x-content-admin': '0' } });
  await blocked({ headers: { 'x-content-admin': 'true' } });
  await blocked({ omit: ['content-type'] });
  await blocked({ headers: { 'content-type': 'text/plain' } });
  await blocked({ headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  await blocked({ headers: { 'content-type': 'multipart/form-data; boundary=x' } });
  await blocked({ headers: { 'content-type': 'application/json; charset=latin1' } });
  await blocked({ headers: { 'content-type': 'application/jsonp' } });
  await blocked({ headers: { 'content-type': 'application/json; boundary=x' } });
  await passes({ headers: { 'content-type': 'application/json; charset=utf-8' } });
  await passes({ headers: { 'content-type': 'Application/JSON; Charset="UTF-8"' } });
  await blocked({ headers: { origin: 'https://evil.example' } });
  await blocked({ headers: { origin: 'http://admin.kammathanclub.com' } });
  await blocked({ headers: { origin: 'https://kammathanclub.com' } });
  await blocked({ headers: { origin: 'https://admin.kammathanclub.com.evil.example' } });
  await blocked({ headers: { origin: 'null' } });
  await passes({ omit: ['origin'] });
  await blocked({ headers: { 'sec-fetch-site': 'cross-site' } });
  await blocked({ headers: { 'sec-fetch-site': 'same-site' } });
  await blocked({ headers: { 'sec-fetch-site': 'none' } });
  await passes({ omit: ['sec-fetch-site'] });
  await passes({ omit: ['origin', 'sec-fetch-site'] });

  // DELETE and the photo POST are checked the same way.
  assertError(await del(h, path, { baseHash: 'a'.repeat(32) }, { omit: ['x-content-admin'] }), 'csrf');
  assertError(await post(h, `${path}/photo`, {}, { headers: { origin: 'https://evil.example' } }), 'csrf');
  assertError(await del(h, `${path}/photo`, {}, { headers: { 'sec-fetch-site': 'cross-site' } }), 'csrf');
  // CSRF is checked before the body is read.
  assertError(await send(h, 'PUT', path, { rawBody: 'x'.repeat(300000), omit: ['x-content-admin'] }), 'csrf');
  // A write to a UI path is checked too and never reaches the assets.
  const page = await send(h, 'POST', '/', { rawBody: '{}', omit: ['x-content-admin'] });
  assert.equal(page.status, 403);
  assert.ok(page.text.includes(EXPECTED_ERRORS.csrf[1]));
  assert.equal(h.assets.requests.length, 0);
  // Reads need none of it.
  assert.equal((await get(h, '/api/teachers', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 200);
  assert.equal((await newCommits(h)).length, 0);
});

test('CSRF in local development: the expected Origin is the request\'s own', async () => {
  const h = await harness();
  const base = 'http://localhost:8797';
  const path = '/api/teachers/luangpu-mun';
  assertError(await put(h, path, {}, { base }), 'invalid');
  assertError(await put(h, path, {}, { base, headers: { origin: 'http://localhost:8765' } }), 'csrf');
  assertError(await put(h, path, {}, { base, headers: { origin: 'https://localhost:8797' } }), 'csrf');
  assertError(await put(h, path, {}, { base: 'http://127.0.0.1:8797' }), 'invalid');
  // Outside local hosts, the Origin must be https even when the request URL is http.
  assertError(await put(h, path, {}, { base: 'http://admin.kammathanclub.com' }), 'csrf');
  assertError(await put(h, path, {}, { base: 'http://admin.kammathanclub.com', headers: { origin: ORIGIN } }), 'invalid');
});

test('413 too_large: 600,000 bytes per write and 1,000,000 per photo, without trusting Content-Length', async () => {
  const h = await harness();
  assert.equal(WRITE_BODY_LIMIT, 600000);
  assert.equal(PHOTO_BODY_LIMIT, 1000000);
  const over = paddedJson({ baseHash: null, item: { name: 'ใหม่', status: 'pending' } }, 600001);
  assertError(await send(h, 'PUT', '/api/teachers/new-teacher', { rawBody: over }), 'too_large');
  assertError(await send(h, 'PUT', '/api/teachers/new-teacher', { rawBody: over, headers: { 'content-length': '10' } }), 'too_large');
  assertError(await send(h, 'PUT', '/api/teachers/new-teacher', { rawBody: '{}', headers: { 'content-length': '5000000' } }), 'too_large');
  assertError(await send(h, 'PUT', '/api/teachers/new-teacher', { rawBody: streamOf(650000) }), 'too_large');
  assertError(await send(h, 'DELETE', '/api/academic/older-article', { rawBody: over }), 'too_large');
  // The photo limit applies only to POST …/photo.
  assertError(await send(h, 'DELETE', '/api/teachers/luangpu-sao/photo', { rawBody: over }), 'too_large');
  assertError(await send(h, 'PUT', '/api/unknown-thing', { rawBody: over }), 'too_large');

  // Exactly 600,000 bytes is read and saved.
  const exact = paddedJson({ baseHash: null, item: { name: 'หลวงปู่ทดสอบ', status: 'pending' } }, 600000);
  const created = await send(h, 'PUT', '/api/teachers/luangpu-thotsop', { rawBody: exact });
  assert.equal(created.status, 200, JSON.stringify(created.data));

  const photo = { baseHash: 'a'.repeat(32), imageBase64: '', rightsConfirmed: true };
  assertError(await send(h, 'POST', '/api/teachers/luangpu-mun/photo', { rawBody: paddedJson(photo, 1000001) }), 'too_large');
  assertError(await send(h, 'POST', '/api/teachers/luangpu-mun/photo', { rawBody: streamOf(1000001) }), 'too_large');
  // 1,000,000 bytes is read; this one then fails validation.
  const read = await send(h, 'POST', '/api/teachers/luangpu-mun/photo', { rawBody: paddedJson(photo, 1000000) });
  assertError(read, 'invalid');
  // A photo body over 600,000 bytes but within 1,000,000 is fine for the body limit.
  const mun = await find(h, 'teachers', 'luangpu-mun');
  const bigPhoto = await post(h, '/api/teachers/luangpu-mun/photo', { baseHash: mun.hash, imageBase64: b64(jpeg(400000)), rightsConfirmed: true });
  assert.equal(bigPhoto.status, 200, JSON.stringify(bigPhoto.data));
});

test('the body limits hold the largest real saves: every field at its maximum in Thai, and a 500 KB photo', async () => {
  const h = await harness();
  const thai = (n) => 'ก'.repeat(n); // 3 bytes in UTF-8, the most a typed character takes
  // 20,000 characters with the fewest blank lines: five paragraphs of at most 4,000.
  const paragraphs = [3998, 3998, 3998, 3998, 4000].map(thai).join('\n\n');
  assert.equal(paragraphs.length, 20000);
  const base = {
    name: thai(120), fullName: thai(300), role: thai(200), born: thai(120), bornPlace: thai(300), ordained: thai(400),
    died: thai(300), age: thai(120), temple: thai(300), summary: thai(600), status: 'compiled',
    bioText: paragraphs, teachingText: paragraphs,
    works: Array.from({ length: 30 }, () => thai(400)), disciples: Array.from({ length: 80 }, () => thai(120)),
  };
  const links = {
    plain: ['https://example.org/' + 'a'.repeat(1980), 281352], // about 281 KB in all
    thai: ['https://example.org/' + thai(1980), 400152], // Thai paths in all 30 links
    'thai-host': ['https://' + thai(1992), 400872], // the extreme: Thai host names too (DESIGN.md §5)
  };
  for (const [label, [url, bytes]] of Object.entries(links)) {
    const id = `luangpu-max-${label}-`.padEnd(60, 'x'); // the longest id
    const item = { ...base, sources: Array.from({ length: 30 }, () => ({ title: thai(300), url })) };
    const rawBody = JSON.stringify({ baseHash: null, item: { id, ...item } });
    assert.equal(Buffer.byteLength(rawBody), bytes, label);
    assert.ok(bytes <= WRITE_BODY_LIMIT, `${label}: ${bytes} bytes`);
    const res = await send(h, 'PUT', `/api/teachers/${id}`, { rawBody });
    assert.equal(res.status, 200, `${label}: ${JSON.stringify(res.data).slice(0, 300)}`);
    // The same entry saved again as an update, the way the editor UI sends it (with baseHash).
    const update = JSON.stringify({ baseHash: res.data.item.hash, item });
    assert.equal(Buffer.byteLength(update), bytes - 38, `${label}: an update`);
    const again = await send(h, 'PUT', `/api/teachers/${id}`, { rawBody: update });
    assert.equal(again.status, 200, `${label} again: ${JSON.stringify(again.data).slice(0, 300)}`);
    assert.equal(again.data.commitUrl, null, 'nothing changed');
  }

  // The largest photo, 512,000 bytes, with the longest note: about 684 KB of JSON.
  const mun = await find(h, 'teachers', 'luangpu-mun');
  const photo = JSON.stringify({ baseHash: mun.hash, imageBase64: b64(jpeg(512000)), rightsConfirmed: true, rightsNote: thai(300) });
  assert.ok(Buffer.byteLength(photo) < PHOTO_BODY_LIMIT * 0.7, String(Buffer.byteLength(photo)));
  const res = await send(h, 'POST', '/api/teachers/luangpu-mun/photo', { rawBody: photo });
  assert.equal(res.status, 200, JSON.stringify(res.data));
});

test('400 invalid for a body that is not a JSON object', async () => {
  const h = await harness();
  for (const rawBody of ['', 'not json', '[1,2]', 'null', '"text"', '{"a":', 'ÿ']) {
    const res = await send(h, 'PUT', '/api/teachers/luangpu-mun', { rawBody });
    assertError(res, 'invalid');
  }
  const badUtf8 = await send(h, 'PUT', '/api/teachers/luangpu-mun', { rawBody: new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]) });
  assertError(badUtf8, 'invalid');
});

test('400 invalid for an id that breaks the id rule', async () => {
  const h = await harness();
  const body = { baseHash: null, item: { name: 'ใหม่', status: 'pending' } };
  for (const id of ['Bad_ID', 'ab', 'a'.repeat(61), '-abc', 'abc-', 'a--b', 'ก-ไทย', '%61bc', 'abc%2Fdef', 'a.b.c']) {
    const res = await put(h, `/api/teachers/${id}`, body);
    assertError(res, 'invalid');
    assert.equal(typeof res.data.fields.id, 'string');
  }
  for (const [method, path] of [['DELETE', '/api/teachers/A'], ['POST', '/api/teachers/Bad/photo'], ['DELETE', '/api/teachers/Bad/photo'], ['DELETE', '/api/academic/x']]) {
    const res = await send(h, method, path, { body: { baseHash: 'a'.repeat(32) } });
    assertError(res, 'invalid');
    assert.ok(res.data.fields.id);
  }
  // Articles allow up to 80 characters, teachers 60.
  const longId = 'a'.repeat(70);
  assertError(await put(h, `/api/teachers/${longId}`, body), 'invalid');
  const article = await put(h, `/api/academic/${longId}`, { baseHash: null, item: { title: 'ชื่อ', journal: 'วารสาร', authors: [{ name: 'ผู้แต่ง' }], published: '2026-06-27' } });
  assert.equal(article.status, 200, JSON.stringify(article.data));
  assertError(await put(h, `/api/academic/${'a'.repeat(81)}`, body), 'invalid');
});

test('400 invalid for a bad baseHash, item or id in the body, with fields', async () => {
  const h = await harness();
  const mun = await find(h, 'teachers', 'luangpu-mun');
  const fieldsOf = async (method, path, body) => {
    const res = await send(h, method, path, { body });
    assertError(res, 'invalid');
    return Object.keys(res.data.fields).sort();
  };
  assert.deepEqual(await fieldsOf('PUT', '/api/teachers/luangpu-mun', {}), ['baseHash', 'item']);
  assert.deepEqual(await fieldsOf('PUT', '/api/teachers/luangpu-mun', { baseHash: 'xyz', item: teacherInput(mun) }), ['baseHash']);
  assert.deepEqual(await fieldsOf('PUT', '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: 'text' }), ['item']);
  assert.deepEqual(await fieldsOf('PUT', '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: [] }), ['item']);
  assert.deepEqual(await fieldsOf('PUT', '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: { ...teacherInput(mun), id: 'luangpu-sao' } }), ['id']);
  assert.deepEqual(await fieldsOf('PUT', '/api/teachers/new-one', { baseHash: null, item: { id: 'other-one', name: 'x', status: 'pending' } }), ['id']);
  assert.deepEqual(await fieldsOf('DELETE', '/api/teachers/luangpu-mun', {}), ['baseHash']);
  assert.deepEqual(await fieldsOf('DELETE', '/api/teachers/luangpu-mun', { baseHash: null }), ['baseHash']);
  assert.deepEqual(await fieldsOf('DELETE', '/api/teachers/luangpu-mun/photo', { baseHash: 12 }), ['baseHash']);
  // Field rules come from validate.js and are reported by field name.
  const res = await put(h, '/api/teachers/luangpu-mun', {
    baseHash: mun.hash,
    item: teacherInput(mun, { name: '  ', sources: [{ title: 'ก', url: 'https://ok.example' }, { title: 'ข', url: 'http://insecure.example' }] }),
  });
  assertError(res, 'invalid');
  assert.equal(res.data.fields.name, 'กรุณากรอกชื่อ');
  assert.ok(res.data.fields['sources.1.url']);
  assert.equal((await newCommits(h)).length, 0);
});

// ---------------------------------------------------------------- teachers

test('GET /api/teachers lists TeacherViews in file order', async () => {
  const h = await harness();
  const res = await get(h, '/api/teachers');
  assert.equal(res.status, 200);
  assertApiHeaders(res.headers);
  const items = res.data.items;
  assert.deepEqual(items.map((t) => t.id), ['luangpu-mun', 'luangpu-sao', 'luangpu-waen']);
  const [mun, sao, waen] = items;
  for (const view of items) {
    assert.equal('bio' in view, false);
    assert.equal('teaching' in view, false);
  }
  for (const key of ['name', 'fullName', 'role', 'born', 'temple', 'featured', 'status', 'image', 'summary', 'works', 'disciples', 'sources']) {
    assert.deepEqual(mun[key], TEACHERS[0][key], key);
  }
  assert.equal(mun.bioText, 'ย่อหน้าแรก มีคำเน้นอยู่\n\nย่อหน้าที่สอง');
  assert.equal(mun.bioHasMarkup, true);
  assert.equal(mun.teachingText, 'แนวทางคำสอน');
  assert.equal(mun.teachingHasMarkup, false);
  assert.equal(waen.bioText, '');
  assert.equal(waen.bioHasMarkup, false);
  assert.equal(waen.teachingText, '');
  assert.equal(mun.imageUrl, null);
  assert.equal(sao.imageUrl, `${SITE}/${SAO_PHOTO}`);
  assert.equal(waen.sample, true);
  for (const [i, view] of items.entries()) assert.equal(view.hash, await entryHash(TEACHERS[i]));
});

test('bioHasMarkup and teachingHasMarkup count a <p> with an attribute too, which an edit drops', async () => {
  const teachers = structuredClone(TEACHERS);
  teachers[1].bio = '<p class="lead">ประวัติโดยย่อ</p>';
  teachers[1].teaching = '<P >แนวทาง</P>\n<p>ย่อหน้าสอง</p >';
  const h = await harness({ teachers });
  const sao = await find(h, 'teachers', 'luangpu-sao');
  assert.equal(sao.bioText, 'ประวัติโดยย่อ');
  assert.equal(sao.bioHasMarkup, true, 'a class is formatting');
  assert.equal(sao.teachingText, 'แนวทาง\n\nย่อหน้าสอง');
  assert.equal(sao.teachingHasMarkup, false, 'plain <p> tags in any case are not');
  // Saved unchanged, the stored HTML stays; an edit stores plain paragraphs, without the class.
  const same = await put(h, '/api/teachers/luangpu-sao', { baseHash: sao.hash, item: teacherInput(sao) });
  assert.equal(same.status, 200, JSON.stringify(same.data));
  assert.equal(same.data.commitUrl, null);
  const edited = await put(h, '/api/teachers/luangpu-sao', { baseHash: sao.hash, item: teacherInput(sao, { bioText: 'ประวัติโดยย่อ ฉบับแก้' }) });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));
  assert.equal(edited.data.item.bioHasMarkup, false);
  assert.equal((await fileItems(h, 'teachers'))[1].bio, '<p>ประวัติโดยย่อ ฉบับแก้</p>');
});

test('PUT with baseHash null creates a teacher at the end, featured false and image null, in one commit', async () => {
  const h = await harness();
  const res = await put(h, '/api/teachers/luangpu-thet', {
    baseHash: null,
    item: {
      id: 'luangpu-thet',
      name: 'หลวงปู่เทสก์ เทสรํสี',
      temple: 'วัดหินหมากเป้ง',
      status: 'compiled',
      bioText: 'ย่อหน้าหนึ่ง\n\nย่อหน้าสอง <b>ไม่ใช่แท็ก</b>',
      works: ['', 'ธรรมเทศนา'],
      sources: [{ title: 'แหล่ง', url: 'https://example.org/thet' }],
      featured: true,
      image: 'assets/images/teachers/sneaky.jpg',
      bio: '<script>alert(1)</script>',
      evil: 'x',
    },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.created, true);
  assert.match(res.data.commitUrl, COMMIT_URL);
  const item = res.data.item;
  assert.equal(item.id, 'luangpu-thet');
  assert.equal(item.featured, false);
  assert.equal(item.image, null);
  assert.equal(item.imageUrl, null);
  assert.equal(item.bioText, 'ย่อหน้าหนึ่ง\n\nย่อหน้าสอง <b>ไม่ใช่แท็ก</b>');
  assert.equal(item.bioHasMarkup, false);
  assert.equal('evil' in item, false);

  const stored = (await fileItems(h, 'teachers')).at(-1);
  assert.equal((await fileItems(h, 'teachers')).length, 4);
  assert.equal(stored.id, 'luangpu-thet');
  assert.equal(stored.featured, false);
  assert.equal(stored.image, null);
  assert.equal(stored.bio, '<p>ย่อหน้าหนึ่ง</p>\n<p>ย่อหน้าสอง &lt;b&gt;ไม่ใช่แท็ก&lt;/b&gt;</p>');
  assert.deepEqual(stored.works, ['ธรรมเทศนา']);
  assert.equal('evil' in stored, false);
  const keys = Object.keys(stored);
  assert.deepEqual(keys, TEACHER_ORDER.filter((key) => keys.includes(key)));
  assert.equal(item.hash, await entryHash(stored));

  const commits = await newCommits(h);
  assert.equal(commits.length, 1);
  assert.equal(messageOf(commits[0]), '[content-admin] เพิ่มประวัติครูบาอาจารย์: luangpu-thet');
  const [entry] = await h.audit.recent(5);
  assert.deepEqual(
    { email: entry.email, kind: entry.kind, id: entry.id, action: entry.action },
    { email: EDITOR, kind: 'teachers', id: 'luangpu-thet', action: 'create' },
  );
  assert.ok(res.data.commitUrl.endsWith('/' + entry.commitSha));
  assert.equal((await find(h, 'teachers', 'luangpu-thet')).hash, item.hash);

  // The id may also come from the path alone.
  const second = await put(h, '/api/teachers/luangpu-khao', { baseHash: null, item: { name: 'หลวงปู่ขาว อนาลโย', status: 'pending' } });
  assert.equal(second.status, 200, JSON.stringify(second.data));
  assert.equal((await fileItems(h, 'teachers')).at(-1).id, 'luangpu-khao');
});

test('an update may repeat its own id, or send it empty, as a form does', async () => {
  const h = await harness();
  let mun = await find(h, 'teachers', 'luangpu-mun');
  for (const [n, id] of [[1, 'luangpu-mun'], [2, ''], [3, null]]) {
    const res = await put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: { ...teacherInput(mun, { role: `รอบที่ ${n}` }), id } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    mun = res.data.item;
  }
  assert.equal((await fileItems(h, 'teachers'))[0].role, 'รอบที่ 3');
});

test('409 exists when creating an id that is already there', async () => {
  const h = await harness();
  const res = await put(h, '/api/teachers/luangpu-mun', { baseHash: null, item: { name: 'ซ้ำ', status: 'pending' } });
  assertError(res, 'exists');
  assert.equal((await newCommits(h)).length, 0);
});

test('PUT updates a teacher in place: stored HTML, key order, image, featured and unknown keys are kept', async () => {
  const h = await harness();
  const mun = await find(h, 'teachers', 'luangpu-mun');
  const res = await put(h, '/api/teachers/luangpu-mun', {
    baseHash: mun.hash,
    item: { ...teacherInput(mun, { name: 'หลวงปู่มั่น (แก้ไข)' }), image: 'assets/images/teachers/evil.jpg', featured: false, sample: 1 },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.created, false);
  assert.match(res.data.commitUrl, COMMIT_URL);
  assert.notEqual(res.data.item.hash, mun.hash);
  const stored = (await fileItems(h, 'teachers'))[0];
  assert.equal(stored.name, 'หลวงปู่มั่น (แก้ไข)');
  assert.equal(stored.bio, TEACHERS[0].bio, 'the <em> survives an edit to another field');
  assert.equal(stored.featured, true);
  assert.equal(stored.image, null);
  assert.equal('sample' in stored, false);
  assert.deepEqual(Object.keys(stored), Object.keys(TEACHERS[0]));
  assert.equal(await lastMessage(h), '[content-admin] แก้ไขประวัติครูบาอาจารย์: luangpu-mun');
  assert.equal((await find(h, 'teachers', 'luangpu-mun')).hash, res.data.item.hash);

  h.advance(1000); // audit entries in the same millisecond have no fixed order
  const waen = await find(h, 'teachers', 'luangpu-waen');
  const res2 = await put(h, '/api/teachers/luangpu-waen', { baseHash: waen.hash, item: teacherInput(waen, { temple: 'วัดดอยแม่ปั๋ง เชียงใหม่' }) });
  assert.equal(res2.status, 200, JSON.stringify(res2.data));
  const storedWaen = (await fileItems(h, 'teachers'))[2];
  assert.equal(storedWaen.sample, true);
  assert.equal(storedWaen.temple, 'วัดดอยแม่ปั๋ง เชียงใหม่');
  assert.equal((await newCommits(h)).length, 2);
  const audit = await h.audit.recent(5);
  assert.deepEqual(audit.map((e) => [e.id, e.action]), [['luangpu-waen', 'update'], ['luangpu-mun', 'update']]);
});

test('a save that changes nothing makes no commit', async () => {
  const h = await harness();
  const mun = await find(h, 'teachers', 'luangpu-mun');
  const res = await put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun) });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.commitUrl, null);
  assert.equal(res.data.created, false);
  assert.equal(res.data.item.hash, mun.hash);
  assert.equal((await newCommits(h)).length, 0);
  assert.equal((await h.audit.recent(5)).length, 0);
});

test('409 conflict for a stale baseHash and 409 gone for a missing id', async () => {
  const h = await harness();
  const mun = await find(h, 'teachers', 'luangpu-mun');
  const first = await put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { role: 'ครั้งแรก' }) });
  assert.equal(first.status, 200);
  assertError(await put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { role: 'ครั้งที่สอง' }) }), 'conflict');
  assertError(await del(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash }), 'conflict');
  assertError(await post(h, '/api/teachers/luangpu-mun/photo', { baseHash: mun.hash, imageBase64: b64(jpeg()), rightsConfirmed: true }), 'conflict');
  assertError(await put(h, '/api/teachers/no-such-teacher', { baseHash: mun.hash, item: teacherInput(mun) }), 'gone');
  assertError(await del(h, '/api/teachers/no-such-teacher', { baseHash: mun.hash }), 'gone');
  assert.equal((await fileItems(h, 'teachers'))[0].role, 'ครั้งแรก');
  assert.equal((await newCommits(h)).length, 1);
});

test('edits to other entries never conflict: a save from a stale list still merges cleanly', async () => {
  const h = await harness();
  const [mun, , waen] = await list(h, 'teachers');
  const a = await put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { role: 'บทบาทใหม่' }) });
  assert.equal(a.status, 200);
  // waen's hash was read before mun's commit moved the head.
  const b = await put(h, '/api/teachers/luangpu-waen', { baseHash: waen.hash, item: teacherInput(waen, { temple: 'วัดใหม่' }) }, { email: SECOND });
  assert.equal(b.status, 200, JSON.stringify(b.data));
  const items = await fileItems(h, 'teachers');
  assert.equal(items[0].role, 'บทบาทใหม่');
  assert.equal(items[2].temple, 'วัดใหม่');
  assert.equal(items[0].bio, TEACHERS[0].bio);
  assert.equal((await newCommits(h)).length, 2);
});

test('concurrent saves of different entries all land (the commit loop re-applies on a moved head)', async () => {
  const h = await harness();
  const [mun, sao, waen] = await list(h, 'teachers');
  const results = await Promise.all([
    put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { role: 'หนึ่ง' }) }),
    put(h, '/api/teachers/luangpu-sao', { baseHash: sao.hash, item: teacherInput(sao, { role: 'สอง' }) }, { email: SECOND }),
    put(h, '/api/teachers/luangpu-waen', { baseHash: waen.hash, item: teacherInput(waen, { role: 'สาม' }) }),
  ]);
  for (const res of results) assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual((await fileItems(h, 'teachers')).map((t) => t.role), ['หนึ่ง', 'สอง', 'สาม']);
  assert.equal(new Set(results.map((res) => res.data.commitUrl)).size, 3);
});

test('concurrent saves of the same entry: one wins, the other gets 409 conflict', async () => {
  const h = await harness();
  const mun = await find(h, 'teachers', 'luangpu-mun');
  const results = await Promise.all([
    put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { role: 'ก' }) }),
    put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { role: 'ข' }) }, { email: SECOND }),
  ]);
  assert.deepEqual(results.map((res) => res.status).sort(), [200, 409]);
  assertError(results.find((res) => res.status === 409), 'conflict');
  const winner = results.find((res) => res.status === 200);
  assert.equal((await fileItems(h, 'teachers'))[0].role, winner.data.item.role);
});

test('DELETE removes a teacher and its photo file in the same commit', async () => {
  const h = await harness();
  const sao = await find(h, 'teachers', 'luangpu-sao');
  assert.equal(await exists(h, SAO_PHOTO), true);
  const res = await del(h, '/api/teachers/luangpu-sao', { baseHash: sao.hash });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(Object.keys(res.data), ['commitUrl']);
  assert.match(res.data.commitUrl, COMMIT_URL);
  assert.deepEqual((await fileItems(h, 'teachers')).map((t) => t.id), ['luangpu-mun', 'luangpu-waen']);
  assert.equal(await exists(h, SAO_PHOTO), false);
  assert.equal((await newCommits(h)).length, 1);
  assert.deepEqual(await lastChanges(h), { added: [], modified: [PATHS.teachers], deleted: [SAO_PHOTO] });
  assert.equal(await lastMessage(h), '[content-admin] ลบประวัติครูบาอาจารย์: luangpu-sao');
  assert.equal((await h.audit.recent(1))[0].action, 'delete');
  assertError(await del(h, '/api/teachers/luangpu-sao', { baseHash: sao.hash }), 'gone');

  // A teacher without a photo deletes only the entry.
  const waen = await find(h, 'teachers', 'luangpu-waen');
  assert.equal((await del(h, '/api/teachers/luangpu-waen', { baseHash: waen.hash })).status, 200);
  assert.equal(await exists(h, LOGO), true);
  assert.equal((await newCommits(h)).length, 2);
});

// ---------------------------------------------------------------- photos

test('a photo upload adds the file and sets image in one commit, at a timestamped path', async () => {
  const h = await harness();
  const mun = await find(h, 'teachers', 'luangpu-mun');
  const bytes = jpeg(5000, 7);
  const res = await post(h, '/api/teachers/luangpu-mun/photo', {
    baseHash: mun.hash,
    imageBase64: b64(bytes),
    rightsConfirmed: true,
    rightsNote: '  ได้รับอนุญาตจากวัด\nเมื่อปี 2569  ',
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const path = res.data.item.image;
  assert.match(path, photoAt('luangpu-mun'));
  assert.deepEqual(Object.keys(res.data).sort(), ['commitUrl', 'item']);
  assert.match(res.data.item.image, PHOTO_PATH);
  assert.equal(res.data.item.imageUrl, `${SITE}/${path}`);
  assert.equal(res.data.item.bioText, mun.bioText);
  assert.match(res.data.commitUrl, COMMIT_URL);
  assert.deepEqual(new Uint8Array(await h.gh.readBytes(path)), bytes);
  const stored = (await fileItems(h, 'teachers'))[0];
  assert.equal(stored.image, path);
  assert.deepEqual(Object.keys(stored), Object.keys(TEACHERS[0]));
  assert.equal(res.data.item.hash, await entryHash(stored));
  assert.equal((await newCommits(h)).length, 1);
  assert.deepEqual(await lastChanges(h), { added: [path], modified: [PATHS.teachers], deleted: [] });
  assert.equal(await lastMessage(h), '[content-admin] เปลี่ยนรูปครูบาอาจารย์: luangpu-mun');
  const [entry] = await h.audit.recent(1);
  assert.equal(entry.action, 'photo');
  assert.equal(entry.email, EDITOR);
  assert.equal(entry.note, 'ได้รับอนุญาตจากวัด เมื่อปี 2569', 'a line break counts as a space, as in any single-line field');
  // The rights note goes to the audit log only.
  assert.ok(!(await h.gh.readText(PATHS.teachers)).includes('อนุญาต'));
  for (const commit of await newCommits(h)) assert.ok(!messageOf(commit).includes('อนุญาต'));
});

test('the photo source note is normalized like a single-line field (cleanLine), as the editor UI reads it', async () => {
  const h = await harness();
  const mun = await find(h, 'teachers', 'luangpu-mun');
  // Tabs and line breaks (NEL, U+2028) become spaces; controls, a stray BOM and bidi controls go;
  // an unpaired surrogate becomes U+FFFD; the result is NFC with whitespace runs collapsed.
  const note = ' \u{FEFF}ภาพ\tจาก\u{85}วัด\u{2028}ป่า\u{202E}\u{1}  ปี\u{A0}2569 Cafe\u{301} \u{D800}';
  const res = await post(h, '/api/teachers/luangpu-mun/photo', { baseHash: mun.hash, imageBase64: b64(jpeg(1000)), rightsConfirmed: true, rightsNote: note });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const [entry] = await h.audit.recent(1);
  assert.equal(entry.note, cleanLine(note));
  assert.equal(entry.note, 'ภาพ จาก วัด ป่า ปี 2569 Caf\u{E9} \u{FFFD}');
  // The 300-character limit applies to the normalized note, as the UI measures it.
  h.advance(1000); // so the newest audit entry is this upload's
  const sao = await find(h, 'teachers', 'luangpu-sao');
  const padded = `${'ก'.repeat(300)}\u{202E}\u{1}\t `;
  const ok = await post(h, '/api/teachers/luangpu-sao/photo', { baseHash: sao.hash, imageBase64: b64(jpeg(1000)), rightsConfirmed: true, rightsNote: padded });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal((await h.audit.recent(1))[0].note, 'ก'.repeat(300));
});

test('a photo replace deletes the previous file in the same commit, with a new name each time', async () => {
  const h = await harness();
  const sao = await find(h, 'teachers', 'luangpu-sao');
  const first = jpeg(4000, 5);
  const res = await post(h, '/api/teachers/luangpu-sao/photo', { baseHash: sao.hash, imageBase64: b64(first), rightsConfirmed: true });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const path = res.data.item.image;
  assert.match(path, photoAt('luangpu-sao'));
  assert.equal(await exists(h, SAO_PHOTO), false);
  assert.deepEqual(new Uint8Array(await h.gh.readBytes(path)), first);
  assert.equal((await newCommits(h)).length, 1);
  assert.deepEqual(await lastChanges(h), { added: [path], modified: [PATHS.teachers], deleted: [SAO_PHOTO] });

  // A second upload within the same second gets its own name (the random part differs), and the
  // first file goes.
  const second = jpeg(4500, 9);
  const again = await post(h, '/api/teachers/luangpu-sao/photo', { baseHash: res.data.item.hash, imageBase64: b64(second), rightsConfirmed: true });
  assert.equal(again.status, 200, JSON.stringify(again.data));
  assert.match(again.data.item.image, photoAt('luangpu-sao'));
  assert.notEqual(again.data.item.image, path);
  assert.deepEqual(await lastChanges(h), { added: [again.data.item.image], modified: [PATHS.teachers], deleted: [path] });
  assert.equal(await exists(h, path), false);
  assert.deepEqual(new Uint8Array(await h.gh.readBytes(again.data.item.image)), second);

  // A minute later.
  h.advance(60000);
  const third = await post(h, '/api/teachers/luangpu-sao/photo', { baseHash: again.data.item.hash, imageBase64: b64(jpeg(3000, 11)), rightsConfirmed: true });
  assert.equal(third.status, 200, JSON.stringify(third.data));
  assert.match(third.data.item.image, photoAt('luangpu-sao', '20261130063115'));
  assert.equal(await exists(h, again.data.item.image), false);
  assert.equal((await newCommits(h)).length, 3);
  assert.deepEqual((await h.audit.recent(5)).map((e) => e.action), ['photo', 'photo', 'photo']);
});

test('photo names never collide: many uploads within one second all get their own file', async () => {
  const h = await harness();
  const names = new Set();
  let view = await find(h, 'teachers', 'luangpu-mun');
  for (let i = 0; i < 12; i++) {
    const res = await post(h, '/api/teachers/luangpu-mun/photo', { baseHash: view.hash, imageBase64: b64(jpeg(800, i + 2)), rightsConfirmed: true });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.match(res.data.item.image, photoAt('luangpu-mun'));
    names.add(res.data.item.image);
    view = res.data.item;
  }
  assert.equal(names.size, 12);
  // Only the last one is kept; each upload deleted the one before.
  assert.deepEqual((await h.gh.paths()).filter((p) => p.startsWith('assets/images/teachers/luangpu-mun-')), [view.image]);
});

test('DELETE photo removes the file and sets image to null in one commit', async () => {
  const h = await harness();
  const sao = await find(h, 'teachers', 'luangpu-sao');
  const res = await del(h, '/api/teachers/luangpu-sao/photo', { baseHash: sao.hash });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.item.image, null);
  assert.equal(res.data.item.imageUrl, null);
  assert.match(res.data.commitUrl, COMMIT_URL);
  assert.equal(await exists(h, SAO_PHOTO), false);
  const stored = (await fileItems(h, 'teachers'))[1];
  assert.equal(stored.image, null);
  assert.deepEqual(Object.keys(stored), Object.keys(TEACHERS[1]));
  assert.equal((await newCommits(h)).length, 1);
  assert.deepEqual(await lastChanges(h), { added: [], modified: [PATHS.teachers], deleted: [SAO_PHOTO] });
  assert.equal(await lastMessage(h), '[content-admin] ลบรูปครูบาอาจารย์: luangpu-sao');
  assert.equal((await h.audit.recent(1))[0].action, 'photo-delete');

  // Without a photo there is nothing to commit.
  const again = await del(h, '/api/teachers/luangpu-sao/photo', { baseHash: res.data.item.hash });
  assert.equal(again.status, 200);
  assert.equal(again.data.commitUrl, null);
  assert.equal(again.data.item.image, null);
  assert.equal((await newCommits(h)).length, 1);
});

test('only an unused photo file inside assets/images/teachers/ that exists is ever deleted', async () => {
  const shared = 'assets/images/teachers/shared.jpg';
  const missing = 'assets/images/teachers/missing.jpg';
  const pending = (id, name, image) => ({ id, name, featured: false, status: 'pending', image });
  const teachers = [
    pending('teacher-one', 'หนึ่ง', shared),
    pending('teacher-two', 'สอง', shared),
    pending('teacher-logo', 'สาม', LOGO),
    pending('teacher-missing', 'สี่', missing),
    pending('teacher-up', 'ห้า', 'assets/images/teachers/../../../content/academic.js'),
    pending('teacher-url', 'หก', 'https://example.org/photo.jpg'),
  ];
  const h = await harness({ teachers, files: { [shared]: jpeg(100) } });
  const views = Object.fromEntries((await list(h, 'teachers')).map((view) => [view.id, view]));
  assert.equal(views['teacher-url'].imageUrl, 'https://example.org/photo.jpg');
  assert.equal(views['teacher-logo'].imageUrl, `${SITE}/${LOGO}`);

  // A file another entry still uses stays.
  assert.equal((await del(h, '/api/teachers/teacher-one/photo', { baseHash: views['teacher-one'].hash })).status, 200);
  assert.equal(await exists(h, shared), true);
  // Its last user takes it along.
  assert.equal((await del(h, '/api/teachers/teacher-two', { baseHash: views['teacher-two'].hash })).status, 200);
  assert.equal(await exists(h, shared), false);
  // A path outside the folder is never deleted.
  assert.equal((await del(h, '/api/teachers/teacher-logo/photo', { baseHash: views['teacher-logo'].hash })).status, 200);
  assert.equal(await exists(h, LOGO), true);
  // A missing file is skipped (GitHub refuses to delete a path that does not exist).
  const upload = await post(h, '/api/teachers/teacher-missing/photo', { baseHash: views['teacher-missing'].hash, imageBase64: b64(jpeg(100)), rightsConfirmed: true });
  assert.equal(upload.status, 200, JSON.stringify(upload.data));
  // A path with ".." is never sent for deletion.
  assert.equal((await del(h, '/api/teachers/teacher-up/photo', { baseHash: views['teacher-up'].hash })).status, 200);
  assert.equal(await exists(h, PATHS.academic), true);
  assert.equal((await del(h, '/api/teachers/teacher-url', { baseHash: views['teacher-url'].hash })).status, 200);
  assert.equal((await newCommits(h)).length, 6);
});

test('photo input errors are 400 invalid with fields, before anything is committed', async () => {
  const h = await harness();
  const mun = await find(h, 'teachers', 'luangpu-mun');
  const good = { baseHash: mun.hash, imageBase64: b64(jpeg(1000)), rightsConfirmed: true };
  const fieldsOf = async (body) => {
    const res = await post(h, '/api/teachers/luangpu-mun/photo', body);
    assertError(res, 'invalid');
    return res.data.fields;
  };
  assert.deepEqual(Object.keys(await fieldsOf({ ...good, rightsConfirmed: false })), ['rightsConfirmed']);
  assert.deepEqual(Object.keys(await fieldsOf({ ...good, rightsConfirmed: 'true' })), ['rightsConfirmed']);
  assert.deepEqual(Object.keys(await fieldsOf({ ...good, rightsConfirmed: undefined })), ['rightsConfirmed']);
  assert.equal((await fieldsOf({ ...good, rightsConfirmed: 1 })).rightsConfirmed, 'กรุณายืนยันว่าชมรมมีสิทธิ์ใช้รูปนี้');
  assert.equal((await fieldsOf({ ...good, imageBase64: btoa('GIF89a' + 'x'.repeat(50)) })).image, 'รองรับเฉพาะรูปภาพแบบ JPEG');
  // The editor UI always sends the JPEG its canvas made: PNG and WebP come only from other clients.
  for (const other of [png(3000), webp(3000)]) {
    assert.equal((await fieldsOf({ ...good, imageBase64: b64(other) })).image, 'รองรับเฉพาะรูปภาพแบบ JPEG');
  }
  // A JPEG that says it is 30,000 pixels wide (a few KB that no browser would show).
  const huge = jpeg(3000, 1, { width: 30000, height: 30000 });
  assert.equal((await fieldsOf({ ...good, imageBase64: b64(huge) })).image, 'รูปภาพกว้างหรือสูงเกิน 1,600 พิกเซล กรุณาเลือกรูปใหม่');
  // JPEG magic bytes without a readable frame header.
  assert.equal((await fieldsOf({ ...good, imageBase64: b64(bytesOf([0xff, 0xd8, 0xff, 0xe0], 3000)) })).image, 'ไฟล์รูปภาพไม่ถูกต้อง กรุณาเลือกรูปใหม่');
  assert.equal((await fieldsOf({ ...good, imageBase64: b64(jpeg(512001)) })).image, 'รูปภาพต้องมีขนาดไม่เกิน 500 KB');
  assert.ok((await fieldsOf({ ...good, imageBase64: 'not base64!' })).image);
  assert.ok((await fieldsOf({ ...good, imageBase64: `data:image/jpeg;base64,${good.imageBase64}` })).image);
  assert.ok((await fieldsOf({ ...good, imageBase64: undefined })).image);
  assert.deepEqual(Object.keys(await fieldsOf({ ...good, rightsNote: 'ก'.repeat(301) })), ['rightsNote']);
  assert.deepEqual(Object.keys(await fieldsOf({ ...good, rightsNote: 42 })), ['rightsNote']);
  assert.deepEqual(Object.keys(await fieldsOf({ ...good, baseHash: null })), ['baseHash']);
  const all = await fieldsOf({ baseHash: 'x', imageBase64: '', rightsConfirmed: false, rightsNote: 'ก'.repeat(400) });
  assert.deepEqual(Object.keys(all).sort(), ['baseHash', 'image', 'rightsConfirmed', 'rightsNote']);
  assertError(await post(h, '/api/teachers/no-such-teacher/photo', good), 'gone');
  assertError(await post(h, '/api/teachers/luangpu-sao/photo', good), 'conflict');
  assertError(await del(h, '/api/teachers/no-such-teacher/photo', { baseHash: mun.hash }), 'gone');
  assert.equal((await newCommits(h)).length, 0);

  // The largest photo, 512,000 bytes, and a 300-character note are accepted.
  const largest = await post(h, '/api/teachers/luangpu-mun/photo', { ...good, imageBase64: b64(jpeg(512000)), rightsNote: 'ก'.repeat(300) });
  assert.equal(largest.status, 200, JSON.stringify(largest.data));
  assert.equal((await h.audit.recent(1))[0].note.length, 300);
});

// ---------------------------------------------------------------- academic articles

test('GET /api/academic lists AcademicViews: every stored field plus hash', async () => {
  const h = await harness();
  const items = await list(h, 'academic');
  assert.deepEqual(items.map((a) => a.id), ['jmcr-9-3-836', 'older-article']);
  for (const [i, view] of items.entries()) {
    const { hash, ...rest } = view;
    assert.deepEqual(rest, ACADEMIC[i]);
    assert.equal(hash, await entryHash(ACADEMIC[i]));
  }
});

test('academic: a new article goes first; update keeps order; delete removes; conflicts', async () => {
  const h = await harness();
  const created = await put(h, '/api/academic/jmcr-10-2-101', {
    baseHash: null,
    item: {
      id: 'jmcr-10-2-101',
      type: '',
      title: 'บทความใหม่',
      authors: [{ name: 'ผู้แต่งใหม่', affiliation: '' }, { name: '', affiliation: '' }],
      journal: 'วารสารใหม่',
      volume: '10',
      issue: '2',
      published: '2026-11-01',
      keywords: ['สมาธิ', ''],
      url: 'https://example.org/new',
    },
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.created, true);
  assert.match(created.data.commitUrl, COMMIT_URL);
  let items = await fileItems(h, 'academic');
  assert.deepEqual(items.map((a) => a.id), ['jmcr-10-2-101', 'jmcr-9-3-836', 'older-article']);
  const stored = items[0];
  assert.equal(stored.type, 'บทความวิชาการ');
  assert.equal(stored.volume, 10);
  assert.equal(stored.issue, 2);
  assert.deepEqual(stored.authors, [{ name: 'ผู้แต่งใหม่' }]);
  assert.deepEqual(stored.keywords, ['สมาธิ']);
  assert.equal(created.data.item.hash, await entryHash(stored));
  assert.deepEqual({ ...created.data.item, hash: undefined }, { ...stored, hash: undefined });
  assert.equal(await lastMessage(h), '[content-admin] เพิ่มบทความวิชาการ: jmcr-10-2-101');

  h.advance(1000);
  const view = await find(h, 'academic', 'jmcr-9-3-836');
  const updated = await put(h, '/api/academic/jmcr-9-3-836', { baseHash: view.hash, item: academicInput(view, { pages: '836-851' }) });
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal(updated.data.created, false);
  items = await fileItems(h, 'academic');
  assert.equal(items[1].pages, '836-851');
  assert.deepEqual(Object.keys(items[1]), Object.keys(ACADEMIC[0]));
  assert.equal(await lastMessage(h), '[content-admin] แก้ไขบทความวิชาการ: jmcr-9-3-836');

  assertError(await put(h, '/api/academic/jmcr-9-3-836', { baseHash: view.hash, item: academicInput(view, { pages: '1-2' }) }), 'conflict');
  assertError(await put(h, '/api/academic/jmcr-9-3-836', { baseHash: null, item: academicInput(view) }), 'exists');

  h.advance(1000);
  const older = await find(h, 'academic', 'older-article');
  const removed = await del(h, '/api/academic/older-article', { baseHash: older.hash });
  assert.equal(removed.status, 200, JSON.stringify(removed.data));
  assert.deepEqual(Object.keys(removed.data), ['commitUrl']);
  assert.deepEqual((await fileItems(h, 'academic')).map((a) => a.id), ['jmcr-10-2-101', 'jmcr-9-3-836']);
  assert.equal(await lastMessage(h), '[content-admin] ลบบทความวิชาการ: older-article');
  assertError(await del(h, '/api/academic/older-article', { baseHash: older.hash }), 'gone');
  assertError(await put(h, '/api/academic/older-article', { baseHash: older.hash, item: academicInput(older) }), 'gone');

  const invalid = await put(h, '/api/academic/jmcr-11-1-1', { baseHash: null, item: { title: '', journal: '', authors: [], volume: 'สิบ', published: '2026-02-30' } });
  assertError(invalid, 'invalid');
  assert.deepEqual(Object.keys(invalid.data.fields).sort(), ['authors', 'journal', 'published', 'title', 'volume']);

  assert.equal((await newCommits(h)).length, 3);
  assert.deepEqual((await h.audit.recent(5)).map((e) => [e.kind, e.id, e.action]), [
    ['academic', 'older-article', 'delete'],
    ['academic', 'jmcr-9-3-836', 'update'],
    ['academic', 'jmcr-10-2-101', 'create'],
  ]);
});

// ---------------------------------------------------------------- history and rate limit

test('GET /api/history lists audit entries newest first, with commit links and a limit', async () => {
  const h = await harness();
  const empty = await get(h, '/api/history');
  assert.equal(empty.status, 200);
  assertApiHeaders(empty.headers);
  assert.deepEqual(empty.data, { items: [] });

  const mun = await find(h, 'teachers', 'luangpu-mun');
  const a = await put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { role: 'ใหม่' }) });
  h.advance(1000);
  const older = await find(h, 'academic', 'older-article');
  const b = await del(h, '/api/academic/older-article', { baseHash: older.hash }, { email: SECOND });
  const res = await get(h, '/api/history');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.items, [
    { at: new Date(T0 + 1000).toISOString(), email: SECOND, kind: 'academic', id: 'older-article', action: 'delete', commitUrl: b.data.commitUrl },
    { at: new Date(T0).toISOString(), email: EDITOR, kind: 'teachers', id: 'luangpu-mun', action: 'update', commitUrl: a.data.commitUrl },
  ]);

  h.advance(1000);
  for (let i = 0; i < 120; i++) {
    await h.audit.append({ email: EDITOR, kind: 'teachers', id: `filler-${i}`, action: 'update', commitSha: null });
  }
  assert.equal((await get(h, '/api/history')).data.items.length, 50);
  assert.equal((await get(h, '/api/history?limit=7')).data.items.length, 7);
  assert.equal((await get(h, '/api/history?limit=100')).data.items.length, 100);
  assert.equal((await get(h, '/api/history?limit=1000')).data.items.length, 100);
  assert.equal((await get(h, '/api/history?limit=0')).data.items.length, 1);
  assert.equal((await get(h, '/api/history?limit=abc')).data.items.length, 50);
  assert.equal((await get(h, '/api/history?limit=1')).data.items[0].commitUrl, null);
});

test('429 rate_limited after 60 writes per email in a rolling hour', async () => {
  const h = await harness();
  for (let i = 0; i < 59; i++) {
    await h.audit.append({ email: EDITOR, kind: 'teachers', id: 'luangpu-mun', action: 'update', commitSha: null });
  }
  const waen = await find(h, 'teachers', 'luangpu-waen');
  const sixtieth = await put(h, '/api/teachers/luangpu-waen', { baseHash: waen.hash, item: teacherInput(waen, { role: 'ครั้งที่ 60' }) });
  assert.equal(sixtieth.status, 200, JSON.stringify(sixtieth.data));
  const commitsBefore = (await newCommits(h)).length;
  const next = { baseHash: sixtieth.data.item.hash, item: teacherInput(waen, { role: 'ครั้งที่ 61' }) };
  assertError(await put(h, '/api/teachers/luangpu-waen', next), 'rate_limited');
  assertError(await put(h, '/api/teachers/luangpu-waen', next, { email: 'Editor@Example.com' }), 'rate_limited');
  assertError(await del(h, '/api/academic/older-article', { baseHash: 'a'.repeat(32) }), 'rate_limited');
  assertError(await post(h, '/api/teachers/luangpu-waen/photo', {}), 'rate_limited');
  assert.equal((await newCommits(h)).length, commitsBefore);
  // Reads are not limited, and neither is another editor.
  assert.equal((await get(h, '/api/teachers')).status, 200);
  const other = await put(h, '/api/teachers/luangpu-waen', next, { email: SECOND });
  assert.equal(other.status, 200, JSON.stringify(other.data));
  // An hour later the window has moved on.
  h.advance(HOUR + 1);
  const later = await put(h, '/api/teachers/luangpu-waen', { baseHash: other.data.item.hash, item: teacherInput(waen, { role: 'ชั่วโมงถัดไป' }) });
  assert.equal(later.status, 200, JSON.stringify(later.data));
});

// ---------------------------------------------------------------- failures

test('GitHub failures: 502 github_auth or github_unavailable; a non-fast-forward is retried', async () => {
  const h = await harness();
  const mun = await find(h, 'teachers', 'luangpu-mun');
  const body = { baseHash: mun.hash, item: teacherInput(mun, { role: 'ใหม่' }) };
  await captureConsole(async () => {
    h.gh.failNext('401');
    assertError(await put(h, '/api/teachers/luangpu-mun', body), 'github_auth');
    h.gh.failNext('403-rate');
    assertError(await put(h, '/api/teachers/luangpu-mun', body), 'github_unavailable');
    h.gh.failNext('401');
    assertError(await get(h, '/api/teachers'), 'github_auth');
    h.gh.failNext('403-rate');
    assertError(await get(h, '/api/academic'), 'github_unavailable');
  });
  assert.equal((await newCommits(h)).length, 0);
  assert.equal((await h.audit.recent(5)).length, 0);

  h.gh.failNext('non-fast-forward');
  const res = await put(h, '/api/teachers/luangpu-mun', body);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal((await fileItems(h, 'teachers'))[0].role, 'ใหม่');
  assert.equal((await h.audit.recent(5)).length, 1);
});

test('409 format when a content file is not in the canonical form or is missing', async () => {
  const handEdited = '/* ครูบาอาจารย์ */\nwindow.TEACHERS = [\n  { id: "luangpu-mun", name: "หลวงปู่มั่น" },\n];\n';
  const h = await harness({ files: { [PATHS.teachers]: handEdited } });
  assertError(await get(h, '/api/teachers'), 'format');
  assertError(await put(h, '/api/teachers/new-teacher', { baseHash: null, item: { name: 'ใหม่', status: 'pending' } }), 'format');
  assertError(await del(h, '/api/teachers/luangpu-mun', { baseHash: 'a'.repeat(32) }), 'format');
  assert.equal((await get(h, '/api/academic')).status, 200);
  assert.equal((await newCommits(h)).length, 0);

  // The same id twice is a hand edit to fix first.
  const dup = await harness({ teachers: [TEACHERS[2], { ...TEACHERS[2], name: 'ซ้ำ' }] });
  const [first] = await list(dup, 'teachers');
  assertError(await put(dup, '/api/teachers/luangpu-waen', { baseHash: first.hash, item: teacherInput(first, { role: 'x' }) }), 'format');

  const gone = await harness({ omitFiles: [PATHS.academic] });
  assertError(await get(gone, '/api/academic'), 'format');
});

test('500 internal for unexpected errors, logged without bodies or emails', async () => {
  const secret = 'ข้อความลับในคำขอ';
  const lines = await captureConsole(async () => {
    const brokenAudit = {
      append: async () => {},
      recent: async () => {
        throw new Error(`boom for ${EDITOR}`);
      },
      countSince: async () => {
        throw new TypeError(`storage unavailable for ${EDITOR}`);
      },
    };
    const h = await harness({ audit: brokenAudit });
    const mun = await find(h, 'teachers', 'luangpu-mun');
    assertError(await put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { role: secret }) }), 'internal');
    assertError(await get(h, '/api/history'), 'internal');
    assert.equal((await newCommits(h)).length, 0);

    const repo = {
      readFile: async () => {
        throw new RangeError(`bad ${secret}`);
      },
      commitChanges: async () => {
        throw new Error(`bad ${secret}`);
      },
    };
    const h2 = await harness({ repo });
    assertError(await get(h2, '/api/teachers'), 'internal');
    const page = await send(h2, 'PUT', '/api/teachers/luangpu-mun', { body: { baseHash: mun.hash, item: teacherInput(mun, { role: secret }) } });
    assertError(page, 'internal');
  });
  assert.ok(lines.length >= 3);
  for (const line of lines) {
    assert.ok(!line.includes(EDITOR), line);
    assert.ok(!line.includes(secret), line);
    assert.ok(!line.includes('boom'), line);
  }
});

test('a write runs under ctx.waitUntil, so it finishes when the client goes away; a read does not', async () => {
  const h = await harness();
  const registered = [];
  const ctx = { waitUntil: (promise) => registered.push(promise) };
  assert.equal((await get(h, '/api/teachers', { ctx })).status, 200);
  assert.equal(registered.length, 0);
  const mun = await find(h, 'teachers', 'luangpu-mun');
  const res = await put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { role: 'บทบาทใหม่' }) }, { ctx });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(registered.length, 1);
  await Promise.all(registered);
  assert.equal((await h.audit.recent(5)).length, 1, 'the audit entry is part of the registered work');
  // A failing write is registered too, and its promise never rejects (waitUntil would log it).
  const failing = await put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { role: 'ช้าไป' }) }, { ctx });
  assertError(failing, 'conflict');
  assert.equal(registered.length, 2);
  await registered[1];
});

test('a ref update GitHub applied but whose answer was lost is a success, with one audit entry', async () => {
  const cases = {
    'both answers lost': (gh) => {
      gh.failNext('applied-then-network', { on: 'PATCH /git/refs/' });
      gh.failNext('applied-then-network', { on: 'PATCH /git/refs/' });
    },
    'a 504 after the update, then no answer': (gh) => {
      gh.failNext('applied-then-5xx', { on: 'PATCH /git/refs/' });
      gh.failNext('network', { on: 'PATCH /git/refs/' });
    },
    'lost, and another commit landed on top during the retry pause': (gh) => {
      gh.failNext('applied-then-network', {
        on: (method, relPath) => {
          if (method !== 'PATCH' || !relPath.startsWith('/git/refs/')) return false;
          setTimeout(() => gh.commitDirect('README.md', 'อีกคนแก้\n', 'Another writer'), 50);
          return true;
        },
      });
    },
  };
  for (const [label, arrange] of Object.entries(cases)) {
    const h = await harness();
    const mun = await find(h, 'teachers', 'luangpu-mun');
    arrange(h.gh);
    const res = await put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { summary: 'สรุปใหม่' }) });
    assert.equal(res.status, 200, `${label}: ${JSON.stringify(res.data)}`);
    assert.equal((await fileItems(h, 'teachers'))[0].summary, 'สรุปใหม่', label);
    const ours = (await newCommits(h)).filter((c) => c.message.startsWith('[content-admin]'));
    assert.equal(ours.length, 1, `${label}: one commit`);
    assert.equal(res.data.commitUrl, `https://github.com/${OWNER}/${REPO}/commit/${ours[0].sha}`, label);
    const audit = await h.audit.recent(5);
    assert.deepEqual(audit.map((e) => [e.action, e.commitSha]), [['update', ours[0].sha]], label);
  }

  // A new entry whose answer was lost: created once, not twice under another id.
  const h = await harness();
  h.gh.failNext('applied-then-network', { on: 'PATCH /git/refs/' });
  h.gh.failNext('applied-then-network', { on: 'PATCH /git/refs/' });
  const created = await put(h, '/api/teachers/luangpu-mai', { baseHash: null, item: { name: 'หลวงปู่ใหม่', status: 'pending' } });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.created, true);
  assert.deepEqual((await fileItems(h, 'teachers')).map((t) => t.id), ['luangpu-mun', 'luangpu-sao', 'luangpu-waen', 'luangpu-mai']);
  assert.deepEqual((await h.audit.recent(5)).map((e) => `${e.action} ${e.id}`), ['create luangpu-mai']);
});

/**
 * A harness whose GitHub client pauses only briefly before a retry (the default is 500 ms, and
 * 100–800 ms between commit attempts), for the slower lost-answer cases.
 */
async function quickHarness(options) {
  let client = null;
  const h = await harness({
    ...options,
    repo: { readFile: (path) => client.readFile(path), commitChanges: (args) => client.commitChanges(args) },
  });
  client = createRepoClient({ token: 'test-token-for-the-fake', owner: OWNER, repo: REPO, branch: BRANCH, fetchImpl: h.fetchImpl, retryDelayMs: 60 });
  return h;
}

test('a lost answer with several other commits landing on top: the save, photo or delete reports its own commit, with its audit entry', async () => {
  const flows = {
    update: {
      run: (h, mun) => put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { summary: 'สรุปใหม่' }) }),
      check: async (h, res) => {
        assert.equal(res.data.item.summary, 'สรุปใหม่');
        assert.equal(res.data.created, false);
        assert.equal((await fileItems(h, 'teachers'))[0].summary, 'สรุปใหม่');
      },
    },
    photo: {
      run: (h, mun) => post(h, '/api/teachers/luangpu-mun/photo', { baseHash: mun.hash, imageBase64: b64(jpeg()), rightsConfirmed: true }),
      check: async (h, res) => {
        assert.match(res.data.item.image, photoAt('luangpu-mun'));
        assert.equal((await fileItems(h, 'teachers'))[0].image, res.data.item.image);
        assert.equal(await exists(h, res.data.item.image), true);
      },
    },
    delete: {
      run: (h, mun) => del(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash }),
      check: async (h) => assert.deepEqual((await fileItems(h, 'teachers')).map((t) => t.id), ['luangpu-sao', 'luangpu-waen']),
    },
  };
  for (const [action, { run, check }] of Object.entries(flows)) {
    const h = await quickHarness();
    const mun = await find(h, 'teachers', 'luangpu-mun');
    // GitHub carries out the update and the answer is lost; before the update is sent again, two
    // other commits land on top, so the head is neither our commit nor its child.
    h.gh.failNext('applied-then-network', {
      on: (method, relPath) => {
        if (method !== 'PATCH' || !relPath.startsWith('/git/refs/')) return false;
        setTimeout(() => {
          h.gh.commitDirect('README.md', 'อีกคนแก้\n', 'Another writer');
          h.gh.commitDirect('README.md', 'อีกคนแก้อีกครั้ง\n', 'Another writer again');
        }, 10);
        return true;
      },
    });
    const res = await run(h, mun);
    assert.equal(res.status, 200, `${action}: ${JSON.stringify(res.data)}`);
    const ours = (await newCommits(h)).filter((c) => c.message.startsWith('[content-admin]'));
    assert.equal(ours.length, 1, `${action}: one commit`);
    assert.deepEqual((await newCommits(h)).map(messageOf).slice(1), ['Another writer', 'Another writer again'], `${action}: ours landed first`);
    assert.equal(res.data.commitUrl, `https://github.com/${OWNER}/${REPO}/commit/${ours[0].sha}`, action);
    assert.deepEqual((await h.audit.recent(5)).map((e) => [e.action, e.id, e.commitSha]), [[action, 'luangpu-mun', ours[0].sha]], action);
    assert.ok(h.gh.requests().some((r) => r.relPath.startsWith('/compare/')), `${action}: asked the compare API`);
    await check(h, res);
  }
});

test('a save sent again after its answer was lost gets 200 and no second commit', async () => {
  const h = await harness();
  // Create, twice: the second finds the same entry already stored.
  const body = { baseHash: null, item: { id: 'luangpu-mai', name: 'หลวงปู่ใหม่', status: 'pending', temple: 'วัดใหม่' } };
  const first = await put(h, '/api/teachers/luangpu-mai', body);
  assert.equal(first.status, 200, JSON.stringify(first.data));
  const again = await put(h, '/api/teachers/luangpu-mai', body);
  assert.equal(again.status, 200, JSON.stringify(again.data));
  assert.equal(again.data.commitUrl, null);
  assert.equal(again.data.created, false);
  assert.deepEqual(again.data.item, first.data.item);
  // The same id with other content is still taken.
  assertError(await put(h, '/api/teachers/luangpu-mai', { baseHash: null, item: { ...body.item, temple: 'วัดอื่น' } }), 'exists');

  // Update, twice with the same (now old) baseHash.
  const mun = await find(h, 'teachers', 'luangpu-mun');
  const update = { baseHash: mun.hash, item: teacherInput(mun, { role: 'บทบาทใหม่' }) };
  assert.equal((await put(h, '/api/teachers/luangpu-mun', update)).status, 200);
  const repeated = await put(h, '/api/teachers/luangpu-mun', update);
  assert.equal(repeated.status, 200, JSON.stringify(repeated.data));
  assert.equal(repeated.data.commitUrl, null);
  assert.equal(repeated.data.item.role, 'บทบาทใหม่');
  // Another change from the same old baseHash still conflicts.
  assertError(await put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { role: 'อีกแบบ' }) }), 'conflict');

  // Deleting a photo that is already gone is "unchanged", even from an old baseHash.
  const sao = await find(h, 'teachers', 'luangpu-sao');
  assert.equal((await del(h, '/api/teachers/luangpu-sao/photo', { baseHash: sao.hash })).status, 200);
  const photoAgain = await del(h, '/api/teachers/luangpu-sao/photo', { baseHash: sao.hash });
  assert.equal(photoAgain.status, 200, JSON.stringify(photoAgain.data));
  assert.equal(photoAgain.data.commitUrl, null);

  assert.equal((await newCommits(h)).length, 3);
  assert.deepEqual((await h.audit.recent(10)).map((e) => e.action).sort(), ['create', 'photo-delete', 'update']);
});

test('a hand-added photo of several MB is replaced or deleted without downloading it', async () => {
  const big = 'assets/images/teachers/luangpu-mun.jpg';
  const bigBytes = jpeg(4 * 1024 * 1024, 3); // over the ~3.36 MB where a grouped base64 regex overflows
  const teachers = [{ ...TEACHERS[0], image: big }, TEACHERS[1], TEACHERS[2]];
  const flows = {
    'photo replace': (h, view) => post(h, '/api/teachers/luangpu-mun/photo', { baseHash: view.hash, imageBase64: b64(jpeg(3000)), rightsConfirmed: true }),
    'photo delete': (h, view) => del(h, '/api/teachers/luangpu-mun/photo', { baseHash: view.hash }),
    'teacher delete': (h, view) => del(h, '/api/teachers/luangpu-mun', { baseHash: view.hash }),
  };
  for (const [label, run] of Object.entries(flows)) {
    const h = await harness({ teachers, files: { [big]: bigBytes } });
    const view = await find(h, 'teachers', 'luangpu-mun');
    h.gh.clearRequests();
    const res = await run(h, view);
    assert.equal(res.status, 200, `${label}: ${JSON.stringify(res.data)}`);
    assert.equal(await exists(h, big), false, `${label}: the old file is deleted in the same commit`);
    const reads = h.gh.requests().filter((r) => r.method === 'GET').map((r) => r.relPath);
    assert.ok(!reads.some((path) => path.startsWith('/git/blobs/')), `${label}: no blob download`);
    assert.ok(!reads.includes(`/contents/${big}`), `${label}: the photo itself is never read`);
  }
});

test('secret-shaped text and the published date are refused by the API too', async () => {
  const h = await harness();
  const mun = await find(h, 'teachers', 'luangpu-mun');
  const token = ['gh', 'p_', 'Ab1Cd2Ef3'.repeat(4)].join('');
  const res = await put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { role: `ดู ${token}` }) });
  assertError(res, 'invalid');
  // The message names the part to remove.
  assert.deepEqual(res.data.fields, { role: `ข้อความนี้มีส่วนที่ดูเหมือนรหัสลับ (${token.slice(0, 16)}…) กรุณาลบส่วนนั้นออกก่อนบันทึก` });
  const article = await find(h, 'academic', 'jmcr-9-3-836');
  const link = await put(h, '/api/academic/jmcr-9-3-836', { baseHash: article.hash, item: academicInput(article, { url: 'https://example.org/a?access_token=abc' }) });
  assertError(link, 'invalid');
  assert.deepEqual(link.data.fields, { url: 'ลิงก์นี้มีส่วนที่ดูเหมือนรหัสลับ (access_token=) กรุณาลบส่วนนั้นออกก่อนบันทึก' });
  // The "sig" of an Azure Storage SAS link (unlike the "sig" of a Google Books link, below).
  const sas = ['https://acct.blob.core.windows.net/c/b.pdf?sv=2022-11-02&sp=r&', 'si', 'g=AbC12dEf'].join('');
  const sasLink = await put(h, '/api/academic/jmcr-9-3-836', { baseHash: article.hash, item: academicInput(article, { pdf: sas }) });
  assertError(sasLink, 'invalid');
  assert.deepEqual(sasLink.data.fields, { pdf: 'ลิงก์นี้มีส่วนที่ดูเหมือนรหัสลับ (sig=) กรุณาลบส่วนนั้นออกก่อนบันทึก' });
  const undated = await put(h, '/api/academic/jmcr-9-3-836', { baseHash: article.hash, item: academicInput(article, { published: '' }) });
  assertError(undated, 'invalid');
  assert.deepEqual(undated.data.fields, { published: 'กรุณาใส่วันที่เผยแพร่' });
  assert.equal((await newCommits(h)).length, 0);

  // An ordinary Google Books link (with a bare "sig") is saved.
  const books = 'https://books.google.co.th/books?id=Ab12Cd34EfGH&pg=PA15&ots=aBcD12-x9Z&sig=AbC12dEf-g_HiJ3kL&hl=th';
  const saved = await put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { sources: [{ title: 'หนังสือ', url: books }] }) });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.deepEqual((await fileItems(h, 'teachers'))[0].sources, [{ title: 'หนังสือ', url: books }]);
});

test('an entry with a secret-looking value stored by hand stays saveable while that value is kept', async () => {
  // A hand-written bio whose link carries a key inside an attribute: the bio field shows only
  // the text, so a refusal would have no visible cause. Editing other fields must still work.
  const keyLink = ['https://maps.example.com/embed?q=wat&amp;', 'key=', 'abc123'].join('');
  const bio = `<p>ดูแผนที่ <a href="${keyLink}">ที่นี่</a></p>`;
  const teachers = [{ ...TEACHERS[0], bio }, TEACHERS[1], TEACHERS[2]];
  const h = await harness({ teachers });
  const mun = await find(h, 'teachers', 'luangpu-mun');
  assert.equal(mun.bioText, 'ดูแผนที่ ที่นี่');
  const res = await put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { summary: 'สรุปที่แก้แล้ว' }) });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const [stored] = await fileItems(h, 'teachers');
  assert.equal(stored.bio, bio, 'the stored HTML is kept as it is');
  assert.equal(stored.summary, 'สรุปที่แก้แล้ว');
  // Typing such a link into the bio is still refused.
  const typed = await put(h, '/api/teachers/luangpu-mun', {
    baseHash: res.data.item.hash,
    item: teacherInput(res.data.item, { bioText: 'ดูแผนที่ https://maps.example.com/embed?q=wat&key=abc123' }),
  });
  assertError(typed, 'invalid');
  assert.deepEqual(typed.data.fields, { bioText: 'ข้อความนี้มีส่วนที่ดูเหมือนรหัสลับ (key=) กรุณาลบส่วนนั้นออกก่อนบันทึก' });
});

test('a teacher with a source that has no link can be edited, and the source stays', async () => {
  const book = { title: 'มุตโตทัย (หนังสือฉบับพิมพ์)' };
  const teachers = [{ ...TEACHERS[0], sources: [...TEACHERS[0].sources, book] }, TEACHERS[1], TEACHERS[2]];
  const h = await harness({ teachers });
  const mun = await find(h, 'teachers', 'luangpu-mun');
  assert.deepEqual(mun.sources.at(-1), book);
  const res = await put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { summary: 'สรุปที่แก้แล้ว' }) });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual((await fileItems(h, 'teachers'))[0].sources, teachers[0].sources);
});

test('GitHub busy or briefly refusing: retried, then 503 busy or 502 github_unavailable', async () => {
  const h = await harness();
  const mun = await find(h, 'teachers', 'luangpu-mun');
  const body = { baseHash: mun.hash, item: teacherInput(mun, { role: 'ใหม่' }) };
  // A transient "Reference update failed" is tried again.
  h.gh.failNext('422-ref');
  const res = await put(h, '/api/teachers/luangpu-mun', body);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  // A branch that keeps moving: every attempt refused as not a fast forward.
  const next = { baseHash: res.data.item.hash, item: teacherInput(res.data.item, { role: 'อีกครั้ง' }) };
  for (let i = 0; i < 4; i++) h.gh.failNext('non-fast-forward');
  await captureConsole(async () => {
    assertError(await put(h, '/api/teachers/luangpu-mun', next), 'busy');
    h.gh.failNext('409', { on: 'POST /git/trees' });
    assertError(await put(h, '/api/teachers/luangpu-mun', next), 'github_unavailable');
  });
  assert.equal((await fileItems(h, 'teachers'))[0].role, 'ใหม่');
  assert.equal((await newCommits(h)).length, 1);
});

test('an audit failure after a successful commit is logged and the save still succeeds', async () => {
  const audit = {
    append: async () => {
      throw new Error(`audit down for ${EDITOR}`);
    },
    recent: async () => [],
    countSince: async () => 0,
  };
  let res;
  let h;
  const lines = await captureConsole(async () => {
    h = await harness({ audit });
    const mun = await find(h, 'teachers', 'luangpu-mun');
    res = await put(h, '/api/teachers/luangpu-mun', { baseHash: mun.hash, item: teacherInput(mun, { role: 'ใหม่' }) });
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.match(res.data.commitUrl, COMMIT_URL);
  assert.equal((await newCommits(h)).length, 1);
  assert.ok(lines.some((line) => line.includes('audit')));
  for (const line of lines) assert.ok(!line.includes(EDITOR), line);
});

// ---------------------------------------------------------------- the public repository

test('every commit is tagged, names only the entry id, and carries no email or name', async () => {
  const h = await harness();
  const views = Object.fromEntries((await list(h, 'teachers')).map((view) => [view.id, view]));
  const steps = [];
  const expectOk = async (label, promise) => {
    const res = await promise;
    assert.equal(res.status, 200, `${label}: ${JSON.stringify(res.data)}`);
    steps.push(label);
    h.advance(1000); // so the audit log has a clear order
    return res;
  };
  await expectOk('create', put(h, '/api/teachers/luangpu-thet', { baseHash: null, item: { name: 'หลวงปู่เทสก์ เทสรํสี', status: 'pending' } }));
  const updated = await expectOk('update', put(h, '/api/teachers/luangpu-mun', { baseHash: views['luangpu-mun'].hash, item: teacherInput(views['luangpu-mun'], { role: `แก้โดย ${EDITOR}` }) }, { email: SECOND }));
  const photo = await expectOk('photo', post(h, '/api/teachers/luangpu-mun/photo', { baseHash: updated.data.item.hash, imageBase64: b64(jpeg()), rightsConfirmed: true, rightsNote: `ส่งโดย ${EDITOR}` }));
  await expectOk('photo-delete', del(h, '/api/teachers/luangpu-mun/photo', { baseHash: photo.data.item.hash }));
  await expectOk('delete', del(h, '/api/teachers/luangpu-sao', { baseHash: views['luangpu-sao'].hash }));
  const [article] = await list(h, 'academic');
  await expectOk('article-update', put(h, '/api/academic/jmcr-9-3-836', { baseHash: article.hash, item: academicInput(article, { pages: '1-9' }) }));
  await expectOk('article-create', put(h, '/api/academic/new-article', { baseHash: null, item: { title: 'ใหม่', journal: 'วารสาร', authors: [{ name: 'ผู้แต่งใหม่' }], published: '2026-11-30' } }));

  const messages = (await newCommits(h)).map(messageOf);
  assert.equal(messages.length, steps.length, 'one commit per action');
  assert.deepEqual(messages, [
    '[content-admin] เพิ่มประวัติครูบาอาจารย์: luangpu-thet',
    '[content-admin] แก้ไขประวัติครูบาอาจารย์: luangpu-mun',
    '[content-admin] เปลี่ยนรูปครูบาอาจารย์: luangpu-mun',
    '[content-admin] ลบรูปครูบาอาจารย์: luangpu-mun',
    '[content-admin] ลบประวัติครูบาอาจารย์: luangpu-sao',
    '[content-admin] แก้ไขบทความวิชาการ: jmcr-9-3-836',
    '[content-admin] เพิ่มบทความวิชาการ: new-article',
  ]);
  for (const message of messages) {
    for (const personal of PERSONAL) assert.ok(!message.includes(personal), `${message} contains ${personal}`);
  }
  // The audit log has who did what (it stays private).
  const audit = await h.audit.recent(10);
  assert.deepEqual(audit.map((e) => e.action).reverse(), ['create', 'update', 'photo', 'photo-delete', 'delete', 'update', 'create']);
  assert.deepEqual(audit.map((e) => e.email).reverse(), [EDITOR, SECOND, EDITOR, EDITOR, EDITOR, EDITOR, EDITOR]);
  for (const entry of audit) assert.match(entry.commitSha, /^[0-9a-f]{40}$/);
});
