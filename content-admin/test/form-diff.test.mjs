// Tests for public/form-diff.js: which fields the editor changed, what the box
// "ช่องที่คุณแก้ไว้ (ยังไม่ได้บันทึก)" shows after "โหลดข้อมูลล่าสุด", and which bio text counts as
// unchanged, compared with what the Worker itself decides (DESIGN.md §7, §13).
// Invisible characters are written as \u{…} escapes, never raw; secret-shaped values are built
// from pieces at run time.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { displayText, editorChanges, mergeTyped, previousRows, sameArticleBody, sameParagraphs } from '../public/form-diff.js';
import { cleanLine, cleanText, paragraphsSecretProblem } from '../public/rules.js';
import { paragraphsToText } from '../src/text.js';
import { validateTeacher } from '../src/validate.js';

const FIELDS = {
  temple: { type: 'longline' },
  summary: { type: 'longline' },
  status: { type: 'radio', options: [{ value: 'compiled', title: 'มีประวัติแล้ว:', desc: 'แสดงหน้าประวัติเต็ม' }, { value: 'pending', title: 'รอประวัติ:', desc: 'แสดงเฉพาะชื่อและวัด' }] },
  bioText: { type: 'paragraphs' },
  works: { type: 'list' },
  sources: { type: 'pairs', sub: [{ key: 'title' }, { key: 'url' }] },
};
const KEYS = Object.keys(FIELDS);
const START = {
  temple: 'วัดป่า', summary: 'สรุปเดิม', status: 'compiled', bioText: 'ย่อหน้าหนึ่ง\n\nย่อหน้าสอง',
  works: ['งานหนึ่ง'], sources: [{ title: 'แหล่ง', url: 'https://example.org/a' }],
};

test('editorChanges: only the fields the editor changed', () => {
  assert.deepEqual(editorChanges(FIELDS, KEYS, START, { ...START, temple: 'วัดป่า (เพิ่มคำ)' }), { temple: 'วัดป่า (เพิ่มคำ)' });
  // An untouched form, for example when only a photo waits for upload, has no changes.
  assert.equal(editorChanges(FIELDS, KEYS, START, structuredClone(START)), null);
  // Spacing that the server would normalize does not count as a change.
  assert.equal(editorChanges(FIELDS, KEYS, START, { ...START, temple: '  วัดป่า ', bioText: 'ย่อหน้าหนึ่ง\n \nย่อหน้าสอง' }), null);
  // An emptied field is a change.
  assert.deepEqual(editorChanges(FIELDS, KEYS, START, { ...START, temple: '' }), { temple: '' });
  // Lists and pairs are compared by their text.
  assert.deepEqual(editorChanges(FIELDS, KEYS, START, { ...START, works: ['งานหนึ่ง', 'งานสอง'] }), { works: ['งานหนึ่ง', 'งานสอง'] });
  assert.equal(editorChanges(FIELDS, KEYS, START, { ...START, works: ['งานหนึ่ง', ''] }), null);
  assert.deepEqual(editorChanges(FIELDS, KEYS, START, { ...START, sources: [{ title: 'แหล่ง' }] }), { sources: [{ title: 'แหล่ง' }] });
  assert.deepEqual(editorChanges(FIELDS, KEYS, START, { ...START, status: 'pending' }), { status: 'pending' });
});

test('the box lists only what this editor changed, never the other editor\'s values', () => {
  // A adds words to "temple"; B meanwhile saves a new summary. After "load latest":
  const now = { ...START, temple: 'วัดป่า (ของฉัน)' };
  const typed = mergeTyped(null, editorChanges(FIELDS, KEYS, START, now), START);
  const latest = { ...START, summary: 'สรุปของผู้แก้ไขอีกคน' };
  const rows = previousRows(FIELDS, KEYS, typed, (key) => latest[key]);
  assert.deepEqual(rows.map((r) => [r.key, r.text, r.emptied, r.alsoChanged]), [['temple', 'วัดป่า (ของฉัน)', false, false]]);
});

test('an emptied field is shown, and a field both editors changed is marked', () => {
  const now = { ...START, temple: '', summary: 'สรุปของฉัน' };
  const typed = mergeTyped(null, editorChanges(FIELDS, KEYS, START, now), START);
  const latest = { ...START, summary: 'สรุปของผู้แก้ไขอีกคน' };
  const rows = previousRows(FIELDS, KEYS, typed, (key) => latest[key]);
  assert.deepEqual(rows.map((r) => [r.key, r.text, r.emptied, r.alsoChanged]), [
    ['temple', '', true, false],
    ['summary', 'สรุปของฉัน', false, true],
  ]);
});

test('a field whose latest value already says what the editor typed is not listed', () => {
  const now = { ...START, summary: 'สรุปเดียวกัน' };
  const typed = mergeTyped(null, editorChanges(FIELDS, KEYS, START, now), START);
  assert.deepEqual(previousRows(FIELDS, KEYS, typed, (key) => ({ ...START, summary: 'สรุปเดียวกัน' })[key]), []);
});

test('a second "load latest" keeps the waiting fields unless they were edited again', () => {
  const first = mergeTyped(null, { temple: 'วัดของฉัน', summary: 'สรุปของฉัน' }, START);
  const second = mergeTyped(first, { summary: 'สรุปที่แก้อีกครั้ง' }, { ...START, summary: 'สรุปล่าสุด' });
  assert.deepEqual(second.previousOf, { temple: 'วัดของฉัน', summary: 'สรุปที่แก้อีกครั้ง' });
  assert.deepEqual(second.previousBase, { temple: START.temple, summary: 'สรุปล่าสุด' });
  assert.equal(mergeTyped(null, null, START), null);
  // A new entry has no starting point to compare with, so nothing is marked.
  const created = mergeTyped(null, { temple: 'วัด' }, {}, { isCreate: true });
  assert.equal(created.previousBase, null);
  assert.deepEqual(previousRows(FIELDS, KEYS, created, () => 'วัดอื่น').map((r) => r.alsoChanged), [false]);
});

test('displayText reads every field type', () => {
  assert.equal(displayText(FIELDS.status, 'pending'), 'รอประวัติ: แสดงเฉพาะชื่อและวัด');
  // A value that is no option shows as it is (a choice field the server keeps when unchanged, such
  // as an article topic added by hand; a teacher's status the server refuses).
  assert.equal(displayText(FIELDS.status, 'other'), 'other');
  assert.equal(displayText(FIELDS.sources, [{ title: ' ก ', url: 'https://x' }, {}, null]), 'ก — https://x');
  assert.equal(displayText(FIELDS.bioText, 'a\nb\n\n\nc'), 'a b\n\nc');
  assert.equal(displayText(FIELDS.works, ['', ' x  y ']), 'x y');
});

test('sameParagraphs: the same paragraphs, whitespace aside, as the server keeps a bio unchanged', () => {
  const bio = 'ย่อหน้าหนึ่ง มีสองบรรทัด\n\nย่อหน้าสอง';
  for (const same of [bio, '  ย่อหน้าหนึ่ง\nมีสองบรรทัด \n \n\nย่อหน้าสอง\n', 'ย่อหน้าหนึ่ง   มีสองบรรทัด\r\n\r\nย่อหน้าสอง']) {
    assert.equal(sameParagraphs(same, bio), true, JSON.stringify(same));
  }
  // Joining or splitting paragraphs, or changing a word, is a change.
  for (const other of ['ย่อหน้าหนึ่ง มีสองบรรทัด ย่อหน้าสอง', 'ย่อหน้าหนึ่ง\n\nมีสองบรรทัด\n\nย่อหน้าสอง', 'ย่อหน้าหนึ่ง มีสามบรรทัด\n\nย่อหน้าสอง', '']) {
    assert.equal(sameParagraphs(other, bio), false, JSON.stringify(other));
  }
  assert.equal(sameParagraphs('', undefined), true, 'an empty field and no stored text');
});

/** A stored teacher, and what the Worker stores when only `input` is saved onto it. */
const STORED = Object.freeze({ id: 'luangpu-test', name: 'ชื่อ', featured: false, status: 'compiled', image: null });
function serverSaves(entry, input) {
  const result = validateTeacher({ name: entry.name, status: entry.status, ...input }, { existing: entry, id: entry.id });
  return result.ok ? result.value : { fields: result.fields };
}

test('sameParagraphs agrees with the Worker on paragraph separators, NEL, bidi and other controls', () => {
  // The stored bio has an <em>, so what the Worker stores shows whether it kept the HTML.
  const html = '<p>ย่อหน้า<em>หนึ่ง</em> มีสองบรรทัด</p>\n<p>ย่อหน้าสอง</p>';
  const entry = { ...STORED, bio: html };
  const shown = paragraphsToText(html).text; // the bioText the API sends, which the form starts from
  const [one, two] = ['ย่อหน้าหนึ่ง มีสองบรรทัด', 'ย่อหน้าสอง'];
  assert.equal(shown, `${one}\n\n${two}`);
  const variants = [
    // The same paragraphs once normalized: both keep the stored HTML.
    [`${one}\u{2029}${two}`, true], // a paragraph separator is a blank line
    [`${one}\u{85}\u{85}${two}`, true], // two NEL make a blank line
    [`ย่อหน้าหนึ่ง\u{85}มีสองบรรทัด\n\n${two}`, true], // one NEL ends a line inside the paragraph
    [`ย่อหน้าหนึ่ง\u{2028}มีสองบรรทัด\n\n${two}`, true],
    [`\u{202B}${one}\u{202C}\n\n\u{2067}${two}\u{2069}`, true], // bidi controls are removed
    [`${one}\u{1}\n\n${two}\u{7}`, true], // C0 controls
    [`${one}\u{9F}\n\n\u{80}${two}`, true], // C1 controls
    [`\u{FEFF}${one}\n\n${two}`, true],
    [`${one}\r\r${two}`, true],
    [`${one}\t\n\v\n${two}`, true],
    // Other paragraphs or other text: both store the edit.
    [`ย่อหน้าหนึ่ง\u{2029}มีสองบรรทัด\n\n${two}`, false], // a paragraph separator splits the paragraph
    [`ย่อหน้าหนึ่ง\u{85}\u{85}มีสองบรรทัด\n\n${two}`, false],
    [`${one} ${two}`, false],
    [`${one}\u{200E}\n\n${two}`, false], // a left-to-right mark is text, which the Worker keeps
  ];
  for (const [text, same] of variants) {
    const saved = serverSaves(entry, { bioText: text });
    assert.equal(saved.fields, undefined, `Worker accepts ${JSON.stringify(text)}`);
    assert.equal(saved.bio === html, same, `Worker: ${JSON.stringify(text)}`);
    assert.equal(sameParagraphs(text, shown), same, `UI: ${JSON.stringify(text)}`);
  }
  // NFC, and an unpaired surrogate, which the Worker reads as U+FFFD.
  for (const [stored, text] of [['<p>Caf\u{E9} <em>x</em></p>', 'Cafe\u{301} x'], ['<p>a\u{FFFD} <em>x</em></p>', 'a\u{D800} x']]) {
    assert.equal(serverSaves({ ...STORED, bio: stored }, { bioText: text }).bio, stored, `Worker: ${JSON.stringify(text)}`);
    assert.equal(sameParagraphs(text, paragraphsToText(stored).text), true, `UI: ${JSON.stringify(text)}`);
  }
});

test('a bio that differs only in spacing is no change, and the box does not list it', () => {
  // The Worker keeps the stored HTML when the paragraphs are the same with whitespace runs (and a
  // U+00A0) read as one space, so the UI must not count such a bio as changed either.
  const html = '<p>ย่อหน้าหนึ่ง มี<em>คำเน้น</em> อยู่</p>\n<p>ย่อหน้าสอง</p>';
  const shown = paragraphsToText(html).text;
  const start = { ...START, bioText: shown };
  const spacing = [shown.replace(' มี', '   มี'), shown.replace(' มี', '\u{A0}มี'), shown.replace(' อยู่', '\u{A0} \u{3000}อยู่'),
    shown.replace('\n\n', '\n \u{A0}\n')];
  for (const bioText of spacing) {
    assert.equal(serverSaves({ ...STORED, bio: html }, { bioText }).bio, html, `Worker keeps the HTML: ${JSON.stringify(bioText)}`);
    assert.equal(sameParagraphs(bioText, shown), true, JSON.stringify(bioText));
    assert.equal(editorChanges(FIELDS, KEYS, start, { ...start, bioText }), null, `not a change: ${JSON.stringify(bioText)}`);
    // Typed before "load latest" together with a real change elsewhere: only that change is listed.
    const typed = mergeTyped(null, editorChanges(FIELDS, KEYS, start, { ...start, bioText, temple: 'วัดของฉัน' }), start);
    assert.deepEqual(previousRows(FIELDS, KEYS, typed, (key) => start[key]).map((r) => r.key), ['temple']);
    // A bio typed earlier that the latest data already says (spacing aside) is not listed, and the
    // other editor's spacing alone does not count as a change of theirs.
    const both = mergeTyped(null, { bioText: `${shown} เพิ่มคำ` }, start);
    assert.deepEqual(previousRows(FIELDS, KEYS, both, (key) => ({ ...start, bioText: `${bioText} เพิ่มคำ` })[key]), []);
    const rows = previousRows(FIELDS, KEYS, both, (key) => ({ ...start, bioText })[key]);
    assert.deepEqual(rows.map((r) => [r.key, r.text, r.alsoChanged]), [['bioText', `${shown} เพิ่มคำ`, false]]);
  }
  // A real change still counts, and the box shows the text as typed (spacing kept) for copying.
  const edited = `${shown.replace(' มี', '  มี')} เพิ่มคำ`;
  assert.deepEqual(editorChanges(FIELDS, KEYS, start, { ...start, bioText: edited }), { bioText: edited });
  const typed = mergeTyped(null, { bioText: edited }, start);
  assert.deepEqual(previousRows(FIELDS, KEYS, typed, (key) => start[key]).map((r) => r.text), [edited]);
});

test('a changed bio or teaching is checked for secrets alike by the UI and the Worker', () => {
  // The Worker also checks the HTML it would store, where a quote becomes an entity ending in ";"
  // ("&#39;token="): the UI runs the same function (paragraphsSecretProblem) on the same text.
  const message = (part) => `ข้อความนี้มีส่วนที่ดูเหมือนรหัสลับ (${part}) กรุณาลบส่วนนั้นออกก่อนบันทึก`;
  const variants = [
    ["ท่านว่า 'token=abc'", message('token=')],
    ['ท่านว่า "api_key=abc"', message('api_key=')],
    ['ดู <secret=abc> และ\n\nย่อหน้าสอง', message('secret=')],
    ["ย่อหน้าแรก\n'\npassword=abc", message('password=')], // a quote at a line end, the name on the next line
    ['ก & token=abc', message('token=')],
    ["ท่านว่า 'คำสอน' และ \"ธรรม\"", null],
    ["ท่านว่า 'token' = คำ", null],
    ["ย่อหน้าแรก'\n\ntoken=abc ย่อหน้าสอง", null], // the quote ends a paragraph, the name starts the next
  ];
  const entry = { ...STORED, status: 'pending', bio: '<p>ประวัติเดิม</p>', teaching: '<p>คำสอนเดิม</p>' };
  for (const [text, expected] of variants) {
    const ui = paragraphsSecretProblem(cleanText(text)); // what public/app.js runs for a changed bio
    assert.equal(ui, expected, `UI: ${JSON.stringify(text)}`);
    for (const key of ['bioText', 'teachingText']) {
      const worker = serverSaves(entry, { [key]: text }).fields;
      assert.equal(worker ? worker[key] : null, ui, `Worker ${key}: ${JSON.stringify(text)}`);
      const created = validateTeacher({ name: 'ชื่อ', status: 'pending', [key]: text }, { isCreate: true, id: 'luangpu-new' });
      assert.equal(created.ok ? null : created.fields[key], ui, `Worker ${key}, new entry: ${JSON.stringify(text)}`);
    }
  }
});

test('single-line text is compared as the Worker stores it', () => {
  // A change made only of characters the Worker removes is no change.
  assert.equal(editorChanges(FIELDS, KEYS, START, { ...START, temple: 'วัด\u{202E}ป่า\u{1}', works: ['งาน\u{2066}หนึ่ง\u{2069}'] }), null);
  // A stored value counts as kept (and is not checked for secrets again) on both sides alike.
  const token = ['gh', 'p_', 'Ab1Cd2Ef3'.repeat(4)].join('');
  const entry = { ...STORED, status: 'pending', role: `บทบาท ${token}` };
  for (const [role, kept] of [[`\u{202A}บทบาท ${token}\u{202C}`, true], [`บทบาท\u{85}${token}\u{FEFF}`, true], [`บทบาท ${token}0`, false]]) {
    assert.equal(!serverSaves(entry, { role }).fields, kept, `Worker: ${JSON.stringify(role)}`);
    assert.equal(cleanLine(role) === entry.role, kept, `UI: ${JSON.stringify(role)}`);
  }
});

test('the note on a bio or teaching with formatting names italics and links, which an edit drops', () => {
  const html = '<p>อ่านต่อที่ <a href="https://example.org/a">หน้านี้</a> และ <em>คำสอน</em></p>';
  // The API sends the text without the link, and bioHasMarkup, which shows the note.
  assert.deepEqual(paragraphsToText(html), { text: 'อ่านต่อที่ หน้านี้ และ คำสอน', hasMarkup: true });
  assert.equal(paragraphsToText('<p><a href="https://example.org/a">หน้านี้</a></p>').hasMarkup, true, 'a link alone counts');
  const entry = { ...STORED, bio: html };
  assert.equal(serverSaves(entry, { bioText: 'อ่านต่อที่ หน้านี้ และ คำสอน' }).bio, html, 'kept while the text is unchanged');
  assert.equal(serverSaves(entry, { bioText: 'อ่านต่อที่ หน้านี้ และ คำสอนของท่าน' }).bio, '<p>อ่านต่อที่ หน้านี้ และ คำสอนของท่าน</p>',
    'an edit loses the link and the italics');
  // A class or style on a <p> is formatting an edit drops too, so it shows the note as well.
  const styled = '<p class="lead">ย่อหน้านำ</p>\n<p style="text-align:center">ย่อหน้าสอง</p>';
  assert.deepEqual(paragraphsToText(styled), { text: 'ย่อหน้านำ\n\nย่อหน้าสอง', hasMarkup: true });
  assert.equal(serverSaves({ ...STORED, bio: styled }, { bioText: 'ย่อหน้านำ\n\nย่อหน้าสอง' }).bio, styled, 'kept while unchanged');
  assert.equal(serverSaves({ ...STORED, bio: styled }, { bioText: 'ย่อหน้านำ\n\nย่อหน้าที่สอง' }).bio,
    '<p>ย่อหน้านำ</p>\n<p>ย่อหน้าที่สอง</p>', 'an edit loses the class and the style');
  assert.equal(paragraphsToText('<p>ย่อหน้า</p>\n<P >ย่อหน้า</P>').hasMarkup, false, 'plain <p> tags in any case are no formatting');
  const note = 'ข้อความเดิมมีการจัดรูปแบบ เช่น ตัวเอียงหรือลิงก์ ถ้าแก้ช่องนี้ การจัดรูปแบบเหล่านั้นจะหายไป';
  const ui = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.ok(ui.includes(`const MARKUP_NOTE = '${note}';`), 'the editor UI shows this note');
  const design = readFileSync(new URL('../docs/DESIGN.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(design.includes(`a note says: "${note}"`), 'DESIGN.md §13 quotes it');
});

test('an article body: a line break that makes a list or a quote is a change, spacing is not', () => {
  const fields = { bodyText: { type: 'article' } };
  const start = { bodyText: 'ย่อหน้า\n- ก\n- ข' };
  assert.equal(editorChanges(fields, ['bodyText'], start, { bodyText: 'ย่อหน้า  \n-  ก\n- ข ' }), null);
  assert.deepEqual(editorChanges(fields, ['bodyText'], start, { bodyText: 'ย่อหน้า - ก - ข' }), { bodyText: 'ย่อหน้า - ก - ข' });
  // The box shows the text with its lines, as the editor typed it.
  assert.equal(displayText(fields.bodyText, 'ย่อหน้า\n- ก\n- ข'), 'ย่อหน้า\n- ก\n- ข');
  assert.equal(sameArticleBody('ก\nข', 'ก ข'), true, 'the lines of one paragraph are joined');
  assert.equal(sameArticleBody('ก\n\nข', 'ก ข'), false);
  assert.equal(sameArticleBody('3. ก', '1. ก'), false, 'the first number of a list counts');
});
