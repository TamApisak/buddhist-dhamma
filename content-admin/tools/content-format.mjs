#!/usr/bin/env node
/**
 * Format tool for the content files the admin edits (KINDS in src/codec.js, DESIGN.md §8):
 * content/teachers.js, academic.js, journals.js, media.js, activities.js, articles.js, teachings.js,
 * club-journal.js, home-banner.js, site-text.js, page-text.js, journal-text.js.
 *
 *   node content-admin/tools/content-format.mjs check
 *       Parses every file with the codec (src/codec.js). Exits 1 (FAIL) only when a file cannot
 *       be read or parsed: the admin then cannot work with it at all. Both deploy workflows run
 *       it, so a FAIL stops the site deploy until the file is fixed.
 *       Everything else is a WARN line, which never changes the exit code (such content is still
 *       valid for the site, and must not block a deploy): a file laid out differently from the
 *       canonical form (the admin rewrites it on its next save of that kind), an id that is not
 *       valid or appears twice (the admin cannot save or delete that entry), and an entry the
 *       admin could not save as it is (with the fields to fix) or would rewrite on its next save,
 *       found by running every entry through the admin's validator as an unchanged save would.
 *       For the home page banner also (bannerProblems): more than one entry, no entry "banner"
 *       (an empty list included), and a width, height or v that does not describe its image
 *       files, or a missing file; a Thai line after them says what that does to the home page.
 *   node content-admin/tools/content-format.mjs convert [--dry-run]
 *       Rewrites both files in the canonical form. The one-time conversion of the hand-written
 *       JavaScript files: evaluates each file in a node:vm context that has only `window = {}`,
 *       writes the array as JSON under the existing header comment, appends the Thai lines about
 *       the content admin to the header, and moves comments found inside the list into the header.
 *       Before writing, it verifies that the new file holds exactly the same data (deep-equal,
 *       key order included) and compiles; after writing, it runs `node --check` on it (and puts
 *       the original back if that fails). Running it again on canonical files changes nothing.
 *   Option: --root <folder>   the repository root (default: two folders above this file).
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import vm from 'node:vm';
import { HOME_BANNER, bannerSmallHeight } from '../public/rules.js';
import { FormatError, KINDS, parseContentFile, serializeContentFile } from '../src/codec.js';
import { jpegDimensions } from '../src/image.js';
import { articleHtmlToText, paragraphsToText } from '../src/text.js';
import {
  validateAcademic, validateActivity, validateArticle, validateClubJournal, validateHomeBanner, validateId, validateJournal,
  validateMedia, validateTeacher, validateTeaching, validateTextSlot,
} from '../src/validate.js';

/** The admin's validator for each content file, by its global name. */
const VALIDATORS = Object.freeze({
  TEACHERS: validateTeacher,
  ACADEMIC: validateAcademic,
  JOURNALS: validateJournal,
  MEDIA: validateMedia,
  ACTIVITIES: validateActivity,
  ARTICLES: validateArticle,
  TEACHINGS: validateTeaching,
  CLUB_JOURNAL: validateClubJournal,
  HOME_BANNER: validateHomeBanner,
  SITE_TEXT: validateTextSlot('site-text'),
  PAGE_TEXT: validateTextSlot('page-text'),
  JOURNAL_TEXT: validateTextSlot('journal-text'),
});

export const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** The header block about the content admin; its first line also marks a header as converted. */
export const ADMIN_LINES = Object.freeze([
  'ไฟล์นี้แก้ไขผ่านระบบผู้ดูแลเนื้อหา (content-admin) ระบบจะเขียนไฟล์ใหม่ทั้งไฟล์ทุกครั้งที่บันทึก',
  'หากจำเป็นต้องแก้ด้วยมือ ข้อมูลหลังเครื่องหมาย = ต้องเป็น JSON ที่ถูกต้องเท่านั้น คือ',
  '  - ชื่อช่องอยู่ในเครื่องหมายคำพูดคู่ เช่น "name"',
  '  - ข้อความใช้เครื่องหมายคำพูดคู่ ("...") เท่านั้น',
  '  - เครื่องหมาย " ในข้อความเขียนเป็น \\" และการขึ้นบรรทัดใหม่ในข้อความเขียนเป็น \\n',
  '  - ไม่มีจุลภาค (,) ปิดท้ายก่อน ] หรือ }',
  '  - ไม่มีคอมเมนต์ในรายการ ให้เขียนคำอธิบายไว้ในส่วนหัวนี้',
  'ตรวจรูปแบบไฟล์หลังแก้ด้วยคำสั่ง node content-admin/tools/content-format.mjs check',
  'ถ้าคำสั่งนี้แจ้ง FAIL เว็บไซต์จะไม่อัปเดตจนกว่าจะแก้ไฟล์ให้ถูกต้อง',
]);

// ---------------------------------------------------------------- evaluating the legacy file

function setOwn(obj, key, value) {
  Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
}

function isPlainObjectAnyRealm(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === null || (Object.getPrototypeOf(proto) === null && proto.constructor?.name === 'Object');
}

/**
 * Copies a value made in another realm (the vm context) into this one, keeping key order, and
 * refuses anything JSON cannot hold exactly: undefined, functions, NaN/Infinity, getters, holes,
 * symbols, class instances and "__proto__" keys.
 */
function copyJsonData(value, where) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || Object.is(value, -0)) throw new Error(`${where} is not a plain finite number`);
    return value;
  }
  if (Array.isArray(value)) {
    const out = [];
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i)) throw new Error(`${where} has a hole at ${i}`);
      out.push(copyJsonData(value[i], `${where}[${i}]`));
    }
    return out;
  }
  if (isPlainObjectAnyRealm(value)) {
    if (Object.getOwnPropertySymbols(value).length) throw new Error(`${where} has symbol keys`);
    const out = {};
    for (const [key, desc] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
      if (!desc.enumerable) continue;
      if (!('value' in desc)) throw new Error(`${where}.${key} is a getter`);
      if (key === '__proto__') throw new Error(`${where} has the key "__proto__"`);
      setOwn(out, key, copyJsonData(desc.value, `${where}.${key}`));
    }
    return out;
  }
  throw new Error(`${where} is ${value === undefined ? 'undefined' : 'a ' + typeof value}, which JSON cannot hold`);
}

/** Runs the file the way a browser would (as a classic script) with only `window = {}`. */
export function evaluateContentScript(text, globalName, filename = `${globalName}.js`) {
  const sandbox = { window: {} };
  vm.runInNewContext(text, sandbox, { filename, timeout: 2000 });
  const keys = Object.keys(sandbox.window);
  if (keys.length !== 1 || keys[0] !== globalName) {
    throw new Error(`${filename} must set window.${globalName} and nothing else (it set: ${keys.join(', ') || 'nothing'})`);
  }
  const items = copyJsonData(sandbox.window[globalName], globalName);
  if (!Array.isArray(items) || !items.every((item) => item !== null && typeof item === 'object' && !Array.isArray(item))) {
    throw new Error(`window.${globalName} must be an array of objects`);
  }
  return items;
}

/** Same data, same key order. */
export function sameData(a, b) {
  return isDeepStrictEqual(a, b) && JSON.stringify(a) === JSON.stringify(b);
}

// ---------------------------------------------------------------- scanning the legacy file

function skipQuoted(text, i, quote) {
  for (let j = i + 1; j < text.length; j++) {
    if (text[j] === '\\') j++;
    else if (text[j] === quote) return j + 1;
    else if (text[j] === '\n' && quote !== '`') throw new Error('a string literal runs past the end of its line');
    else if (quote === '`' && text[j] === '$' && text[j + 1] === '{') throw new Error('template literals with ${…} are not supported');
  }
  throw new Error('a string literal is not closed');
}

/**
 * Finds the header comment and the comments inside the list of a hand-written file.
 * Returns { header, comments: [{ text, element, inside }] }: `element` is the index of the list
 * entry the comment belongs to (inside an entry) or comes before (between entries).
 */
export function scanContentScript(text, globalName) {
  const assignment = new RegExp(String.raw`^window\.${globalName}\s*=\s*`, 'gm');
  const found = [...text.matchAll(assignment)];
  if (found.length !== 1) throw new Error(`expected exactly one line starting with window.${globalName} =`);
  const prefix = text.slice(0, found[0].index).trim();
  let header = null;
  if (prefix) {
    if (!(prefix.startsWith('/*') && prefix.endsWith('*/') && prefix.indexOf('*/', 2) === prefix.length - 2)) {
      throw new Error(`only one block comment may come before window.${globalName} =`);
    }
    header = prefix;
  }
  let i = found[0].index + found[0][0].length;
  if (text[i] !== '[') throw new Error(`window.${globalName} must be assigned a list [ … ]`);
  const comments = [];
  let depth = 0;
  let elements = 0;
  let closed = false; // the list's closing "]" has been seen
  for (; i < text.length; ) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '/' && (next === '*' || next === '/')) {
      const block = next === '*';
      const end = block ? text.indexOf('*/', i + 2) : text.indexOf('\n', i);
      if (block && end === -1) throw new Error('a comment is not closed');
      const stop = end === -1 ? text.length : end;
      const inside = depth >= 2;
      comments.push({ text: text.slice(i + 2, stop), element: inside ? elements - 1 : elements, inside, afterList: closed });
      i = block ? stop + 2 : stop;
      continue;
    }
    if (closed) {
      if (!/[\s;]/.test(ch)) throw new Error(`unexpected code after the list: ${JSON.stringify(text.slice(i, i + 20))}`);
    } else if (ch === '"' || ch === "'" || ch === '`') {
      i = skipQuoted(text, i, ch);
      continue;
    } else if (ch === '[' || ch === '{') {
      if (depth === 1) elements++;
      depth++;
    } else if (ch === ']' || ch === '}') {
      depth--;
      if (depth < 0) throw new Error('unbalanced brackets');
      if (depth === 0) closed = true;
    } else if (ch === '/') {
      throw new Error('a "/" outside strings and comments is not supported in the list');
    }
    i++;
  }
  if (!closed) throw new Error('the list is not closed');
  return { header, comments };
}

/** Comment text without the comment markers, leading "*", decoration such as "----", or extra spaces. */
function cleanComment(raw) {
  return raw
    .split('\n')
    .map((line) => line.replace(/^\s*\*(?!\/)/, '').trim())
    .join(' ')
    .replace(/^[\s=\-*#~_]+|[\s=\-*#~_]+$/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\*\//g, '* /')
    .trim();
}

/** Thai header lines for the comments found in the list, naming the entries they describe. */
export function describeComments(comments, items) {
  const label = (k) => (items[k] && typeof items[k].id === 'string' ? items[k].id : `รายการที่ ${k + 1}`);
  const between = comments.filter((c) => !c.inside);
  const lines = [];
  for (const c of comments) {
    const text = cleanComment(c.text);
    if (!text) continue;
    if (c.inside) {
      lines.push(`ในรายการ ${label(c.element)} — ${text}`);
      continue;
    }
    const first = c.element;
    if (c.afterList || first >= items.length) {
      lines.push(`ท้ายรายการ — ${text}`);
      continue;
    }
    const nextComment = between.find((d) => d.element > first);
    const last = (nextComment ? nextComment.element : items.length) - 1;
    lines.push(last > first ? `รายการ ${label(first)} ถึง ${label(last)} — ${text}` : `รายการ ${label(first)} — ${text}`);
  }
  return lines;
}

/**
 * The header with `notes` and the content-admin lines added before its closing line, in its own
 * style (indent and separator). A header that already has the content-admin lines keeps them once.
 */
export function buildHeader(header, notes = []) {
  const base = header ?? '/* =====================================================================\n   ===================================================================== */';
  const hasAdminLines = base.includes(ADMIN_LINES[0]);
  if (hasAdminLines && notes.length === 0) return base;
  const lines = base.split('\n');
  const indent = (lines.slice(1).find((l) => l.trim() && !/^\s*[=\-*~#_]+\s*(?:\*\/)?\s*$/.test(l)) ?? '   ').match(/^\s*/)[0] || '   ';
  const separator = lines.find((l) => /^\s*-{10,}\s*$/.test(l)) ?? indent + '-'.repeat(67);
  const block = [];
  if (notes.length) block.push(separator, ...notes.map((n) => indent + n));
  if (!hasAdminLines) block.push(separator, ...ADMIN_LINES.map((l) => indent + l));
  const last = lines[lines.length - 1];
  if (lines.length > 1 && /^\s*[=\-*~#_ ]*\*\/\s*$/.test(last)) {
    lines.splice(lines.length - 1, 0, ...block);
  } else {
    lines[lines.length - 1] = last.replace(/\s*\*\/\s*$/, '');
    lines.push(...block, indent.replace(/ $/, '') + '*/');
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------- convert and check

/**
 * Converts one file's text. Returns { output, items, notes, kind } where kind is 'canonical'
 * (already canonical: output === text), 'reformatted' (valid but not canonical) or 'legacy'
 * (hand-written JavaScript). Throws when the data would change.
 */
export function convertText(text, globalName, filename = `${globalName}.js`) {
  let parsed = null;
  try {
    parsed = parseContentFile(text, globalName);
  } catch (err) {
    if (!(err instanceof FormatError)) throw err;
  }
  let original;
  let output;
  let notes = [];
  let kind;
  if (parsed) {
    original = parsed.items;
    output = serializeContentFile(buildHeader(parsed.header), globalName, original);
    kind = output === text ? 'canonical' : 'reformatted';
  } else {
    original = evaluateContentScript(text, globalName, filename);
    const scan = scanContentScript(text, globalName);
    notes = describeComments(scan.comments, original);
    output = serializeContentFile(buildHeader(scan.header, notes), globalName, original);
    kind = 'legacy';
  }
  // Verify before anything is written: the new file compiles as a classic script, the codec reads
  // back exactly the same data, and a browser running it would see that same data too.
  new vm.Script(output, { filename });
  const reparsed = parseContentFile(output, globalName).items;
  if (!sameData(reparsed, original)) throw new Error(`${filename}: the converted data differs from the original`);
  if (!sameData(evaluateContentScript(output, globalName, filename), original)) {
    throw new Error(`${filename}: running the converted file gives different data`);
  }
  return { output, items: original, notes, kind };
}

/** The first line (from 1) where two different texts differ, as an editor numbers the lines. */
function firstDifferentLine(a, b) {
  const lines = (s) => (s.endsWith('\n') ? s.slice(0, -1) : s).split('\n');
  const x = lines(a);
  const y = lines(b);
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i++;
  // Same lines: they differ only in the newline at the end of the last one.
  return Math.min(i + 1, Math.max(x.length, y.length));
}

/**
 * Checks one file's text: { ok, count, items, header, warning } or { ok: false, problem }. Only a
 * file the codec cannot parse is not ok. A parsed file laid out differently from the canonical form
 * gets a warning: the site and the admin read it as it is, and the admin's next save of that kind
 * writes it canonically.
 */
export function checkText(text, globalName) {
  let parsed;
  try {
    parsed = parseContentFile(text, globalName);
  } catch (err) {
    if (err instanceof FormatError) return { ok: false, problem: err.message };
    throw err;
  }
  const result = { ok: true, count: parsed.items.length, items: parsed.items, header: parsed.header };
  const canonical = serializeContentFile(parsed.header, globalName, parsed.items);
  if (canonical !== text) {
    result.warning = `the data is valid, but the layout differs from the canonical form at line ${firstDifferentLine(text, canonical)}; `
      + 'the admin rewrites the file on its next save (or run: content-format.mjs convert)';
  }
  return result;
}

/**
 * Ids the admin cannot work with: [{ id, problem }] for an id that is not valid for `kind`
 * (validateId: the admin answers 400 to a save or delete of it) and for an id that appears more
 * than once (the admin answers 409 format for it; the site shows only the first).
 */
export function idProblems(kind, items) {
  const problems = [];
  const seen = new Set();
  items.forEach((entry, i) => {
    const id = entry.id;
    const label = typeof id === 'string' ? id : `รายการที่ ${i + 1}`;
    if (!validateId(id, kind)) {
      problems.push({ id: label, problem: 'the id is not valid (a–z, digits and hyphens); the admin cannot save or delete this entry' });
    } else if (seen.has(id)) {
      problems.push({ id: label, problem: 'the id appears more than once; the admin cannot save or delete it, and the site shows only the first' });
    }
    if (typeof id === 'string') seen.add(id);
  });
  return problems;
}

/** What the editor UI sends back for a stored entry when nothing is changed. */
function unchangedInput(globalName, entry) {
  if (globalName === 'JOURNALS') {
    const related = Array.isArray(entry.related)
      ? entry.related.map((r) => ({ title: r.title ?? '', link: r.href || r.url || '' }))
      : entry.related;
    return { ...entry, related };
  }
  if (globalName === 'ACTIVITIES') return { ...entry, status: entry.status ?? 'auto' };
  if (globalName === 'ARTICLES') {
    const { body, ...rest } = entry;
    return { ...rest, bodyText: articleHtmlToText(body).text };
  }
  if (globalName !== 'TEACHERS') return { ...entry };
  const s = (key) => entry[key] ?? '';
  return {
    name: s('name'), fullName: s('fullName'), role: s('role'), born: s('born'), bornPlace: s('bornPlace'),
    ordained: s('ordained'), died: s('died'), age: s('age'), temple: s('temple'), summary: s('summary'),
    status: entry.status, bioText: paragraphsToText(entry.bio).text, teachingText: paragraphsToText(entry.teaching).text,
    works: entry.works ?? [], disciples: entry.disciples ?? [], sources: entry.sources ?? [],
  };
}

/**
 * The entries an unchanged save through the admin would refuse or rewrite: [{ id, problem }].
 * `problem` names the fields (with the validator's Thai messages), or says the entry would be
 * rewritten (for example whitespace the admin normalizes).
 */
export function saveProblems(globalName, items) {
  const validate = VALIDATORS[globalName];
  const problems = [];
  items.forEach((entry, i) => {
    const id = typeof entry.id === 'string' ? entry.id : `รายการที่ ${i + 1}`;
    let result;
    try {
      result = validate(unchangedInput(globalName, entry), { existing: entry, isCreate: false, id: entry.id });
    } catch (err) {
      problems.push({ id, problem: `the admin cannot read this entry (${err.message})` });
      return;
    }
    if (!result.ok) problems.push({ id, problem: JSON.stringify(result.fields) });
    else if (JSON.stringify(result.value) !== JSON.stringify(entry)) problems.push({ id, problem: 'the admin would rewrite this entry on its next save' });
  });
  return problems;
}

/** The git blob id of a file's bytes, as `git hash-object` gives it. */
function gitBlobSha(bytes) {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

/**
 * What a hand edit of the home page banner may leave wrong (DESIGN.md §11.2): [{ id, problem }].
 * The site shows, and the admin edits, only the entry "banner". Its width and height must be the
 * size of assets/images/home/banner-2000.jpg (banner-1000.jpg half as large), or the page reserves
 * the wrong space for it, and its v the start of that file's git blob id, or a browser may keep
 * an old image it has under the same name. An empty list is a problem too: index.html keeps the
 * banner's box, which shows empty while the page loads and then closes, moving the page up.
 * `root` is the repository root, where the image files are read.
 */
export function bannerProblems(items, root) {
  const { id: bannerId, files: [large, small], minHeight, maxHeight } = HOME_BANNER;
  const problems = [];
  if (items.length > 1) {
    problems.push({ id: 'the file', problem: `it has ${items.length} entries, but the home page shows and the admin edits only the entry "${bannerId}"; remove the others` });
  }
  const entry = items.find((e) => e.id === bannerId);
  if (!entry) {
    problems.push({ id: 'the file', problem: `no entry has the id "${bannerId}", so the home page shows no banner, and while it loads `
      + 'it may show an empty box that then closes, moving the page up; choose an image in the admin\'s tab "ภาพหน้าแรก" to set the banner again' });
    return problems;
  }
  const say = (problem) => problems.push({ id: bannerId, problem });
  const show = (value) => (value === undefined ? 'missing' : JSON.stringify(value));
  const open = (file) => {
    const rel = `assets/images/home/${bannerId}-${file.width}.jpg`;
    let bytes = null;
    try {
      bytes = readFileSync(path.join(root, rel));
    } catch {
      say(`${rel} is missing, so screens that use it show no banner`);
      return { rel, bytes: null, size: null };
    }
    const size = jpegDimensions(new Uint8Array(bytes));
    if (!size) say(`${rel} is not a JPEG whose size can be read`);
    return { rel, bytes, size };
  };
  const big = open(large);
  // The entry and the small file are measured against the large file only when it keeps the rules;
  // one that breaks them must be replaced first, so the values it would give are not offered.
  const fits = Boolean(big.size) && big.size.width === large.width
    && big.size.height >= minHeight && big.size.height <= maxHeight;
  if (big.size && !fits) {
    say(`${big.rel} is ${big.size.width} × ${big.size.height} px; it must be ${large.width} px wide and ${minHeight} to ${maxHeight} px high`
      + ' (choose the image again in the admin\'s tab "ภาพหน้าแรก")');
  }
  if (fits) {
    const { width, height } = big.size;
    if (entry.width !== width) say(`width is ${show(entry.width)}; it should be ${width}, the width of ${big.rel}`);
    if (entry.height !== height) say(`height is ${show(entry.height)}; it should be ${height}, the height of ${big.rel}`);
  } else {
    if (entry.width !== large.width) say(`width is ${show(entry.width)}; it should be ${large.width}`);
    if (!Number.isInteger(entry.height) || entry.height < minHeight || entry.height > maxHeight) {
      say(`height is ${show(entry.height)}; it should be the height of ${big.rel}, ${minHeight} to ${maxHeight}`);
    }
  }
  if (fits) {
    const v = gitBlobSha(big.bytes).slice(0, 8);
    if (entry.v !== v) say(`v is ${show(entry.v)}; it should be "${v}" (the start of git hash-object ${big.rel}), or a browser may keep showing an old image`);
  } else if (typeof entry.v !== 'string' || !/^[0-9a-f]{8}$/.test(entry.v)) {
    say(`v is ${show(entry.v)}; it should be the first 8 characters of git hash-object ${big.rel}`);
  }
  const little = open(small);
  const bigHeight = fits ? big.size.height : entry.height;
  if (little.size && Number.isInteger(bigHeight) && bigHeight >= minHeight && bigHeight <= maxHeight) {
    const want = bannerSmallHeight(bigHeight);
    if (little.size.width !== small.width || little.size.height !== want) {
      say(`${little.rel} is ${little.size.width} × ${little.size.height} px; it should be ${small.width} × ${want}, half the large file`);
    }
  }
  return problems;
}

function nodeCheck(file) {
  const run = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  return { ok: run.status === 0, output: (run.stderr || run.stdout || '').trim() };
}

function runCheck(root) {
  let failed = 0;
  let warned = 0;
  let bannerWarned = 0;
  let bannerByHand = false;
  const warn = (rel, text) => {
    warned++;
    console.log(`WARN  ${rel}: ${text}`);
  };
  for (const [kind, { path: rel, global }] of Object.entries(KINDS)) {
    let text;
    try {
      text = readFileSync(path.join(root, rel), 'utf8');
    } catch (err) {
      failed++;
      console.log(`FAIL  ${rel}: cannot read the file (${err.code || err.message})`);
      continue;
    }
    const result = checkText(text, global);
    if (!result.ok) {
      failed++;
      console.log(`FAIL  ${rel}: ${result.problem}`);
      continue;
    }
    console.log(`OK    ${rel} (${result.count} รายการ)`);
    if (result.warning) warn(rel, result.warning);
    if (!result.header.includes(ADMIN_LINES[0])) {
      warn(rel, 'the header no longer says that the file is edited through the content admin (ADMIN_LINES in content-format.mjs)');
    }
    const ids = idProblems(kind, result.items);
    for (const { id, problem } of ids) warn(rel, `${id}: ${problem}`);
    if (kind === 'home-banner') {
      // An id other than "banner", or "banner" twice, changes what the home page shows too.
      bannerWarned += ids.length;
      // A new image only writes the entry "banner": any other entry stays until it is removed by hand.
      bannerByHand = ids.length > 0 || result.items.length > 1
        || result.items.some((item) => item?.id !== HOME_BANNER.id);
    }
    for (const { id, problem } of saveProblems(global, result.items)) warn(rel, `${id}: ${problem}`);
    if (kind === 'home-banner') {
      for (const { id, problem } of bannerProblems(result.items, root)) {
        bannerWarned++;
        warn(rel, `${id}: ${problem}`);
      }
    }
  }
  // The banner's warnings change what the home page shows, so they get their own line; the
  // general line is for the others ("อื่น ๆ" when both are there).
  if (bannerWarned) {
    console.log('WARN ของ content/home-banner.js ไม่ทำให้การนำเว็บขึ้นหยุด แต่หน้าแรกอาจไม่แสดงภาพแบนเนอร์ แสดงกล่องว่างระหว่างโหลด'
      + ' หรือแสดงภาพเก่า จนกว่าจะแก้ตามที่แจ้ง: ไฟล์ภาพ width height v และรายการ "banner" ที่หายไป แก้ได้โดยเลือกภาพใหม่'
      + ' ในระบบผู้ดูแลเนื้อหา แท็บ "ภาพหน้าแรก"'
      + (bannerByHand ? ' ส่วนรายการที่เกิน 1 รายการหรือรหัสที่ไม่ใช่ "banner" ต้องแก้ไฟล์ด้วยมือให้เหลือรายการ "banner" รายการเดียว'
        + ' (ระหว่างที่รหัส banner ซ้ำ ระบบบันทึกภาพหน้าแรกไม่ได้)' : '')
      + ' / the home page banner may not show as intended');
  }
  if (warned > bannerWarned) {
    console.log(`WARN${bannerWarned ? ' อื่น ๆ' : ''} ไม่ทำให้การนำเว็บขึ้นหยุด และเนื้อหายังแสดงบนเว็บไซต์ได้ตามปกติ แต่ควรแก้:`
      + ' รายการที่มี WARN ระบบผู้ดูแลเนื้อหาอาจบันทึกหรือลบไม่ได้จนกว่าจะแก้ช่องที่ระบุ / warnings only');
  }
  if (failed) {
    console.log('FAIL: ระบบผู้ดูแลเนื้อหาอ่านไฟล์ที่แจ้ง FAIL ไม่ได้ และเว็บไซต์จะไม่อัปเดตจนกว่าจะแก้ไฟล์ให้ถูกต้อง'
      + ' รายการหลัง window.… = ต้องเป็น JSON ที่ถูกต้อง ถ้าไฟล์เป็น JavaScript แบบเดิม'
      + ' รัน node content-admin/tools/content-format.mjs convert เพื่อแปลงให้ / fix the file(s) above');
  }
  return failed ? 1 : 0;
}

function runConvert(root, { dryRun }) {
  for (const { path: rel, global } of Object.values(KINDS)) {
    const file = path.join(root, rel);
    const before = readFileSync(file, 'utf8');
    const { output, items, notes, kind } = convertText(before, global, rel);
    if (kind === 'canonical') {
      console.log(`SAME  ${rel}: already canonical (${items.length} รายการ)`);
      continue;
    }
    for (const note of notes) console.log(`      ${rel}: moved a comment into the header: ${note}`);
    if (dryRun) {
      console.log(`DRY   ${rel}: would write ${kind} -> canonical (${items.length} รายการ, ${Buffer.byteLength(output)} bytes)`);
      continue;
    }
    writeFileSync(file, output);
    const checked = nodeCheck(file);
    const after = readFileSync(file, 'utf8');
    const verified = checked.ok && after === output && sameData(parseContentFile(after, global).items, items);
    if (!verified) {
      writeFileSync(file, before);
      console.log(`FAIL  ${rel}: verification after writing failed, the original is back. ${checked.output}`);
      return 1;
    }
    console.log(`DONE  ${rel}: ${kind} -> canonical (${items.length} รายการ), node --check passed`);
  }
  return dryRun ? 0 : runCheck(root);
}

export function main(argv) {
  const [command, ...rest] = argv;
  const rootAt = rest.indexOf('--root');
  const root = rootAt !== -1 ? path.resolve(rest[rootAt + 1] ?? '.') : REPO_ROOT;
  if (command === 'check') return runCheck(root);
  if (command === 'convert') return runConvert(root, { dryRun: rest.includes('--dry-run') });
  console.log('usage: node content-admin/tools/content-format.mjs check | convert [--dry-run] [--root <folder>]');
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
