// The content kinds added on 5 Dec 2026 after teachers and academic (journals, media, activities,
// articles, teachings): their validators, the article body text form, the shared link rules, and
// the API end to end through createApp with the fakes.
//
// Like content-files.test.mjs, the round trips run on test/fixtures/ (frozen copies of the files as
// converted on 5 Dec 2026), never on the live content, so an editor's change cannot block a deploy.
// The checks of the site's own pages (the links they hold, content/site.js topics) read the real
// files: those change only with the site's code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { WRITE_BODY_LIMIT, createApp } from '../src/app.js';
import { KINDS, KEY_ORDER, entryHash, parseContentFile, serializeContentFile } from '../src/codec.js';
import { articleHtmlToText, articleTextToHtml } from '../src/text.js';
import {
  validateAcademic, validateActivity, validateArticle, validateClubJournal, validateHomeBanner, validateJournal, validateMedia,
  validateTeacher, validateTeaching, validateTextSlot,
} from '../src/validate.js';
import {
  ARTICLE_TOPICS, CLUB_JOURNAL_MONTHS, LINKED_ENTRIES, RULE_MESSAGES, SITE_PAGES, URL_MAX, articleBodyCheck, articleBodyKey, articleCanonicalText,
  articleLongestPart, articleSecretProblem, articleTextLength, cleanText, linkedFrom, reservedIdProblem,
  sitePathProblem, youtubeIdOf,
  TEXT_FORMATS,
} from '../public/rules.js';
import { saveProblems } from '../tools/content-format.mjs';
import { createDevAccess } from '../dev/dev-access.mjs';
import { createFakeAudit } from '../dev/fake-audit.mjs';
import { createFakeGitHub } from '../dev/fake-github.mjs';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const fixture = (kind) => readFileSync(fileURLToPath(new URL(`./fixtures/${kind}.js`, import.meta.url)), 'utf8');
const NEW_KINDS = ['journals', 'media', 'activities', 'articles', 'teachings'];
const create = (id) => ({ isCreate: true, id });
// The CPU time (ms) this process spends in fn, and its result: not the time on the clock, which
// other work on the machine stretches (as other test files running at the same time do).
const cpuTime = (fn) => {
  const started = process.cpuUsage();
  const result = fn();
  const used = process.cpuUsage(started);
  return { result, ms: (used.user + used.system) / 1000 };
};

// ---------------------------------------------------------------- the converted content

test('every entry as converted on 5 Dec 2026 saves unchanged through the admin', () => {
  for (const kind of NEW_KINDS) {
    const { global } = KINDS[kind];
    const { items } = parseContentFile(fixture(kind), global);
    assert.ok(items.length > 0, `${kind} has entries`);
    assert.deepEqual(saveProblems(global, items), [], kind);
  }
});

test('content/site.js topics are the article topics the admin offers', () => {
  // Run the file as the browser does, so any way of writing the list is read correctly.
  const context = { window: {} };
  vm.runInNewContext(readFileSync(REPO_ROOT + 'content/site.js', 'utf8'), context, { filename: 'content/site.js' });
  assert.ok(context.window.SITE && context.window.SITE.topics, 'site.js sets SITE.topics');
  assert.deepEqual(Array.from(context.window.SITE.topics), [...ARTICLE_TOPICS]);
});

test('every page in SITE_PAGES exists', () => {
  for (const page of SITE_PAGES) assert.ok(existsSync(REPO_ROOT + page), page);
});

test('LINKED_ENTRIES lists exactly the entries the site\'s own pages link to', () => {
  // The links a page of the site can hold to one entry of a content file.
  const LINK = /\b(article|teacher)\.html\?id=([a-z0-9-]+)|\b(academic|journals)\.html#([a-z0-9-]+)/g;
  const KIND_OF = { article: 'articles', teacher: 'teachers', academic: 'academic', journals: 'journals' };
  const found = new Set();
  for (const file of readdirSync(REPO_ROOT).filter((f) => f.endsWith('.html'))) {
    for (const m of readFileSync(REPO_ROOT + file, 'utf8').matchAll(LINK)) {
      const kind = KIND_OF[m[1] || m[3]];
      const id = m[2] || m[4];
      found.add(`${kind}/${id}`);
      assert.ok(linkedFrom(kind, id), `${file} links to ${kind}/${id}: add it to LINKED_ENTRIES in public/rules.js`);
    }
  }
  for (const [kind, entries] of Object.entries(LINKED_ENTRIES)) {
    for (const id of Object.keys(entries)) assert.ok(found.has(`${kind}/${id}`), `no page links to ${kind}/${id} any more`);
  }
  assert.equal(linkedFrom('articles', 'toString'), null, 'only listed entries');
  assert.equal(linkedFrom('nothing', 'buddho-meditation'), null);
});

test('a new academic article or journal cannot take a fixed id of its page', () => {
  // The ids written out in the page, in its script and in js/main.js (on every page). The ids a
  // script builds from a number or an entry ("paper-<n>-title", "cj-year-<n>") are in test/rules.test.mjs.
  const FIXED_ID = /\sid="([^"'<>\s]+)"/g;
  const PAGES = { academic: ['academic.html', 'js/academic.js'], journals: ['journals.html', 'js/journals.js'] };
  for (const [kind, files] of Object.entries(PAGES)) {
    const found = new Set();
    for (const file of [...files, 'js/main.js']) {
      for (const [, id] of readFileSync(REPO_ROOT + file, 'utf8').matchAll(FIXED_ID)) {
        found.add(id);
        const fix = `${file} uses id="${id}": add it to PAGE_IDS in public/rules.js`;
        assert.equal(reservedIdProblem(id, kind), RULE_MESSAGES.idReserved, fix);
      }
    }
    const list = kind === 'academic' ? 'academic-list' : 'journal-list';
    for (const id of ['main', 'site-toast', list]) assert.ok(found.has(id), `${kind}: ${id} found`);
  }
});

// ---------------------------------------------------------------- shared rules

test('youtubeIdOf takes the video id from YouTube links only', () => {
  const id = 'Ab3_d-F7h9K';
  for (const link of [id, `https://www.youtube.com/watch?v=${id}`, `https://youtu.be/${id}?si=x`,
    `https://m.youtube.com/watch?v=${id}&t=30`, `https://www.youtube.com/shorts/${id}`, `https://www.youtube.com/embed/${id}`,
    `https://www.youtube.com/live/${id}`]) {
    assert.equal(youtubeIdOf(link), id, link);
  }
  for (const bad of ['', 'abc', `http://www.youtube.com/watch?v=${id}`, `https://example.com/watch?v=${id}`,
    'https://www.youtube.com/watch?v=short', `https://youtube.com.evil.example/watch?v=${id}`]) {
    assert.equal(youtubeIdOf(bad), null, bad);
  }
});

test('sitePathProblem allows a page of this site with an anchor or query, nothing else', () => {
  for (const ok of ['academic.html', 'academic.html#jmcr-9-3-836', 'teacher.html?id=luangpu-mun']) assert.equal(sitePathProblem(ok), null, ok);
  for (const bad of ['javascript:alert(1)', '/academic.html', '//evil.example/a.html', 'a.html#x y', 'data:text/html,x', 'academic.htm']) {
    assert.ok(sitePathProblem(bad), bad);
  }
  // A well-formed name of a page the site does not have: a typo the editor can fix.
  assert.equal(sitePathProblem('acadmic.html#jmcr-9-3-836'), RULE_MESSAGES.sitePage);
  assert.equal(sitePathProblem('old-page.html', { anyPage: true }), null, 'a link kept as stored');
  assert.equal(sitePathProblem('javascript:x', { anyPage: true }), RULE_MESSAGES.sitePath, 'never any link');
});

// ---------------------------------------------------------------- article bodies

test('article text becomes escaped HTML with headings, lists, quotes and bold', () => {
  const text = [
    'ย่อหน้าแรก <script>alert(1)</script>\nบรรทัดต่อ',
    '## หัวข้อ **สำคัญ**',
    '### หัวข้อย่อย',
    '- หนึ่ง\n- สอง',
    '1. ก\n2. ข',
    '> บาลี: สพฺพปาปสฺส อกรณํ\n> การไม่ทำบาปทั้งปวง\n> — ธรรมบท คาถาที่ 183',
  ].join('\n\n');
  const html = articleTextToHtml(text);
  assert.equal(html, [
    '<p>ย่อหน้าแรก &lt;script&gt;alert(1)&lt;/script&gt; บรรทัดต่อ</p>',
    '<h2>หัวข้อ <strong>สำคัญ</strong></h2>',
    '<h3>หัวข้อย่อย</h3>',
    '<ul>\n<li>หนึ่ง</li>\n<li>สอง</li>\n</ul>',
    '<ol>\n<li>ก</li>\n<li>ข</li>\n</ol>',
    '<blockquote><p class="pali">สพฺพปาปสฺส อกรณํ</p><p>การไม่ทำบาปทั้งปวง</p><cite>ธรรมบท คาถาที่ 183</cite></blockquote>',
  ].join('\n'));
  const back = articleHtmlToText(html);
  assert.equal(back.hasMarkup, false);
  assert.equal(articleTextToHtml(back.text), html, 'the text form round-trips');
});

test('articleHtmlToText flags markup the text form cannot hold', () => {
  assert.equal(articleHtmlToText('<p>a <em>b</em></p>').hasMarkup, true);
  assert.equal(articleHtmlToText('<p class="x">a</p>').hasMarkup, true);
  assert.equal(articleHtmlToText('<div>a</div>').hasMarkup, true);
  assert.equal(articleHtmlToText('<p>a <strong>b</strong></p>').hasMarkup, false);
  assert.equal(articleHtmlToText('<p>a &amp; b &lt;c&gt;</p>').text, 'a & b <c>');
  // Stored HTML whose text, typed back, would build other HTML: a paragraph that starts like a
  // mark, a quote paragraph that starts like a source or pali line, a line break, a source with
  // attributes, bold that starts with a space, an empty list item or heading.
  for (const html of [
    '<p>1. ก</p>', '<p>## ก</p>', '<p>- ก</p>', '<p>&gt; ก</p>', '<blockquote><p>— ก</p></blockquote>',
    '<blockquote><p>บาลี: ก</p></blockquote>', '<p>a<br>b</p>', '<blockquote><cite class="x">a</cite></blockquote>',
    '<p><strong> x</strong></p>', '<ul><li></li></ul>', '<h2></h2>',
  ]) {
    assert.equal(articleHtmlToText(html).hasMarkup, true, html);
  }
  // Text or a tag between list items, or in a quote outside its <p> and <cite> (what is left after
  // the items or parts): the text form cannot hold it. A list drops it, a quote keeps its text as a
  // last line; either way an edit changes it, so the editor sees the note.
  assert.deepEqual(articleHtmlToText('<ul><li>ก</li>หมายเหตุ<li>ข</li></ul>'), { text: '- ก\n- ข', hasMarkup: true });
  assert.deepEqual(articleHtmlToText('<ol start="3"><li>ก</li><em>x</em><li>ข</li></ol>'), { text: '3. ก\n4. ข', hasMarkup: true });
  assert.deepEqual(articleHtmlToText('<blockquote><p>ก</p>ข้อความ</blockquote>'), { text: '> ก\n> ข้อความ', hasMarkup: true });
  // A tag a browser reads otherwise: a name that runs on past its letters and digits (it closes or
  // opens nothing), a pali class not written in lower case (classes match as written), a space
  // HTML does not count (U+00A0) inside a tag, an end tag a browser ends at another ">" than the
  // reader (it ends </strong ">"> at the first ">" and runs the value of </strong "="> on over what
  // follows; where a name may start, "=" starts one: after the tag name and a space or a "/", after
  // a quoted value, and after the space that ends an unquoted value; a line feed is a space; inside
  // an unquoted value, "=", "/" and a quote are part of it), a character an edit drops, and U+FEFF
  // wherever it is, raw or as a reference (it keeps the spaces on either side, makes a line between
  // blocks and stops a line break).
  for (const html of [
    '<p>ก <strong>ข</strong.></p>', '<p><strong>ข</strong-></p>', '<h2\u{A0}>ก</h2>', '<ul><li\u{A0}>ก</li></ul>',
    '<ol start=\u{A0}5><li>ก</li></ol>', '<ol \u{A0}start="5"><li>ก</li></ol>', '<blockquote><cite\u{A0}>ก</cite></blockquote>',
    '<blockquote><p class="PALI">ก</p></blockquote>', '<blockquote><p class=Pali>ก</p></blockquote>',
    '<blockquote><p class=pali\u{A0}>ก</p></blockquote>', '<blockquote><p \u{A0}class="pali">ก</p></blockquote>',
    '<p><strong>ข</strong ">"> ค</p>', "<p><strong>ข</strong '>'> ค</p>", '<p><strong>ข</strong "="> ค</p>',
    '<p><strong>ข</strong x=y">"> ค</p>', "<p><strong>ข</strong x=y'>'> ค</p>", '<p><strong>ข</strong "x="> ค</p>',
    '<p><strong>ข</strong /=">"> ค</p>', '<p><strong>ข</strong x="1"=">"> ค</p>', '<p><strong>ข</strong x=a=">"> ค</p>',
    '<p><strong>ข</strong x=1 =">"> ค</p>', '<p>ก&#129;ข</p>', '<p>ก&#x202E;ข</p>', '<p>ก\u{FEFF}ข</p>', '<p>ก&#xFEFF;ข</p>',
    '<p><strong>ข</strong ="="> ค</p>', '<p><strong>ข</strong "=\n"> ค</p>', '<p><strong>ข</strong/="="> ค</p>',
    '<p><strong>ข</strong x=a/y=">"> ค</p>', '<p><strong>ข</strong x=/">"> ค</p>', '<p><strong>ข</strong "/=="> ค</p>',
    '<p>ก \u{FEFF} ข</p>', '<p>ก</p>\u{FEFF}<p>ข</p>', '<p>\u{FEFF}</p><p>ก</p>', '<ul><li>ก</li>\u{FEFF}<li>ข</li></ul>',
    '<blockquote>\u{FEFF}<p>ก</p></blockquote>', '<p>ก&#65279;ข</p>', '<p>ก&#x0feff;ข</p>', '<p>ก&#XFEFF;ข</p>',
    '<p>ก &#0065279; ข</p>', '<p>ก &#x0feff; ข</p>',
    // More than 32 combining marks in a row: Chrome puts at most 32 in order as it draws them. Marks
    // written as references count, and so do those a letter decomposes to (ī is i and U+0304).
    `<p>ก${'\u{E48}\u{E38}'.repeat(16)}\u{E48}</p>`, `<ul><li>ก${'\u{E38}\u{E48}'.repeat(17)}</li></ul>`,
    `<h2>a${'\u{301}'.repeat(33)}</h2>`, `<blockquote><p>a${'\u{1D167}'.repeat(33)}</p></blockquote>`,
    `<p>a${'&#x301;'.repeat(33)}</p>`, `<p>\u{12B}${'\u{323}\u{301}'.repeat(16)}</p>`, `<ul><li>a${'\u{344}\u{323}'.repeat(11)}</li></ul>`,
  ]) {
    assert.equal(articleHtmlToText(html).hasMarkup, true, html);
  }
  // What the text builds the same: an empty paragraph shows nothing; start="1" is the default; an
  // attribute name in any case; a space, a form feed (HTML's whitespace) or "/" ends a tag name; an
  // end tag's attributes do nothing when a browser ends it at the same ">" (quoted values of either
  // kind, a pair with no space before it, a quote in a name; but see the block's own end tag
  // below); and text not in NFC (a Thai tone mark typed before the lower vowel, a Pali vowel stored
  // decomposed, up to 32 combining marks in a row) shows as the NFC an edit stores.
  for (const html of [
    '<p></p><p>ก</p>', '<ol start="1"><li>ก</li></ol>', '<ol start="999"><li>ก</li><li>ข</li></ol>', '<ol START="5"><li>ก</li></ol>',
    '<blockquote><p CLASS="pali">ก</p></blockquote>', '<p><strong>ข</strong ></p>', '<p><strong>ข</strong/></p>',
    '<p><strong>ข</strong x="1"></p>', '<p><strong>ข</strong x=">"></p>', '<p><strong>ข</strong x="1"/></p>', '<h2 \u{A0}>ก</h2>',
    "<p><strong>ข</strong x='1'></p>", "<p><strong>ข</strong x='>'></p>", '<p><strong>ข</strong ""> ค</p>',
    '<p><strong>ข</strong x="1"y="2"> ค</p>', '<p><strong>ข</strong x=1 y="2"> ค</p>', '<p><strong>ข</strong "x"=">"> ค</p>',
    '<p><strong>ข</strong x =">"> ค</p>', '<p><strong>ข</strong x=1 y=">"> ค</p>', '<p><strong>ข</strong\r\n> ค</p>',
    '<h2\f>ก</h2>', '<p><strong>ข</strong\f>ค</p>', '<ol\fstart=5><li>ก</li></ol>',
    '<p>หลวงป\u{E48}\u{E39}มั่น</p>', '<p>Bhu\u{304}ridatto Thera</p>', '<ul><li>Bhu\u{304}ridatto</li></ul>',
    `<p>ก${'\u{E48}\u{E38}'.repeat(16)}</p>`, '<p><strong>ข</strong x="1"y=">"> ค</p>', "<p><strong>ข</strong x='1'y='>'> ค</p>",
    `<p>a${'&#x301;'.repeat(32)}</p>`, `<p>\u{12B}${'\u{323}\u{301}'.repeat(15)}\u{323}</p>`,
  ]) {
    assert.equal(articleHtmlToText(html).hasMarkup, false, html);
  }
  // Such an end tag still closes the bold, so the text keeps both "**".
  assert.deepEqual(articleHtmlToText('<p><strong>ข</strong ""> ค</p>'), { text: '**ข** ค', hasMarkup: false });
  assert.deepEqual(articleHtmlToText("<p><strong>ข</strong x='1'></p>"), { text: '**ข**', hasMarkup: false });
  assert.deepEqual(articleHtmlToText('<p><strong>ข</strong x="1"y=">"> ค</p>'), { text: '**ข** ค', hasMarkup: false });
  // U+FEFF is markup wherever it is (above); in the text read back from a block it is a space like
  // the others.
  // A reference to another character that starts with the same digits is none.
  assert.deepEqual(articleHtmlToText('<p>ก\u{FEFF}ข</p>'), { text: 'ก ข', hasMarkup: true });
  assert.deepEqual(articleHtmlToText('<p>\u{FEFF}ก \u{FEFF}</p>'), { text: 'ก', hasMarkup: true });
  assert.deepEqual(articleHtmlToText('<p>ก&#652790;ข &#xFEFF0;</p>'), { text: 'ก\u{9F5F6}ข \u{FEFF0}', hasMarkup: false });
  // The reader's block patterns end a block at its own end tag even inside such an end tag's
  // attribute: </p> and </h2> split the block in two, with part of the attribute as text, and
  // </li> drops the rest of the item. A browser shows none of that, so an edit of the text read
  // back would change the page, and the note is needed. The reader also looks for a name that runs
  // on anywhere (NAME_RUNS_ON), so the last gets a needless note, the safe side (DESIGN.md §9).
  assert.deepEqual(articleHtmlToText('<p><strong>ข</strong x="</p>"> ค</p>'), { text: '**ข</strong x="\n\n"> ค', hasMarkup: true });
  assert.deepEqual(articleHtmlToText('<h2><strong>ข</strong x="</h2>"> ค</h2>'), { text: '## **ข</strong x="\n\n"> ค', hasMarkup: true });
  assert.deepEqual(articleHtmlToText('<ul><li><strong>ข</strong x="</li>"> ค</li></ul>'), { text: '- **ข</strong x="', hasMarkup: true });
  assert.deepEqual(articleHtmlToText('<p><strong>ข</strong title="<b."> ค</p>'), { text: '**ข** ค', hasMarkup: true });
  // A run of more than 32 marks as the admin itself stores it (NFC, in its own layout) is markup too.
  const run = `ก${'\u{E38}'.repeat(17)}${'\u{E48}'.repeat(17)}`;
  const stored = articleTextToHtml(cleanText(`- ${run}`));
  assert.equal(articleTextToHtml(cleanText(articleHtmlToText(stored).text)), stored, 'the admin\'s own HTML');
  assert.deepEqual(articleHtmlToText(stored), { text: `- ${run}`, hasMarkup: true });
});

test('articleHtmlToText: references and "<" written by hand, as a browser shows them', () => {
  // Names a browser decodes and the reader knows read back as the character: no note, and an edit
  // stores the character, which shows the same.
  const known = '<p>&ldquo;จิต&rdquo; ที่ฝึกดีแล้ว&hellip; &lsquo;ก&rsquo; &apos;ข&apos; 1&ndash;2</p>\n'
    + '<blockquote><p>จิตที่ฝึกดีแล้ว นำสุขมาให้</p><cite>&mdash; ธรรมบท</cite></blockquote>\n'
    + '<p>&laquo;ค&raquo; &middot; &bull; 25&deg; 2&times;3 &copy; &reg; &trade;</p>';
  assert.deepEqual(articleHtmlToText(known), {
    text: '“จิต” ที่ฝึกดีแล้ว… ‘ก’ \'ข\' 1–2\n\n> จิตที่ฝึกดีแล้ว นำสุขมาให้\n> — — ธรรมบท\n\n«ค» · • 25° 2×3 © ® ™',
    hasMarkup: false,
  });
  // Anything a browser may show otherwise than as written is markup: a name the reader does not
  // know, a reference without ";" or of too many digits, and a "<" that starts a tag or comment
  // (a browser hides "<!x>", "<?php ?>", "</ x>" and "</>", and swallows "<b" with what follows).
  for (const html of [
    '<p>&hearts;</p>', '<p>&AMP; ก</p>', '<p>a &lt b</p>', '<p>&#39 ก</p>', '<p>&#0000000039;</p>', '<p>&copyx;</p>',
    '<p>ก<!x>ข</p>', '<p>ก<?php echo 1; ?>ข</p>', '<p>ก</ x>ข</p>', '<p>ก</>ข</p>', '<p>a <b</p>', '<h2>&hellip &amp</h2>',
    '<ul><li>&nbsp</li></ul>', '<blockquote><p>ก</p><cite>&mdash ที่มา</cite></blockquote>', '<p>AT&T</p>',
  ]) {
    assert.equal(articleHtmlToText(html).hasMarkup, true, html);
  }
  // What a browser shows as written stays plain: a lone "<" or "&", and the admin's own escapes.
  for (const html of ['<p>a < b &amp; c > d</p>', '<p>ก & ข</p>', '<p>&amp;hellip; &amp;lt;!x&gt; AT&amp;T</p>', '<p>&#3585; &#x0E01;</p>']) {
    assert.equal(articleHtmlToText(html).hasMarkup, false, html);
  }
  // Typed, these are text: the admin escapes them, and they read back as typed.
  const typed = '&hellip; &hearts; &AMP; &lt <!x> <?php ?> </ x> </> <b AT&T';
  const html = articleTextToHtml(typed);
  assert.deepEqual(articleHtmlToText(html), { text: typed, hasMarkup: false });
});

test('articleHtmlToText is linear in the number of list items and quote lines', () => {
  for (const [html, items] of [
    [`<ul>\n${'<li>ก</li>\n'.repeat(40000)}</ul>`, 40000],
    [`<ol start="5">\n${'<li>&amp;</li>\n'.repeat(40000)}</ol>`, 40000],
    [`<blockquote>${'<p>ก</p>\n'.repeat(40000)}<cite>ที่มา</cite></blockquote>`, 40001],
  ]) {
    const { result: back, ms } = cpuTime(() => articleHtmlToText(html));
    assert.ok(ms < 1000, `linear: ${html.slice(0, 20)}: ${ms} ms`);
    assert.equal(back.hasMarkup, false);
    assert.equal(back.text.split('\n').length, items);
  }
  // A run of combining marks out of order, whose NFC takes time that grows with the square of its
  // length, is markup found before the comparison: also written as references, split by characters
  // an edit drops (a control, U+FEFF or a bidi character, raw or as a reference), or in the HTML
  // only (after an end tag whose attribute the line-break pattern reads from).
  const run = (n) => '\u{E48}\u{E38}'.repeat(n);
  for (const html of [
    `<p>ก${run(50000)}</p>`, `<p>ก${'&#xE48;&#xE38;'.repeat(50000)}</p>`,
    ...['\u{1}', '\u{7F}', '\u{FEFF}', '\u{202A}', '\u{2066}', '&#1;', '&#xFEFF;'].map((sep) => `<p>ก${(run(10) + sep).repeat(5000)}</p>`),
    `<p>ก</p x="<br y='">ก${run(50000)}'>">`, `<p>ก</p x="<br y='">ก${'&#xE48;&#xE38;'.repeat(50000)}'>">`,
  ]) {
    const { result, ms } = cpuTime(() => articleHtmlToText(html));
    assert.ok(ms < 1000, `linear: 100,000 marks out of order: ${html.slice(0, 30)}: ${ms} ms`);
    assert.equal(result.hasMarkup, true, html.slice(0, 30));
  }
  // And on many runs of exactly 32 marks, the most plain text may hold: each run is counted again
  // from the letter before it, never from further back.
  const most = cpuTime(() => articleHtmlToText(`<p>${('ก' + run(16)).repeat(10000)}</p>`));
  assert.ok(most.ms < 1000, `linear: 10,000 runs of 32 marks out of order: ${most.ms} ms`);
  assert.equal(most.result.hasMarkup, false);
  // A save that leaves such a body as it is (the editor sends back the text it got), and the
  // editor's count of that text, are linear too where the text read back keeps the runs apart, as
  // it does for runs split by U+FEFF inside a block: a space. (Where it reads back as one run, a
  // save takes time that grows with the square of it: DESIGN.md §9.)
  const article = {
    id: 'marks', title: 'ชื่อ', topic: ARTICLE_TOPICS[0], tags: [], author: '', teacher: null, source: '', sources: [],
    date: '2026-01-01', excerpt: 'คำโปรย', image: null, featured: false, sample: false,
  };
  for (const body of [`<p>ก${(run(4) + '\u{E48}\u{FEFF}').repeat(8000)}</p>`, `<ul><li>ก${(run(4) + '\u{E48}&#xFEFF;').repeat(8000)}</li></ul>`]) {
    const stored = { ...article, body };
    const { text } = articleHtmlToText(body);
    const save = cpuTime(() => validateArticle({ ...stored, title: 'ชื่อใหม่', bodyText: text }, { existing: stored, id: stored.id }));
    assert.ok(save.ms < 1000, `linear: a save of 72,000 marks split by U+FEFF: ${save.ms} ms`);
    assert.equal(save.result.value.body, body, 'the body is kept');
    const count = cpuTime(() => articleTextLength(cleanText(text)));
    assert.ok(count.ms < 1000, `linear: the editor's count of 72,000 marks split by U+FEFF: ${count.ms} ms`);
  }
});

test('a mark alone on its line is a paragraph of its own, and reads back the same', () => {
  for (const [text, html] of [
    ['1.\nเตรียมกายให้พร้อม\n\nท้าย', '<p>1.</p>\n<p>เตรียมกายให้พร้อม</p>\n<p>ท้าย</p>'],
    ['-\nพระอาจารย์', '<p>-</p>\n<p>พระอาจารย์</p>'],
    ['##\nหัวข้อ', '<p>##</p>\n<p>หัวข้อ</p>'],
    ['ก\n•\nข\n2)\nค', '<p>ก</p>\n<p>•</p>\n<p>ข</p>\n<p>2)</p>\n<p>ค</p>'],
    ['- ก\n-\n- ข', '<ul>\n<li>ก</li>\n</ul>\n<p>-</p>\n<ul>\n<li>ข</li>\n</ul>'],
  ]) {
    assert.equal(articleTextToHtml(text), html, JSON.stringify(text));
    const back = articleHtmlToText(html);
    assert.equal(back.hasMarkup, false, JSON.stringify(text));
    assert.equal(back.text, articleCanonicalText(text));
    assert.equal(articleTextToHtml(back.text), html, 'the text read back builds the same HTML');
  }
});

test('article marks work on any line, with or without a blank line before them', () => {
  const text = 'ย่อหน้า\n## หัวข้อ\nต่อ\nบรรทัดสอง\n- ก\n- ข\nหลังรายการ\n> คำ\n> — ที่มา\nท้าย';
  const html = articleTextToHtml(text);
  assert.equal(html, [
    '<p>ย่อหน้า</p>',
    '<h2>หัวข้อ</h2>',
    '<p>ต่อ บรรทัดสอง</p>',
    '<ul>\n<li>ก</li>\n<li>ข</li>\n</ul>',
    '<p>หลังรายการ</p>',
    '<blockquote><p>คำ</p><cite>ที่มา</cite></blockquote>',
    '<p>ท้าย</p>',
  ].join('\n'));
  // Read back, the blocks are separated by blank lines, and the text builds the same HTML.
  const back = articleHtmlToText(html);
  assert.equal(back.hasMarkup, false);
  assert.equal(articleTextToHtml(back.text), html);
  // Lists of the two kinds next to each other, and a heading right after a list.
  assert.equal(articleTextToHtml('- ก\n1. ข\n### ค'), '<ul>\n<li>ก</li>\n</ul>\n<ol>\n<li>ข</li>\n</ol>\n<h3>ค</h3>');
  // Not marks: a number with no space after its dot, a hyphen with no space, # without a space.
  assert.equal(articleTextToHtml('1.5 ล้าน\n-ก\n#แท็ก'), '<p>1.5 ล้าน -ก #แท็ก</p>');
});

test('a numbered list keeps its first number', () => {
  const html = articleTextToHtml('ขั้นที่เหลือ\n\n3. ค\n4. ง');
  assert.equal(html, '<p>ขั้นที่เหลือ</p>\n<ol start="3">\n<li>ค</li>\n<li>ง</li>\n</ol>');
  assert.deepEqual(articleHtmlToText(html), { text: 'ขั้นที่เหลือ\n\n3. ค\n4. ง', hasMarkup: false });
  assert.equal(articleTextToHtml('1. ก\n7. ข'), '<ol>\n<li>ก</li>\n<li>ข</li>\n</ol>', 'only the first number counts');
  assert.deepEqual(articleHtmlToText("<ol start='5'><li>ก</li></ol>"), { text: '5. ก', hasMarkup: false });
  assert.equal(articleHtmlToText('<ol start="5" class="x"><li>ก</li></ol>').hasMarkup, true);
  assert.equal(articleHtmlToText('<ol type="a"><li>ก</li></ol>').hasMarkup, true);
});

test('a numbered list counts on past 999: a later item may have any number of digits', () => {
  const html = articleTextToHtml('998. ก\n1. ข\n1. ค');
  assert.equal(html, '<ol start="998">\n<li>ก</li>\n<li>ข</li>\n<li>ค</li>\n</ol>');
  assert.deepEqual(articleHtmlToText(html), { text: '998. ก\n999. ข\n1000. ค', hasMarkup: false });
  assert.equal(articleTextToHtml('998. ก\n999. ข\n1000. ค'), html, 'the text read back builds the same HTML');
  assert.equal(articleTextToHtml('1. ก\n1000. ข'), '<ol>\n<li>ก</li>\n<li>ข</li>\n</ol>');
  // A list starts at 999 at most, so a line that starts "1000. " on its own is a paragraph.
  assert.equal(articleTextToHtml('1000. ก'), '<p>1000. ก</p>');
  assert.equal(articleTextToHtml('1. ก\n\n1000. ข'), '<ol>\n<li>ก</li>\n</ol>\n<p>1000. ข</p>');
  assert.equal(articleHtmlToText('<p>1000. ก</p>').hasMarkup, false);
});

test('quote lines: the source mark can be typed four ways, and empty quote lines are dropped', () => {
  for (const mark of ['—', '--', '-', '–']) {
    assert.equal(articleTextToHtml(`> คำสอน\n> ${mark} ธรรมบท`), '<blockquote><p>คำสอน</p><cite>ธรรมบท</cite></blockquote>', mark);
  }
  assert.equal(articleTextToHtml('> —ธรรมบท'), '<blockquote><cite>ธรรมบท</cite></blockquote>');
  assert.equal(articleTextToHtml('> -ก'), '<blockquote><p>-ก</p></blockquote>', 'a hyphen needs a space after it');
  for (const empty of ['>', '> ', '> บาลี:', '> —', '> --', '> -', '> –']) {
    assert.equal(articleTextToHtml(`ก\n${empty}\nข`), '<p>ก</p>\n<p>ข</p>', JSON.stringify(empty));
  }
});

test('bold: a pair of ** becomes <strong>, an unpaired ** stays, and long text stays fast', () => {
  assert.equal(articleTextToHtml('ก **ข** ค **ง'), '<p>ก <strong>ข</strong> ค **ง</p>');
  assert.equal(articleTextToHtml('** ก **'), '<p>** ก **</p>', 'a ** next to a space is not a mark');
  // Openers with no closer after them: each one scanned to the end would be quadratic.
  for (const hostile of ['**ก '.repeat(50000), '**ก '.repeat(50000) + 'ข**']) {
    const { result: html, ms } = cpuTime(() => articleTextToHtml(hostile));
    assert.ok(ms < 1000, `linear in the length: ${ms} ms`);
    assert.ok(html.startsWith('<p>'));
  }
});

test('articleLongestPart: a paragraph as its lines joined; a list item, heading or quote line on its own', () => {
  assert.equal(articleLongestPart('ก'.repeat(10) + '\n' + 'ข'.repeat(10)), 21);
  assert.equal(articleLongestPart('- ' + 'ก'.repeat(30) + '\n- ' + 'ข'.repeat(5)), 30);
  assert.equal(articleLongestPart('## ' + 'ก'.repeat(50) + '\n> ' + 'ข'.repeat(40)), 50);
  assert.equal(articleLongestPart(''), 0);
  // A quote line without its marks, and whitespace runs as one space, as the text is read back.
  assert.equal(articleLongestPart('> — ' + 'ก'.repeat(40)), 40);
  assert.equal(articleLongestPart('> บาลี:   ' + 'ก'.repeat(40)), 40);
  assert.equal(articleLongestPart('ก     ข'), 3);
});

test('articleCanonicalText is the text read back, and the lengths are measured on it', () => {
  const typed = 'ก   ข\nค\n## หัวข้อ\n* หนึ่ง\n• สอง\n9) เก้า\n1) สิบ\n>คำ\n> - ที่มา\n>บาลี: ปาฬิ';
  const canonical = 'ก ข ค\n\n## หัวข้อ\n\n- หนึ่ง\n- สอง\n\n9. เก้า\n10. สิบ\n\n> คำ\n> — ที่มา\n> บาลี: ปาฬิ';
  assert.equal(articleCanonicalText(typed), canonical);
  assert.equal(articleHtmlToText(articleTextToHtml(typed)).text, canonical);
  assert.equal(articleTextLength(typed), canonical.length);
  assert.equal(articleCanonicalText(''), '');
  assert.equal(articleCanonicalText('>\n> —'), '', 'nothing to show');
});

test('the text form round-trips: random texts read back as articleCanonicalText, and measure the same', () => {
  // A fixed seed: the same 3,000 texts on every run. Each line starts with a mark (or none) and
  // holds pieces chosen to sit near the rules: marks inside lines, entities and tags typed as text,
  // $ patterns, wide spaces.
  let seed = 20261206;
  const random = () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const STARTS = ['', '', '', '- ', '* ', '• ', '1. ', '2) ', '998. ', '1000. ', '## ', '### ', '> ', '>', '> — ', '> -- ',
    '> - ', '> – ', '> บาลี: ', '> บาลี:', '-', '1.', '##', '> -', '> –'];
  const PIECES = ['ก', 'ข', 'ธรรม', 'a', ' ', '  ', '\t', '**', '*', '-', '–', '—', '--', '#', '##', '>', '> ', '1.', '1)',
    '12.', '999.', '1000.', '•', 'บาลี:', ':', '&', '&amp;', '&#39;', '<', '"', "'", '$1', '$&', '\u{200B}', '\u{3000}', '1.5', ' — ',
    // Typed references and tags are text: the admin escapes them, so they never count as markup.
    '&hellip;', '&mdash;', '&hearts;', '&AMP;', '&lt', '&#39', '&#0000000039;', 'AT&T', '<!x>', '<?', '</', '</>', '<b', '<p>'];
  for (let n = 0; n < 3000; n++) {
    const lines = [];
    for (let i = 1 + Math.floor(random() * 8); i > 0; i--) {
      let line = pick(STARTS);
      for (let j = Math.floor(random() * 5); j > 0; j--) line += pick(PIECES);
      lines.push(line);
      if (random() < 0.25) lines.push('');
    }
    const text = cleanText(lines.join('\n'));
    const html = articleTextToHtml(text);
    const back = articleHtmlToText(html);
    const canonical = articleCanonicalText(text);
    const at = JSON.stringify(text);
    assert.equal(back.hasMarkup, false, `HTML the admin builds is never flagged: ${at}`);
    assert.equal(cleanText(back.text), canonical, `read back as articleCanonicalText: ${at}`);
    assert.equal(articleCanonicalText(canonical), canonical, `stable: ${at}`);
    assert.equal(articleBodyKey(canonical), articleBodyKey(text), `the same body: ${at}`);
    assert.equal(articleTextLength(text), canonical.length, `length: ${at}`);
    assert.equal(articleLongestPart(canonical), articleLongestPart(text), `longest part: ${at}`);
  }
});

test('articleSecretProblem checks the text as typed and as the HTML it becomes', () => {
  const token = ['gh', 'p_', 'Ab1Cd2Ef3'.repeat(4)].join('');
  assert.ok(articleSecretProblem(`ย่อหน้า\n\n- ${token}`));
  assert.ok(articleSecretProblem(`> **${token}**`));
  assert.equal(articleSecretProblem('ย่อหน้า **ธรรมดา**'), null);
});

// ---------------------------------------------------------------- validators

test('journals: related links are this site\'s pages (href) or https links (url)', () => {
  const r = validateJournal({
    name: 'วารสาร',
    related: [{ title: 'บทความ', link: 'academic.html#jmcr-1' }, { title: 'ภายนอก', link: 'https://example.org/a' }, { title: '', link: '' }],
    links: [{ label: 'คำแนะนำผู้เขียน', url: 'https://example.org/guide' }],
    checked: '2026-12-05',
  }, create('jx'.padEnd(4, 'x')));
  assert.equal(r.ok, true, JSON.stringify(r.fields));
  assert.deepEqual(r.value.related, [{ title: 'บทความ', href: 'academic.html#jmcr-1' }, { title: 'ภายนอก', url: 'https://example.org/a' }]);
  const bad = validateJournal({ name: 'ว', related: [{ title: 'x', link: 'javascript:alert(1)' }], links: [{ label: 'l' }] }, create('jour'));
  assert.equal(bad.ok, false);
  assert.ok(bad.fields['related.0.link']);
  assert.ok(bad.fields['links.0.url']);
  assert.ok(validateJournal({ name: '' }, create('jour')).fields.name);
  for (const id of ['journal-list', 'latest', 'all-issues', 'academic-journals', 'cj-new']) {
    assert.ok(validateJournal({ name: 'ว' }, create(id)).fields.id, `a reserved element id: ${id}`);
  }
});

test('media: a YouTube link is stored as its id; a new item gets src, poster null and sample false', () => {
  const r = validateMedia({ type: 'video', title: 'ธรรมเทศนา', youtubeId: 'https://youtu.be/Ab3_d-F7h9K', duration: '' }, create('desana-1'));
  assert.equal(r.ok, true, JSON.stringify(r.fields));
  assert.equal(r.value.youtubeId, 'Ab3_d-F7h9K');
  assert.equal(r.value.src, null);
  assert.equal(r.value.sample, false);
  assert.equal('duration' in r.value, false, 'an empty optional field is not added');
  const bad = validateMedia({ type: 'film', title: '', youtubeId: 'https://example.com/v' }, create('desana-1'));
  assert.deepEqual(Object.keys(bad.fields).sort(), ['title', 'type', 'youtubeId']);
  assert.ok(validateMedia({ type: 'audio', title: 't', youtubeId: '' }, create('desana-1')).fields.youtubeId, 'a link is needed');
  const own = { id: 'own-file', type: 'audio', title: 't', youtubeId: null, src: 'assets/media/a.mp3', poster: null, sample: false };
  assert.equal(validateMedia({ type: 'audio', title: 't', youtubeId: '' }, { existing: own, id: 'own-file' }).ok, true,
    'an item that plays its own file needs no YouTube link');
});

test('activities: status auto is stored as null, the end date cannot come first, empties stay null', () => {
  const r = validateActivity({ title: 'ภาวนา', date: '2027-01-15', endDate: '', status: 'auto', link: '' }, create('2027-01-15-bhavana'));
  assert.equal(r.ok, true, JSON.stringify(r.fields));
  assert.equal(r.value.status, null);
  assert.equal(r.value.image, null);
  assert.equal(r.value.sample, false);
  const stored = { ...r.value, endDate: null, time: '9.00 น.', link: null };
  const kept = validateActivity({ title: 'ภาวนา', date: '2027-01-15', endDate: '', time: '', status: 'past', link: '' },
    { existing: stored, id: stored.id });
  assert.equal(kept.ok, true);
  assert.equal(kept.value.time, null, 'emptied to null, as the file writes it');
  assert.equal(kept.value.endDate, null);
  assert.equal(kept.value.status, 'past');
  const bad = validateActivity({ title: 'x', date: '2027-01-15', endDate: '2027-01-14', status: 'soon' }, create('act-1'));
  assert.ok(bad.fields.endDate);
  assert.ok(bad.fields.status);
  assert.ok(validateActivity({ title: 'x', date: '', status: 'auto' }, create('act-1')).fields.date);
});

test('articles: the topic is one of the site\'s topics, the body is built from the text', () => {
  const input = {
    title: 'ชื่อ', topic: ARTICLE_TOPICS[1], excerpt: 'คำโปรย', date: '2026-12-05',
    bodyText: 'ย่อหน้า\n\n## หัวข้อ', tags: ['สมาธิ', ''], sources: [], teacher: '',
  };
  const r = validateArticle(input, create('new-article'));
  assert.equal(r.ok, true, JSON.stringify(r.fields));
  assert.equal(r.value.body, '<p>ย่อหน้า</p>\n<h2>หัวข้อ</h2>');
  assert.deepEqual(r.value.tags, ['สมาธิ']);
  assert.equal(r.value.featured, false);
  const keys = Object.keys(r.value);
  assert.deepEqual(keys, KEY_ORDER.articles.filter((k) => keys.includes(k)));
  const bad = validateArticle({ ...input, topic: 'อื่น ๆ', bodyText: '', excerpt: '' }, create('new-article'));
  assert.deepEqual(Object.keys(bad.fields).sort(), ['bodyText', 'excerpt', 'topic']);
  // The stored HTML is kept when the text says the same (here: quotes the builder would escape).
  const stored = { ...r.value, body: '<p>เขาว่า "ดี"</p>' };
  const same = validateArticle({ ...input, bodyText: 'เขาว่า "ดี"' }, { existing: stored, id: stored.id });
  assert.equal(same.value.body, '<p>เขาว่า "ดี"</p>');
});

test('teachings: pali, Thai and source are required', () => {
  assert.equal(validateTeaching({ pali: 'ป', thai: 'ท', source: 'ธรรมบท' }, create('dhp-1')).ok, true);
  assert.deepEqual(Object.keys(validateTeaching({}, create('dhp-1')).fields).sort(), ['pali', 'source', 'thai']);
});

test('sample: the editor can mark a stored sample as real content', () => {
  // (A new entry is never a sample: CREATE_FIXED in src/app.js; see "API: new media goes first".)
  const input = {
    title: 'ชื่อ', topic: ARTICLE_TOPICS[0], excerpt: 'คำโปรย', date: '2026-12-05', bodyText: 'ย่อหน้า', tags: [], sources: [], teacher: '',
  };
  const stored = { ...validateArticle(input, create('sample-test')).value, sample: true };
  const update = (more) => validateArticle({ ...input, ...more }, { existing: stored, id: stored.id });
  assert.equal(update({}).value.sample, true, 'no sample in the input: the stored value stays');
  for (const value of [false, 'false']) assert.equal(update({ sample: value }).value.sample, false, String(value));
  for (const value of [true, 'true']) assert.equal(update({ sample: value }).value.sample, true, String(value));
  assert.ok(update({ sample: 'yes' }).fields.sample);
  assert.ok(update({ sample: {} }).fields.sample);
  // The same field on media and activities.
  const media = { id: 'talk-1', type: 'audio', title: 't', youtubeId: 'Ab3_d-F7h9K', src: null, poster: null, sample: true };
  assert.equal(validateMedia({ type: 'audio', title: 't', youtubeId: 'Ab3_d-F7h9K', sample: 'false' }, { existing: media, id: media.id }).value.sample, false);
  const activity = { id: 'act-1', title: 'x', date: '2026-01-01', status: null, image: null, link: null, sample: true };
  assert.equal(validateActivity({ title: 'x', date: '2026-01-01', status: 'auto', sample: 'false' }, { existing: activity, id: activity.id }).value.sample, false);
});

test('a stored choice the form does not offer is kept when it comes back unchanged, and only then', () => {
  const article = {
    id: 'old-topic', title: 'ชื่อ', topic: 'สมถะ', tags: [], author: '', teacher: null, source: '', sources: [], date: '2026-01-01',
    excerpt: 'คำโปรย', image: null, featured: false, sample: false, body: '<p>ย่อหน้า</p>',
  };
  const input = { ...article, bodyText: 'ย่อหน้า' };
  const kept = validateArticle(input, { existing: article, id: article.id });
  assert.equal(kept.ok, true, JSON.stringify(kept.fields));
  assert.deepEqual(kept.value, article);
  assert.ok(validateArticle({ ...input, topic: 'อื่น ๆ' }, { existing: article, id: article.id }).fields.topic);
  assert.equal(validateArticle({ ...input, topic: ARTICLE_TOPICS[2] }, { existing: article, id: article.id }).value.topic, ARTICLE_TOPICS[2]);

  const media = { id: 'old-talk', type: 'podcast', title: 't', youtubeId: 'Ab3_d-F7h9K', src: null, poster: null, sample: false };
  const keptType = validateMedia({ ...media }, { existing: media, id: media.id });
  assert.equal(keptType.ok, true, JSON.stringify(keptType.fields));
  assert.equal(keptType.value.type, 'podcast');
  assert.ok(validateMedia({ ...media, type: 'radio' }, { existing: media, id: media.id }).fields.type);

  const activity = { id: 'old-event', title: 'x', date: '2026-01-01', endDate: null, time: null, location: '', description: '', status: 'cancelled', image: null, link: null, sample: false };
  const keptStatus = validateActivity({ ...activity }, { existing: activity, id: activity.id });
  assert.equal(keptStatus.ok, true, JSON.stringify(keptStatus.fields));
  assert.equal(keptStatus.value.status, 'cancelled');
});

test('a stored choice is read as the form sends it back: a stray space is tidied; a value that is not text is refused', () => {
  const article = {
    id: 'spaced-topic', title: 'ชื่อ', topic: 'สมถะ ', tags: [], author: '', teacher: null, source: '', sources: [], date: '2026-01-01',
    excerpt: 'คำโปรย', image: null, featured: false, sample: false, body: '<p>ย่อหน้า</p>',
  };
  for (const topic of ['สมถะ ', 'สมถะ', ' สมถะ']) {
    const r = validateArticle({ ...article, topic, bodyText: 'ย่อหน้า' }, { existing: article, id: article.id });
    assert.equal(r.ok, true, JSON.stringify(r.fields));
    assert.equal(r.value.topic, 'สมถะ', JSON.stringify(topic));
  }
  const activity = { id: 'spaced-status', title: 'x', date: '2026-01-01', endDate: null, time: null, location: '', description: '', status: 'Cancelled ', image: null, link: null, sample: false };
  const kept = validateActivity({ ...activity }, { existing: activity, id: activity.id });
  assert.equal(kept.ok, true, JSON.stringify(kept.fields));
  assert.equal(kept.value.status, 'Cancelled');
  // A stored number is no text the form can show as an option: the editor must choose one.
  const media = { id: 'odd-type', type: 42, title: 't', youtubeId: 'Ab3_d-F7h9K', src: null, poster: null, sample: false };
  assert.ok(validateMedia({ ...media, type: '42' }, { existing: media, id: media.id }).fields.type);
  assert.equal(validateMedia({ ...media, type: 'video' }, { existing: media, id: media.id }).value.type, 'video');
});

test('articleBodyCheck: one check for the Worker and the editor UI, step by step', () => {
  const limits = { max: 20000, partMax: 4000 };
  const code = (text, stored = null) => articleBodyCheck(cleanText(text), stored, limits).code;
  for (const empty of ['', ' \n\n ', '>', '> —', '> บาลี:\n> -']) assert.equal(code(empty), 'required', JSON.stringify(empty));
  assert.equal(code('ก'.repeat(20000)), 'part');
  assert.equal(code('ก'.repeat(20001)), 'tooLong', 'the length before the part');
  assert.equal(code('ก'.repeat(4000)), 'ok');
  assert.equal(code('ก'.repeat(40001)), 'tooLong', 'too long to convert at all');
  const token = ['gh', 'p_', 'Ab1Cd2Ef3'.repeat(4)].join('');
  const secret = articleBodyCheck(`ย่อหน้า\n\n- ${token}`, null, limits);
  assert.equal(secret.code, 'secret');
  assert.equal(secret.message, articleSecretProblem(`ย่อหน้า\n\n- ${token}`));
  // A text that says the same as the stored body keeps it, however long. A stored body that holds
  // something but no text (articleStoredText gives '') is kept while the text stays empty; with no
  // stored body (null) the text is required.
  const longStored = Array.from({ length: 6 }, () => 'ก'.repeat(4500)).join('\n\n');
  assert.equal(code(longStored.replace(/\n\n/g, '\n \n\n'), longStored), 'keep');
  assert.equal(code(longStored + 'ข', longStored), 'tooLong');
  assert.equal(code('', ''), 'keep');
  assert.equal(code(' \n\n> —', ''), 'keep', 'nothing to show is the same as nothing');
  assert.equal(code('', null), 'required');
  assert.equal(code('ก', ''), 'ok');
  // The room grows with the stored text, so a body written by hand over twice the limit stays saveable unchanged.
  const handWritten = Array.from({ length: 12 }, () => 'ก'.repeat(3900)).join('\n\n');
  assert.ok(handWritten.length > 2 * limits.max);
  assert.equal(code(handWritten, handWritten), 'keep');
  // A run of spaces inside a line counts once, like the counter: a chant laid out in columns is
  // measured by what it shows, while text of mostly spaces stays capped at four times the limit as typed.
  const chant = Array.from({ length: 300 }, (_, i) => `> บาลี:${' '.repeat(150)}${'ก'.repeat(20)} ${i}`).join('\n');
  assert.ok(chant.length > 2 * limits.max && articleTextLength(chant) < limits.max / 2, 'typed over 40,000, read back under 10,000');
  assert.equal(code(chant), 'ok');
  assert.equal(code('ก' + ' '.repeat(4 * limits.max - 2) + 'ข'), 'ok', 'four times the limit as typed');
  assert.equal(code('ก' + ' '.repeat(4 * limits.max - 1) + 'ข'), 'tooLong', 'one character more');
  // Any space but a line break: a run of U+00A0 or U+3000 counts once too, and so does a chant laid
  // out in columns with them.
  for (const space of ['\u{A0}', '\u{3000}']) {
    const name = `U+${space.codePointAt(0).toString(16).toUpperCase()}`;
    assert.equal(code('ก' + space.repeat(4 * limits.max - 2) + 'ข'), 'ok', `a run of ${name} counts once`);
    assert.equal(code('ก' + space.repeat(4 * limits.max - 1) + 'ข'), 'tooLong', `${name}: one character more`);
    assert.equal(code(chant.replaceAll(' '.repeat(150), space.repeat(150))), 'ok', `a chant in columns of ${name}`);
  }
  assert.equal(code('ก ' + ' '.repeat(200001) + 'ข'), 'tooLong');
  // A run counts as one character, not none, also where the counter counts none: a space on each of
  // many blank lines adds up (without the spaces, the same text saves).
  assert.equal(code('ก' + '\n \n'.repeat(13400) + 'ข'), 'tooLong', 'a run counts one');
  assert.equal(code('ก' + '\n\n'.repeat(13400) + 'ข'), 'ok');
  // Every line break counts (each costs the later steps far more than a space), so a text of
  // mostly blank lines is refused here, though the counter, which reads it back, shows it short;
  // and so is one of mostly empty quote lines, which the text read back drops.
  assert.equal(code('ก' + '\n'.repeat(2 * limits.max - 2) + 'ข'), 'ok', 'twice the limit in line breaks');
  assert.equal(code('ก' + '\n'.repeat(2 * limits.max - 1) + 'ข'), 'tooLong', 'one line break more');
  assert.equal(code('ก' + '\n'.repeat(199998) + 'ข'), 'tooLong');
  assert.equal(code('ก' + '\r\n'.repeat(149000) + 'ข'), 'tooLong');
  const emptyQuotes = '>\n'.repeat(20001) + 'ก';
  assert.equal(articleTextLength(cleanText(emptyQuotes)), 1);
  assert.equal(code(emptyQuotes), 'tooLong');

  // validateArticle gives each code its message under bodyText.
  const input = { title: 'ชื่อ', topic: ARTICLE_TOPICS[0], excerpt: 'คำโปรย', date: '2026-12-05', tags: [], sources: [], teacher: '' };
  const message = (bodyText, options = create('body-check')) => validateArticle({ ...input, bodyText }, options).fields?.bodyText;
  assert.equal(message('> —'), 'กรุณากรอกเนื้อหาบทความ');
  assert.equal(message('ก'.repeat(20001)), 'ยาวเกินไป ใส่ได้ไม่เกิน 20,000 ตัวอักษร');
  assert.equal(message('ก'.repeat(4001)), 'มีย่อหน้าที่ยาวเกิน 4,000 ตัวอักษร กรุณาแบ่งเป็นย่อหน้าที่สั้นลง');
  assert.equal(message(`- ${token}`), articleSecretProblem(`- ${token}`));
  assert.equal(message('ก'), undefined);
  assert.equal(message(chant), undefined);
  // A stored entry without a body, or with one that reads back as no text and holds no markup
  // (articleStoredText gives null), needs a body like a new entry.
  const stored = { ...validateArticle({ ...input, bodyText: 'ก' }, create('body-check')).value };
  for (const body of ['', undefined, null, '<p></p>', ' \n<p> </p>\n', 42]) {
    const existing = { ...stored, body };
    if (body === undefined) delete existing.body;
    assert.equal(message('', { existing, id: existing.id }), 'กรุณากรอกเนื้อหาบทความ', String(body));
  }
});

test('articles: a stored body with markup but no text (an image, a video) is kept while it is not replaced', () => {
  const input = { title: 'ชื่อ', topic: ARTICLE_TOPICS[0], excerpt: 'คำโปรย', date: '2026-12-05', tags: [], sources: [], teacher: '' };
  const stored = { ...validateArticle({ ...input, bodyText: 'ก' }, create('image-body')).value };
  // Markup written by hand that shows nothing (a line break, a comment) is kept the same way: the
  // editor sees the note, and the reader does not judge what a tag shows. Only a body without
  // text or markup ('', '<p></p>') is no body (the articleBodyCheck test).
  for (const body of [
    '<p><img src="images/articles/a.jpg" alt=""></p>',
    '<figure><img src="images/articles/a.jpg" alt=""></figure>',
    '<iframe src="https://www.youtube-nocookie.com/embed/Ab3_d-F7h9K" title=""></iframe>',
    '<hr>',
    '<p><br></p>',
    '<!-- เนื้อหาตามมา -->',
  ]) {
    const existing = { ...stored, body };
    const back = articleHtmlToText(body);
    assert.deepEqual(back, { text: '', hasMarkup: true }, body);
    // Opened and saved as it is, or with another field changed: the body stays as stored.
    for (const change of [{}, { title: 'ชื่อใหม่' }]) {
      const r = validateArticle({ ...input, ...change, bodyText: back.text }, { existing, id: existing.id });
      assert.equal(r.ok, true, `${body} ${JSON.stringify(r.fields)}`);
      assert.equal(r.value.body, body);
    }
    // Text typed in its place replaces it (the editor saw the note that formatting will be lost).
    const replaced = validateArticle({ ...input, bodyText: 'ย่อหน้าใหม่' }, { existing, id: existing.id });
    assert.equal(replaced.value.body, '<p>ย่อหน้าใหม่</p>');
  }
});

test('articles near the limits: measured as the text is read back, so an entry opened again saves as it did', () => {
  const input = { title: 'ชื่อ', topic: ARTICLE_TOPICS[0], excerpt: 'คำโปรย', date: '2026-12-05', tags: [], sources: [], teacher: '' };
  // Four quote lines typed ">ก…" read back as "> ก…": one character more each.
  const quotes = Array.from({ length: 4 }, () => '>' + 'ก'.repeat(3998)).join('\n');
  const body = (n) => `${quotes}\n\n${'ข'.repeat(n)}`;
  assert.equal(articleTextLength(body(3995)), 20000);
  assert.equal(body(3995).length, 19996);
  const created = validateArticle({ ...input, bodyText: body(3995) }, create('near-limit'));
  assert.equal(created.ok, true, JSON.stringify(created.fields));
  const refused = validateArticle({ ...input, bodyText: body(3996) }, create('near-limit'));
  assert.ok(body(3996).length < 20000, 'typed under the limit');
  assert.equal(refused.fields.bodyText, 'ยาวเกินไป ใส่ได้ไม่เกิน 20,000 ตัวอักษร', 'read back over it');
  // Opened again: the text read back is 20,000 characters, and saves unchanged or edited.
  const stored = created.value;
  const reopened = articleHtmlToText(stored.body);
  assert.equal(reopened.text.length, 20000);
  const same = validateArticle({ ...input, bodyText: reopened.text }, { existing: stored, id: stored.id });
  assert.equal(same.value.body, stored.body);
  const edited = validateArticle({ ...input, bodyText: reopened.text.replace(/ข$/, 'ค') }, { existing: stored, id: stored.id });
  assert.equal(edited.ok, true, JSON.stringify(edited.fields));
  assert.notEqual(edited.value.body, stored.body);
  // A source line of 4,000 characters: measured without its "> — ", as typed and as opened again.
  const cite = validateArticle({ ...input, bodyText: '> - ' + 'ค'.repeat(4000) }, create('long-cite'));
  assert.equal(cite.ok, true, JSON.stringify(cite.fields));
  const citeText = articleHtmlToText(cite.value.body).text;
  assert.equal(citeText, '> — ' + 'ค'.repeat(4000));
  const citeEdited = validateArticle({ ...input, bodyText: `ย่อหน้าใหม่\n\n${citeText}` }, { existing: cite.value, id: cite.value.id });
  assert.equal(citeEdited.ok, true, JSON.stringify(citeEdited.fields));
  assert.ok(validateArticle({ ...input, bodyText: '> — ' + 'ค'.repeat(4001) }, create('long-cite')).fields.bodyText);
});

test('articles: a body over 20,000 characters or with a part over 4,000 is refused; a stored one stays saveable while unchanged', () => {
  const input = { title: 'ชื่อ', topic: ARTICLE_TOPICS[0], excerpt: 'คำโปรย', date: '2026-12-05', tags: [], sources: [], teacher: '' };
  assert.deepEqual(Object.keys(validateArticle({ ...input, bodyText: 'ก'.repeat(20001) }, create('long-one')).fields), ['bodyText']);
  assert.match(validateArticle({ ...input, bodyText: 'ก'.repeat(4001) }, create('long-one')).fields.bodyText, /ย่อหน้า/);
  // Written by hand before the limit: 6 paragraphs of 3,900 characters.
  const longText = Array.from({ length: 6 }, () => 'ก'.repeat(3900)).join('\n\n');
  const stored = { ...validateArticle({ ...input, bodyText: 'สั้น' }, create('long-one')).value };
  stored.body = articleTextToHtml(longText);
  const same = validateArticle({ ...input, bodyText: articleHtmlToText(stored.body).text }, { existing: stored, id: stored.id });
  assert.equal(same.ok, true, JSON.stringify(same.fields));
  assert.equal(same.value.body, stored.body);
  const longer = validateArticle({ ...input, bodyText: longText + 'ข' }, { existing: stored, id: stored.id });
  assert.ok(longer.fields.bodyText, 'a change is measured');
});

test('journals: a related link to an unknown page is refused unless it is kept as stored; problems name the form field', () => {
  const refused = validateJournal({ name: 'ว', related: [{ title: 'บทความ', link: 'acadmic.html#jmcr-1' }] }, create('jour'));
  assert.deepEqual(refused.fields, { 'related.0.link': RULE_MESSAGES.sitePage });
  const stored = { id: 'jour', name: 'ว', related: [{ title: 'หน้าเก่า', href: 'old-page.html#a' }] };
  const kept = validateJournal({ name: 'ว', related: [{ title: 'หน้าเก่า', link: 'old-page.html#a' }] }, { existing: stored, id: 'jour' });
  assert.equal(kept.ok, true, JSON.stringify(kept.fields));
  assert.deepEqual(kept.value.related, stored.related);
  // A secret in a new related link is reported under .link, the field the editor sees.
  const keyLink = ['https://maps.example.com/embed?q=wat&', 'key=', 'abc123'].join('');
  const secret = validateJournal({ name: 'ว', related: [{ title: 'แผนที่', link: keyLink }] }, create('jour'));
  assert.deepEqual(Object.keys(secret.fields), ['related.0.link']);
});

// ---------------------------------------------------------------- request size

test('the largest valid save of every kind fits in WRITE_BODY_LIMIT with room to spare', () => {
  // Every field at its maximum in Thai (3 bytes a character in UTF-8), every list full, and every
  // link 2,000 characters of Thai: the largest body the editor UI can send for a valid save.
  const th = (n) => 'ก'.repeat(n);
  const link = () => {
    const head = 'https://ตัวอย่าง.ไทย/';
    return head + th(URL_MAX - head.length);
  };
  const many = (n, make) => Array.from({ length: n }, make);
  const fullText = () => { // 20,000 characters, no paragraph over 4,000
    const parts = [];
    let left = 20000;
    while (left > 0) {
      const part = Math.min(4000, left);
      parts.push(th(part));
      left -= part + 2;
    }
    return parts.join('\n\n').slice(0, 20000).trimEnd();
  };
  const LARGEST = {
    teachers: [validateTeacher, 60, {
      name: th(120), fullName: th(300), role: th(200), born: th(120), bornPlace: th(300), ordained: th(400), died: th(300),
      age: th(120), temple: th(300), summary: th(600), status: 'compiled', bioText: fullText(), teachingText: fullText(),
      works: many(30, () => th(400)), disciples: many(80, () => th(120)), sources: many(30, () => ({ title: th(300), url: link() })),
    }],
    academic: [validateAcademic, 80, {
      type: th(60), title: th(500), titleEn: th(500), journal: th(200), issueMonths: th(100), pages: th(40), issn: th(60),
      summary: th(3000), rights: th(300), authors: many(30, () => ({ name: th(150), affiliation: th(300) })), volume: 9999,
      issue: 999, published: '2026-12-05', keywords: many(20, () => th(100)), url: link(), pdf: link(),
    }],
    journals: [validateJournal, 60, {
      name: th(300), nameEn: th(300), office: th(300), issn: th(120), frequency: th(120), field: th(200), tci: th(100),
      language: th(100), scope: th(2000), related: many(30, () => ({ title: th(500), link: link() })),
      links: many(30, () => ({ label: th(200), url: link() })), url: link(), currentUrl: link(), archiveUrl: link(), checked: '2026-12-05',
    }],
    media: [validateMedia, 80, {
      type: 'video', title: th(300), speaker: th(300), source: th(300), description: th(2000), duration: th(20), recorded: th(300),
      youtubeId: 'https://www.youtube.com/watch?v=Ab3_d-F7h9K', sample: 'false',
    }],
    activities: [validateActivity, 80, {
      title: th(300), date: '2026-12-05', endDate: '2026-12-06', time: th(100), location: th(300), description: th(3000),
      status: 'upcoming', link: link(), sample: 'false',
    }],
    articles: [validateArticle, 80, {
      title: th(300), topic: ARTICLE_TOPICS[0], tags: many(20, () => th(60)), author: th(150), teacher: th(150), source: th(300),
      sources: many(30, () => th(400)), date: '2026-12-05', excerpt: th(600), bodyText: fullText(), sample: 'false',
    }],
    teachings: [validateTeaching, 60, { pali: th(1000), thai: th(1000), source: th(300), topic: th(60) }],
    // The id is made from the volume and number. The covers come on top of this: that save has
    // PHOTO_BODY_LIMIT (test/club-journal.test.mjs).
    'club-journal': [validateClubJournal, 'y999-n4', {
      volume: 999, number: 4, year: 2700, months: CLUB_JOURNAL_MONTHS[3], scene: th(300), link: link(),
    }],
    // The id is always "banner". The image files come on top of this: that save has
    // PHOTO_BODY_LIMIT (test/home-banner.test.mjs).
    'home-banner': [validateHomeBanner, 'banner', { alt: th(600) }],
    // Text spots are only ever updated: their largest save is an update of the format with the most text.
    'site-text': [validateTextSlot('site-text'), 'site-facebook-url', { text: link() }, 'url'],
    'page-text': [validateTextSlot('page-text'), 60, { text: th(TEXT_FORMATS.pairs.max) }, 'pairs'],
    'journal-text': [validateTextSlot('journal-text'), 60, { text: th(TEXT_FORMATS.doc.max) }, 'doc'],
  };
  assert.deepEqual(Object.keys(LARGEST).sort(), Object.keys(KINDS).sort(), 'every kind');
  const sizes = {};
  for (const [kind, [validate, idLength, input, format]] of Object.entries(LARGEST)) {
    const id = typeof idLength === 'string' ? idLength : 'a'.repeat(idLength);
    const options = format
      ? { existing: { id, page: 'journals', label: th(60), format, text: '' }, isCreate: false, id }
      : create(id);
    const result = validate(structuredClone(input), options);
    assert.equal(result.ok, true, `${kind}: ${JSON.stringify(result.fields)}`);
    sizes[kind] = Buffer.byteLength(JSON.stringify({ baseHash: 'f'.repeat(32), item: { id, ...input } }));
    // One more character in a full field is refused, so this is the largest valid save.
    assert.ok(sizes[kind] < WRITE_BODY_LIMIT * 0.8, `${kind}: ${sizes[kind]} bytes`);
  }
  // The figures in the comment above WRITE_BODY_LIMIT (src/app.js).
  assert.equal(Math.round(sizes.teachers / 1000), 401, JSON.stringify(sizes));
  assert.equal(Math.round(sizes.journals / 1000), 452, JSON.stringify(sizes));
  assert.equal(Object.entries(sizes).sort((a, b) => b[1] - a[1])[0][0], 'journals', 'the largest kind');
});

test('an article body of mostly spaces: its largest valid save fits WRITE_BODY_LIMIT with room to spare too', () => {
  // A run of spaces inside a line counts once in the counter and in step 1 of articleBodyCheck, and
  // is stored as typed, so only step 1's cap as typed bounds such a body. With 3-byte spaces
  // (U+3000) and every other field full, the largest valid save stays under 80 percent of
  // WRITE_BODY_LIMIT and under the journal's, the largest kind.
  const th = (n) => 'ก'.repeat(n);
  const body = (n) => `ก${'\u{3000}'.repeat(n)}ข`;
  const ok = (n) => articleBodyCheck(cleanText(body(n)), null, { max: 20000, partMax: 4000 }).code === 'ok';
  let lo = 0;
  let hi = WRITE_BODY_LIMIT; // ok(lo), and not ok(hi)
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (ok(mid)) lo = mid;
    else hi = mid;
  }
  const id = 'a'.repeat(80);
  const input = {
    title: th(300), topic: ARTICLE_TOPICS[0], tags: Array.from({ length: 20 }, () => th(60)), author: th(150), teacher: th(150),
    source: th(300), sources: Array.from({ length: 30 }, () => th(400)), date: '2026-12-05', excerpt: th(600), bodyText: body(lo),
    sample: 'false',
  };
  // The run counts once, so the cap as typed is what bounds it: four times the limit, less "ก" and "ข".
  assert.equal(lo, 4 * 20000 - 2);
  const result = validateArticle(structuredClone(input), create(id));
  assert.equal(result.ok, true, JSON.stringify(result.fields));
  const size = Buffer.byteLength(JSON.stringify({ baseHash: 'f'.repeat(32), item: { id, ...input } }));
  assert.ok(size < WRITE_BODY_LIMIT * 0.8 && size < 452000, `${lo} spaces: ${size} bytes`);
  // The figure in DESIGN.md §5 and in the articleBodyCheck comment (public/rules.js).
  assert.equal(Math.round(size / 1000), 285, `${size} bytes`);
});

// ---------------------------------------------------------------- API

const TEAM = 'kammathan-kinds-test.cloudflareaccess.com';
const AUD = 'kinds-test-audience-tag';
const ORIGIN = 'https://admin.kammathanclub.com';
const EDITOR = 'editor@example.com';
const access = createDevAccess({ teamDomain: TEAM, audience: AUD });

async function harness() {
  const files = {};
  for (const kind of NEW_KINDS) files[KINDS[kind].path] = fixture(kind);
  files['content/teachers.js'] = serializeContentFile('/* t */', 'TEACHERS', []);
  files['content/academic.js'] = serializeContentFile('/* a */', 'ACADEMIC', []);
  const gh = await createFakeGitHub({ owner: 'TamApisak', repo: 'buddhist-dhamma', branch: 'main', files });
  // The clock moves on a second per request, so history entries never share a time.
  let nowMs = Date.UTC(2026, 11, 5, 6, 0, 0);
  const now = () => nowMs;
  const fetchImpl = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith(`https://${TEAM}/`)) return access.jwksFetch(input, init);
    return gh.fetch(input, init);
  };
  const audit = createFakeAudit({ now });
  const app = createApp({
    env: {
      GITHUB_OWNER: 'TamApisak', GITHUB_REPO: 'buddhist-dhamma', GITHUB_BRANCH: 'main', SITE_URL: 'https://kammathanclub.com',
      ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, REPO_TOKEN: 'test-token-for-the-fake', EDITOR_EMAILS: EDITOR,
      ASSETS: { fetch: async () => new Response('ui') },
    },
    fetchImpl, now, audit,
  });
  const call = async (method, path, body) => {
    nowMs += 1000;
    const headers = new Headers({ 'cf-access-jwt-assertion': await access.sign({ email: EDITOR }, { nowMs: now() }) });
    if (method !== 'GET') {
      headers.set('x-content-admin', '1');
      headers.set('content-type', 'application/json');
      headers.set('origin', ORIGIN);
      headers.set('sec-fetch-site', 'same-origin');
    }
    const res = await app.fetch(new Request(ORIGIN + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: res.status, data: await res.json() };
  };
  const items = async (kind) => parseContentFile(await gh.readText(KINDS[kind].path), KINDS[kind].global).items;
  return { call, items, gh };
}

test('API: every new kind lists, and an unchanged save of every entry commits nothing', async () => {
  const h = await harness();
  for (const kind of NEW_KINDS) {
    const res = await h.call('GET', `/api/${kind}`);
    assert.equal(res.status, 200, kind);
    for (const view of res.data.items) {
      const { hash, ...item } = view;
      const put = await h.call('PUT', `/api/${kind}/${view.id}`, { baseHash: hash, item });
      assert.equal(put.status, 200, `${kind}/${view.id}: ${JSON.stringify(put.data)}`);
      assert.equal(put.data.commitUrl, null, `${kind}/${view.id} is unchanged`);
    }
  }
});

test('API: views map stored values to the form (activity status, journal links, article text)', async () => {
  const h = await harness();
  const activity = (await h.call('GET', '/api/activities')).data.items[0];
  assert.equal(activity.status, 'auto');
  const journal = (await h.call('GET', '/api/journals')).data.items[0];
  assert.ok(journal.related.every((r) => typeof r.link === 'string' && !('href' in r) && !('url' in r)));
  const article = (await h.call('GET', '/api/articles')).data.items[0];
  assert.equal('body' in article, false);
  assert.equal(typeof article.bodyText, 'string');
  assert.equal(article.bodyHasMarkup, false);
});

test('API: new media goes first, a new journal last; history names the kind', async () => {
  const h = await harness();
  const media = await h.call('PUT', '/api/media/test-desana', {
    baseHash: null,
    item: { id: 'test-desana', type: 'audio', title: 'ทดสอบ', youtubeId: 'https://www.youtube.com/watch?v=Ab3_d-F7h9K', src: 'x.mp3', sample: true },
  });
  assert.equal(media.status, 200, JSON.stringify(media.data));
  const first = (await h.items('media'))[0];
  assert.equal(first.id, 'test-desana');
  assert.equal(first.src, null, 'src is not an input');
  assert.equal(first.sample, false, 'sample is not an input');
  assert.equal(media.data.item.hash, await entryHash(first));

  const journal = await h.call('PUT', '/api/journals/test-journal', { baseHash: null, item: { name: 'วารสารทดสอบ' } });
  assert.equal(journal.status, 200, JSON.stringify(journal.data));
  assert.equal((await h.items('journals')).at(-1).id, 'test-journal');

  const removed = await h.call('DELETE', '/api/journals/test-journal', { baseHash: journal.data.item.hash });
  assert.equal(removed.status, 200, JSON.stringify(removed.data));
  const history = (await h.call('GET', '/api/history')).data.items;
  assert.deepEqual(history.map((e) => `${e.kind}:${e.action}`), ['journals:delete', 'journals:create', 'media:create']);
});

test('API: an article saved with new text gets HTML built from escaped text', async () => {
  const h = await harness();
  const view = (await h.call('GET', '/api/articles')).data.items[0];
  const { hash, ...item } = view;
  const res = await h.call('PUT', `/api/articles/${view.id}`, { baseHash: hash, item: { ...item, bodyText: 'ใหม่ <img src=x onerror=alert(1)>\n\n- ก' } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const stored = (await h.items('articles')).find((a) => a.id === view.id);
  assert.equal(stored.body, '<p>ใหม่ &lt;img src=x onerror=alert(1)&gt;</p>\n<ul>\n<li>ก</li>\n</ul>');
});

test('API: an entry a page of the site links to cannot be deleted (409 linked); the file is unchanged', async () => {
  const h = await harness();
  const before = await h.items('articles');
  const view = (await h.call('GET', '/api/articles')).data.items.find((a) => a.id === 'buddho-meditation');
  assert.ok(view, 'the fixture has the linked article');
  const res = await h.call('DELETE', '/api/articles/buddho-meditation', { baseHash: view.hash });
  assert.equal(res.status, 409, JSON.stringify(res.data));
  assert.equal(res.data.error, 'linked');
  assert.deepEqual(await h.items('articles'), before);
  // Refused before the file is read, so whatever hash the editor holds.
  assert.equal((await h.call('DELETE', '/api/articles/buddho-meditation', { baseHash: 'f'.repeat(32) })).data.error, 'linked');
});

test('API: a sample article saved as real content loses its sample mark and nothing else', async () => {
  const h = await harness();
  const view = (await h.call('GET', '/api/articles')).data.items.find((a) => a.sample === true);
  assert.ok(view, 'the fixture has sample articles');
  const before = (await h.items('articles')).find((a) => a.id === view.id);
  const { hash, ...item } = view;
  const res = await h.call('PUT', `/api/articles/${view.id}`, { baseHash: hash, item: { ...item, sample: 'false' } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const after = (await h.items('articles')).find((a) => a.id === view.id);
  assert.deepEqual(after, { ...before, sample: false });
});
