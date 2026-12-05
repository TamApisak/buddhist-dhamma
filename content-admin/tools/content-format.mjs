#!/usr/bin/env node
/**
 * Format tool for the content files the admin edits (KINDS in src/codec.js, DESIGN.md §8):
 * content/teachers.js, academic.js, journals.js, media.js, activities.js, articles.js, teachings.js.
 *
 *   node content-admin/tools/content-format.mjs check
 *       Parses both files with the codec (src/codec.js) and checks that they are in the canonical
 *       form. Exits 1 on a problem. The tests run it too, and so does the deploy workflow.
 *       It also runs every entry through the admin's validator as an unchanged save would, and
 *       prints a WARN line for an entry the admin could not save as it is (with the fields to
 *       fix) or would rewrite on its next save. Warnings never change the exit code: such content
 *       is still valid for the site, and must not block a deploy of the admin.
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
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import vm from 'node:vm';
import { FormatError, KINDS, parseContentFile, serializeContentFile } from '../src/codec.js';
import { articleHtmlToText, paragraphsToText } from '../src/text.js';
import {
  validateAcademic, validateActivity, validateArticle, validateJournal, validateMedia, validateTeacher, validateTeaching,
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
});

export const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** The header block about the content admin; its first line also marks a header as converted. */
export const ADMIN_LINES = Object.freeze([
  'ไฟล์นี้แก้ไขผ่านระบบผู้ดูแลเนื้อหา (content-admin) ระบบจะเขียนไฟล์ใหม่ทั้งไฟล์ทุกครั้งที่บันทึก',
  'หากจำเป็นต้องแก้ด้วยมือ ข้อมูลหลังเครื่องหมาย = ต้องเป็น JSON ที่ถูกต้องเท่านั้น คือ',
  '  - ชื่อช่องอยู่ในเครื่องหมายคำพูดคู่ เช่น "name"',
  '  - ข้อความใช้เครื่องหมายคำพูดคู่ ("...") เท่านั้น',
  '  - ไม่มีจุลภาค (,) ปิดท้ายก่อน ] หรือ }',
  '  - ไม่มีคอมเมนต์ในรายการ ให้เขียนคำอธิบายไว้ในส่วนหัวนี้',
  'ตรวจรูปแบบไฟล์หลังแก้ด้วยคำสั่ง node content-admin/tools/content-format.mjs check',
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

/** Checks one file's text: { ok, count, problem }. */
export function checkText(text, globalName) {
  let parsed;
  try {
    parsed = parseContentFile(text, globalName);
  } catch (err) {
    if (err instanceof FormatError) return { ok: false, problem: err.message };
    throw err;
  }
  if (serializeContentFile(parsed.header, globalName, parsed.items) !== text) {
    return { ok: false, problem: 'the file parses but is not in the canonical form (run: content-format.mjs convert)' };
  }
  return { ok: true, count: parsed.items.length };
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

function nodeCheck(file) {
  const run = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  return { ok: run.status === 0, output: (run.stderr || run.stdout || '').trim() };
}

function runCheck(root) {
  let failed = 0;
  let warned = 0;
  for (const { path: rel, global } of Object.values(KINDS)) {
    let text;
    try {
      text = readFileSync(path.join(root, rel), 'utf8');
    } catch (err) {
      failed++;
      console.log(`FAIL  ${rel}: cannot read the file (${err.code || err.message})`);
      continue;
    }
    const result = checkText(text, global);
    if (result.ok) {
      console.log(`OK    ${rel} (${result.count} รายการ)`);
      for (const { id, problem } of saveProblems(global, parseContentFile(text, global).items)) {
        warned++;
        console.log(`WARN  ${rel}: ${id}: ${problem}`);
      }
    } else {
      failed++;
      console.log(`FAIL  ${rel}: ${result.problem}`);
    }
  }
  if (warned) {
    console.log('รายการที่มี WARN ยังแสดงบนเว็บไซต์ได้ตามปกติ แต่ระบบผู้ดูแลเนื้อหาจะบันทึกรายการนั้นไม่ได้จนกว่าจะแก้ช่องที่ระบุ หรือจะเขียนรายการนั้นใหม่เมื่อบันทึกครั้งถัดไป / warnings only');
  }
  if (failed) console.log('ไฟล์เนื้อหาผิดรูปแบบ ระบบผู้ดูแลเนื้อหาจะบันทึกไฟล์นี้ไม่ได้จนกว่าจะแก้ / fix the file(s) above');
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
