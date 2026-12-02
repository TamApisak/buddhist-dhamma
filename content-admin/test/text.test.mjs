// Tests for src/text.js: plain text <-> the <p> HTML stored in bio and teaching (DESIGN.md §9).
// Invisible characters are written as \u{…} escapes, never raw.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapeHtml, paragraphsToText, textToParagraphs } from '../src/text.js';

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
  // Whitespace or a "/" after the name is no attribute, and an end tag carries none that matters.
  for (const html of ['<P>a</P>', '<p >a</p >', '<p\n>a</p>', '<p/>a</p>', '<p>a</p class="x">']) {
    assert.equal(paragraphsToText(html).hasMarkup, false, html);
  }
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
  assert.equal(paragraphsToText('&#0; &#xD800; &#x110000; &#129;').text, '\u{FFFD} \u{FFFD} \u{FFFD} \u{FFFD}');
  assert.equal(paragraphsToText('&amp;lt;b&amp;gt;').text, '&lt;b&gt;', 'no double decoding');
  assert.deepEqual(paragraphsToText('&lt;b&gt;ตัวหนา&lt;/b&gt;'), { text: '<b>ตัวหนา</b>', hasMarkup: false }, 'escaped tags stay text');
  assert.equal(paragraphsToText('&mdash; &amp').text, '&mdash; &amp', 'other names and a missing ";" are left alone');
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
