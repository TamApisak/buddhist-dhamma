/**
 * Codec for the content files the admin edits (KINDS below; DESIGN.md §8).
 *
 * The canonical file is one block comment (the Thai header), a newline, and one assignment whose
 * right-hand side is JSON:
 *
 *   /* … Thai header … *\/
 *   window.TEACHERS = [
 *     {
 *       "id": "luangpu-mun",
 *       …
 *     }
 *   ];
 *
 * The site loads the file as a classic script; the admin reads it with JSON.parse and writes it
 * with JSON.stringify, so the file never needs to be evaluated on the server. parseContentFile is
 * strict: anything else (code, a second assignment, comments inside the list, JavaScript-only
 * syntax) is a FormatError, which the API reports as 409 `format`.
 */

/** The files the admin edits. `global` is the window property the site reads. */
export const KINDS = Object.freeze({
  teachers: Object.freeze({ path: 'content/teachers.js', global: 'TEACHERS' }),
  academic: Object.freeze({ path: 'content/academic.js', global: 'ACADEMIC' }),
  journals: Object.freeze({ path: 'content/journals.js', global: 'JOURNALS' }),
  media: Object.freeze({ path: 'content/media.js', global: 'MEDIA' }),
  activities: Object.freeze({ path: 'content/activities.js', global: 'ACTIVITIES' }),
  articles: Object.freeze({ path: 'content/articles.js', global: 'ARTICLES' }),
  teachings: Object.freeze({ path: 'content/teachings.js', global: 'TEACHINGS' }),
  // The club's own quarterly journal on journals.html; each issue also has two cover files
  // (assets/images/journals/<id>-906.jpg and <id>-453.jpg, DESIGN.md §11.1).
  'club-journal': Object.freeze({ path: 'content/club-journal.js', global: 'CLUB_JOURNAL' }),
  // The banner on top of the home page: one entry, "banner", with two image files
  // (assets/images/home/banner-2000.jpg and banner-1000.jpg, DESIGN.md §11.2).
  'home-banner': Object.freeze({ path: 'content/home-banner.js', global: 'HOME_BANNER' }),
  // Text spots of the pages (DESIGN.md §11.3): fixed entries whose `text` the admin edits.
  'site-text': Object.freeze({ path: 'content/site-text.js', global: 'SITE_TEXT' }),
  'page-text': Object.freeze({ path: 'content/page-text.js', global: 'PAGE_TEXT' }),
  'journal-text': Object.freeze({ path: 'content/journal-text.js', global: 'JOURNAL_TEXT' }),
});

/** Canonical key order per kind (orderKeys, and where validate.js inserts a key an entry lacks). */
export const KEY_ORDER = Object.freeze({
  teachers: Object.freeze([
    'id', 'name', 'fullName', 'role', 'born', 'bornPlace', 'ordained', 'died', 'age', 'temple',
    'featured', 'status', 'image', 'summary', 'bio', 'teaching', 'works', 'disciples', 'sources',
  ]),
  academic: Object.freeze([
    'id', 'type', 'title', 'titleEn', 'authors', 'journal', 'volume', 'issue', 'issueMonths', 'pages',
    'published', 'issn', 'keywords', 'summary', 'url', 'pdf', 'rights',
  ]),
  journals: Object.freeze([
    'id', 'name', 'nameEn', 'office', 'issn', 'frequency', 'field', 'tci', 'language', 'scope',
    'related', 'links', 'url', 'currentUrl', 'archiveUrl', 'checked',
  ]),
  media: Object.freeze([
    'id', 'type', 'title', 'speaker', 'duration', 'recorded', 'source', 'description', 'youtubeId',
    'src', 'poster', 'sample',
  ]),
  activities: Object.freeze([
    'id', 'title', 'date', 'endDate', 'time', 'location', 'description', 'status', 'image', 'link', 'sample',
  ]),
  articles: Object.freeze([
    'id', 'title', 'topic', 'tags', 'author', 'teacher', 'source', 'sources', 'date', 'excerpt', 'image',
    'featured', 'sample', 'body',
  ]),
  teachings: Object.freeze(['id', 'pali', 'thai', 'source', 'topic']),
  'club-journal': Object.freeze(['id', 'volume', 'number', 'year', 'months', 'scene', 'link', 'contents']),
  'home-banner': Object.freeze(['id', 'alt', 'width', 'height', 'v']),
  'site-text': Object.freeze(['id', 'page', 'label', 'format', 'text']),
  'page-text': Object.freeze(['id', 'page', 'label', 'format', 'text']),
  'journal-text': Object.freeze(['id', 'page', 'label', 'format', 'text']),
});

/** The content file is not in the canonical form. The API maps it to 409 `format`. */
export class FormatError extends Error {
  constructor(message, { line, column } = {}) {
    super(message);
    this.name = 'FormatError';
    this.code = 'format';
    this.status = 409;
    if (line !== undefined) this.line = line;
    if (column !== undefined) this.column = column;
  }
}

const GLOBAL_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function assertGlobalName(globalName) {
  if (typeof globalName !== 'string' || !GLOBAL_NAME.test(globalName)) {
    throw new TypeError('globalName must be a JavaScript identifier');
  }
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** "/* … *\/" and nothing else: the first "*\/" is the one that closes the comment. */
function isSingleBlockComment(s) {
  return s.length >= 4 && s.startsWith('/*') && s.endsWith('*/') && s.indexOf('*/', 2) === s.length - 2;
}

/**
 * Offsets where `marker` starts a line (offset 0, or right after "\n"). JSON.stringify never puts
 * a raw newline inside a string, so a marker inside the list's data can never start a line.
 */
function lineStartOffsets(text, marker) {
  const found = [];
  for (let i = text.indexOf(marker); i !== -1; i = text.indexOf(marker, i + 1)) {
    if (i === 0 || text[i - 1] === '\n') found.push(i);
  }
  return found;
}

function lineAndColumn(text, offset) {
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  return { line, column: offset - before.lastIndexOf('\n') };
}

/**
 * Text of a content file -> { header, items }.
 * header is the block comment itself (without the whitespace around it); items is the array.
 * Throws FormatError unless:
 * - the text before "window.<globalName> = " is exactly one block comment, with whitespace around it;
 * - that marker starts a line exactly once;
 * - after it comes JSON, then ";", then only whitespace;
 * - JSON.parse succeeds and gives an array of objects, with no "__proto__" key anywhere (JSON.parse
 *   makes it an own key, but a browser running the file would set the prototype instead).
 */
export function parseContentFile(text, globalName) {
  assertGlobalName(globalName);
  if (typeof text !== 'string') throw new FormatError('the content file is not text');
  const marker = 'window.' + globalName + ' = ';
  const starts = lineStartOffsets(text, marker);
  if (starts.length !== 1) {
    throw new FormatError(
      starts.length === 0
        ? `no line starts with "${marker}"`
        : `"${marker}" starts a line ${starts.length} times; it must appear once`,
    );
  }
  const header = text.slice(0, starts[0]).trim();
  if (!isSingleBlockComment(header)) {
    throw new FormatError(`the text before "${marker}" must be exactly one block comment`);
  }
  const jsonStart = starts[0] + marker.length;
  const rest = text.slice(jsonStart).trimEnd();
  if (!rest.endsWith(';')) {
    throw new FormatError('the list must be followed by ";" and nothing else');
  }
  let items;
  try {
    items = JSON.parse(rest.slice(0, -1), (key, value) => {
      if (key === '__proto__') throw new FormatError('the key "__proto__" is not allowed');
      // JSON.parse reads a number too large for JavaScript (1e999) as Infinity, which no save
      // could write back; refuse it here, with the other format errors.
      if (typeof value === 'number' && !Number.isFinite(value)) {
        throw new FormatError(`the number at "${key}" is too large`);
      }
      return value;
    });
  } catch (err) {
    if (err instanceof FormatError) throw err;
    // V8 reports "… at position N" (sometimes with a line and column); point at the file instead,
    // and never copy JSON.parse's message, which quotes part of the file.
    const pos = /position (\d+)/.exec(String(err && err.message));
    const where = pos ? lineAndColumn(text, jsonStart + Number(pos[1])) : {};
    throw new FormatError(
      'the list is not valid JSON' + (where.line ? ` (line ${where.line}, column ${where.column})` : ''),
      where,
    );
  }
  if (!Array.isArray(items)) throw new FormatError('the value must be a JSON array');
  const bad = items.findIndex((item) => !isPlainObject(item));
  if (bad !== -1) throw new FormatError(`item ${bad} of the list is not an object`);
  return { header, items };
}

/** Throws TypeError unless `value` survives JSON.stringify + JSON.parse unchanged. */
function assertJsonData(value, where) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`${where} is not a finite number`);
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (!(i in value)) throw new TypeError(`${where} is a sparse array`);
      assertJsonData(value[i], `${where}[${i}]`);
    }
    return;
  }
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new TypeError(`${where} is not a plain object`);
    if (Object.getOwnPropertySymbols(value).length) throw new TypeError(`${where} has symbol keys`);
    for (const key of Object.keys(value)) {
      if (key === '__proto__') throw new TypeError(`${where} has the key "__proto__"`);
      assertJsonData(value[key], `${where}.${key}`);
    }
    return;
  }
  throw new TypeError(`${where} is a ${typeof value}, which JSON cannot hold`);
}

/**
 * header + items -> the canonical file text:
 *   header.trimEnd() + '\n' + 'window.' + globalName + ' = ' + JSON.stringify(items, null, 2) + ';\n'
 * Every write goes through here. It refuses (TypeError) input whose output would not parse back
 * to the same data: a header that is not exactly one block comment, or non-JSON values.
 */
export function serializeContentFile(header, globalName, items) {
  assertGlobalName(globalName);
  if (typeof header !== 'string') throw new TypeError('header must be a string');
  const head = header.trimEnd();
  if (!isSingleBlockComment(head.trimStart())) throw new TypeError('header must be exactly one block comment');
  const marker = 'window.' + globalName + ' = ';
  if (lineStartOffsets(head, marker).length) throw new TypeError(`header must not start a line with "${marker}"`);
  if (!Array.isArray(items)) throw new TypeError('items must be an array');
  items.forEach((item, i) => {
    if (!isPlainObject(item)) throw new TypeError(`items[${i}] must be an object`);
  });
  assertJsonData(items, 'items');
  return head + '\n' + marker + JSON.stringify(items, null, 2) + ';\n';
}

function toHex(bytes) {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

/**
 * The entry hash the API calls `hash` / `baseHash`: hex SHA-256 of JSON.stringify(entry) as
 * stored (key order included), first 32 characters.
 */
export async function entryHash(entry) {
  const json = JSON.stringify(entry);
  if (typeof json !== 'string') throw new TypeError('entry must be JSON data');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return toHex(new Uint8Array(digest)).slice(0, 32);
}

function keyOrderFor(kind) {
  const order = Object.hasOwn(KEY_ORDER, kind) ? KEY_ORDER[kind] : undefined;
  if (!order) throw new TypeError(`unknown content kind: ${String(kind)}`);
  return order;
}

function setOwn(obj, key, value) {
  Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
}

/**
 * A copy of `entry` with the canonical keys of `kind` first (those it has), then its other keys in
 * their existing order. Used for new entries only; existing entries keep their key order.
 */
export function orderKeys(entry, kind) {
  const order = keyOrderFor(kind);
  if (!isPlainObject(entry)) throw new TypeError('entry must be an object');
  const out = {};
  for (const key of order) if (Object.hasOwn(entry, key)) setOwn(out, key, entry[key]);
  for (const key of Object.keys(entry)) if (!order.includes(key)) setOwn(out, key, entry[key]);
  return out;
}
