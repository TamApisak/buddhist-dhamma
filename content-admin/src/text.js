/**
 * Plain text <-> the small HTML subset stored in content/teachers.js (`bio`, `teaching`).
 *
 * The public page js/teacher.js inserts `bio` and `teaching` as HTML, so the admin never accepts
 * HTML from a client (DESIGN.md §9). It stores only <p> paragraphs that it built itself from
 * escaped text (textToParagraphs). paragraphsToText turns stored HTML back into editable text.
 *
 * escapeHtml and textToParagraphs live in public/rules.js, which the editor UI loads too, so the
 * UI checks a changed bio for secrets in the very HTML the Worker stores (paragraphsSecretProblem,
 * DESIGN.md §7); they are re-exported here. Pure functions; they run the same in the Worker and
 * in Node.
 * Invisible characters are always written as \u{…} escapes, never raw, in this file.
 */

export { escapeHtml, textToParagraphs } from '../public/rules.js';

// Attribute values may contain ">" inside quotes, so a tag body is a run of non-">" characters or
// quoted strings. Comments count as markup too. Groups: 1 the "/" of an end tag, 2 the tag name,
// 3 the rest of the tag (its attributes).
const TAG_BODY = String.raw`(?:[^>"']|"[^"]*"|'[^']*')*`;
const ANY_TAG = new RegExp(String.raw`<!--[\s\S]*?(?:-->|$)|<(\/?)([A-Za-z][A-Za-z0-9-]*)\b(${TAG_BODY})>`, 'g');
// After a tag name, HTML skips whitespace and "/"; anything else starts an attribute.
const ATTRIBUTE = /[^\t\n\f\r /]/;
const PARAGRAPH_BREAK = new RegExp(String.raw`<\/p\s*>\s*<p\b${TAG_BODY}>`, 'gi');
const LINE_BREAK = new RegExp(String.raw`<br\b${TAG_BODY}>`, 'gi');
// Block-level tags end a line, so words on both sides never run together in the text view.
const BLOCK_TAG = new RegExp(
  String.raw`<\/?(?:p|div|li|ul|ol|h[1-6]|blockquote|section|article|header|footer|table|tr|td|th|dl|dt|dd|figure|figcaption|hr)\b${TAG_BODY}>`,
  'gi',
);

const REPLACEMENT = '\u{FFFD}';
const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u{A0}' };

// HTML maps numeric references 0x80-0x9F to Windows-1252 characters (for example &#150; is an
// en dash), so decode them the way a browser shows them. 0 means "no mapping": use U+FFFD.
const WINDOWS_1252 = [
  0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017d, 0,
  0, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0, 0x017e, 0x0178,
];

function decodeCodePoint(cp) {
  if (cp >= 0x80 && cp <= 0x9f) cp = WINDOWS_1252[cp - 0x80] || 0xfffd;
  if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return REPLACEMENT;
  return String.fromCodePoint(cp);
}

/** One pass, so "&amp;lt;" becomes the text "&lt;" and never "<". */
function decodeEntities(s) {
  return s.replace(/&(?:(amp|lt|gt|quot|nbsp)|#([0-9]{1,8})|#[xX]([0-9a-fA-F]{1,7}));/g, (m, name, dec, hex) =>
    name ? NAMED_ENTITIES[name] : decodeCodePoint(dec !== undefined ? parseInt(dec, 10) : parseInt(hex, 16)),
  );
}

/**
 * Stored HTML -> { text, hasMarkup }.
 * - "</p>" followed by "<p…>" becomes a blank line; <br> and block-level tags end a line; every
 *   other tag (and comment) is removed. Tags are removed before entities are decoded, so escaped
 *   text such as "&lt;b&gt;" stays text.
 * - &amp; &lt; &gt; &quot; &nbsp; and numeric entities (&#39; &#x27; …) are decoded.
 * - Every line is trimmed, runs of blank lines become one, and the whole is trimmed.
 * - hasMarkup is true when the HTML has any tag other than a plain <p> or </p>: another tag such
 *   as <em>, a comment, or a <p> with an attribute (class, style…). An edit of the field stores
 *   plain paragraphs, which drops all of these, so the editor UI then shows a note.
 */
export function paragraphsToText(html) {
  if (typeof html !== 'string') return { text: '', hasMarkup: false };
  let hasMarkup = false;
  for (const m of html.matchAll(ANY_TAG)) {
    const [, slash, name, attributes] = m;
    if (name === undefined || name.toLowerCase() !== 'p' || (slash === '' && ATTRIBUTE.test(attributes))) {
      hasMarkup = true;
      break;
    }
  }
  const stripped = html
    .replace(/\r\n?/g, '\n')
    .replace(PARAGRAPH_BREAK, '\n\n')
    .replace(LINE_BREAK, '\n')
    .replace(BLOCK_TAG, '\n')
    .replace(ANY_TAG, '');
  const text = decodeEntities(stripped)
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { text, hasMarkup };
}
