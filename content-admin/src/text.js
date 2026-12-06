/**
 * Plain text <-> the small HTML subsets stored in content/teachers.js (`bio`, `teaching`) and
 * content/articles.js (`body`: articleHtmlToText here, articleTextToHtml in public/rules.js).
 *
 * The public page js/teacher.js inserts `bio` and `teaching` as HTML, so the admin never accepts
 * HTML from a client (DESIGN.md §9). It stores only <p> paragraphs that it built itself from
 * escaped text (textToParagraphs). paragraphsToText turns stored HTML back into editable text.
 *
 * escapeHtml, textToParagraphs and articleTextToHtml live in public/rules.js, which the editor UI
 * loads too, so the UI checks a changed bio or article body for secrets in the very HTML the
 * Worker stores (paragraphsSecretProblem, articleSecretProblem, DESIGN.md §7); they are
 * re-exported here. Pure functions; they run the same in the Worker and
 * in Node.
 * Invisible characters are always written as \u{…} escapes, never raw, in this file.
 */

import { articleTextToHtml, cleanText, escapeHtml, textToParagraphs } from '../public/rules.js';

export { articleTextToHtml, escapeHtml, textToParagraphs } from '../public/rules.js';

// Attribute values may contain ">" inside quotes, so a tag body is a run of non-">" characters or
// quoted strings. Comments count as markup too. Groups: 1 the "/" of an end tag, 2 the tag name,
// 3 the rest of the tag (its attributes).
const TAG_BODY = String.raw`(?:[^>"']|"[^"]*"|'[^']*')*`;
const ANY_TAG = new RegExp(String.raw`<!--[\s\S]*?(?:-->|$)|<(\/?)([A-Za-z][A-Za-z0-9-]*)\b(${TAG_BODY})>`, 'g');
// After a tag name, HTML skips whitespace and "/"; anything else starts an attribute.
const ATTRIBUTE = /[^\t\n\f\r /]/;
// A browser ends a tag name only at HTML's whitespace (space, tab, line feed, form feed, carriage
// return), "/" or ">". Any other character after the letters and digits of a name ("-", ".",
// U+00A0, U+3000…) runs on as part of it: "</p.>" and "</strong->" close nothing and "<h2\u{A0}>" is
// no heading, so such a tag is markup (no tag the text forms hold has another character after its
// name). Inside a tag, likewise, only that whitespace counts as space. A bio's tags are checked
// one by one where they start (otherAttributes); the article reader, whose block patterns take any
// \s as a space, looks for such a name anywhere in the HTML, so one inside an end tag's attribute
// (</strong title="<b.">) gets a needless note there.
const NAME_RUNS_ON = /<\/?[A-Za-z][A-Za-z0-9]*[^A-Za-z0-9\t\n\f\r />]/;
// A combining mark (Unicode's \p{M}), for hasMarkRun.
const MARK = /\p{M}/u;
// hasMarkRun's view of each character, filled in as they are met, so each is looked up once: one
// byte a character (1.1 MB). The low two bits are its kind: 1 a combining mark, 2 one cleanText
// removes, 3 any other (0 not looked up yet). Once a run has needed it, DECOMPOSED is set and the
// bits from the fourth on hold the marks it decomposes to (NFD): all of a mark (U+0344 is two
// marks, U+0CCB three), the last ones of a letter (ī one, ᾂ three).
const CHAR_INFO = new Uint8Array(0x110000);
const IS_MARK = 1;
const DROPPED = 2;
const OTHER = 3;
const DECOMPOSED = 4;

/** hasMarkRun's kind of the character c (a code point): IS_MARK, DROPPED or OTHER. */
function charKind(c) {
  let info = CHAR_INFO[c];
  if (info === 0) {
    // cleanText removes the controls (but tab, line feed, VT, FF, CR and NEL, which it turns into a
    // space or a line break), U+FEFF, and the bidi embeddings, overrides and isolates
    // (U+202A-U+202E, U+2066-U+2069); test/text.test.mjs checks this list against cleanText for
    // every character below U+10000.
    const dropped = c <= 0x8 || (c >= 0xe && c <= 0x1f) || (c >= 0x7f && c <= 0x9f && c !== 0x85) ||
      c === 0xfeff || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069);
    info = dropped ? DROPPED : MARK.test(String.fromCodePoint(c)) ? IS_MARK : OTHER;
    CHAR_INFO[c] = info;
  }
  return info & 3;
}

/** The marks the character c decomposes to (CHAR_INFO), once charKind has looked it up. */
function decomposedMarks(c) {
  let info = CHAR_INFO[c];
  if ((info & DECOMPOSED) === 0) {
    const parts = [...String.fromCodePoint(c).normalize('NFD')];
    let marks = 0;
    while (marks < parts.length && MARK.test(parts[parts.length - 1 - marks])) marks++;
    info |= DECOMPOSED | (marks << 3);
    CHAR_INFO[c] = info;
  }
  return info >> 3;
}

/**
 * Whether the text has more than 32 combining marks (\p{M}) in a row as cleanText leaves it,
 * decomposed: what cleanText removes (charKind) is left out, and each character counts as the
 * marks it decomposes to, so a letter like ī starts a run with its own mark (a Thai or Pali letter
 * has at most 3 marks). Chrome puts at most 32 marks in order as it draws them (HarfBuzz decomposes
 * a letter with marks, then orders each run of up to 32), so a longer run out of order can show
 * otherwise than the NFC an edit stores, and NFC takes time that grows with the square of such a
 * run. This counts at least as many as HarfBuzz does: its runs, like NFC's, also end at a mark of
 * combining class 0 (Thai U+0E31, U+0E34-U+0E37, U+0E47 and U+0E4C-U+0E4E, U+034F), so a longer
 * run that such a mark splits gets a needless note, the safe side. Linear, a few nanoseconds a
 * character: marks count one each, and a run of 10 is counted again decomposed from the letter
 * before it (a mark decomposes to at most 3 marks and a letter ends in at most 3, so a run of 9 is
 * at most 30; test/text.test.mjs checks both for every character).
 */
export function hasMarkRun(text) {
  let run = 0; // marks in the current run, each counted as one until there are 10
  let from = 0; // where the letter before the run starts (or the text)
  let decomposed = false; // whether run counts what each character decomposes to
  for (let i = 0; i < text.length; i++) {
    const at = i;
    let c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        c = (c - 0xd800) * 0x400 + (low - 0xdc00) + 0x10000; // a pair of surrogates: one character
        i++;
      }
    }
    const kind = charKind(c);
    if (kind === DROPPED) continue;
    if (kind === OTHER) {
      run = 0;
      from = at;
      decomposed = false;
    } else if (decomposed) {
      run += decomposedMarks(c);
    } else if (++run === 10) {
      run = 0;
      for (let j = from; j <= i; j++) {
        const d = text.codePointAt(j);
        if (d > 0xffff) j++;
        const k = charKind(d);
        if (k === IS_MARK) run += decomposedMarks(d);
        else if (k === OTHER) run = decomposedMarks(d);
      }
      decomposed = true;
    }
    if (run > 32) return true;
  }
  return false;
}

/**
 * Whether a browser reads an end tag as ANY_TAG does, from its attributes (group 3): its name ends
 * where the reader's does (see NAME_RUNS_ON), and the tag at the same ">". This follows HTML's
 * tokenizer from the end of the name (WHATWG HTML 13.2.5.8 and 13.2.5.32-40) only as far as it
 * decides where a tag ends: a ">" ends it except inside a quoted value, and a quote opens a value
 * only after a name and "=". So </strong ">"> ends at the first ">" (the quote is part of a name,
 * and the browser shows '">'), the value in </p "="> runs on past the ">", and </p "">,
 * </p x="1"y="2"> or </p x=1 y='>'> end where the reader's do (it reads any quoted string in a tag
 * as one). Character references and letter case change neither. Linear in the length.
 */
function endTagReadAlike(attributes) {
  // 'tag' the tag name; 'before' before an attribute name (also after a "/" or a quoted value);
  // 'name' an attribute name or the space after it; 'value' before a value; 'bare' an unquoted
  // value; '"' or "'" a quoted value.
  let state = 'tag';
  for (const c of attributes) {
    if (state === '"' || state === "'") {
      if (c === state) state = 'before';
      continue;
    }
    if (c === '>') return false; // the browser ends the tag here, before the reader does
    const space = c === ' ' || c === '\t' || c === '\n' || c === '\f' || c === '\r';
    if (state === 'tag') {
      if (!space && c !== '/') return false; // the name runs on
      state = 'before';
    } else if (state === 'before') {
      if (!space && c !== '/') state = 'name'; // "=" and quotes too start a name here
    } else if (state === 'name') {
      if (c === '/') state = 'before';
      else if (c === '=') state = 'value';
    } else if (state === 'value') {
      if (c === '"' || c === "'") state = c;
      else if (!space) state = 'bare';
    } else if (space) {
      state = 'before'; // the end of an unquoted value
    }
  }
  return state !== '"' && state !== "'"; // else the value runs on past the reader's ">"
}

/**
 * Whether a tag is more than a plain tag of its name, from its "/" and attributes (groups 1 and 3
 * of ANY_TAG): a start tag with an attribute (a name that runs on counts as one), or an end tag a
 * browser reads otherwise (endTagReadAlike). An end tag's attributes do nothing.
 */
function otherAttributes(slash, attributes) {
  return slash === '' ? ATTRIBUTE.test(attributes) : !endTagReadAlike(attributes);
}

const PARAGRAPH_BREAK = new RegExp(String.raw`<\/p\s*>\s*<p\b${TAG_BODY}>`, 'gi');
const LINE_BREAK = new RegExp(String.raw`<br\b${TAG_BODY}>`, 'gi');
// Block-level tags end a line, so words on both sides never run together in the text view.
const BLOCK_TAG = new RegExp(
  String.raw`<\/?(?:p|div|li|ul|ol|h[1-6]|blockquote|section|article|header|footer|table|tr|td|th|dl|dt|dd|figure|figcaption|hr)\b${TAG_BODY}>`,
  'gi',
);

const REPLACEMENT = '\u{FFFD}';
// The names decodeEntities knows: the five escapes, and the punctuation HTML written by hand uses
// most, each as the character a browser shows for it.
const NAMED_ENTITIES = Object.freeze({
  amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u{A0}',
  apos: "'", hellip: '\u{2026}', mdash: '\u{2014}', ndash: '\u{2013}', lsquo: '\u{2018}', rsquo: '\u{2019}',
  ldquo: '\u{201C}', rdquo: '\u{201D}', laquo: '\u{AB}', raquo: '\u{BB}', middot: '\u{B7}', bull: '\u{2022}',
  deg: '\u{B0}', times: '\u{D7}', copy: '\u{A9}', reg: '\u{AE}', trade: '\u{2122}',
});
// A character reference ended by ";" (a name, or a decimal or hex number), or else a "&" a browser
// may still read as the start of one: before a letter or "#".
const REFERENCE = /&(?:([A-Za-z][A-Za-z0-9]{0,31})|#([0-9]{1,8})|#[xX]([0-9a-fA-F]{1,7}));|&(?=[A-Za-z#])/g;
// A "<" a browser reads as the start of a tag or a comment, so never shows: before a letter, "!",
// "?" or "/". Text the admin stores never has one (escapeHtml writes "&lt;").
const RAW_TAG = /<(?=[A-Za-z!?/])/g;
const RAW_TAG_TEST = /<[A-Za-z!?/]/;
// U+FEFF, raw or as a reference a browser decodes to it. Every edit drops it (cleanText), yet a
// browser shows it: it is no space HTML collapses, so it keeps a space on either side, makes a line
// of its own between blocks and stops a line break there. So it is markup wherever it is.
const FEFF = /\u{FEFF}|&#0*65279(?![0-9])|&#[xX]0*[fF][eE][fF][fF](?![0-9a-fA-F])/u;

// HTML maps numeric references 0x80-0x9F to Windows-1252 characters (for example &#150; is an
// en dash), so decode them the way a browser shows them. 0 means "no mapping": the code point
// stays, a control character, as it does in a browser.
const WINDOWS_1252 = [
  0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017d, 0,
  0, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0, 0x017e, 0x0178,
];

function decodeCodePoint(cp) {
  if (cp >= 0x80 && cp <= 0x9f) cp = WINDOWS_1252[cp - 0x80] || cp;
  if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return REPLACEMENT;
  return String.fromCodePoint(cp);
}

/**
 * One pass, so "&amp;lt;" becomes the text "&lt;" and never "<". A reference it does not decode (a
 * name it does not know, no ";", a number of too many digits) stays as written, and onRaw, when
 * given, gets it and returns what to put in its place: a browser may show it as something else.
 */
function decodeEntities(s, onRaw) {
  return s.replace(REFERENCE, (m, name, dec, hex) => {
    if (dec !== undefined) return decodeCodePoint(parseInt(dec, 10));
    if (hex !== undefined) return decodeCodePoint(parseInt(hex, 16));
    if (name !== undefined && Object.hasOwn(NAMED_ENTITIES, name)) return NAMED_ENTITIES[name];
    return onRaw ? onRaw(m) : m;
  });
}

/**
 * Stored HTML -> { text, hasMarkup }.
 * - "</p>" followed by "<p…>" becomes a blank line; <br> and block-level tags end a line; every
 *   other tag (and comment) is removed. Tags are removed before entities are decoded, so escaped
 *   text such as "&lt;b&gt;" stays text.
 * - &amp; &lt; &gt; &quot; &nbsp;, the names in NAMED_ENTITIES (&mdash; &hellip; …) and numeric
 *   entities (&#39; &#x27; …) are decoded.
 * - Every line is trimmed, runs of blank lines become one, and the whole is trimmed.
 * - hasMarkup is true when the HTML has any tag other than a plain <p> or </p>: another tag such
 *   as <em>, a comment, a <p> with an attribute (class, style…), or a tag a browser reads
 *   otherwise than the reader does (a name that runs on, or an end tag a browser ends at another
 *   ">": otherAttributes). An edit of the field stores plain paragraphs, which drops all of these,
 *   so the editor UI then shows a note. So it is for text a browser may show otherwise than the
 *   text form does: a reference left as written (decodeEntities), a "<" that starts a tag or
 *   comment (RAW_TAG), which the edit would escape, or a run of more than 32 combining marks
 *   (hasMarkRun); and for plain paragraphs whose text would build others (paragraphsRenderKey): text
 *   outside a <p> next to one, a blank line inside one (raw, as &#10;&#10; or as U+2029), a <p>
 *   that closes the one before, or a character the edit drops (a control or bidi character
 *   written as a reference); and U+FEFF anywhere (FEFF), which the text keeps inside a line.
 */
export function paragraphsToText(html) {
  if (typeof html !== 'string') return { text: '', hasMarkup: false };
  let hasMarkup = FEFF.test(html);
  for (const m of html.matchAll(ANY_TAG)) {
    const [, slash, name, attributes] = m;
    if (name === undefined || name.toLowerCase() !== 'p' || otherAttributes(slash, attributes)) {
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
  if (RAW_TAG_TEST.test(stripped)) hasMarkup = true;
  const raw = (m) => {
    hasMarkup = true;
    return m;
  };
  const text = decodeEntities(stripped, raw)
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  // Found before the comparison, whose cleanText would put such a run in order (NFC) in time that
  // grows with the square of it (renderInline marks a run the HTML has where this text has none).
  if (!hasMarkup && hasMarkRun(text)) hasMarkup = true;
  if (!hasMarkup) {
    // HTML the admin built is its text rebuilt, so the two keys are compared only for other HTML.
    const rebuilt = textToParagraphs(cleanText(text));
    if (html !== rebuilt && paragraphsRenderKey(html) !== paragraphsRenderKey(rebuilt, true)) hasMarkup = true;
  }
  return { text, hasMarkup };
}

/**
 * HTML whose only tags are <p> and </p>, as a browser lays it out, for comparing two bios: every
 * such tag ends a block (a <p> closes an open one, a stray </p> makes an empty one), and a block
 * of nothing but whitespace is left out (\s: an empty one shows nothing, but U+00A0 or U+3000
 * alone shows a blank line, which an edit drops with no note; DESIGN.md §9). Each block is its
 * text as renderInline gives it, and whether it is in a <p> (text outside one has no margin below
 * it; the last block's margin merges into the next section's, so for it that does not count).
 * Linear: one pass over the tags. checked: as for renderInline.
 */
function paragraphsRenderKey(html, checked = false) {
  const blocks = [];
  let inP = false;
  let last = 0;
  const block = (piece) => {
    const text = renderInline(piece, checked);
    if (text) blocks.push([inP, text]);
  };
  for (const m of html.matchAll(ANY_TAG)) {
    block(html.slice(last, m.index));
    last = m.index + m[0].length;
    inP = !m[1];
  }
  block(html.slice(last));
  if (blocks.length) blocks[blocks.length - 1][0] = true;
  return JSON.stringify(blocks);
}

// ---------------------------------------------------------------- article bodies

/*
 * content/articles.js `body` is HTML that js/article.js inserts as it is. The editor edits it as
 * plain text with a few marks (the list is in public/rules.js, with articleTextToHtml, which builds
 * the HTML from escaped text). articleHtmlToText reads stored HTML back into that text form:
 * <h2>/<h3> become "## " / "### ", list items "- " or "1. " (an <ol start="N"> counts on from N),
 * a quote's lines "> ", "> บาลี: " (<p class="pali">) and "> — " (<cite>), <strong> "**", and
 * blocks are separated by blank lines.
 */

const ARTICLE_BLOCK = new RegExp(String.raw`<(p|h2|h3|ul|ol|blockquote)(\s${TAG_BODY})?>([\s\S]*?)<\/\1\s*>`, 'gi');
const ARTICLE_ITEM = new RegExp(String.raw`<li(\s${TAG_BODY})?>([\s\S]*?)<\/li\s*>`, 'gi');
const QUOTE_PART = new RegExp(String.raw`<(p|cite)(\s${TAG_BODY})?>([\s\S]*?)<\/\1\s*>`, 'gi');
// Spaces as HTML counts them (as in NAME_RUNS_ON): inside a tag, U+00A0 and U+3000 are part of a
// name or value. The site's pages are in standards mode, where a class matches only as written, so
// the value is "pali" in lower case; an attribute name may be in any case.
const PALI_CLASS = /^[\t\n\f\r ]+[cC][lL][aA][sS][sS][\t\n\f\r ]*=[\t\n\f\r ]*(?:"pali"|'pali'|pali)[\t\n\f\r ]*$/;
// The one attribute the text form holds: the first number of an ordered list (as "1." takes it, 0–999).
const OL_START = /^[\t\n\f\r ]+start[\t\n\f\r ]*=[\t\n\f\r ]*(?:"(\d{1,3})"|'(\d{1,3})'|(\d{1,3}))[\t\n\f\r ]*$/i;
const PALI_MARK = 'บาลี:';

/**
 * Calls onMatch for each match of the global `re` in `s`, and returns what is left between and
 * around the matches, found in the same pass.
 */
function eachMatch(s, re, onMatch) {
  let rest = '';
  let at = 0;
  for (const m of s.matchAll(re)) {
    rest += s.slice(at, m.index);
    at = m.index + m[0].length;
    onMatch(m);
  }
  return rest + s.slice(at);
}

/**
 * Inline HTML -> text: <strong> becomes **…**, every other tag is dropped and counts as markup (a
 * <br> becomes a space: the text form has no line break inside a paragraph), and so do a
 * reference left as written and a "<" that starts a tag or comment, as in paragraphsToText. A run
 * of whitespace (\s) becomes one space, U+FEFF too (articleHtmlToText finds it first: FEFF).
 */
function inlineToText(html, flags) {
  const out = html.replace(ANY_TAG, (m, slash, name, attributes) => {
    if (name && name.toLowerCase() === 'strong' && !otherAttributes(slash, attributes)) return '**';
    flags.hasMarkup = true;
    return name && name.toLowerCase() === 'br' ? ' ' : '';
  });
  if (RAW_TAG_TEST.test(out)) flags.hasMarkup = true;
  const raw = (m) => {
    flags.hasMarkup = true;
    return m;
  };
  return decodeEntities(out, raw).replace(/\s+/g, ' ').trim();
}

// Stand-ins in renderInline: for <strong> and </strong>, so bold text never equals typed asterisks;
// for a raw "&" or "<", so HTML written by hand that a browser may show otherwise never equals the
// escaped HTML the admin rebuilds from its text.
const STRONG_OPEN = '\u{F8F0}';
const STRONG_CLOSE = '\u{F8F1}';
const RAW_AMP = '\u{F8F3}';
const RAW_LT = '\u{F8F4}';
// Stand-in in renderInline before a piece with a run of combining marks (hasMarkRun).
const MARK_RUN = '\u{F8F5}';

/**
 * Inline HTML as it shows: tags kept apart from text, entities decoded, whitespace runs as one
 * space, and the text normalized (NFC) as a save normalizes it. A browser draws the letters of a
 * Thai tone mark typed before the lower vowel, or of a Pali vowel stored decomposed, as it draws
 * their NFC, so these get no note (which would say formatting is lost). Not all is alike: Chrome
 * finds Thai line breaks with a dictionary of NFC words, so a long paragraph typed tone mark first
 * can break its lines elsewhere once an edit has normalized it; an article's reading time
 * (Site.readMinutes rounds its count of characters to 650 a minute) can change by a minute, for a
 * single character NFC composes at a rounding edge (a Pali vowel stored decomposed is one
 * character longer); a few compatibility characters NFC replaces (U+2329) look a little
 * different; and a mark NFC moves past a mark of another script can sit elsewhere, as Chrome
 * draws the marks of each script apart (DESIGN.md §9). A piece with a run of
 * more than 32 combining marks (hasMarkRun) is not normalized, which would take time that grows
 * with the square of the run, but marked (MARK_RUN): the callers find such a run in the text read
 * back first, so only HTML written by hand gets here with one, where the text read back has none
 * (as after an end tag whose attribute a line-break pattern took for a tag, the run written raw or
 * as references), and it then never equals the admin's HTML. checked: the HTML is the admin's,
 * rebuilt from text read back in which hasMarkRun found no run (its tags and escapes add none), so
 * its pieces are not looked at again. A reference decodeEntities leaves as written,
 * and a "<" that starts a tag or comment (RAW_TAG), are marked too: the admin escapes both, so its
 * own HTML never has them.
 */
function renderInline(html, checked) {
  const marked = html
    .replace(ANY_TAG, (m, slash, name) => {
      const tag = (name || '!').toLowerCase();
      if (tag === 'strong') return slash ? STRONG_CLOSE : STRONG_OPEN;
      return `\u{F8F2}${slash || ''}${tag}\u{F8F2}`;
    })
    .replace(RAW_TAG, RAW_LT);
  const shown = decodeEntities(marked, (m) => RAW_AMP + m.slice(1)).replace(/\s+/g, ' ').trim();
  return !checked && hasMarkRun(shown) ? MARK_RUN + shown : shown.normalize('NFC');
}

/**
 * Article HTML as it shows on the site, block by block, for comparing two bodies: each block's
 * kind (an <ol> with its first number, a quote line as p, pali or cite) and its text as
 * renderInline gives it. A <p> of nothing but whitespace is left out (\s: an empty one shows
 * nothing, but U+00A0 or U+3000 alone shows a blank line, which an edit drops with no note;
 * DESIGN.md §9). checked: as for renderInline.
 */
function articleRenderKey(html, checked = false) {
  const blocks = [];
  let last = 0;
  const between = (piece) => {
    if (piece.trim()) blocks.push(['other', renderInline(piece, checked)]);
  };
  for (const m of html.matchAll(ARTICLE_BLOCK)) {
    between(html.slice(last, m.index));
    last = m.index + m[0].length;
    const tag = m[1].toLowerCase();
    const inner = m[3];
    if (tag === 'ul' || tag === 'ol') {
      const olStart = tag === 'ol' ? OL_START.exec(m[2] || '') : null;
      const start = olStart ? Number(olStart[1] || olStart[2] || olStart[3]) : 1;
      blocks.push([tag, start, [...inner.matchAll(ARTICLE_ITEM)].map((li) => renderInline(li[2], checked))]);
    } else if (tag === 'blockquote') {
      const parts = [...inner.matchAll(QUOTE_PART)].map((part) => {
        const kind = part[1].toLowerCase() === 'cite' ? 'cite' : part[2] && PALI_CLASS.test(part[2]) ? 'pali' : 'p';
        return [kind, renderInline(part[3], checked)];
      });
      blocks.push(['quote', parts]);
    } else {
      const text = renderInline(inner, checked);
      if (text || tag !== 'p') blocks.push([tag, text]);
    }
  }
  between(html.slice(last));
  return JSON.stringify(blocks);
}

/**
 * Stored article HTML -> { text, hasMarkup }. hasMarkup: the text form cannot hold something in it,
 * so an edit of the body (which rebuilds the HTML from the text) would change how the site shows
 * it. That is a tag, attribute or text outside the subset articleTextToHtml writes, a reference or
 * "<" a browser may show otherwise than as written (as in paragraphsToText), or HTML whose text
 * would build different HTML: a <p> that starts with a mark ("<p>1. …</p>" becomes a list item), a
 * quote <p> that starts with a source mark, an empty list item or heading, <strong> around spaces,
 * and the like (articleRenderKey compares the two); a tag whose name runs on (NAME_RUNS_ON) or a
 * </strong> a browser ends at another ">" (otherAttributes); a run of more than 32 combining marks
 * (hasMarkRun); and U+FEFF anywhere (FEFF).
 * Linear in the length of HTML whose tags are closed, as the admin writes them. An opener with no
 * plain end tag after it (HTML allows <p> and <li> without one, and the block patterns end a block
 * only at an end tag with nothing but whitespace before its ">", so not at </p x="1"> or </p/>),
 * or a tag with no closing ">", is scanned to the end, once for each, so HTML written by hand with
 * many of them takes time that grows with the square of its length.
 */
export function articleHtmlToText(html) {
  if (typeof html !== 'string') return { text: '', hasMarkup: false };
  const flags = { hasMarkup: NAME_RUNS_ON.test(html) || FEFF.test(html) };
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
    const olStart = tag === 'ol' ? OL_START.exec(attrs) : null;
    const start = olStart ? Number(olStart[1] || olStart[2] || olStart[3]) : 1;
    if (attrs.trim() && !olStart) flags.hasMarkup = true;
    if (tag === 'p') blocks.push(inlineToText(inner, flags));
    else if (tag === 'h2') blocks.push('## ' + inlineToText(inner, flags));
    else if (tag === 'h3') blocks.push('### ' + inlineToText(inner, flags));
    else if (tag === 'ul' || tag === 'ol') {
      const items = [];
      // What is left between the items comes from the same pass (item by item it was quadratic).
      const rest = eachMatch(inner, ARTICLE_ITEM, (li) => {
        if (li[1] && li[1].trim()) flags.hasMarkup = true;
        items.push(inlineToText(li[2], flags));
      });
      if (rest.trim()) flags.hasMarkup = true;
      blocks.push(items.map((t, i) => (tag === 'ul' ? '- ' : `${start + i}. `) + t).join('\n'));
    } else {
      const lines = [];
      const rest = eachMatch(inner, QUOTE_PART, (part) => {
        const text = inlineToText(part[3], flags);
        const pali = part[1].toLowerCase() === 'p' && part[2] && PALI_CLASS.test(part[2]);
        if (part[2] && part[2].trim() && !pali) flags.hasMarkup = true;
        if (part[1].toLowerCase() === 'cite') lines.push('> — ' + text);
        else if (pali) lines.push(`> ${PALI_MARK} ` + text);
        else lines.push('> ' + text);
      });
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
  if (!flags.hasMarkup && hasMarkRun(text)) flags.hasMarkup = true; // before the comparison, as for a bio
  if (!flags.hasMarkup) {
    // HTML the admin built is its text rebuilt but for its runs of spaces: it stores spaces inside a
    // line as typed, and the text read back has each run (U+00A0 and U+3000 too) as one space. Such
    // HTML has the same render key, which takes a run as one space too (where a run inside a tag
    // reads otherwise in HTML, it is markup already: NAME_RUNS_ON, PALI_CLASS, OL_START), so the keys
    // are compared only for other HTML. (So a run that shows otherwise than one space, as a single
    // U+3000 does, changes with no note once an edit stores the text: DESIGN.md §9.)
    const rebuilt = articleTextToHtml(cleanText(text));
    const differs = html !== rebuilt && html.replace(/\s+/g, ' ') !== rebuilt.replace(/\s+/g, ' ');
    if (differs && articleRenderKey(html) !== articleRenderKey(rebuilt, true)) flags.hasMarkup = true;
  }
  return { text, hasMarkup: flags.hasMarkup };
}
