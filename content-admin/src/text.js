/**
 * Plain text <-> the small HTML subsets stored in content/teachers.js (`bio`, `teaching`) and
 * content/articles.js (`body`, articleTextToHtml / articleHtmlToText).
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

import { escapeHtml } from '../public/rules.js';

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

// ---------------------------------------------------------------- article bodies

/*
 * content/articles.js `body` is HTML that js/article.js inserts as it is. The editor never sends
 * HTML: it edits plain text with a few marks, and the Worker builds the HTML from escaped text.
 *
 *   ## หัวข้อ              <h2>          ### หัวข้อย่อย      <h3>
 *   - ข้อ (every line)     <ul><li>      1. ข้อ (every line)  <ol><li>
 *   > ข้อความ (every line) <blockquote>: "> บาลี: …" <p class="pali">, "> — …" <cite>, others <p>
 *   **คำ**                 <strong> (anywhere)
 *   anything else          <p>, its lines joined with a space
 * Blocks are separated by blank lines.
 */

const ARTICLE_BLOCK = new RegExp(String.raw`<(p|h2|h3|ul|ol|blockquote)(\s${TAG_BODY})?>([\s\S]*?)<\/\1\s*>`, 'gi');
const ARTICLE_ITEM = new RegExp(String.raw`<li(\s${TAG_BODY})?>([\s\S]*?)<\/li\s*>`, 'gi');
const QUOTE_PART = new RegExp(String.raw`<(p|cite)(\s${TAG_BODY})?>([\s\S]*?)<\/\1\s*>`, 'gi');
const PALI_CLASS = /^\s+class\s*=\s*(?:"pali"|'pali'|pali)\s*$/i;
const PALI_MARK = 'บาลี:';
const UL_LINE = /^[-•*]\s+/;
const OL_LINE = /^\d{1,3}[.)]\s+/;
const QUOTE_LINE = /^>\s?/;
const CITE_LINE = /^(?:—|--)\s*/;

/** Inline HTML -> text: <strong> becomes **…**, every other tag is dropped (and counts as markup). */
function inlineToText(html, flags) {
  const out = html.replace(ANY_TAG, (m, slash, name) => {
    if (name && name.toLowerCase() === 'strong' && !(slash === '' && ATTRIBUTE.test(m.slice(7, -1)))) return '**';
    if (name && name.toLowerCase() === 'br') return ' ';
    flags.hasMarkup = true;
    return '';
  });
  return decodeEntities(out).replace(/\s+/g, ' ').trim();
}

/** Stored article HTML -> { text, hasMarkup }. hasMarkup: something the text form cannot hold. */
export function articleHtmlToText(html) {
  if (typeof html !== 'string') return { text: '', hasMarkup: false };
  const flags = { hasMarkup: false };
  const blocks = [];
  let last = 0;
  const leftover = (piece) => {
    if (!piece.trim()) return;
    flags.hasMarkup = true;
    const text = paragraphsToText(piece).text;
    if (text) blocks.push(text);
  };
  for (const m of html.matchAll(ARTICLE_BLOCK)) {
    leftover(html.slice(last, m.index));
    last = m.index + m[0].length;
    const tag = m[1].toLowerCase();
    const attrs = m[2] || '';
    const inner = m[3];
    if (attrs.trim()) flags.hasMarkup = true;
    if (tag === 'p') blocks.push(inlineToText(inner, flags));
    else if (tag === 'h2') blocks.push('## ' + inlineToText(inner, flags));
    else if (tag === 'h3') blocks.push('### ' + inlineToText(inner, flags));
    else if (tag === 'ul' || tag === 'ol') {
      const items = [];
      let rest = inner;
      for (const li of inner.matchAll(ARTICLE_ITEM)) {
        if (li[1] && li[1].trim()) flags.hasMarkup = true;
        items.push(inlineToText(li[2], flags));
        rest = rest.replace(li[0], '');
      }
      if (rest.trim()) flags.hasMarkup = true;
      blocks.push(items.map((t, i) => (tag === 'ul' ? '- ' : `${i + 1}. `) + t).join('\n'));
    } else {
      const lines = [];
      let rest = inner;
      for (const part of inner.matchAll(QUOTE_PART)) {
        const text = inlineToText(part[3], flags);
        if (part[1].toLowerCase() === 'cite') lines.push('> — ' + text);
        else if (part[2] && PALI_CLASS.test(part[2])) lines.push(`> ${PALI_MARK} ` + text);
        else {
          if (part[2] && part[2].trim()) flags.hasMarkup = true;
          lines.push('> ' + text);
        }
        rest = rest.replace(part[0], '');
      }
      if (rest.trim()) {
        flags.hasMarkup = true;
        const text = inlineToText(rest, flags);
        if (text) lines.push('> ' + text);
      }
      blocks.push(lines.join('\n'));
    }
  }
  leftover(html.slice(last));
  const text = blocks.filter(Boolean).join('\n\n');
  return { text, hasMarkup: flags.hasMarkup };
}

/** Escaped text with **…** turned into <strong>. An unpaired ** stays as it is. */
function inlineHtml(text) {
  return escapeHtml(text).replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>');
}

/** Article text (as cleanText reads it) -> the HTML to store. */
export function articleTextToHtml(text) {
  if (text == null) return '';
  const blocks = String(text)
    .replace(/\r\n?|\u{2028}/gu, '\n')
    .replace(/\u{2029}/gu, '\n\n')
    .split(/\n(?:[^\S\n]*\n)+/)
    .map((block) => block.split('\n').map((line) => line.trim()).filter(Boolean))
    .filter((lines) => lines.length);
  const out = [];
  for (const lines of blocks) {
    const first = lines[0];
    if (/^###\s+/.test(first)) out.push(`<h3>${inlineHtml(lines.join(' ').replace(/^###\s+/, ''))}</h3>`);
    else if (/^##\s+/.test(first)) out.push(`<h2>${inlineHtml(lines.join(' ').replace(/^##\s+/, ''))}</h2>`);
    else if (lines.every((l) => QUOTE_LINE.test(l))) {
      const parts = lines.map((l) => l.replace(QUOTE_LINE, '').trim()).filter(Boolean).map((l) => {
        if (CITE_LINE.test(l)) return `<cite>${inlineHtml(l.replace(CITE_LINE, ''))}</cite>`;
        if (l.startsWith(PALI_MARK)) return `<p class="pali">${inlineHtml(l.slice(PALI_MARK.length).trim())}</p>`;
        return `<p>${inlineHtml(l)}</p>`;
      });
      out.push(`<blockquote>${parts.join('')}</blockquote>`);
    } else if (lines.every((l) => UL_LINE.test(l))) {
      out.push(`<ul>\n${lines.map((l) => `<li>${inlineHtml(l.replace(UL_LINE, ''))}</li>`).join('\n')}\n</ul>`);
    } else if (lines.every((l) => OL_LINE.test(l))) {
      out.push(`<ol>\n${lines.map((l) => `<li>${inlineHtml(l.replace(OL_LINE, ''))}</li>`).join('\n')}\n</ol>`);
    } else out.push(`<p>${inlineHtml(lines.join(' '))}</p>`);
  }
  return out.join('\n');
}
