// The content admin application (DESIGN.md §5, §6, §11 and §12).
//
// createApp({ env, fetchImpl, now, verifier, repo, audit }) returns { fetch(request, ctx) }.
// Production passes only `env`; tests and the dev server inject Access, GitHub and
// the audit log. Every request goes through the same pipeline:
//
//   1. configuration check (fail closed)      -> 503 not_configured
//   2. Access token from Cf-Access-Jwt-Assertion, then the EDITOR_EMAILS allowlist
//                                             -> 401 unauthenticated / 403 not_editor
//   3. CSRF checks for POST, PUT and DELETE   -> 403 csrf
//   4. body read with a hard byte limit       -> 413 too_large
//   5. write rate limit from the audit log    -> 429 rate_limited
//   6. route: /api/* to the handlers (unknown -> 404 not_found), anything else to
//      env.ASSETS with the UI headers
//
// Each write is one commit through src/github.js. Concurrency is per entry: the
// change is applied to the file at the current head, and the commit loop re-applies
// it when the head moves. Commit messages name only the entry id, never a person.
// A write runs under ctx.waitUntil, so the commit and its audit entry finish even when
// the editor's connection drops meanwhile; a save sent again whose result is already
// stored answers 200 with commitUrl null instead of 409 (DESIGN.md §6).
// An issue of the club's journal is saved with its two cover files, in the same commit (§11.1),
// and so is the home page banner with its two image files (§11.2).

import { KINDS, parseContentFile, serializeContentFile, entryHash, orderKeys } from './codec.js';
import { articleHtmlToText, paragraphsToText } from './text.js';
import {
  validateAcademic, validateActivity, validateArticle, validateClubJournal, validateHomeBanner, validateId, validateJournal,
  validateTextSlot,
  validateMedia, validateTeacher, validateTeaching,
} from './validate.js';
import { createRepoClient, GitHubError } from './github.js';
import { createAccessVerifier, normalizeTeamDomain, parseEditorEmails } from './auth.js';
import {
  ApiError,
  invalid,
  isErrorCode,
  jsonResponse,
  errorResponse,
  uiErrorResponse,
  withUiHeaders,
  readBodyLimited,
  parseJsonObject,
} from './http.js';
import { parseImageUpload } from './image.js';
import { HOME_BANNER, TEXT_KINDS, bannerSmallHeight, cleanLine, linkedFrom } from '../public/rules.js';

const DEFAULT_SITE_URL = 'https://kammathanclub.com';
const WRITE_METHODS = new Set(['POST', 'PUT', 'DELETE']);
// A 512,000-byte photo is 682,668 characters of base64; with the rest of its JSON body it stays
// far below 1,000,000. A save is largest when every field is at its maximum in Thai (3 bytes a
// character in UTF-8) and every link is 2,000 characters of Thai: about 401 KB for a teacher
// (30 source links) and 452 KB for a journal (60 related and other links), the largest kind.
// A save of the club's journal carries its two covers (at most 2 × 307,200 bytes, 819,200
// characters of base64) and its table of contents (at most 30 rows), so it has the photo limit:
// about 883 KB at its largest. So does a save of the home page banner with its two files (at
// most 460,800 + 184,320 bytes, 860,160 characters of base64): about 862 KB at its largest.
// test/kinds.test.mjs builds such a save for every kind and checks that it fits with room to spare.
export const PHOTO_BODY_LIMIT = 1000000;
export const WRITE_BODY_LIMIT = 600000;
const RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const HISTORY_DEFAULT = 50;
const HISTORY_MAX = 100;

// Longest id per kind, for the Thai message (the rule itself is validateId, DESIGN.md §7).
const ID_MAX = {
  teachers: 60, academic: 80, journals: 60, media: 80, activities: 80, articles: 80, teachings: 60, 'club-journal': 20,
  'home-banner': 20, 'site-text': 60, 'page-text': 60, 'journal-text': 60,
};
const HASH_PATTERN = /^[0-9a-f]{32}$/i;

// Photos (DESIGN.md §11). Only a plain relative path inside the teachers' photo
// folder is ever deleted; a segment cannot start with a dot, so ".." is impossible.
const PHOTO_DIR = 'assets/images/teachers/';
const PHOTO_FILE = /^assets\/images\/teachers\/(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)*[A-Za-z0-9][A-Za-z0-9._-]*$/;
const RIGHTS_NOTE_MAX = 300;

// The club journal's covers (DESIGN.md §11.1): two JPEGs per issue, at the names the site builds
// from the issue's id (js/journals.js coverSrc). They come in the issue's save ({ cover }), are
// committed with it, and are deleted with it. The editor UI makes both sizes from one picked image.
const COVER_DIR = 'assets/images/journals/';
const COVER_SIZES = Object.freeze([
  Object.freeze({ key: 'image906', width: 906, height: 1280 }),
  Object.freeze({ key: 'image453', width: 453, height: 640 }),
]);
/** Each cover file at most 300 KB after decoding. */
export const COVER_MAX_BYTES = 307200;
const coverPath = (id, width) => `${COVER_DIR}${id}-${width}.jpg`;

// The home page banner (DESIGN.md §11.2): one entry, HOME_BANNER.id, and two JPEGs of the same
// shape at the names js/home.js builds from its id. They come in the banner's save ({ banner })
// and are committed with it. The entry stores the large file's width and height and its version
// `v` (the first 8 characters of its git blob id), which the site adds to the image links (?v=…):
// a page with the new entry then never gets an older image a browser or cache kept under the same
// file name. The banner is never deleted, and it has no other id (matchRoute).
const BANNER_DIR = 'assets/images/home/';
const bannerPath = (id, width) => `${BANNER_DIR}${id}-${width}.jpg`;
const BANNER_VERSION = /^[0-9a-f]{8}$/;

// The fields a client may send (TeacherInput, AcademicInput, …). Everything else in the body is
// ignored, so `image`, `featured`, `src` and unknown keys stay server-owned. `sample` is an input
// so the club can mark a demo entry as its own; a new entry never is one (CREATE_FIXED).
const INPUT_KEYS = {
  teachers: ['name', 'fullName', 'role', 'born', 'bornPlace', 'ordained', 'died', 'age', 'temple',
    'summary', 'status', 'bioText', 'teachingText', 'works', 'disciples', 'sources'],
  academic: ['type', 'title', 'titleEn', 'authors', 'journal', 'volume', 'issue', 'issueMonths',
    'pages', 'published', 'issn', 'keywords', 'summary', 'url', 'pdf', 'rights'],
  journals: ['name', 'nameEn', 'office', 'issn', 'frequency', 'field', 'tci', 'language', 'scope',
    'related', 'links', 'url', 'currentUrl', 'archiveUrl', 'checked'],
  media: ['type', 'title', 'speaker', 'duration', 'recorded', 'source', 'description', 'youtubeId', 'sample'],
  activities: ['title', 'date', 'endDate', 'time', 'location', 'description', 'status', 'link', 'sample'],
  articles: ['title', 'topic', 'tags', 'author', 'teacher', 'source', 'sources', 'date', 'excerpt', 'bodyText', 'sample'],
  teachings: ['pali', 'thai', 'source', 'topic'],
  // volume and number are read on create only: they make the id (validateClubJournal).
  'club-journal': ['volume', 'number', 'year', 'months', 'scene', 'link', 'contents'],
  // width, height and v come from the banner's image files (readBanner), never from the input.
  'home-banner': ['alt'],
  // A text spot's page, label and format are set with the page's HTML and never change here.
  'site-text': ['text'],
  'page-text': ['text'],
  'journal-text': ['text'],
};

// Stored keys that come from those inputs (bioText -> bio, teachingText -> teaching).
const INPUT_STORED_KEYS = {
  teachers: new Set(['name', 'fullName', 'role', 'born', 'bornPlace', 'ordained', 'died', 'age',
    'temple', 'summary', 'status', 'bio', 'teaching', 'works', 'disciples', 'sources']),
  academic: new Set(INPUT_KEYS.academic),
  journals: new Set(INPUT_KEYS.journals),
  media: new Set(INPUT_KEYS.media),
  activities: new Set(INPUT_KEYS.activities),
  articles: new Set(['title', 'topic', 'tags', 'author', 'teacher', 'source', 'sources', 'date', 'excerpt', 'body', 'sample']),
  teachings: new Set(INPUT_KEYS.teachings),
  'club-journal': new Set(INPUT_KEYS['club-journal']),
  'home-banner': new Set(INPUT_KEYS['home-banner']),
  'site-text': new Set(['text']),
  'page-text': new Set(['text']),
  'journal-text': new Set(['text']),
};

// What a new entry gets for the stored keys that are not inputs (photos), and `sample` false: a
// new entry is the club's own content, never demo content. The site's own defaults.
const CREATE_FIXED = {
  teachers: { featured: false, image: null },
  media: { src: null, poster: null, sample: false },
  activities: { image: null, sample: false },
  articles: { image: null, featured: false, sample: false },
};

// Where a new entry goes in its file, and so in the admin's list. The site lists academic articles,
// media and the home page's teachings in file order (the home page shows the first three
// teachings), so a new one goes first. It sorts articles, activities and the club's journal
// itself; a new one goes first in the file all the same (the club journal's file lists the newest
// issue first). Teachers and journals go last.
const NEW_FIRST = new Set(['academic', 'media', 'activities', 'articles', 'teachings', 'club-journal']);

const VALIDATORS = {
  teachers: validateTeacher,
  academic: validateAcademic,
  journals: validateJournal,
  media: validateMedia,
  activities: validateActivity,
  articles: validateArticle,
  teachings: validateTeaching,
  'club-journal': validateClubJournal,
  'home-banner': validateHomeBanner,
  'site-text': validateTextSlot('site-text'),
  'page-text': validateTextSlot('page-text'),
  'journal-text': validateTextSlot('journal-text'),
};

// Thai commit subjects. The message is "[content-admin] <subject>: <id>".
const COMMIT_SUBJECTS = {
  teachers: {
    create: 'เพิ่มประวัติครูบาอาจารย์',
    update: 'แก้ไขประวัติครูบาอาจารย์',
    delete: 'ลบประวัติครูบาอาจารย์',
    photo: 'เปลี่ยนรูปครูบาอาจารย์',
    'photo-delete': 'ลบรูปครูบาอาจารย์',
  },
  academic: {
    create: 'เพิ่มบทความวิชาการ',
    update: 'แก้ไขบทความวิชาการ',
    delete: 'ลบบทความวิชาการ',
  },
  journals: { create: 'เพิ่มวารสารวิชาการ', update: 'แก้ไขวารสารวิชาการ', delete: 'ลบวารสารวิชาการ' },
  media: { create: 'เพิ่มสื่อธรรมะ', update: 'แก้ไขสื่อธรรมะ', delete: 'ลบสื่อธรรมะ' },
  activities: { create: 'เพิ่มกิจกรรม', update: 'แก้ไขกิจกรรม', delete: 'ลบกิจกรรม' },
  articles: { create: 'เพิ่มบทความธรรมะ', update: 'แก้ไขบทความธรรมะ', delete: 'ลบบทความธรรมะ' },
  teachings: { create: 'เพิ่มพุทธพจน์', update: 'แก้ไขพุทธพจน์', delete: 'ลบพุทธพจน์' },
  'club-journal': { create: 'เพิ่มวารสารของชมรม', update: 'แก้ไขวารสารของชมรม', delete: 'ลบวารสารของชมรม' },
  // The banner is never deleted (matchRoute).
  'home-banner': { create: 'ตั้งภาพหน้าแรก', update: 'แก้ไขภาพหน้าแรก' },
  // Text spots are only updated (matchRoute).
  'site-text': { update: 'แก้ไขข้อมูลทั่วไปของเว็บไซต์' },
  'page-text': { update: 'แก้ไขข้อความหน้าเว็บ' },
  'journal-text': { update: 'แก้ไขข้อความเกี่ยวกับวารสาร' },
};

// Thai messages for request-level `fields` (field content rules live in validate.js).
const FIELD_MESSAGES = {
  idMismatch: 'รหัสในข้อมูลไม่ตรงกับรายการที่แก้ไข',
  baseHash: 'ข้อมูลอ้างอิงของรายการไม่ถูกต้อง กรุณาโหลดข้อมูลล่าสุด',
  item: 'ไม่พบข้อมูลที่จะบันทึก',
  rightsConfirmed: 'กรุณายืนยันว่าชมรมมีสิทธิ์ใช้รูปนี้',
  rightsNote: 'ที่มาของรูปต้องยาวไม่เกิน 300 ตัวอักษร',
  coverRequired: 'กรุณาเลือกภาพปก',
  cover: 'ข้อมูลภาพปกไม่ถูกต้อง กรุณาเลือกภาพปกใหม่',
  coverSize: (width, height, message) => `ภาพปกขนาด ${width} × ${height} พิกเซล: ${message}`,
  coverDimensions: 'ขนาดภาพไม่ตรง กรุณาเลือกภาพปกใหม่',
  bannerRequired: 'กรุณาเลือกภาพแบนเนอร์',
  banner: 'ข้อมูลภาพแบนเนอร์ไม่ถูกต้อง กรุณาเลือกภาพใหม่',
  bannerSize: (width, message) => `ภาพแบนเนอร์ขนาดกว้าง ${width.toLocaleString('en-US')} พิกเซล: ${message}`,
  bannerDimensions: 'ขนาดหรือสัดส่วนของภาพไม่ตรง กรุณาเลือกภาพใหม่',
  // An issue's link to a file of the site that the repository does not have.
  linkMissing: 'ไม่พบไฟล์นี้ในเว็บไซต์ กรุณาตรวจที่อยู่ไฟล์ หรือแจ้งผู้ดูแลระบบให้นำไฟล์ขึ้นเว็บไซต์ก่อน',
};

/** Thrown inside a commit's apply() when the change would leave the file as it is. */
class Unchanged extends Error {
  constructor(entry) {
    super('unchanged');
    this.name = 'Unchanged';
    this.entry = entry;
  }
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isHash(value) {
  return typeof value === 'string' && HASH_PATTERN.test(value);
}

/** SITE_URL without a trailing slash; the production URL when missing or not http(s). */
function normalizeSiteUrl(value) {
  try {
    const url = new URL(text(value) || DEFAULT_SITE_URL);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return DEFAULT_SITE_URL;
    return (url.origin + url.pathname).replace(/\/+$/, '');
  } catch {
    return DEFAULT_SITE_URL;
  }
}

/** Reads env once. `ok` is false when anything needed is missing (fail closed). */
function readConfig(env, { repoInjected, auditInjected }) {
  const config = {
    teamDomain: normalizeTeamDomain(env.ACCESS_TEAM_DOMAIN),
    audience: text(env.ACCESS_AUD),
    token: text(env.REPO_TOKEN),
    editors: parseEditorEmails(env.EDITOR_EMAILS),
    owner: text(env.GITHUB_OWNER),
    repo: text(env.GITHUB_REPO),
    branch: text(env.GITHUB_BRANCH) || 'main',
    siteUrl: normalizeSiteUrl(env.SITE_URL),
  };
  config.ok = Boolean(config.teamDomain && config.audience && config.token && config.editors.size > 0);
  // Without injected fakes, the GitHub coordinates and the AUDIT binding are needed too.
  if (!repoInjected && !(config.owner && config.repo)) config.ok = false;
  if (!auditInjected && !(env.AUDIT && typeof env.AUDIT.idFromName === 'function')) config.ok = false;
  return config;
}

/** True for local development hosts, where the expected Origin is the request's own. */
function isLocalHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname.endsWith('.localhost');
}

/** `application/json`, optionally with `charset=utf-8`, and nothing else. */
function isJsonContentType(value) {
  if (typeof value !== 'string') return false;
  const [type, ...params] = value.split(';');
  if (type.trim().toLowerCase() !== 'application/json') return false;
  return params.every((param) => /^\s*charset\s*=\s*"?utf-8"?\s*$/i.test(param));
}

/** CSRF rules for POST, PUT and DELETE (DESIGN.md §5 step 3). */
function checkCsrf(request, url) {
  const headers = request.headers;
  if (headers.get('x-content-admin') !== '1') throw new ApiError('csrf');
  if (!isJsonContentType(headers.get('content-type'))) throw new ApiError('csrf');
  const origin = headers.get('origin');
  const expected = isLocalHost(url.hostname) ? url.origin : 'https://' + url.host;
  if (origin !== null && origin !== expected) throw new ApiError('csrf');
  const site = headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') throw new ApiError('csrf');
}

/** Matches an /api/ path and method to a route, or null. */
function matchRoute(method, pathname) {
  const parts = pathname.split('/').slice(2); // drop '' and 'api'
  const [section, id, sub] = parts;
  if (parts.length === 1 && section === 'session') return method === 'GET' ? { name: 'session' } : null;
  if (parts.length === 1 && section === 'history') return method === 'GET' ? { name: 'history' } : null;
  if (!Object.hasOwn(KINDS, section)) return null;
  const kind = section;
  if (parts.length === 1) return method === 'GET' ? { name: 'list', kind } : null;
  if (parts.length === 2) {
    // The home page banner is one fixed entry: it is saved under HOME_BANNER.id only, never deleted.
    if (kind === 'home-banner' && (method !== 'PUT' || id !== HOME_BANNER.id)) return null;
    // A text spot of the pages is only ever changed: never added (validateTextSlot) or deleted.
    if (TEXT_KINDS.includes(kind) && method !== 'PUT') return null;
    if (method === 'PUT') return { name: 'put', kind, id };
    if (method === 'DELETE') return { name: 'delete', kind, id };
    return null;
  }
  if (parts.length === 3 && kind === 'teachers' && sub === 'photo') {
    if (method === 'POST') return { name: 'photo', kind, id };
    if (method === 'DELETE') return { name: 'photoDelete', kind, id };
  }
  return null;
}

/** 400 `invalid` unless the path's `id` passes the id rule for `kind`. */
function checkId(kind, id) {
  if (!validateId(id, kind)) {
    throw invalid({ id: `ใช้ได้เฉพาะ a–z ตัวเลข และขีดกลาง ยาว 3–${ID_MAX[kind]} ตัวอักษร` });
  }
}

function commitMessage(kind, action, id) {
  return `[content-admin] ${COMMIT_SUBJECTS[kind][action]}: ${id}`;
}

/**
 * The photo source note, normalized like a single-line field (cleanLine, DESIGN.md §7), which is
 * also how the editor UI reads and measures it; null when it is not text or too long.
 */
function cleanNote(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  const note = cleanLine(value);
  return note.length > RIGHTS_NOTE_MAX ? null : note;
}

/** yyyymmddhhmmss in UTC. */
function timestamp(ms) {
  const d = new Date(ms);
  const two = (n) => String(n).padStart(2, '0');
  return String(d.getUTCFullYear()).padStart(4, '0') + two(d.getUTCMonth() + 1) + two(d.getUTCDate()) +
    two(d.getUTCHours()) + two(d.getUTCMinutes()) + two(d.getUTCSeconds());
}

/** `bytes` random bytes as lowercase hex. */
function randomHex(bytes) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * A new photo path, assets/images/teachers/<id>-<yyyymmddhhmmss>-<6 hex>.<ext>, never one in
 * use. The random part keeps two uploads within the same second (or two Worker instances) apart.
 */
function photoPath(id, ext, atMs, taken) {
  for (let i = 0; i < 20; i++) {
    const path = `${PHOTO_DIR}${id}-${timestamp(atMs)}-${randomHex(3)}.${ext}`;
    if (!taken.has(path)) return path;
  }
  throw new Error('no free photo file name');
}

/**
 * The photo file to delete with a change, or null. Only a file inside the photo
 * folder, that no remaining entry still uses, and that exists at the head (GitHub
 * refuses to delete a missing path). Existence comes from the folder listing: the
 * photo itself is never downloaded, however large a hand-added file is.
 */
async function removablePhoto(existsAt, image, remaining) {
  if (typeof image !== 'string' || image.length > 300 || !PHOTO_FILE.test(image)) return null;
  if (remaining.some((entry) => entry && entry.image === image)) return null;
  return (await existsAt(image)) ? image : null;
}

/**
 * The covers of a club journal save: [{ path, base64, blobSha }] for both sizes, null when the
 * save sends none (an update that keeps the covers), or a 400 `invalid` with `fields.cover`. A new
 * issue needs them. Each is a JPEG of exactly its size, at most COVER_MAX_BYTES.
 */
async function readCovers(cover, id, isCreate) {
  if (cover === undefined || cover === null) {
    if (isCreate) throw invalid({ cover: FIELD_MESSAGES.coverRequired });
    return null;
  }
  if (!isPlainObject(cover)) throw invalid({ cover: FIELD_MESSAGES.cover });
  const files = [];
  for (const { key, width, height } of COVER_SIZES) {
    const upload = parseImageUpload(cover[key], { maxBytes: COVER_MAX_BYTES });
    if (!upload.ok) throw invalid({ cover: FIELD_MESSAGES.coverSize(width, height, upload.message) });
    if (upload.width !== width || upload.height !== height) {
      throw invalid({ cover: FIELD_MESSAGES.coverSize(width, height, FIELD_MESSAGES.coverDimensions) });
    }
    files.push({ path: coverPath(id, width), base64: upload.base64, blobSha: await gitBlobSha(upload.bytes) });
  }
  return files;
}

/**
 * The image files of a banner save (DESIGN.md §11.2): { files, fields }, where files are
 * [{ path, base64, blobSha }] for the large and the small file and fields are the entry's
 * { width, height, v } from the large one; null when the save sends none (an update that keeps
 * the image); or a 400 `invalid` with `fields.banner`. A new banner needs them. Each is a JPEG of
 * at most its HOME_BANNER.files bytes: the large one 2000 px wide and HOME_BANNER.minHeight to
 * maxHeight px high, the small one 1000 px wide and half as high (bannerSmallHeight).
 */
async function readBanner(banner, id, isCreate) {
  if (banner === undefined || banner === null) {
    if (isCreate) throw invalid({ banner: FIELD_MESSAGES.bannerRequired });
    return null;
  }
  if (!isPlainObject(banner)) throw invalid({ banner: FIELD_MESSAGES.banner });
  const [large, small] = HOME_BANNER.files;
  // `height` is the small file's (undefined for the large one, which may be any allowed height).
  const read = (file, height) => {
    const upload = parseImageUpload(banner[file.key], { maxBytes: file.maxBytes, maxSide: large.width });
    if (!upload.ok) throw invalid({ banner: FIELD_MESSAGES.bannerSize(file.width, upload.message) });
    const heightOk = height === undefined
      ? upload.height >= HOME_BANNER.minHeight && upload.height <= HOME_BANNER.maxHeight
      : upload.height === height;
    if (upload.width !== file.width || !heightOk) {
      throw invalid({ banner: FIELD_MESSAGES.bannerSize(file.width, FIELD_MESSAGES.bannerDimensions) });
    }
    return upload;
  };
  const big = read(large);
  const little = read(small, bannerSmallHeight(big.height));
  const files = [];
  for (const [file, upload] of [[large, big], [small, little]]) {
    files.push({ path: bannerPath(id, file.width), base64: upload.base64, blobSha: await gitBlobSha(upload.bytes) });
  }
  return { files, fields: { width: big.width, height: big.height, v: files[0].blobSha.slice(0, 8) } };
}

/** The git blob id of `bytes` (SHA-1 of "blob <length>\0" and the bytes), as GitHub lists it. */
async function gitBlobSha(bytes) {
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const data = new Uint8Array(head.length + bytes.length);
  data.set(head);
  data.set(bytes, head.length);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', data));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** True when every image file of `images` (covers or a banner's files, or none) is at the head exactly as sent. */
async function imagesStored(images, shaAt) {
  for (const file of images || []) if ((await shaAt(file.path)) !== file.blobSha) return false;
  return true;
}

/** True for an issue link to a file of this site (assets/…), not an https link. */
function isSiteFileLink(link) {
  return typeof link === 'string' && link !== '' && !/^[a-z][a-z0-9+.-]*:/i.test(link);
}

function htmlToText(html) {
  if (typeof html !== 'string' || html === '') return { text: '', hasMarkup: false };
  const parts = paragraphsToText(html);
  return { text: typeof parts.text === 'string' ? parts.text : '', hasMarkup: Boolean(parts.hasMarkup) };
}

/** Logs an unexpected error by name and stack frames only: no message, body or email. */
function logInternal(err) {
  const name = err && err.name ? String(err.name) : typeof err;
  const frames = err && typeof err.stack === 'string'
    ? err.stack.split('\n').filter((line) => /^\s*at\s/.test(line)).slice(0, 8).join('\n')
    : '';
  console.error('content-admin: internal error', name, frames);
}

/** Maps a thrown value to an ApiError, or null for an unexpected error (500). */
function toApiError(err) {
  if (err instanceof ApiError) return err;
  if (!err || typeof err !== 'object') return null;
  if (err.name === 'FormatError') return new ApiError('format');
  // GitHubError (github_auth, github_unavailable, conflict) and other coded errors.
  if (isErrorCode(err.code) && err.code !== 'internal') return new ApiError(err.code, { fields: err.fields });
  return null;
}

/**
 * Builds the application.
 *
 * @param {object} options
 * @param {object} options.env       Worker env (vars, secrets, ASSETS and AUDIT bindings)
 * @param {Function} [options.fetchImpl] fetch for Access certs and GitHub
 * @param {() => number} [options.now] clock in milliseconds
 * @param {{ verify(token): Promise<{ email, sub }> }} [options.verifier]
 * @param {{ readFile, commitChanges }} [options.repo]
 * @param {{ append, recent, countSince }} [options.audit]
 * @returns {{ fetch(request: Request, ctx?: { waitUntil(promise): void }): Promise<Response> }}
 */
export function createApp({ env = {}, fetchImpl, now = () => Date.now(), verifier, repo, audit } = {}) {
  const doFetch = fetchImpl || ((input, init) => fetch(input, init));
  const config = readConfig(env, { repoInjected: Boolean(repo), auditInjected: Boolean(audit) });
  let verifierInstance = verifier || null;
  let repoInstance = repo || null;

  function getVerifier() {
    if (!verifierInstance) {
      verifierInstance = createAccessVerifier({
        teamDomain: config.teamDomain,
        audience: config.audience,
        fetchImpl: doFetch,
        now,
      });
    }
    return verifierInstance;
  }

  function getRepo() {
    if (!repoInstance) {
      repoInstance = createRepoClient({
        token: config.token,
        owner: config.owner,
        repo: config.repo,
        branch: config.branch,
        fetchImpl: doFetch,
      });
    }
    return repoInstance;
  }

  // A Durable Object stub per use: stubs are cheap, and request-scoped in Workers.
  function getAudit() {
    return audit || env.AUDIT.get(env.AUDIT.idFromName('main'));
  }

  function commitUrlFor(sha) {
    if (typeof sha !== 'string' || !/^[0-9a-f]{7,64}$/i.test(sha) || !config.owner || !config.repo) return null;
    return `https://github.com/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/commit/${sha}`;
  }

  function imageUrlFor(image) {
    if (typeof image !== 'string' || image.trim() === '') return null;
    if (/^https:\/\//i.test(image)) return image;
    return config.siteUrl + '/' + image.replace(/^\/+/, '');
  }

  // ---- views -------------------------------------------------------------

  /** TeacherView: stored fields except bio/teaching, plus hash, texts and imageUrl. */
  async function teacherView(entry) {
    const { bio, teaching, ...rest } = entry;
    const bioParts = htmlToText(bio);
    const teachingParts = htmlToText(teaching);
    return {
      ...rest,
      hash: await entryHash(entry),
      bioText: bioParts.text,
      bioHasMarkup: bioParts.hasMarkup,
      teachingText: teachingParts.text,
      teachingHasMarkup: teachingParts.hasMarkup,
      imageUrl: imageUrlFor(entry.image),
    };
  }

  /** AcademicView: every stored field plus hash. */
  async function academicView(entry) {
    return { ...entry, hash: await entryHash(entry) };
  }

  /** JournalView: related links as { title, link } (a site page's href or the journal's url). */
  async function journalView(entry) {
    const related = Array.isArray(entry.related)
      ? entry.related.map((r) => (isPlainObject(r) ? { title: r.title ?? '', link: r.href || r.url || '' } : r))
      : entry.related;
    return { ...entry, ...(related !== undefined ? { related } : {}), hash: await entryHash(entry) };
  }

  /** ActivityView: status "auto" for a stored null (the site works it out from the dates). */
  async function activityView(entry) {
    return { ...entry, status: entry.status ?? 'auto', hash: await entryHash(entry) };
  }

  /** ArticleView: every stored field except body, plus hash, bodyText and bodyHasMarkup. */
  async function articleView(entry) {
    const { body, ...rest } = entry;
    const parts = articleHtmlToText(body);
    return { ...rest, hash: await entryHash(entry), bodyText: parts.text, bodyHasMarkup: parts.hasMarkup };
  }

  /** ClubJournalView: every stored field plus hash and the small cover's URL on the site. */
  async function clubJournalView(entry) {
    const coverUrl = validateId(entry.id, 'club-journal') ? `${config.siteUrl}/${coverPath(entry.id, 453)}` : null;
    return { ...entry, hash: await entryHash(entry), coverUrl };
  }

  /**
   * HomeBannerView: every stored field plus hash and the small file's URL on the site, with its
   * version and `admin=1`. The admin may load a new version's link before the site has the new
   * file (in the 2–10 minutes it redeploys); with `admin=1` it never caches the old image under
   * the link the home page uses.
   */
  async function homeBannerView(entry) {
    const query = typeof entry.v === 'string' && BANNER_VERSION.test(entry.v) ? `?v=${entry.v}&admin=1` : '?admin=1';
    const imageUrl = validateId(entry.id, 'home-banner')
      ? `${config.siteUrl}/${bannerPath(entry.id, HOME_BANNER.files[1].width)}${query}`
      : null;
    return { ...entry, hash: await entryHash(entry), imageUrl };
  }

  const VIEWS = {
    teachers: teacherView,
    academic: academicView,
    journals: journalView,
    media: academicView,
    activities: activityView,
    articles: articleView,
    teachings: academicView,
    'club-journal': clubJournalView,
    'home-banner': homeBannerView,
    'site-text': academicView,
    'page-text': academicView,
    'journal-text': academicView,
  };

  function toView(kind, entry) {
    // The view is built from the entry exactly as it is stored (a JSON round trip).
    const stored = JSON.parse(JSON.stringify(entry));
    return VIEWS[kind](stored);
  }

  // ---- reading and changing content files ---------------------------------

  async function readEntries(kind) {
    const file = await getRepo().readFile(KINDS[kind].path);
    if (!file || typeof file.text !== 'string') throw new ApiError('format');
    return parseContentFile(file.text, KINDS[kind].global);
  }

  async function readEntriesAt(readAt, kind) {
    const file = await readAt(KINDS[kind].path);
    if (!file || typeof file.text !== 'string') throw new ApiError('format');
    return parseContentFile(file.text, KINDS[kind].global);
  }

  function contentFile(kind, header, items) {
    return { path: KINDS[kind].path, text: serializeContentFile(header, KINDS[kind].global, items) };
  }

  /** Finds the entry by id at the head: { index, existing } (index -1 and null when it is not there). */
  function findEntry(items, id) {
    let index = -1;
    for (let i = 0; i < items.length; i++) {
      if (!items[i] || items[i].id !== id) continue;
      if (index !== -1) throw new ApiError('format'); // the same id twice: a hand edit to fix
      index = i;
    }
    return { index, existing: index === -1 ? null : items[index] };
  }

  /**
   * The per-entry concurrency rules: null when the change may go ahead, else the 409 code
   * (exists, gone or conflict) it would get.
   */
  async function concurrencyProblem(existing, { isCreate, baseHash }) {
    if (isCreate) return existing ? 'exists' : null;
    if (!existing) return 'gone';
    const current = String(await entryHash(existing)).toLowerCase();
    return current === baseHash.toLowerCase() ? null : 'conflict';
  }

  /** Finds the entry and applies the concurrency rules; throws the 409 ApiError. */
  async function locate(items, id, options) {
    const found = findEntry(items, id);
    const problem = await concurrencyProblem(found.existing, options);
    if (problem) throw new ApiError(problem);
    return found;
  }

  /** The client's input fields only. `id` is sent to the validator on create. */
  function pickInput(kind, item, id, isCreate) {
    const input = isCreate ? { id } : {};
    for (const key of INPUT_KEYS[kind]) {
      if (Object.hasOwn(item, key)) input[key] = item[key];
    }
    return input;
  }

  /**
   * Final guards on a validated entry: server-owned keys (id, image, featured and
   * unknown keys) keep their stored values; a new entry gets featured: false and
   * image: null (teachers) and the canonical key order.
   */
  function finalizeEntry(kind, value, existing, isCreate, id) {
    if (!isPlainObject(value)) throw new Error('validator returned no entry');
    let entry = { ...value };
    const fromInput = INPUT_STORED_KEYS[kind];
    if (isCreate) {
      for (const key of Object.keys(entry)) {
        if (key !== 'id' && !fromInput.has(key)) delete entry[key];
      }
      entry.id = id;
      if (Object.hasOwn(CREATE_FIXED, kind)) Object.assign(entry, CREATE_FIXED[kind]);
      const ordered = orderKeys(entry, kind);
      if (isPlainObject(ordered)) entry = ordered;
    } else {
      if (entry.id !== id) throw new Error('validator changed the id');
      for (const key of Object.keys(existing)) {
        if (!fromInput.has(key)) entry[key] = existing[key];
      }
      for (const key of Object.keys(entry)) {
        if (!fromInput.has(key) && !Object.hasOwn(existing, key)) delete entry[key];
      }
    }
    return entry;
  }

  /** One commit. Resolves to { commitSha, commitUrl, result } or { unchanged, entry }. */
  async function commit(kind, action, id, apply) {
    try {
      const { commitSha, commitUrl, result } = await getRepo().commitChanges({
        message: commitMessage(kind, action, id),
        apply,
      });
      return { commitSha, commitUrl, result };
    } catch (err) {
      if (err instanceof Unchanged) return { unchanged: true, entry: err.entry };
      throw err;
    }
  }

  /** Audit entry after a successful commit. A failure is logged, never returned. */
  async function record(email, kind, id, action, commitSha, note) {
    try {
      await getAudit().append({ email, kind, id, action, commitSha: commitSha || null, note: note || undefined });
    } catch (err) {
      console.error('content-admin: audit append failed after a commit', err && err.name ? String(err.name) : '');
    }
  }

  // ---- handlers -------------------------------------------------------------

  async function handleSession({ email }) {
    return jsonResponse({ email, siteUrl: config.siteUrl });
  }

  async function handleList({ kind }) {
    const { items } = await readEntries(kind);
    const views = await Promise.all(items.map((entry) => toView(kind, entry)));
    return jsonResponse({ items: views });
  }

  async function handlePut({ kind, id, email, body }) {
    checkId(kind, id);
    const { baseHash, item } = body;
    const isCreate = baseHash === null;
    const fields = {};
    if (!isCreate && !isHash(baseHash)) fields.baseHash = FIELD_MESSAGES.baseHash;
    if (!isPlainObject(item)) fields.item = FIELD_MESSAGES.item;
    else if (![undefined, null, '', id].includes(item.id)) fields.id = FIELD_MESSAGES.idMismatch;
    if (Object.keys(fields).length > 0) throw invalid(fields);

    const input = pickInput(kind, item, id, isCreate);
    const action = isCreate ? 'create' : 'update';
    // Image files saved with the entry, in the same commit: an issue's covers, or the banner's files.
    const covers = kind === 'club-journal' ? await readCovers(body.cover, id, isCreate) : null;
    const banner = kind === 'home-banner' ? await readBanner(body.banner, id, isCreate) : null;
    const images = covers || (banner ? banner.files : null);
    const outcome = await commit(kind, action, id, async ({ readAt, existsAt, shaAt }) => {
      const { header, items } = await readEntriesAt(readAt, kind);
      const { index, existing } = findEntry(items, id);
      const problem = await concurrencyProblem(existing, { isCreate, baseHash });
      if (problem === 'gone') throw new ApiError('gone');
      // On `exists` or `conflict` the change is still worked out: when its result is exactly the
      // stored entry (the same save sent again after its answer was lost, or the same change made
      // by someone else), nothing needs doing and the answer is 200 "unchanged". Otherwise 409.
      // A repeated create is worked out as a create, so it compares against a fresh entry.
      const base = problem === 'exists' ? null : existing;
      const checked = VALIDATORS[kind](structuredClone(input), {
        existing: base ? structuredClone(base) : null,
        isCreate: !base,
        id,
      });
      if (!checked || checked.ok !== true) {
        if (problem) throw new ApiError(problem);
        throw invalid(checked && checked.fields ? checked.fields : {});
      }
      let entry = finalizeEntry(kind, checked.value, base, !base, id);
      // A banner's new image gives the entry its size and version (a new entry gets them after alt,
      // in the canonical order; an existing one keeps its key order).
      if (banner) entry = { ...entry, ...banner.fields };
      // Images sent with it change nothing either when they are stored exactly so (same git blob ids).
      if (existing && JSON.stringify(entry) === JSON.stringify(existing) && (await imagesStored(images, shaAt))) {
        throw new Unchanged(existing);
      }
      if (problem) throw new ApiError(problem);
      // A link to a file of the site must name one that is there (a link kept as stored is not checked).
      if (kind === 'club-journal' && isSiteFileLink(entry.link) && !(existing && existing.link === entry.link)
        && !(await existsAt(entry.link))) {
        throw invalid({ link: FIELD_MESSAGES.linkMissing });
      }
      const next = items.slice();
      if (!isCreate) next[index] = entry;
      else if (NEW_FIRST.has(kind)) next.unshift(entry); // see NEW_FIRST
      else next.push(entry);
      const files = [contentFile(kind, header, next)];
      for (const file of images || []) files.push({ path: file.path, base64: file.base64 });
      return { files, result: entry };
    });

    if (outcome.unchanged) {
      return jsonResponse({ item: await toView(kind, outcome.entry), commitUrl: null, created: false });
    }
    await record(email, kind, id, action, outcome.commitSha);
    return jsonResponse({ item: await toView(kind, outcome.result), commitUrl: outcome.commitUrl, created: isCreate });
  }

  async function handleDelete({ kind, id, email, body }) {
    checkId(kind, id);
    if (!isHash(body.baseHash)) throw invalid({ baseHash: FIELD_MESSAGES.baseHash });
    // A fixed page of the site links to this entry (LINKED_ENTRIES in public/rules.js).
    if (linkedFrom(kind, id)) throw new ApiError('linked');
    const outcome = await commit(kind, 'delete', id, async ({ readAt, existsAt }) => {
      const { header, items } = await readEntriesAt(readAt, kind);
      const { index, existing } = await locate(items, id, { isCreate: false, baseHash: body.baseHash });
      const next = items.filter((_, i) => i !== index);
      const files = [contentFile(kind, header, next)];
      if (kind === 'teachers') {
        // No orphan photo stays online (DESIGN.md §11).
        const photo = await removablePhoto(existsAt, existing.image, next);
        if (photo) files.push({ path: photo, delete: true });
      }
      if (kind === 'club-journal') {
        // The issue's covers go with it (DESIGN.md §11.1); the id passed validateId.
        for (const { width } of COVER_SIZES) {
          const path = coverPath(id, width);
          if (await existsAt(path)) files.push({ path, delete: true });
        }
      }
      return { files, result: null };
    });
    await record(email, kind, id, 'delete', outcome.commitSha);
    return jsonResponse({ commitUrl: outcome.commitUrl });
  }

  async function handlePhoto({ id, email, body }) {
    checkId('teachers', id);
    const fields = {};
    if (!isHash(body.baseHash)) fields.baseHash = FIELD_MESSAGES.baseHash;
    const upload = parseImageUpload(body.imageBase64);
    if (!upload.ok) fields.image = upload.message;
    if (body.rightsConfirmed !== true) fields.rightsConfirmed = FIELD_MESSAGES.rightsConfirmed;
    const note = cleanNote(body.rightsNote);
    if (note === null) fields.rightsNote = FIELD_MESSAGES.rightsNote;
    if (Object.keys(fields).length > 0) throw invalid(fields);

    const outcome = await commit('teachers', 'photo', id, async ({ readAt, existsAt }) => {
      const { header, items } = await readEntriesAt(readAt, 'teachers');
      const { index, existing } = await locate(items, id, { isCreate: false, baseHash: body.baseHash });
      const taken = new Set(items.map((entry) => entry && entry.image).filter((path) => typeof path === 'string'));
      const path = photoPath(id, upload.ext, now(), taken);
      const entry = { ...existing, image: path }; // keeps the key order of the entry
      const next = items.slice();
      next[index] = entry;
      // Add the new file, set `image` and delete the previous file, in one commit.
      const files = [contentFile('teachers', header, next), { path, base64: upload.base64 }];
      const previous = await removablePhoto(existsAt, existing.image, next);
      if (previous && previous !== path) files.push({ path: previous, delete: true });
      return { files, result: entry };
    });
    await record(email, 'teachers', id, 'photo', outcome.commitSha, note);
    return jsonResponse({ item: await toView('teachers', outcome.result), commitUrl: outcome.commitUrl });
  }

  async function handlePhotoDelete({ id, email, body }) {
    checkId('teachers', id);
    if (!isHash(body.baseHash)) throw invalid({ baseHash: FIELD_MESSAGES.baseHash });
    const outcome = await commit('teachers', 'photo-delete', id, async ({ readAt, existsAt }) => {
      const { header, items } = await readEntriesAt(readAt, 'teachers');
      const found = findEntry(items, id);
      // Without a photo there is nothing to delete, even when the entry changed meanwhile: the
      // editor wanted no photo, and there is none (for example the same request sent again).
      if (found.existing && (typeof found.existing.image !== 'string' || found.existing.image === '')) {
        throw new Unchanged(found.existing);
      }
      const { index, existing } = await locate(items, id, { isCreate: false, baseHash: body.baseHash });
      const entry = { ...existing, image: null };
      const next = items.slice();
      next[index] = entry;
      const files = [contentFile('teachers', header, next)];
      const previous = await removablePhoto(existsAt, existing.image, next);
      if (previous) files.push({ path: previous, delete: true });
      return { files, result: entry };
    });
    if (outcome.unchanged) {
      return jsonResponse({ item: await toView('teachers', outcome.entry), commitUrl: null });
    }
    await record(email, 'teachers', id, 'photo-delete', outcome.commitSha);
    return jsonResponse({ item: await toView('teachers', outcome.result), commitUrl: outcome.commitUrl });
  }

  async function handleHistory({ url }) {
    const raw = url.searchParams.get('limit');
    let limit = HISTORY_DEFAULT;
    if (raw !== null && /^\d{1,6}$/.test(raw)) limit = Math.min(Math.max(Number(raw), 1), HISTORY_MAX);
    const entries = await getAudit().recent(limit);
    const items = (Array.isArray(entries) ? entries : []).slice(0, limit).map((entry) => ({
      at: entry.at,
      email: entry.email,
      kind: entry.kind,
      id: entry.id,
      action: entry.action,
      commitUrl: commitUrlFor(entry.commitSha),
    }));
    return jsonResponse({ items });
  }

  const HANDLERS = {
    session: handleSession,
    list: handleList,
    put: handlePut,
    delete: handleDelete,
    photo: handlePhoto,
    photoDelete: handlePhotoDelete,
    history: handleHistory,
  };

  // ---- pipeline -------------------------------------------------------------

  /** Step 2: the Access token header only (never the cookie), then the allowlist. */
  async function authenticate(request) {
    const token = request.headers.get('cf-access-jwt-assertion');
    if (!token) throw new ApiError('unauthenticated');
    let identity;
    try {
      identity = await getVerifier().verify(token);
    } catch (err) {
      console.warn('content-admin: access token rejected', err && err.reason ? String(err.reason) : '');
      throw new ApiError('unauthenticated');
    }
    const email = identity && typeof identity.email === 'string' ? identity.email.trim().toLowerCase() : '';
    if (!email) throw new ApiError('unauthenticated');
    if (!config.editors.has(email)) throw new ApiError('not_editor');
    return email;
  }

  /** Step 5: at most RATE_LIMIT writes per email in a rolling hour. */
  async function checkRateLimit(email) {
    const count = await getAudit().countSince(email, now() - RATE_WINDOW_MS);
    if (!Number.isFinite(count)) throw new Error('audit count unavailable');
    if (count >= RATE_LIMIT) throw new ApiError('rate_limited');
  }

  async function serveAsset(request, page) {
    if (!env.ASSETS || typeof env.ASSETS.fetch !== 'function') return uiErrorResponse('not_found', page);
    const response = await env.ASSETS.fetch(request);
    return withUiHeaders(response, page);
  }

  async function failure(err, isApi, page) {
    const known = toApiError(err);
    if (!known) logInternal(err);
    else if (known.code.startsWith('github_') || known.code === 'busy') {
      // The GitHubError message names the method, the API path and GitHub's status and error text
      // (for example "GitHub answered 401 (Bad credentials)") or the setting that is invalid. It never
      // holds the token, an email or a request body, and the administrator needs it to fix the setup.
      const detail = err instanceof GitHubError ? ` ${String(err.message).slice(0, 300)}` : '';
      console.warn('content-admin: GitHub error', known.code + detail);
    }
    const code = known ? known.code : 'internal';
    return isApi ? errorResponse(code, known && known.fields) : uiErrorResponse(code, page);
  }

  /**
   * One request. `ctx` is the Worker's execution context: a write is registered with
   * ctx.waitUntil, so its commit and audit entry run to the end (for up to 30 seconds) even
   * when the client disconnects before the answer, for example a phone that loses signal.
   */
  async function handle(request, ctx) {
    const url = new URL(request.url);
    const isApi = url.pathname === '/api' || url.pathname.startsWith('/api/');
    const page = { siteUrl: config.siteUrl, https: url.protocol === 'https:' };
    try {
      if (!config.ok) throw new ApiError('not_configured');
      const email = await authenticate(request);
      const isWrite = WRITE_METHODS.has(request.method);
      if (isWrite) checkCsrf(request, url);
      if (!isApi) return await serveAsset(request, page);

      const route = matchRoute(request.method, url.pathname);
      let bytes = null;
      if (isWrite) {
        // A photo, and a save of the club's journal or the home page banner with its images, may be
        // larger than other saves.
        const withImages = route && (route.name === 'photo'
          || (route.name === 'put' && (route.kind === 'club-journal' || route.kind === 'home-banner')));
        const limit = withImages ? PHOTO_BODY_LIMIT : WRITE_BODY_LIMIT;
        bytes = await readBodyLimited(request, limit);
        await checkRateLimit(email);
      }
      if (!route) throw new ApiError('not_found');
      const body = isWrite ? parseJsonObject(bytes) : null;
      const work = HANDLERS[route.name]({ ...route, email, body, url });
      if (isWrite && ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(work.catch(() => {}));
      return await work;
    } catch (err) {
      return failure(err, isApi, page);
    }
  }

  return { fetch: handle };
}
