/*
 * Comparing form values in the editor UI (public/app.js, DESIGN.md §13): which fields the editor
 * changed, what the "ช่องที่คุณแก้ไว้" box shows after "โหลดข้อมูลล่าสุด", and which bio text
 * the server keeps as it is stored (sameParagraphs). Every text is read through the server's own
 * normalization (cleanLine and cleanText from rules.js, which src/validate.js imports too), so
 * the UI compares the same text as the server. Plain functions with no DOM, so
 * test/form-diff.test.mjs runs them in Node.
 *
 * A field spec is an entry of TEACHER_FIELDS / ACADEMIC_FIELDS in app.js: { type, sub?, options? }.
 */

import { cleanLine, cleanText } from './rules.js';

export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Paragraphs as the server builds them (textToParagraphs in src/text.js) from the text it reads
 * (cleanText): split at blank lines, inner lines joined with a space.
 */
export function paragraphsOf(text) {
  return cleanText(text)
    .split(/\n(?:[^\S\n]*\n)+/)
    .map((block) => block.split('\n').map((line) => line.trim()).filter(Boolean).join(' '))
    .filter(Boolean);
}

/** A bio or teaching as sameParagraphs compares it: its paragraphs, each whitespace run one space. */
function paragraphsKey(text) {
  return paragraphsOf(text).map((p) => p.replace(/\s+/g, ' ')).join('\n\n');
}

/**
 * True when two texts make the same paragraphs, whitespace aside: what the server counts as an
 * unchanged bio or teaching, whose stored HTML it keeps without measuring it or checking it for
 * secrets again (sameText in src/validate.js). Both texts are normalized as the server does it,
 * so a paragraph separator (U+2029), a next-line character (U+0085), a bidi control or another
 * control character makes the same difference, or none, on both sides; so does a run of spaces
 * or a U+00A0, which count as one space.
 */
export function sameParagraphs(a, b) {
  return paragraphsKey(a) === paragraphsKey(b);
}

/**
 * The text two values of a field are compared by: displayText, but a bio or teaching as
 * sameParagraphs compares it, so the box after "โหลดข้อมูลล่าสุด" never lists a bio whose only
 * difference the server would not store.
 */
function compareText(spec, value) {
  return spec.type === 'paragraphs' ? paragraphsKey(value) : displayText(spec, value);
}

/** The text of a field value, for the "what you typed" box and (through compareText) for comparing. */
export function displayText(spec, value) {
  if (spec.type === 'list') return (Array.isArray(value) ? value : []).map(cleanLine).filter(Boolean).join('\n');
  if (spec.type === 'pairs') {
    return (Array.isArray(value) ? value : [])
      .map((entry) => spec.sub.map((sub) => cleanLine(isObject(entry) ? entry[sub.key] : '')).filter(Boolean).join(' — '))
      .filter(Boolean)
      .join('\n');
  }
  if (spec.type === 'radio') {
    const option = (spec.options || []).find((x) => x.value === value);
    return option ? `${option.title} ${option.desc}` : '';
  }
  if (spec.type === 'paragraphs') return paragraphsOf(value).join('\n\n');
  return cleanLine(value);
}

/**
 * The fields the editor changed since the form opened: { key: value now } for each of `keys`
 * whose text differs from `initial` (a bio or teaching as sameParagraphs compares it), or null
 * when there is none. A photo waiting for upload is not a field, so on its own it gives null.
 */
export function editorChanges(fields, keys, initial, now) {
  const changed = {};
  for (const key of keys) {
    const spec = fields[key];
    if (!spec || !Object.hasOwn(now, key)) continue;
    if (compareText(spec, now[key]) !== compareText(spec, initial ? initial[key] : undefined)) changed[key] = now[key];
  }
  return Object.keys(changed).length ? changed : null;
}

/**
 * What the box keeps after another "โหลดข้อมูลล่าสุด": the fields still waiting in it from
 * before (unless edited again), plus the fields changed now. `previous` is { previousOf,
 * previousBase } of the form on screen; `changed` comes from editorChanges; `initial` is the
 * form's starting values. previousBase[key] is the value the editor started from, so the box can
 * say when the other editor changed the same field; it is null for a new entry.
 * Returns { previousOf, previousBase } or null when nothing waits.
 */
export function mergeTyped(previous, changed, initial, { isCreate = false } = {}) {
  const previousOf = {};
  const previousBase = {};
  const old = previous && previous.previousOf ? previous.previousOf : {};
  for (const [key, value] of Object.entries(old)) {
    if (changed && Object.hasOwn(changed, key)) continue;
    previousOf[key] = value;
    previousBase[key] = previous.previousBase ? previous.previousBase[key] : undefined;
  }
  for (const [key, value] of Object.entries(changed || {})) {
    previousOf[key] = value;
    previousBase[key] = initial ? initial[key] : undefined;
  }
  if (!Object.keys(previousOf).length) return null;
  return { previousOf, previousBase: isCreate ? null : previousBase };
}

/**
 * The rows of the box, in form order: { key, spec, text, emptied, alsoChanged } for each field
 * the editor changed whose text differs from the latest data (a bio or teaching as
 * sameParagraphs compares it). `latestOf(key)` gives the latest value. `text` is what the editor
 * typed, for copying; `emptied` means the editor deleted the field's text; `alsoChanged` that the
 * latest data differs from what the editor started from, so the other editor changed this field too.
 */
export function previousRows(fields, keys, typed, latestOf) {
  const rows = [];
  if (!typed || !typed.previousOf) return rows;
  for (const key of keys) {
    if (!Object.hasOwn(typed.previousOf, key) || !fields[key]) continue;
    const spec = fields[key];
    const latest = compareText(spec, latestOf(key));
    if (compareText(spec, typed.previousOf[key]) === latest) continue;
    const text = displayText(spec, typed.previousOf[key]);
    const alsoChanged = Boolean(typed.previousBase) && compareText(spec, typed.previousBase[key]) !== latest;
    rows.push({ key, spec, text, emptied: text === '', alsoChanged });
  }
  return rows;
}
