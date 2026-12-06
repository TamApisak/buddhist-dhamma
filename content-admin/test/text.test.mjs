// Tests for src/text.js: plain text <-> the <p> HTML stored in bio and teaching (DESIGN.md §9).
// Invisible characters are written as \u{…} escapes, never raw.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanText } from '../public/rules.js';
import { escapeHtml, hasMarkRun, paragraphsToText, textToParagraphs } from '../src/text.js';

test('escapeHtml escapes & < > " \' like the site esc()', () => {
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  assert.equal(escapeHtml('ครูบาอาจารย์ — ไม่มีอักขระพิเศษ'), 'ครูบาอาจารย์ — ไม่มีอักขระพิเศษ');
  assert.equal(escapeHtml('&amp;'), '&amp;amp;', 'escapes again: input is text, not HTML');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(12), '12');
});

test('textToParagraphs splits on blank lines, joins inner lines and escapes', () => {
  assert.equal(textToParagraphs(''), '');
  assert.equal(textToParagraphs(null), '');
  assert.equal(textToParagraphs(undefined), '');
  assert.equal(textToParagraphs('  \n\n \t \n  '), '');
  assert.equal(textToParagraphs('ก'), '<p>ก</p>');
  assert.equal(textToParagraphs('a\nb'), '<p>a b</p>');
  assert.equal(textToParagraphs('  a  \n   b  \n'), '<p>a b</p>');
  for (const text of ['a\n\nb', 'a\r\n\r\nb', 'a\r\rb', 'a\n  \t \nb', 'a\n\n\n\n\nb', '\n\na\n\nb\n\n', 'a\u{2029}b']) {
    assert.equal(textToParagraphs(text), '<p>a</p>\n<p>b</p>', JSON.stringify(text));
  }
  assert.equal(textToParagraphs('a\u{2028}b'), '<p>a b</p>', 'U+2028 is a line break inside a paragraph');
  assert.equal(
    textToParagraphs(`<script>alert("x")</script> & 'y'\n\n</p><p onclick="z">`),
    '<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;</p>\n<p>&lt;/p&gt;&lt;p onclick=&quot;z&quot;&gt;</p>',
  );
  assert.throws(() => textToParagraphs(5), TypeError);
  assert.throws(() => textToParagraphs({}), TypeError);
});

test('paragraphsToText reads the stored bio layout of content/teachers.js', () => {
  const bio = '\n      <p>ย่อหน้าแรก มี "คำพูด"</p>\n      <p>ย่อหน้าที่สอง</p>\n    ';
  assert.deepEqual(paragraphsToText(bio), { text: 'ย่อหน้าแรก มี "คำพูด"\n\nย่อหน้าที่สอง', hasMarkup: false });
  assert.deepEqual(paragraphsToText('<p>a</p><p>b</p>'), { text: 'a\n\nb', hasMarkup: false });
  assert.deepEqual(paragraphsToText('<P class="lead">a</P>\n\n<p>b</p>'), { text: 'a\n\nb', hasMarkup: true });
  assert.deepEqual(paragraphsToText('<p title="a>b">x</p>'), { text: 'x', hasMarkup: true });
  assert.deepEqual(paragraphsToText('<p>\n  line one\n  line two\n</p>'), { text: 'line one\nline two', hasMarkup: false });
});

test('paragraphsToText: hasMarkup is true for any tag other than a plain <p>, and for a <p> with attributes', () => {
  assert.deepEqual(paragraphsToText('<p><em>หมายเหตุ:</em> ข้อความ</p>'), { text: 'หมายเหตุ: ข้อความ', hasMarkup: true });
  // An edit stores plain <p> paragraphs, so a class or style on a <p> is lost too.
  for (const html of ['<p class="lead">a</p>', '<p style="text-align:center">a</p>', '<p>a</p>\n<P\nid=x>b</P>', '<p/x>a</p>',
    '<p data-note=\'a>b\'>a</p>', '<p\u{A0}>a</p>']) {
    assert.equal(paragraphsToText(html).hasMarkup, true, html);
    assert.equal(paragraphsToText(html).text.replace(/\s+/g, ''), html.includes('b</P>') ? 'ab' : 'a', html);
  }
  // Whitespace (a form feed too) or a "/" after the name is no attribute, and an end tag's
  // attributes do nothing when a browser ends it at the same ">" as the reader: quoted values of
  // either kind, a pair with no space before it, a quote in a name, and a "<" inside an attribute
  // (no tag starts there; but see the line breaks below).
  for (const html of [
    '<P>a</P>', '<p >a</p >', '<p\n>a</p>', '<p\f>a</p\f>', '<p/>a</p>', '<p>a</p class="x">', '<p>a</p x=">"><p>b</p>',
    '<p>a</p x="1"/>', '<p>a</p/x=">"><p>b</p>', "<p>a</p x='>'><p>b</p>", "<p>a</p x='1'><p>b</p>", '<p>a</p ""><p>b</p>',
    "<p>a</p ''><p>b</p>", '<p>a</p x="1"y="2"><p>b</p>', '<p>a</p x=1 y="2"><p>b</p>', '<p>a</p x y="1"><p>b</p>',
    '<p>a</p "x"=">"><p>b</p>', '<p>a</p x= ">"y><p>b</p>', '<p>a</p x =">"><p>b</p>', '<p>a</p x=1 y=">"><p>b</p>',
    '<p>a</p\r\n><p>b</p>', '<p>a</p x="1"\r\ny=">"><p>b</p>', '<p>ก</p title="<b.">\n<p>ข</p>', '<p>ก</p <a.>\n<p>ข</p>',
    '<p>ก</p title=<b.>\n<p>ข</p>', '<p>a</p x="1"y=">"><p>b</p>', "<p>a</p x='1'y='>'><p>b</p>",
  ]) {
    assert.equal(paragraphsToText(html).hasMarkup, false, html);
  }
  // A tag a browser reads otherwise. A name that runs on past its letters and digits closes
  // nothing, so the text after it stays in the same paragraph. A browser reads a quote as quoting a
  // value only after a name and "=": it ends </p ">"> at the first ">" and shows '">', and in
  // </p "="> the value runs on over what follows. Where a name may start, "=" starts one: after the
  // tag name and a space or a "/", after a quoted value, and after the space that ends an unquoted
  // value. A line feed is a space; inside an unquoted value, "=", "/" and a quote are part of it.
  for (const html of [
    '<p>ก</p.>\nข', '<p>ก</p->\n\nข', '<p>ก</p\u{A0}>\n\nข', '<p>ก</p\u{3000}>\n\nข', '<p>ก</p<p>\nข',
    '<p>a</p ">"><p>b</p>', "<p>a</p '>'><p>b</p>", '<p>a</p "="><p>b</p>', "<p>a</p '='><p>b</p>", '<p>a</p "x="><p>b</p>',
    '<p>a</p x=y">"><p>b</p>', "<p>a</p x=y'>'><p>b</p>", '<p>a</p /=">"><p>b</p>', '<p>a</p x/=">"><p>b</p>',
    '<p>a</p x="1"=">"><p>b</p>', '<p>a</p x=a=">"><p>b</p>', '<p>a</p x=1 =">"><p>b</p>',
    '<p>a</p ="="><p>b</p>', '<p>a</p "=\n"><p>b</p>', '<p>a</p/="="><p>b</p>', '<p>a</p x=a/y=">"><p>b</p>',
    '<p>a</p x=/">"><p>b</p>', '<p>a</p "/=="><p>b</p>',
  ]) {
    assert.equal(paragraphsToText(html).hasMarkup, true, html);
  }
  // The reader's line-break patterns can start inside such an end tag's attribute, at a "<br" or
  // "</p><p", and read on to a later ">" where a quote is left open: of the other kind, or of the
  // same kind when a later paragraph has a single one. A browser shows the next paragraph, but the
  // text read back has part of the attribute and loses the rest, so an edit of it would change the
  // page: the note is needed (DESIGN.md §9). With two quotes later on, it reads back whole.
  assert.deepEqual(paragraphsToText(`<p>ก</p x="<br y='">\n<p>ข'></p>`), { text: 'ก</p x="', hasMarkup: true });
  assert.equal(paragraphsToText(`<p>ก</p x='</p><p y="'>\n<p>ข"></p>`).hasMarkup, true);
  assert.deepEqual(paragraphsToText('<p>ก</p x="<br y=">\n<p>ข "ค</p>'), { text: 'ก</p x="', hasMarkup: true });
  assert.deepEqual(paragraphsToText('<p>ก</p x="<br y=">\n<p>ข "ค"</p>'), { text: 'ก\n\nข "ค"', hasMarkup: false });
  assert.equal(paragraphsToText('<p>a<br>b</p>').text, 'a\nb', '<br> ends a line, so words never run together');
  assert.equal(paragraphsToText('<p>a<br>b</p>').hasMarkup, true);
  assert.equal(paragraphsToText('<pre>x</pre>').hasMarkup, true);
  assert.equal(paragraphsToText('<p>a</p><!-- note --><p>b</p>').hasMarkup, true);
  assert.equal(paragraphsToText('<p>a</p><!-- note --><p>b</p>').text, 'a\n\nb');
  assert.equal(paragraphsToText('<div>a</div><div>b</div>').text, 'a\n\nb');
  assert.equal(paragraphsToText('plain text').hasMarkup, false);
  assert.equal(paragraphsToText('a < b and c > d').text, 'a < b and c > d', 'a lone "<" is text');
});

test('paragraphsToText decodes the listed entities and numeric references, once', () => {
  const { text } = paragraphsToText('<p>&amp; &lt; &gt; &quot; &#39; &#x27; x&nbsp;y &#3585; &#x0E01; &#X0e01; &#150;</p>');
  assert.equal(text, `& < > " ' ' x\u{A0}y ก ก ก \u{2013}`);
  // A browser shows U+FFFD for 0, a surrogate and a number past U+10FFFF. A number from 0x80 to
  // 0x9F with no Windows-1252 character stays a control character, which an edit drops: markup.
  assert.deepEqual(paragraphsToText('&#0; &#xD800; &#x110000;'), { text: '\u{FFFD} \u{FFFD} \u{FFFD}', hasMarkup: false });
  assert.deepEqual(paragraphsToText('ก&#129;ข &#x9D;'), { text: 'ก\u{81}ข \u{9D}', hasMarkup: true });
  assert.equal(paragraphsToText('&amp;lt;b&amp;gt;').text, '&lt;b&gt;', 'no double decoding');
  assert.deepEqual(paragraphsToText('&lt;b&gt;ตัวหนา&lt;/b&gt;'), { text: '<b>ตัวหนา</b>', hasMarkup: false }, 'escaped tags stay text');
  assert.deepEqual(paragraphsToText('&mdash; &amp'), { text: '\u{2014} &amp', hasMarkup: true }, 'a missing ";" is left alone');
});

test('paragraphsToText: the common names decode as a browser shows them; anything else shown otherwise is markup', () => {
  assert.deepEqual(paragraphsToText('<p>&ldquo;ก&rdquo;&hellip; &lsquo;ข&rsquo; &apos;ค&apos; 1&ndash;2 &mdash; &laquo;ง&raquo;</p>\n<p>&middot; &bull; 25&deg; 2&times;3 &copy; &reg; &trade;</p>'), {
    text: '“ก”… ‘ข’ \'ค\' 1–2 — «ง»\n\n· • 25° 2×3 © ® ™', hasMarkup: false,
  });
  for (const html of [
    '<p>&hearts;</p>', '<p>&AMP; ก</p>', '<p>a &lt b</p>', '<p>&#39 ก</p>', '<p>&#0000000039;</p>', '<p>&constructor;</p>',
    '<p>ก<!x>ข</p>', '<p>ก<?php echo 1; ?>ข</p>', '<p>ก</ x>ข</p>', '<p>ก</>ข</p>', '<p>a <b</p>', '<p>AT&T</p>',
  ]) {
    assert.equal(paragraphsToText(html).hasMarkup, true, html);
  }
  for (const html of ['<p>a < b &amp; c > d</p>', '<p>ก & ข</p>', '<p>&amp;hellip; &amp;lt;!x&gt; AT&amp;T</p>']) {
    assert.equal(paragraphsToText(html).hasMarkup, false, html);
  }
  const typed = '&hellip; &hearts; &AMP; &lt <!x> <?php ?> </ x> </> <b AT&T';
  assert.deepEqual(paragraphsToText(textToParagraphs(typed)), { text: typed, hasMarkup: false }, 'typed, they stay text');
});

test('paragraphsToText: plain paragraphs that the text form would lay out otherwise are markup', () => {
  // Text outside a <p> next to one, a blank line inside one (raw, as references, or U+2029), a <p>
  // that closes the one before, or a character an edit drops: the text read back builds other
  // paragraphs, so an edit would merge, split or change them, and the editor sees the note. U+FEFF
  // is markup wherever it is, raw or as a reference (it keeps the spaces on either side, makes a
  // line between blocks and stops a line break); the text keeps it inside a line.
  for (const html of [
    '<p>ย่อหน้าหนึ่ง</p>ย่อหน้าสอง', 'ก<p>ข</p>', 'ก\n<p>ข</p>', '<p>ก</p>\nข\n<p>ค</p>', '<p>บรรทัดหนึ่ง\n\nบรรทัดสอง</p>',
    '<p>ก&#10;&#10;ข</p>', '<p>ก&#13;&#10;&#13;&#10;ข</p>', '<p>ก&#8233;ข</p>', '<p>ก<p>ข', '<p>ก<p/>ข', '<p>ก&#x202E;ข</p>',
    '<p>ก\u{FEFF}ข</p>', '<p>ก \u{FEFF} ข</p>', '<p>ก</p>\u{FEFF}<p>ข</p>', '<p>\u{FEFF}</p><p>ก</p>', '<p>ก&#65279;ข</p>',
    '<p>ก&#xFEFF;ข</p>', '<p>ก&#X0FeFf;ข</p>', '<p>ก&#0065279;ข</p>', '<p>ก &#0065279; ข</p>', '<p>ก &#X0FeFf; ข</p>',
  ]) {
    assert.equal(paragraphsToText(html).hasMarkup, true, html);
  }
  assert.deepEqual(paragraphsToText('<p>ก\u{FEFF}ข</p>'), { text: 'ก\u{FEFF}ข', hasMarkup: true });
  // What the text form lays out the same stays plain: a line break inside a <p> is a space, a <p>
  // on its own line closes the one before like a blank line, and the last block's margin does not
  // show. Text not in NFC (a Thai tone mark typed before the lower vowel, a Pali vowel stored
  // decomposed) shows as the NFC an edit stores.
  for (const html of [
    '<p>ก\nข</p>', '<p>ก\n<p>ข', '<p>ก</p>\nข', 'plain text', '<p/>a</p>', '\n  <p>ก</p>\n  <p>ข</p>\n',
    '\n      <p>หลวงป\u{E48}\u{E39}มั่น</p>\n    ', '<p>ผ\u{E49}\u{E39}</p>\n<p>Bhu\u{304}ridatto</p>',
    `<p>ก${'\u{E48}\u{E38}'.repeat(16)}</p>`, `<p>a${'\u{301}'.repeat(32)}</p>`, `<p>a${'\u{1D167}'.repeat(32)}</p>`,
    `<p>a${'&#x301;'.repeat(32)}</p>`, `<p>\u{12B}${'\u{323}\u{301}'.repeat(15)}\u{323}</p>`, `<p>a${'\u{344}\u{323}'.repeat(10)}</p>`,
  ]) {
    assert.equal(paragraphsToText(html).hasMarkup, false, html);
  }
  // Chrome puts a run of at most 32 combining marks in order as it draws them (above), but not a
  // longer one, which out of order can then show otherwise than the NFC an edit stores. Any longer
  // run is markup, in order too. Thai marks, the Latin ones of U+0300-036F, others (U+0483) and
  // marks past U+FFFF (a pair of surrogates each) count alike, mixed too; so do marks written as
  // references, and the marks a character decomposes to as Chrome draws it (a letter: ī is i and
  // U+0304; a mark: U+0344 is two marks).
  for (const html of [
    `<p>ก${'\u{E48}\u{E38}'.repeat(16)}\u{E48}</p>`, `<p>a${'\u{301}'.repeat(33)}</p>`, `<p>a${'\u{483}'.repeat(33)}</p>`,
    `<p>a${'\u{1D167}'.repeat(33)}</p>`, `<p>ก${'\u{E48}\u{301}\u{483}\u{1D167}'.repeat(9)}</p>`,
    `<p>a${'&#x301;'.repeat(33)}</p>`, `<p>\u{12B}${'\u{323}\u{301}'.repeat(16)}</p>`, `<p>a${'\u{344}\u{323}'.repeat(11)}</p>`,
  ]) {
    assert.equal(paragraphsToText(html).hasMarkup, true, html);
  }
  // As the admin itself stores such a run (NFC, its own HTML: the text rebuilt as it is).
  const stored = textToParagraphs(cleanText(`ก${'\u{E38}'.repeat(17)}${'\u{E48}'.repeat(17)}`));
  assert.equal(stored, `<p>ก${'\u{E38}'.repeat(17)}${'\u{E48}'.repeat(17)}</p>`, 'in NFC already');
  assert.deepEqual(paragraphsToText(stored), { text: `ก${'\u{E38}'.repeat(17)}${'\u{E48}'.repeat(17)}`, hasMarkup: true });
  // Linear in the length, also for paragraphs that are never closed, and for a run of combining
  // marks out of order (whose NFC takes time that grows with the square of its length).
  for (const html of ['<p>ก'.repeat(40000), '<p>ก\n'.repeat(40000), '<p>ก</p>\n'.repeat(40000)]) {
    const started = process.cpuUsage();
    assert.equal(paragraphsToText(html).text.replace(/[^ก]/g, '').length, 40000);
    const used = process.cpuUsage(started);
    assert.ok((used.user + used.system) / 1000 < 1000, `linear: ${html.slice(0, 10)}`);
  }
  // So also when what splits the run is a character an edit drops (a control, U+FEFF or a bidi
  // character, raw or as a reference), and when the run is in the HTML only: written raw or as
  // references after an end tag whose attribute the line-break pattern reads from (above), so the
  // text read back has none of it.
  const run = (n) => '\u{E48}\u{E38}'.repeat(n);
  const runs = [
    `<p>ก${run(50000)}</p>`, `<p>ก${'&#xE48;&#xE38;'.repeat(50000)}</p>`,
    ...['\u{1}', '\u{7F}', '\u{FEFF}', '\u{202A}', '\u{2066}', '&#1;', '&#xFEFF;'].map((sep) => `<p>ก${(run(10) + sep).repeat(5000)}</p>`),
    `<p>ก</p x="<br y='">ก${run(50000)}'>">`, `<p>ก</p x="</p><p y='">ก${run(50000)}'>">`,
    `<p>ก</p x="<br y='">ก${'&#xE48;&#xE38;'.repeat(50000)}'>">`,
  ];
  for (const html of runs) {
    const started = process.cpuUsage();
    assert.equal(paragraphsToText(html).hasMarkup, true, html.slice(0, 30));
    const used = process.cpuUsage(started);
    assert.ok((used.user + used.system) / 1000 < 1000, `linear: 100,000 marks out of order, ${html.slice(0, 30)}`);
  }
  // And on many runs of exactly 32 marks, the most plain text may hold: each run is counted again
  // from the letter before it, never from further back.
  const most = `<p>${('ก' + run(16)).repeat(10000)}</p>`;
  const before = process.cpuUsage();
  assert.equal(paragraphsToText(most).hasMarkup, false);
  const spent = process.cpuUsage(before);
  assert.ok((spent.user + spent.system) / 1000 < 1000, 'linear: 10,000 runs of 32 marks out of order');
});

test('hasMarkRun finds the runs of marks cleanText leaves, decomposed, for every character', () => {
  const MARK = /\p{M}/u;
  // What hasMarkRun counts on: a mark decomposes (NFD) to at most three marks and nothing else, and
  // a letter to no mark first and at most three last, so a run counted one a mark stays under 33
  // until it is 10 long.
  const info = new Map();
  for (let c = 0; c <= 0x10ffff; c++) {
    const parts = [...String.fromCodePoint(c).normalize('NFD')];
    let end = 0;
    while (end < parts.length && MARK.test(parts[parts.length - 1 - end])) end++;
    const fine = MARK.test(String.fromCodePoint(c)) ? end === parts.length && end <= 3 : !MARK.test(parts[0]) && end <= 3;
    if (!fine) assert.fail(c.toString(16));
  }
  // The reference: leave out what cleanText drops, decompose each character, look for 33 marks in a
  // row. A text is given as [text, times] parts; each character as whether each part of its
  // decomposition is a mark.
  const decomposed = (ch) => {
    let i = info.get(ch);
    if (i === undefined) {
      i = cleanText(`a${ch}b`) === 'ab' ? [] : [...ch.normalize('NFD')].map((part) => MARK.test(part));
      info.set(ch, i);
    }
    return i;
  };
  const reference = (parts) => {
    let run = 0;
    for (const [part, times] of parts) {
      for (let t = 0; t < times; t++) {
        for (const ch of part) {
          for (const mark of decomposed(ch)) {
            run = mark ? run + 1 : 0;
            if (run > 32) return true;
          }
        }
      }
    }
    return false;
  };
  const build = (parts) => parts.map(([part, times]) => part.repeat(times)).join('');
  // Every character below U+10000, and past it every mark, every character that decomposes and
  // one in 61 of the others: as a run, before a run of 32 and of 33, inside one (where a dropped
  // character joins its two halves), as runs of 11 and 17 that decompose to more (U+0344, U+0CCB),
  // and in a run of 10 that decomposes to 33 with the letter before it (U+1F82 and U+0CCB, three
  // marks each), the shortest that hasMarkRun has to count again.
  let checked = 0;
  for (let c = 0; c <= 0x10ffff; c++) {
    const ch = String.fromCodePoint(c);
    if (c > 0xffff && !MARK.test(ch) && ch.normalize('NFD') === ch && c % 61 !== 0) continue;
    for (const parts of [[['a', 1], [ch, 33]], [[ch, 1], ['\u{301}', 32]], [[ch, 1], ['\u{301}', 33]],
      [['\u{301}', 17], [ch, 1], ['\u{301}', 16]], [['a', 1], [ch, 11]], [['a', 1], [ch, 17]], [['a', 1], [ch, 32]],
      [[ch, 1], ['\u{CCB}', 10]], [['\u{1F82}', 1], [ch, 10]]]) {
      const expected = reference(parts);
      if (hasMarkRun(build(parts)) !== expected) assert.fail(`${c.toString(16)} ${JSON.stringify(parts)}: ${!expected}`);
    }
    checked++;
  }
  assert.ok(checked > 70000, String(checked));
  // A high surrogate before a character of U+E000-U+FFFF is no pair (U+EC00 is no mark), so it
  // joins no runs.
  assert.equal(hasMarkRun(`a${'\u{301}'.repeat(16)}\u{D800}\u{EC00}${'\u{301}'.repeat(16)}`), false);
  // Random texts of marks, letters (some that decompose), dropped characters and lone surrogates,
  // one before a character past them.
  const marks = ['\u{E48}', '\u{E38}', '\u{E31}', '\u{E3A}', '\u{E47}', '\u{E4E}', '\u{300}', '\u{301}', '\u{36F}', '\u{344}',
    '\u{F73}', '\u{CCB}', '\u{483}', '\u{1D165}', '\u{1D167}'];
  const letters = ['ก', 'a', ' ', '\n', '\u{85}', '\u{200D}', '\u{12B}', '\u{1EAD}', '\u{1F82}', '\u{1D160}', '\u{D800}', '\u{DC00}',
    '\u{D800}\u{EC00}'];
  const dropped = ['\u{1}', '\u{7F}', '\u{FEFF}', '\u{202A}', '\u{2066}'];
  let seed = 7;
  const next = (n) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const pick = (list) => list[next(list.length)];
  let found = 0;
  for (let k = 0; k < 20000; k++) {
    let text = '';
    const length = next(80);
    const letterEvery = 4 + next(40);
    for (let j = 0; j < length; j++) {
      const r = next(letterEvery);
      text += r === 0 ? pick(letters) : r === 1 ? pick(dropped) : pick(marks);
    }
    const expected = reference([[text, 1]]);
    if (expected) found++;
    if (hasMarkRun(text) !== expected) assert.fail(`${JSON.stringify(text)}: ${!expected}`);
  }
  assert.ok(found > 2000 && found < 18000, String(found));
});

test('paragraphsToText trims lines, collapses blank-line runs and accepts non-strings', () => {
  assert.equal(paragraphsToText('<p>a</p>\n\n\n<div></div>\n\n<p>b</p>').text, 'a\n\nb');
  assert.equal(paragraphsToText('   <p>   a   </p>   ').text, 'a');
  assert.equal(paragraphsToText('<p>&nbsp;</p>').text, '');
  assert.deepEqual(paragraphsToText(undefined), { text: '', hasMarkup: false });
  assert.deepEqual(paragraphsToText(null), { text: '', hasMarkup: false });
  assert.deepEqual(paragraphsToText(42), { text: '', hasMarkup: false });
  assert.deepEqual(paragraphsToText(''), { text: '', hasMarkup: false });
});

test('text -> HTML -> text is stable, and HTML -> text -> HTML is a fixed point', () => {
  const texts = [
    'ย่อหน้าหนึ่ง\n\nย่อหน้าสอง มี <แท็ก> & "เครื่องหมาย" \'ต่าง ๆ\'',
    'บรรทัดแรก\nบรรทัดต่อกัน\n\n\n\nย่อหน้าใหม่',
    '&amp; ไม่ใช่ entity แต่เป็นข้อความ &lt;p&gt;',
  ];
  for (const t of texts) {
    const html = textToParagraphs(t);
    const back = paragraphsToText(html);
    assert.equal(back.hasMarkup, false);
    assert.equal(textToParagraphs(back.text), html, JSON.stringify(t));
    assert.equal(paragraphsToText(textToParagraphs(back.text)).text, back.text);
  }
  assert.equal(paragraphsToText(textToParagraphs('a\nb\n\nc')).text, 'a b\n\nc');
});

test('XSS: text that passes through the editor never becomes markup', () => {
  const attacks = [
    '<script>alert(1)</script>',
    '"><img src=x onerror=alert(1)>',
    "'><svg onload=alert(1)>",
    '</p><script>alert(1)</script><p>',
    '<a href="javascript:alert(1)">x</a>',
    '<!-- x --><iframe src=//evil>',
  ];
  for (const attack of attacks) {
    const html = textToParagraphs(`ก่อน\n\n${attack}\n\nหลัง`);
    const withoutParagraphTags = html.replace(/<\/?p>/g, '');
    assert.ok(!/[<>"']/.test(withoutParagraphTags), html);
    assert.equal(paragraphsToText(html).text, `ก่อน\n\n${attack}\n\nหลัง`);
  }
  // Stored HTML with a script, read and saved again as text, comes back escaped.
  const hostile = '<p>x</p><script>alert(1)</script>';
  const view = paragraphsToText(hostile);
  assert.equal(view.hasMarkup, true);
  assert.ok(!/<script/i.test(textToParagraphs(view.text)));
});
