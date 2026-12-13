/**
 * Validation and normalization of editor input (DESIGN.md §7).
 *
 * validateTeacher / validateAcademic take the client's input and return either
 *   { ok: true, value }   the full entry to store, merged onto the stored entry, or
 *   { ok: false, fields } a map from field name (such as "sources.2.url") to a Thai message.
 *
 * Rules that keep the content files' diffs minimal:
 * - only the documented input fields are read; anything else in the input is ignored, and keys of
 *   the stored entry that are not inputs (image, featured, src, …) are kept untouched;
 * - an optional field left empty is not added; if the stored entry has that key it is kept, as ""
 *   for text, [] for lists and null for numbers;
 * - a stored entry keeps its key order; a key it gains goes to its canonical place (KEY_ORDER),
 *   and a new entry is put in canonical order;
 * - bio and teaching keep their stored HTML when the submitted text says the same thing (§9).
 *
 * The string normalization (cleanLine, cleanText), the link rules, the secret rule (with the check
 * of a changed bio, teaching or article body in the HTML it becomes, paragraphsSecretProblem and
 * articleSecretProblem), the article body check (articleBodyCheck) and the reserved article ids
 * come from public/rules.js, which the editor UI loads too, so both sides read the
 * same text and refuse the same input with the same message. Every text and link the
 * editor changes is checked for secrets (the content files are published in a public
 * repository), and the message names the part to remove. A value kept exactly as it is stored is
 * not checked again: it is no new publication, and refusing it would block every save of the
 * entry for a cause the editor did not add and may not even see (an attribute in hand-written
 * HTML, which the bio field shows as plain text).
 *
 * Invisible characters are always written as \u{…} escapes, never raw, in this file.
 */

import { KEY_ORDER, orderKeys } from './codec.js';
import { articleHtmlToText, articleTextToHtml, paragraphsToText, textToParagraphs } from './text.js';
import {
  ARTICLE_TOPICS, CLUB_JOURNAL_LIMITS, CLUB_JOURNAL_MONTHS, HOME_BANNER, URL_MAX, articleBodyCheck, articleStoredText,
  buddhistYearProblem, cleanLine, cleanText, clubJournalId, issueLinkProblem, paragraphsSecretProblem, reservedIdProblem,
  secretProblem, sitePathProblem, urlProblem, youtubeIdOf, TEXT_REQUIRED, textSlotClean, textSlotProblem,
} from '../public/rules.js';

/** Thrown by an apply() function when validation fails; the API answers 400 `invalid` with fields. */
export class ValidationError extends Error {
  constructor(fields, message = 'the input is not valid') {
    super(message);
    this.name = 'ValidationError';
    this.code = 'invalid';
    this.status = 400;
    this.fields = fields;
  }
}

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ID_MAX = Object.freeze({
  teachers: 60, academic: 80, journals: 60, media: 80, activities: 80, articles: 80, teachings: 60, 'club-journal': 20,
  'home-banner': 20, 'site-text': 60, 'page-text': 60, 'journal-text': 60,
});

/** true when `id` is a valid id for that kind (a key of KINDS in codec.js). */
export function validateId(id, kind) {
  const max = Object.hasOwn(ID_MAX, kind) ? ID_MAX[kind] : undefined;
  if (max === undefined) throw new TypeError(`unknown content kind: ${String(kind)}`);
  return typeof id === 'string' && id.length >= 3 && id.length <= max && ID_PATTERN.test(id);
}

const LIMITS = Object.freeze({
  textTotal: 20000,
  paragraph: 4000,
  url: URL_MAX,
  listHardCap: 500, // longer lists are refused before looking at their items
});

const DEFAULT_ACADEMIC_TYPE = 'บทความวิชาการ';

const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const MSG = Object.freeze({
  type: 'รูปแบบข้อมูลไม่ถูกต้อง',
  tooLong: (n) => `ยาวเกินไป ใส่ได้ไม่เกิน ${fmt(n)} ตัวอักษร`,
  tooMany: (n) => `ใส่ได้ไม่เกิน ${fmt(n)} รายการ`,
  paragraph: (n) => `มีย่อหน้าที่ยาวเกิน ${fmt(n)} ตัวอักษร กรุณาแบ่งเป็นย่อหน้าที่สั้นลง`,
  id: (max) => `ใช้ได้เฉพาะ a–z ตัวเลข และขีดกลาง ยาว 3–${max} ตัวอักษร`,
  idMismatch: 'รหัสไม่ตรงกับรายการที่กำลังบันทึก กรุณาโหลดหน้าใหม่',
  name: 'กรุณากรอกชื่อ',
  status: 'กรุณาเลือกสถานะ',
  compiledNeedsBio: 'กรุณากรอกชีวประวัติ หรือเปลี่ยนสถานะเป็น “รอประวัติ”',
  sourceTitle: 'กรุณากรอกชื่อแหล่งอ้างอิง',
  title: 'กรุณากรอกชื่อบทความ',
  journal: 'กรุณากรอกชื่อวารสาร',
  authors: 'กรุณาใส่ผู้แต่งอย่างน้อย 1 คน',
  authorName: 'กรุณากรอกชื่อผู้แต่ง',
  volume: 'กรุณาใส่ตัวเลข 1–9999 หรือเว้นว่างไว้',
  issue: 'กรุณาใส่ตัวเลข 1–999 หรือเว้นว่างไว้',
  published: 'วันที่ไม่ถูกต้อง กรุณาใส่วันที่ที่มีอยู่จริงแบบ ปี-เดือน-วัน (ปี ค.ศ. 1900–2100) เช่น 2026-06-27',
  // The public citation is "authors. (year). title…": without a date it would read "()".
  publishedRequired: 'กรุณาใส่วันที่เผยแพร่',
  journalName: 'กรุณากรอกชื่อวารสาร',
  relatedTitle: 'กรุณากรอกชื่อบทความ',
  relatedLink: 'กรุณาใส่ลิงก์ของบทความ',
  linkLabel: 'กรุณากรอกชื่อลิงก์',
  linkUrl: 'กรุณาใส่ลิงก์',
  mediaType: 'กรุณาเลือกประเภทสื่อ',
  mediaTitle: 'กรุณากรอกชื่อรายการ',
  youtube: 'กรุณาใส่ลิงก์ YouTube หรือรหัสวิดีโอ 11 ตัวอักษร',
  youtubeRequired: 'กรุณาใส่ลิงก์ YouTube ของรายการนี้',
  activityTitle: 'กรุณากรอกชื่อกิจกรรม',
  activityDate: 'กรุณาใส่วันที่จัด',
  endDate: 'วันสิ้นสุดต้องไม่ก่อนวันที่จัด',
  activityStatus: 'กรุณาเลือกการแสดงสถานะ',
  articleTitle: 'กรุณากรอกชื่อบทความ',
  topic: 'กรุณาเลือกหมวดธรรมะ',
  articleDate: 'กรุณาใส่วันที่เผยแพร่',
  excerpt: 'กรุณากรอกคำโปรย',
  body: 'กรุณากรอกเนื้อหาบทความ',
  sample: 'กรุณาเลือกว่ารายการนี้ยังเป็นเนื้อหาตัวอย่างหรือไม่',
  pali: 'กรุณากรอกพุทธพจน์ภาษาบาลี',
  thai: 'กรุณากรอกคำแปลภาษาไทย',
  teachingSource: 'กรุณากรอกที่มา',
  clubVolume: `กรุณาใส่ปีที่ของวารสาร เป็นตัวเลข 1–${CLUB_JOURNAL_LIMITS.volumeMax}`,
  clubNumber: `กรุณาใส่ฉบับที่ เป็นตัวเลข 1–${CLUB_JOURNAL_LIMITS.numberMax}`,
  clubMonths: 'กรุณาเลือกช่วงเดือนที่พิมพ์บนปก',
  clubScene: 'กรุณาบรรยายภาพบนปก',
  clubContentsTitle: 'กรุณากรอกชื่อเรื่อง',
  clubId: 'รหัสฉบับไม่ตรงกับปีที่และฉบับที่ กรุณาโหลดหน้าใหม่',
  bannerAlt: 'กรุณาใส่คำอธิบายภาพ',
  textSlotNew: 'ข้อความในหน้าเว็บเพิ่มจากระบบผู้ดูแลไม่ได้ ผู้พัฒนาต้องเพิ่มจุดนี้ในหน้าเว็บก่อน',
  bannerId: `หน้าแรกมีภาพแบนเนอร์ได้ภาพเดียว รหัสต้องเป็น ${HOME_BANNER.id}`,
});

// ---------------------------------------------------------------- normalization

// cleanLine (single-line fields) and cleanText (bioText, teachingText) come from
// public/rules.js, so the editor UI measures, compares and checks the same text as this file.

/** String(v) for text and numbers; null for objects and arrays, which a text field refuses. */
function asString(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return null;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Only own properties count, so "constructor" or "toString" never come from a prototype. */
function own(obj, key) {
  return Object.hasOwn(obj, key) ? obj[key] : undefined;
}

/** The stored value of `key`, or undefined for a new entry or a key it does not have. */
function storedOf(existing, key) {
  return isPlainObject(existing) ? own(existing, key) : undefined;
}

/**
 * The secret message for `value`, or null. `kept` says the value is exactly what is stored: then
 * it is not checked again (it is already published; see the top of this file).
 */
function newSecretProblem(value, kept) {
  return kept ? null : secretProblem(value);
}

/** Two texts are the same when they would render the same paragraphs (whitespace aside). */
function sameText(a, b) {
  const canonical = (t) => textToParagraphs(t).replace(/\s+/g, ' ');
  return canonical(a) === canonical(b);
}

// ---------------------------------------------------------------- field checks

/** Collects field errors and the values to store. */
class Collector {
  constructor() {
    this.fields = {};
    this.updates = new Map(); // key -> { value, isEmpty }
  }
  fail(name, message) {
    if (!Object.hasOwn(this.fields, name)) this.fields[name] = message;
  }
  set(key, value) {
    this.updates.set(key, { value, isEmpty: false });
  }
  /** An optional field left empty: kept as `emptyValue` only when the stored entry has the key. */
  empty(key, emptyValue) {
    this.updates.set(key, { value: emptyValue, isEmpty: true });
  }
  get ok() {
    return Object.keys(this.fields).length === 0;
  }
}

function lineField(c, input, key, max, requiredMessage, existing, emptyValue = '') {
  const raw = asString(own(input, key));
  if (raw === null) return c.fail(key, MSG.type);
  const value = cleanLine(raw);
  if (!value) return requiredMessage ? c.fail(key, requiredMessage) : c.empty(key, emptyValue);
  if (value.length > max) return c.fail(key, MSG.tooLong(max));
  const secret = newSecretProblem(value, value === storedOf(existing, key));
  if (secret) return c.fail(key, secret);
  c.set(key, value);
}

function urlField(c, input, key, existing, emptyValue = '') {
  const raw = asString(own(input, key));
  if (raw === null) return c.fail(key, MSG.type);
  const value = cleanLine(raw);
  if (!value) return c.empty(key, emptyValue);
  const problem = urlProblem(value) || newSecretProblem(value, value === storedOf(existing, key));
  if (problem) return c.fail(key, problem);
  c.set(key, value); // stored as typed (not URL.href), so Thai paths stay readable in the file
}

/** The raw list for `key`, or null after recording why it cannot be used. */
function rawList(c, input, key, maxItems) {
  const raw = own(input, key);
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    c.fail(key, MSG.type);
    return null;
  }
  if (raw.length > LIMITS.listHardCap) {
    c.fail(key, MSG.tooMany(maxItems));
    return null;
  }
  return raw;
}

function storeList(c, key, items, maxItems) {
  if (items.length > maxItems) return c.fail(key, MSG.tooMany(maxItems));
  if (items.length) c.set(key, items);
  else c.empty(key, []);
}

/**
 * A list of short texts (works, disciples, keywords). Empty items are dropped. An item that the
 * stored list already has (in any place) is kept as it is.
 */
function textList(c, input, key, maxItems, maxLength, existing) {
  const raw = rawList(c, input, key, maxItems);
  if (!raw) return;
  const stored = storedOf(existing, key);
  const items = [];
  raw.forEach((item, i) => {
    const s = asString(item);
    if (s === null) return c.fail(`${key}.${i}`, MSG.type);
    const value = cleanLine(s);
    if (!value) return;
    if (value.length > maxLength) return c.fail(`${key}.${i}`, MSG.tooLong(maxLength));
    const secret = newSecretProblem(value, Array.isArray(stored) && stored.includes(value));
    if (secret) return c.fail(`${key}.${i}`, secret);
    items.push(value);
  });
  storeList(c, key, items, maxItems);
}

/**
 * A list of objects (sources, authors). `item(read, at)` gets a reader for one entry's fields and
 * returns the object to store, or null for an empty entry (which is dropped). Every text of the
 * object to store is checked for secrets, unless an entry of the stored list (in any place) has
 * that same text in that same field. `formField` names the form's field for a stored one when
 * they differ (a journal's related link is the form's `link`, stored as `url` or `href`), so a
 * message lands on the field the editor typed in.
 */
function objectList(c, input, key, maxItems, item, existing, formField = {}) {
  const raw = rawList(c, input, key, maxItems);
  if (!raw) return null;
  const stored = storedOf(existing, key);
  const kept = (field, text) => Array.isArray(stored) && stored.some((entry) => isPlainObject(entry) && own(entry, field) === text);
  const items = [];
  raw.forEach((entry, i) => {
    if (entry === undefined || entry === null) return;
    if (!isPlainObject(entry)) return c.fail(`${key}.${i}`, MSG.type);
    const read = (field) => {
      const s = asString(own(entry, field));
      if (s === null) {
        c.fail(`${key}.${i}.${field}`, MSG.type);
        return '';
      }
      return cleanLine(s);
    };
    const value = item(read, `${key}.${i}`);
    if (!value) return;
    for (const [field, text] of Object.entries(value)) {
      const secret = typeof text === 'string' ? newSecretProblem(text, kept(field, text)) : null;
      if (secret) c.fail(`${key}.${i}.${Object.hasOwn(formField, field) ? formField[field] : field}`, secret);
    }
    items.push(value);
  });
  storeList(c, key, items, maxItems);
  return items;
}

/**
 * bioText / teachingText -> stored HTML under `storeKey`. When the text says the same as the
 * stored HTML, the HTML is kept as it is, so <em> and indentation survive edits to other fields;
 * it is then neither measured nor checked for secrets again (it is already published, and an
 * attribute of hand-written HTML never shows in the field). Returns the cleaned text.
 */
function htmlField(c, input, inputKey, storeKey, existing) {
  const raw = asString(own(input, inputKey));
  if (raw === null) {
    c.fail(inputKey, MSG.type);
    return '';
  }
  const text = cleanText(raw);
  const stored = storedOf(existing, storeKey);
  if (typeof stored === 'string' && sameText(text, cleanText(paragraphsToText(stored).text))) {
    c.set(storeKey, stored);
    return text;
  }
  if (text.length > LIMITS.textTotal) {
    c.fail(inputKey, MSG.tooLong(LIMITS.textTotal));
    return text;
  }
  const html = textToParagraphs(text);
  const paragraphs = paragraphsToText(html).text.split('\n\n');
  if (paragraphs.some((p) => p.length > LIMITS.paragraph)) {
    c.fail(inputKey, MSG.paragraph(LIMITS.paragraph));
    return text;
  }
  // As typed and as the HTML that would be stored; the editor UI runs this same check.
  const secret = paragraphsSecretProblem(text);
  if (secret) {
    c.fail(inputKey, secret);
    return text;
  }
  if (html) c.set(storeKey, html);
  else c.empty(storeKey, '');
  return text;
}

const THAI_DIGITS = /[\u{E50}-\u{E59}]/gu;

/**
 * A whole number as the editor typed it (Thai digits read as Arabic ones): the number, '' when
 * the field is empty, or NaN when it is not a number.
 */
function readInt(raw) {
  if (typeof raw === 'number') return raw;
  const s = asString(raw);
  if (s === null) return NaN;
  const digits = cleanLine(s).replace(THAI_DIGITS, (d) => String(d.charCodeAt(0) - 0x0e50));
  if (!digits) return '';
  return /^[0-9]{1,6}$/.test(digits) ? Number(digits) : NaN;
}

/** volume / issue: an integer from 1 to max, or empty. Stored as a number. */
function intField(c, input, key, max, message) {
  const n = readInt(own(input, key));
  if (n === '') return c.empty(key, null);
  if (!Number.isInteger(n) || n < 1 || n > max) return c.fail(key, message);
  c.set(key, n);
}

/**
 * A required whole number. `problem(n)` is the Thai message for a number that is not allowed
 * (NaN for an empty field or text), or null. Stored as a number; returns it, or null when refused.
 */
function requiredIntField(c, input, key, problem) {
  const read = readInt(own(input, key));
  const n = read === '' ? NaN : read;
  const message = Number.isInteger(n) ? problem(n) : problem(NaN);
  if (message) {
    c.fail(key, message);
    return null;
  }
  c.set(key, n);
  return n;
}

/** A real calendar date YYYY-MM-DD from 1900-01-01 to 2100-12-31. */
function isRealDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= days;
}

// ---------------------------------------------------------------- merging

function setOwn(obj, key, value) {
  Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
}

/** Inserts `key` after the nearest canonical key before it that `keys` has (else before the next). */
function insertKey(keys, key, order) {
  const at = order.indexOf(key);
  for (let j = at - 1; j >= 0; j--) {
    const i = keys.indexOf(order[j]);
    if (i !== -1) return void keys.splice(i + 1, 0, key);
  }
  for (let j = at + 1; j < order.length; j++) {
    const i = keys.indexOf(order[j]);
    if (i !== -1) return void keys.splice(i, 0, key);
  }
  keys.push(key);
}

function buildEntry(kind, existing, updates, fixed) {
  if (!existing) {
    const entry = {};
    for (const [key, value] of fixed) setOwn(entry, key, value);
    for (const [key, u] of updates) if (!u.isEmpty) setOwn(entry, key, u.value);
    return structuredClone(orderKeys(entry, kind));
  }
  const keys = Object.keys(existing);
  const values = new Map(keys.map((key) => [key, existing[key]]));
  for (const [key, u] of updates) if (values.has(key)) values.set(key, u.value);
  const order = KEY_ORDER[kind];
  for (const key of order) {
    const u = updates.get(key);
    if (!u || u.isEmpty || values.has(key)) continue;
    insertKey(keys, key, order);
    values.set(key, u.value);
  }
  const entry = {};
  for (const key of keys) setOwn(entry, key, values.get(key));
  return structuredClone(entry);
}

/**
 * Shared frame of validateTeacher / validateAcademic: the id rules, the create/update checks,
 * then `rules(collector, input, existing)`, then the merge.
 */
function validateEntry(kind, input, options, rules, fixedForCreate) {
  const { existing = null, isCreate = false, id } = options || {};
  if (isCreate && existing) throw new TypeError('isCreate was set, but an existing entry was given');
  if (!isCreate && !isPlainObject(existing)) throw new TypeError('an update needs the existing entry');
  if (!isPlainObject(input)) return { ok: false, fields: { item: MSG.type } };
  const c = new Collector();
  let entryId;
  if (isCreate) {
    const given = own(input, 'id');
    entryId = id !== undefined ? id : given;
    if (!validateId(entryId, kind)) c.fail('id', MSG.id(ID_MAX[kind]));
    else if (given !== undefined && given !== null && given !== '' && given !== entryId) c.fail('id', MSG.idMismatch);
    else if (reservedIdProblem(entryId, kind)) c.fail('id', reservedIdProblem(entryId, kind));
    else if (secretProblem(entryId)) c.fail('id', secretProblem(entryId));
  } else {
    // The id never changes after creation; an id in the input is ignored.
    if (id !== undefined && existing.id !== id) throw new TypeError('id does not match the existing entry');
    entryId = existing.id;
  }
  rules(c, input, existing);
  if (!c.ok) return { ok: false, fields: c.fields };
  return { ok: true, value: buildEntry(kind, existing, c.updates, isCreate ? fixedForCreate(entryId) : null) };
}

// ---------------------------------------------------------------- teachers

const TEACHER_LINES = [
  ['name', 120, MSG.name],
  ['fullName', 300],
  ['role', 200],
  ['born', 120],
  ['bornPlace', 300],
  ['ordained', 400],
  ['died', 300],
  ['age', 120],
  ['temple', 300],
  ['summary', 600],
];

function teacherRules(c, input, existing) {
  for (const [key, max, required] of TEACHER_LINES) lineField(c, input, key, max, required, existing);

  const rawStatus = asString(own(input, 'status'));
  const status = rawStatus === null ? '' : cleanLine(rawStatus);
  if (status === 'compiled' || status === 'pending') c.set('status', status);
  else c.fail('status', MSG.status);

  const bioText = htmlField(c, input, 'bioText', 'bio', existing);
  htmlField(c, input, 'teachingText', 'teaching', existing);
  // The site shows a profile page only for compiled entries with a bio.
  if (status === 'compiled' && !bioText) c.fail('bioText', MSG.compiledNeedsBio);

  textList(c, input, 'works', 30, 400, existing);
  textList(c, input, 'disciples', 80, 120, existing);
  // A source is a title with a link if there is one (a printed book may have none); the site
  // shows a source without a link as plain text.
  objectList(c, input, 'sources', 30, (read, at) => {
    const title = read('title');
    const url = read('url');
    if (!title && !url) return null;
    if (!title) c.fail(`${at}.title`, MSG.sourceTitle);
    else if (title.length > 300) c.fail(`${at}.title`, MSG.tooLong(300));
    if (url) {
      const problem = urlProblem(url);
      if (problem) c.fail(`${at}.url`, problem);
    }
    return url ? { title, url } : { title };
  }, existing);
}

/**
 * TeacherInput -> { ok: true, value } | { ok: false, fields }.
 * options: { existing, isCreate, id }. A new entry gets featured: false and image: null; on an
 * update the stored image and featured are kept (they are not inputs).
 */
export function validateTeacher(input, options) {
  return validateEntry('teachers', input, options, teacherRules, (id) => [
    ['id', id],
    ['featured', false],
    ['image', null],
  ]);
}

// ---------------------------------------------------------------- academic articles

const ACADEMIC_LINES = [
  ['title', 500, MSG.title],
  ['titleEn', 500],
  ['journal', 200, MSG.journal],
  ['issueMonths', 100],
  ['pages', 40],
  ['issn', 60],
  ['summary', 3000], // a single-line field, so newlines collapse to spaces
  ['rights', 300],
];

function academicRules(c, input, existing) {
  const rawType = asString(own(input, 'type'));
  if (rawType === null) c.fail('type', MSG.type);
  else {
    const type = cleanLine(rawType) || DEFAULT_ACADEMIC_TYPE;
    const secret = type.length > 60 ? null : newSecretProblem(type, type === storedOf(existing, 'type'));
    if (type.length > 60) c.fail('type', MSG.tooLong(60));
    else if (secret) c.fail('type', secret);
    else c.set('type', type);
  }

  for (const [key, max, required] of ACADEMIC_LINES) lineField(c, input, key, max, required, existing);

  const authors = objectList(c, input, 'authors', 30, (read, at) => {
    const name = read('name');
    const affiliation = read('affiliation');
    if (!name && !affiliation) return null;
    if (!name) c.fail(`${at}.name`, MSG.authorName);
    else if (name.length > 150) c.fail(`${at}.name`, MSG.tooLong(150));
    if (affiliation.length > 300) c.fail(`${at}.affiliation`, MSG.tooLong(300));
    return affiliation ? { name, affiliation } : { name };
  }, existing);
  if (authors && authors.length === 0) c.fail('authors', MSG.authors);

  intField(c, input, 'volume', 9999, MSG.volume);
  intField(c, input, 'issue', 999, MSG.issue);

  const rawPublished = asString(own(input, 'published'));
  if (rawPublished === null) c.fail('published', MSG.type);
  else {
    const published = cleanLine(rawPublished);
    if (!published) c.fail('published', MSG.publishedRequired);
    else if (!isRealDate(published)) c.fail('published', MSG.published);
    else c.set('published', published);
  }

  textList(c, input, 'keywords', 20, 100, existing);
  urlField(c, input, 'url', existing);
  urlField(c, input, 'pdf', existing);
}

/** AcademicInput -> { ok: true, value } | { ok: false, fields }. options: { existing, isCreate, id }. */
export function validateAcademic(input, options) {
  return validateEntry('academic', input, options, academicRules, (id) => [['id', id]]);
}

// ---------------------------------------------------------------- shared by the other kinds

/**
 * An optional field whose stored "nothing" is null in its file (activities' endDate, media's
 * recorded…): left empty, it is kept as null when the entry has the key.
 */
const NULL = null;

/** A date YYYY-MM-DD, or empty. Returns the stored value ('' when empty or invalid). */
function dateField(c, input, key, requiredMessage, emptyValue = '') {
  const raw = asString(own(input, key));
  if (raw === null) {
    c.fail(key, MSG.type);
    return '';
  }
  const value = cleanLine(raw);
  if (!value) {
    if (requiredMessage) c.fail(key, requiredMessage);
    else c.empty(key, emptyValue);
    return '';
  }
  if (!isRealDate(value)) {
    c.fail(key, MSG.published);
    return '';
  }
  c.set(key, value);
  return value;
}

/**
 * One of `choices` (input value -> stored value). Returns the input value, or '' when refused. A
 * stored text that is not one of the choices (a topic added to the site by hand, say) is kept when
 * the input sends it back unchanged, read the same way (cleanLine, as the form sends it, so a
 * stray space is tidied): an entry must stay saveable. The form shows such a value as an extra
 * option only for these fields (keepStored in public/app.js).
 */
function choiceField(c, input, key, choices, message, existing) {
  const raw = asString(own(input, key));
  const value = raw === null ? '' : cleanLine(raw);
  if (Object.hasOwn(choices, value)) {
    c.set(key, choices[value]);
    return value;
  }
  const stored = storedOf(existing, key);
  if (value && typeof stored === 'string' && value === cleanLine(stored)) {
    c.set(key, value);
    return value;
  }
  c.fail(key, message);
  return '';
}

/**
 * `sample` (media, activities, articles): demo content from when the site was built, which the
 * site shows with a "ตัวอย่าง" badge (and hides when content/site.js showSampleContent is false).
 * The form offers the choice only on such an entry, so the club can mark it as its own once
 * rewritten; when the input has no `sample`, the stored value stays. A new entry is never one
 * (CREATE_FIXED in src/app.js).
 */
function sampleField(c, input) {
  const raw = own(input, 'sample');
  if (raw === undefined || raw === null || raw === '') return;
  const value = typeof raw === 'boolean' ? String(raw) : asString(raw);
  if (value === 'true' || value === 'false') c.set('sample', value === 'true');
  else c.fail('sample', MSG.sample);
}

// ---------------------------------------------------------------- journals

const JOURNAL_LINES = [
  ['name', 300, MSG.journalName],
  ['nameEn', 300],
  ['office', 300],
  ['issn', 120],
  ['frequency', 120],
  ['field', 200],
  ['tci', 100],
  ['language', 100],
  ['scope', 2000],
];

function journalRules(c, input, existing) {
  for (const [key, max, required] of JOURNAL_LINES) lineField(c, input, key, max, required, existing);
  // A related article is a page of this site ({ title, href }) or a page of the journal ({ title, url }).
  // A site link kept as it is stored may name a page that SITE_PAGES does not list.
  const storedRelated = storedOf(existing, 'related');
  const keptHref = (link) => Array.isArray(storedRelated)
    && storedRelated.some((r) => isPlainObject(r) && own(r, 'href') === link);
  objectList(c, input, 'related', 30, (read, at) => {
    const title = read('title');
    const link = read('link');
    if (!title && !link) return null;
    if (!title) c.fail(`${at}.title`, MSG.relatedTitle);
    else if (title.length > 500) c.fail(`${at}.title`, MSG.tooLong(500));
    if (!link) {
      c.fail(`${at}.link`, MSG.relatedLink);
      return { title };
    }
    if (/^https:/i.test(link)) {
      const problem = urlProblem(link);
      if (problem) c.fail(`${at}.link`, problem);
      return { title, url: link };
    }
    const problem = sitePathProblem(link, { anyPage: keptHref(link) });
    if (problem) c.fail(`${at}.link`, problem);
    return { title, href: link };
  }, existing, { url: 'link', href: 'link' });
  objectList(c, input, 'links', 30, (read, at) => {
    const label = read('label');
    const url = read('url');
    if (!label && !url) return null;
    if (!label) c.fail(`${at}.label`, MSG.linkLabel);
    else if (label.length > 200) c.fail(`${at}.label`, MSG.tooLong(200));
    if (!url) c.fail(`${at}.url`, MSG.linkUrl);
    else {
      const problem = urlProblem(url);
      if (problem) c.fail(`${at}.url`, problem);
    }
    return { label, url };
  }, existing);
  urlField(c, input, 'url', existing);
  urlField(c, input, 'currentUrl', existing);
  urlField(c, input, 'archiveUrl', existing);
  dateField(c, input, 'checked', null);
}

/** JournalInput -> { ok, value } | { ok: false, fields }. */
export function validateJournal(input, options) {
  return validateEntry('journals', input, options, journalRules, (id) => [['id', id]]);
}

// ---------------------------------------------------------------- media

const MEDIA_TYPES = Object.freeze({ audio: 'audio', video: 'video' });
const MEDIA_LINES = [
  ['title', 300, MSG.mediaTitle],
  ['speaker', 300],
  ['source', 300],
  ['description', 2000],
];

function mediaRules(c, input, existing) {
  choiceField(c, input, 'type', MEDIA_TYPES, MSG.mediaType, existing);
  for (const [key, max, required] of MEDIA_LINES) lineField(c, input, key, max, required, existing);
  lineField(c, input, 'duration', 20, null, existing, NULL);
  lineField(c, input, 'recorded', 300, null, existing, NULL);
  // A YouTube link (or the bare 11-character id); the site embeds youtube-nocookie.com with it.
  const raw = asString(own(input, 'youtubeId'));
  if (raw === null) return c.fail('youtubeId', MSG.type);
  const typed = cleanLine(raw);
  if (!typed) {
    // An item that plays a file of the club's own (src) needs no YouTube link.
    if (storedOf(existing, 'src')) c.empty('youtubeId', NULL);
    else c.fail('youtubeId', MSG.youtubeRequired);
    return;
  }
  const id = youtubeIdOf(typed);
  if (!id) return c.fail('youtubeId', MSG.youtube);
  c.set('youtubeId', id);
}

function mediaAndSampleRules(c, input, existing) {
  mediaRules(c, input, existing);
  sampleField(c, input);
}

/** MediaInput -> { ok, value } | { ok: false, fields }. A new item gets src, poster null and sample false. */
export function validateMedia(input, options) {
  return validateEntry('media', input, options, mediaAndSampleRules, (id) => [
    ['id', id], ['src', null], ['poster', null], ['sample', false],
  ]);
}

// ---------------------------------------------------------------- activities

// "auto": the site works out upcoming/past from the dates (stored as null).
const ACTIVITY_STATUS = Object.freeze({ auto: null, upcoming: 'upcoming', past: 'past' });

function activityRules(c, input, existing) {
  lineField(c, input, 'title', 300, MSG.activityTitle, existing);
  const date = dateField(c, input, 'date', MSG.activityDate);
  const endDate = dateField(c, input, 'endDate', null, NULL);
  if (date && endDate && endDate < date) c.fail('endDate', MSG.endDate);
  lineField(c, input, 'time', 100, null, existing, NULL);
  lineField(c, input, 'location', 300, null, existing);
  lineField(c, input, 'description', 3000, null, existing);
  choiceField(c, input, 'status', ACTIVITY_STATUS, MSG.activityStatus, existing);
  urlField(c, input, 'link', existing, NULL);
  sampleField(c, input);
}

/** ActivityInput -> { ok, value } | { ok: false, fields }. A new item gets image null and sample false. */
export function validateActivity(input, options) {
  return validateEntry('activities', input, options, activityRules, (id) => [
    ['id', id], ['image', null], ['sample', false],
  ]);
}

// ---------------------------------------------------------------- articles (คลังธรรมะ)

const TOPIC_CHOICES = Object.freeze(Object.fromEntries(ARTICLE_TOPICS.map((t) => [t, t])));

/**
 * bodyText -> `body` HTML (articleTextToHtml, public/rules.js), through articleBodyCheck, the check
 * the editor UI runs too: kept as stored when the text says the same as a stored body (like
 * htmlField); otherwise required, measured as the text is read back (the whole, and its longest
 * part), checked for secrets as typed and as the HTML, and rebuilt.
 */
function articleBodyField(c, input, existing) {
  const raw = asString(own(input, 'bodyText'));
  if (raw === null) return c.fail('bodyText', MSG.type);
  const text = cleanText(raw);
  const stored = storedOf(existing, 'body');
  const read = typeof stored === 'string' ? articleHtmlToText(stored) : null;
  const storedText = read ? articleStoredText(read.text, read.hasMarkup) : null;
  const result = articleBodyCheck(text, storedText, { max: LIMITS.textTotal, partMax: LIMITS.paragraph });
  if (result.code === 'keep') return c.set('body', stored);
  if (result.code === 'required') return c.fail('bodyText', MSG.body);
  if (result.code === 'tooLong') return c.fail('bodyText', MSG.tooLong(LIMITS.textTotal));
  if (result.code === 'part') return c.fail('bodyText', MSG.paragraph(LIMITS.paragraph));
  if (result.code === 'secret') return c.fail('bodyText', result.message);
  c.set('body', articleTextToHtml(text));
}

function articleRules(c, input, existing) {
  lineField(c, input, 'title', 300, MSG.articleTitle, existing);
  choiceField(c, input, 'topic', TOPIC_CHOICES, MSG.topic, existing);
  textList(c, input, 'tags', 20, 60, existing);
  lineField(c, input, 'author', 150, null, existing);
  lineField(c, input, 'teacher', 150, null, existing, NULL);
  lineField(c, input, 'source', 300, null, existing);
  textList(c, input, 'sources', 30, 400, existing);
  dateField(c, input, 'date', MSG.articleDate);
  lineField(c, input, 'excerpt', 600, MSG.excerpt, existing);
  articleBodyField(c, input, existing);
  sampleField(c, input);
}

/** ArticleInput -> { ok, value } | { ok: false, fields }. A new article gets image null, featured and sample false. */
export function validateArticle(input, options) {
  return validateEntry('articles', input, options, articleRules, (id) => [
    ['id', id], ['image', null], ['featured', false], ['sample', false],
  ]);
}

// ---------------------------------------------------------------- teachings (พุทธพจน์ on the home page)

function teachingRules(c, input, existing) {
  lineField(c, input, 'pali', 1000, MSG.pali, existing);
  lineField(c, input, 'thai', 1000, MSG.thai, existing);
  lineField(c, input, 'source', 300, MSG.teachingSource, existing);
  lineField(c, input, 'topic', 60, null, existing);
}

/** TeachingInput -> { ok, value } | { ok: false, fields }. */
export function validateTeaching(input, options) {
  return validateEntry('teachings', input, options, teachingRules, (id) => [['id', id]]);
}

// ---------------------------------------------------------------- the club's own journal (วารสารชมรม)

const CLUB_JOURNAL_MONTH_CHOICES = Object.freeze(Object.fromEntries(CLUB_JOURNAL_MONTHS.map((m) => [m, m])));
/** At most this many articles in an issue's table of contents. */
const CLUB_CONTENTS_MAX = 30;
const between = (min, max, message) => (n) => (Number.isInteger(n) && n >= min && n <= max ? null : message);

/**
 * `link` of an issue: an https link, or a file of this site under assets/ (issueLinkProblem; that
 * the file is there is checked in src/app.js, at the commit's head). A link kept exactly as it is
 * stored is not checked again (the site also reads an http:// link). A new issue stores "" for no
 * link, as the file's other issues do; an update keeps an absent key absent.
 */
function issueLinkField(c, input, existing) {
  const raw = asString(own(input, 'link'));
  if (raw === null) return c.fail('link', MSG.type);
  const value = cleanLine(raw);
  if (!value) return existing ? c.empty('link', '') : c.set('link', '');
  if (value === storedOf(existing, 'link')) return c.set('link', value);
  const problem = issueLinkProblem(value) || secretProblem(value);
  if (problem) return c.fail('link', problem);
  c.set('link', value);
}

/**
 * An issue of content/club-journal.js. A new issue's volume (ปีที่) and number (ฉบับที่) make its
 * id, y<volume>-n<number> (clubJournalId), which names its cover files; an update keeps both as
 * they are stored (changing them would change the id and the cover files: delete the issue and add
 * it again instead), so they are not read then.
 */
function clubJournalRules(c, input, existing, createId) {
  if (!existing) {
    const { volumeMax, numberMax } = CLUB_JOURNAL_LIMITS;
    const volume = requiredIntField(c, input, 'volume', between(1, volumeMax, MSG.clubVolume));
    const number = requiredIntField(c, input, 'number', between(1, numberMax, MSG.clubNumber));
    if (volume !== null && number !== null && clubJournalId(volume, number) !== createId) c.fail('id', MSG.clubId);
  }
  requiredIntField(c, input, 'year', buddhistYearProblem);
  choiceField(c, input, 'months', CLUB_JOURNAL_MONTH_CHOICES, MSG.clubMonths, existing);
  lineField(c, input, 'scene', 300, MSG.clubScene, existing);
  issueLinkField(c, input, existing);
  // The table of contents (สารบัญ): the issue's articles in their order, each a title, with the authors and the page
  // it starts on as the issue prints them (both optional). An issue without one shows no contents on the site.
  objectList(c, input, 'contents', CLUB_CONTENTS_MAX, (read, at) => {
    const title = read('title');
    const authors = read('authors');
    const page = read('page');
    if (!title && !authors && !page) return null;
    if (!title) c.fail(`${at}.title`, MSG.clubContentsTitle);
    else if (title.length > 300) c.fail(`${at}.title`, MSG.tooLong(300));
    if (authors.length > 300) c.fail(`${at}.authors`, MSG.tooLong(300));
    if (page.length > 20) c.fail(`${at}.page`, MSG.tooLong(20));
    const item = { title };
    if (authors) item.authors = authors;
    if (page) item.page = page;
    return item;
  }, existing);
}

/**
 * ClubJournalInput -> { ok, value } | { ok: false, fields }. The covers are not part of the entry:
 * src/app.js checks and commits them with it (DESIGN.md §11.1).
 */
export function validateClubJournal(input, options) {
  const { isCreate = false, id } = options || {};
  const createId = isCreate ? (id !== undefined ? id : isPlainObject(input) ? own(input, 'id') : undefined) : undefined;
  return validateEntry('club-journal', input, options, (c, data, existing) => clubJournalRules(c, data, existing, createId),
    (entryId) => [['id', entryId]]);
}

// ---------------------------------------------------------------- the home page banner (ภาพหน้าแรก)

/**
 * The one entry of content/home-banner.js (DESIGN.md §11.2), whose id is always HOME_BANNER.id:
 * its alt text is the input. Its width, height and v describe its image files, so they are not
 * inputs: src/app.js sets them when a new image is saved with the entry, and an update keeps them
 * as they are stored.
 */
function homeBannerRules(c, input, existing, createId) {
  if (!existing && createId !== HOME_BANNER.id) c.fail('id', MSG.bannerId);
  lineField(c, input, 'alt', HOME_BANNER.altMax, MSG.bannerAlt, existing);
}

/** HomeBannerInput -> { ok, value } | { ok: false, fields }. The image files are checked in src/app.js. */
export function validateHomeBanner(input, options) {
  const { isCreate = false, id } = options || {};
  const createId = isCreate ? (id !== undefined ? id : isPlainObject(input) ? own(input, 'id') : undefined) : undefined;
  return validateEntry('home-banner', input, options, (c, data, existing) => homeBannerRules(c, data, existing, createId),
    (entryId) => [['id', entryId]]);
}

// ---------------------------------------------------------------- text spots of the pages (ข้อความหน้าเว็บ)

/**
 * One text spot of content/site-text.js, page-text.js or journal-text.js (DESIGN.md §11.3): `text`
 * is the only input, read in the stored entry's `format` (textSlotClean, textSlotProblem in
 * public/rules.js). A spot is never created here: its id must be on a page (data-text) first, so
 * a create is refused, and the Worker routes no DELETE for these kinds.
 */
function textSlotRules(c, input, existing) {
  if (!existing) return c.fail('id', MSG.textSlotNew);
  const format = own(existing, 'format');
  const raw = asString(own(input, 'text'));
  if (raw === null) return c.fail('text', MSG.type);
  const value = textSlotClean(format, raw);
  const problem = textSlotProblem(format, value, { required: TEXT_REQUIRED.includes(existing.id) });
  if (problem) return c.fail('text', problem);
  const secret = newSecretProblem(value, value === storedOf(existing, 'text'));
  if (secret) return c.fail('text', secret);
  c.set('text', value);
}

/** TextSlotInput -> { ok, value } | { ok: false, fields }, for one of TEXT_KINDS. */
export function validateTextSlot(kind) {
  return (input, options) => validateEntry(kind, input, options, textSlotRules, () => []);
}
