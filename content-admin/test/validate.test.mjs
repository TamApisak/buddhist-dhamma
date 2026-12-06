// Tests for src/validate.js: normalization, limits and merge rules (DESIGN.md §7, §9).
// Invisible characters are written as \u{…} or \x.. escapes, never raw.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { paragraphsToText, textToParagraphs, escapeHtml } from '../src/text.js';
import { validateAcademic, validateId, validateTeacher, ValidationError } from '../src/validate.js';

// ---------------------------------------------------------------- helpers

const ok = (r) => {
  assert.equal(r.ok, true, `expected ok, got fields ${JSON.stringify(r.fields)}`);
  return r.value;
};
const fields = (r) => {
  assert.equal(r.ok, false, `expected errors, got ${JSON.stringify(r.value)}`);
  return r.fields;
};
const createTeacher = (input, id = 'luangpu-test') => validateTeacher(input, { isCreate: true, id });
const updateTeacher = (existing, input) => validateTeacher(input, { existing, isCreate: false, id: existing.id });
const createArticle = (input, id = 'jmcr-1-1-1') => validateAcademic(input, { isCreate: true, id });
const updateArticle = (existing, input) => validateAcademic(input, { existing, isCreate: false, id: existing.id });

const T = { name: 'หลวงปู่ทดสอบ', status: 'pending' };
const A = { title: 'ชื่อบทความ', journal: 'วารสารทดสอบ', authors: [{ name: 'ผู้แต่ง', affiliation: 'มหาวิทยาลัย' }], published: '2026-06-27' };
const teacherName = (name) => ok(createTeacher({ ...T, name })).name;

const PENDING = Object.freeze({
  id: 'luangpu-sing',
  name: 'หลวงปู่สิงห์ ขนฺตยาคโม',
  temple: 'วัดป่าสาลวัน จังหวัดนครราชสีมา',
  status: 'pending',
  image: null,
  summary: 'ศิษย์รุ่นแรกในองค์หลวงปู่มั่น',
  sources: [],
});

/** What the editor UI sends back for a stored teacher when nothing is changed. */
function teacherInputFrom(entry) {
  const s = (k) => entry[k] ?? '';
  return {
    name: s('name'), fullName: s('fullName'), role: s('role'), born: s('born'), bornPlace: s('bornPlace'),
    ordained: s('ordained'), died: s('died'), age: s('age'), temple: s('temple'), summary: s('summary'),
    status: entry.status, bioText: paragraphsToText(entry.bio).text, teachingText: paragraphsToText(entry.teaching).text,
    works: entry.works ?? [], disciples: entry.disciples ?? [], sources: entry.sources ?? [],
  };
}

// ---------------------------------------------------------------- ids

describe('validateId', () => {
  test('accepts the id rule, 3-60 characters for teachers and 3-80 for articles', () => {
    for (const id of ['abc', 'luangpu-mun', 'jmcr-9-3-836', 'a1-b2-c3', '123', 'a'.repeat(60)]) {
      assert.equal(validateId(id, 'teachers'), true, id);
    }
    assert.equal(validateId('a'.repeat(61), 'teachers'), false);
    assert.equal(validateId('a'.repeat(80), 'academic'), true);
    assert.equal(validateId('a'.repeat(81), 'academic'), false);
  });

  test('refuses everything else, including traversal and look-alikes', () => {
    const bad = ['', 'ab', 'Abc', 'ABC', 'a_b', '-abc', 'abc-', 'a--b', 'a.b', '../x', 'a/b', 'a b', ' abc', 'abc ', 'abc\n',
      'กขค', 'abc\u{200B}', 'abc\x00', 'ａｂｃ', null, undefined, 123, ['abc'], { id: 'abc' }];
    for (const id of bad) {
      assert.equal(validateId(id, 'teachers'), false, JSON.stringify(id));
      assert.equal(validateId(id, 'academic'), false, JSON.stringify(id));
    }
  });

  test('an unknown kind is a programming error', () => {
    assert.throws(() => validateId('abc', 'teacher'), TypeError);
    assert.throws(() => validateId('abc', 'toString'), TypeError);
  });
});

// ---------------------------------------------------------------- normalization

describe('string normalization', () => {
  test('NFC', () => {
    assert.equal(teacherName('Cafe\u{301}'), 'Caf\u{E9}');
    const thai = 'หลวงปู่มั่น ภูริทตฺโต';
    assert.equal(teacherName(thai), thai);
    const decomposed = ok(createTeacher({ ...T, summary: 'A\u{30A}ngstro\u{308}m' })).summary;
    assert.equal(decomposed, 'A\u{30A}ngstro\u{308}m'.normalize('NFC'));
    assert.equal(decomposed.normalize('NFC'), decomposed);
  });

  test('C0 and C1 controls and DEL are removed; tabs and line breaks become spaces in single-line fields', () => {
    assert.equal(teacherName('a\x00b\x07c\x1Fd\x7Fe\x80f\x9Fg'), 'abcdefg');
    assert.equal(teacherName('a\tb\nc\r\nd\re\vf\fg\x85h'), 'a b c d e f g h');
    assert.equal(teacherName('a\u{2028}b\u{2029}c'), 'a b c');
  });

  test('\\n is kept only in the multi-paragraph fields', () => {
    const v = ok(createTeacher({ ...T, bioText: 'a\x00\nb\n\n\tc\x1F', summary: 'x\ny' }));
    assert.equal(v.bio, '<p>a b</p>\n<p>c</p>');
    assert.equal(v.summary, 'x y');
    const sep = ok(createTeacher({ ...T, bioText: 'a\u{2028}b\u{2029}c\x85d' }));
    assert.equal(sep.bio, '<p>a b</p>\n<p>c d</p>');
  });

  test('bidi controls U+202A-U+202E and U+2066-U+2069 are removed', () => {
    assert.equal(teacherName('a\u{202A}b\u{202B}c\u{202C}d\u{202D}e\u{202E}f\u{2066}g\u{2067}h\u{2068}i\u{2069}j'), 'abcdefghij');
    assert.equal(ok(createTeacher({ ...T, bioText: 'x\u{202E}y' })).bio, '<p>xy</p>');
  });

  test('unpaired surrogates become U+FFFD; valid pairs are kept', () => {
    assert.equal(teacherName('a\uD800b'), 'a\u{FFFD}b');
    assert.equal(teacherName('a\uDC00b'), 'a\u{FFFD}b');
    assert.equal(teacherName('a\uDC00\uD800b'), 'a\u{FFFD}\u{FFFD}b');
    assert.equal(teacherName('ok 😀'), 'ok \u{1F600}');
    assert.equal(teacherName('end\uD83D'), 'end\u{FFFD}');
  });

  test('trim, collapse whitespace runs, drop a stray BOM', () => {
    assert.equal(teacherName('   หลวงปู่    ทดสอบ  '), 'หลวงปู่ ทดสอบ');
    assert.equal(teacherName('a\u{A0}\u{A0}b\u{3000}c'), 'a b c');
    assert.equal(teacherName('\u{FEFF}a\u{FEFF}b'), 'ab');
    assert.equal(ok(createTeacher({ ...T, bioText: '  \n\n  a  \n\n  ' })).bio, '<p>a</p>');
  });

  test('numbers and booleans are turned into text; objects and arrays are refused', () => {
    assert.equal(teacherName(123), '123');
    assert.deepEqual(fields(createTeacher({ ...T, name: {} })), { name: 'รูปแบบข้อมูลไม่ถูกต้อง' });
    assert.deepEqual(fields(createTeacher({ ...T, name: ['x'] })), { name: 'รูปแบบข้อมูลไม่ถูกต้อง' });
    // From JSON, toString can be data; it must not crash the check.
    const hostile = JSON.parse('{"toString": "x", "valueOf": 1}');
    assert.deepEqual(fields(createTeacher({ ...T, summary: hostile })), { summary: 'รูปแบบข้อมูลไม่ถูกต้อง' });
  });

  test('the result is stable: normalizing again changes nothing', () => {
    const messy = ' \u{FEFF}Cafe\u{301}\t\u{202E}x\uD800  y\u{2028}z ';
    const once = teacherName(messy);
    assert.equal(teacherName(once), once);
    assert.equal(once.normalize('NFC'), once);
  });
});

// ---------------------------------------------------------------- links

describe('https links', () => {
  const sourceUrl = (url) => createTeacher({ ...T, sources: [{ title: 'แหล่ง', url }] });

  test('accepts https links and stores them as typed', () => {
    for (const url of [
      'https://example.com',
      'https://example.com/path?q=1&r=2#frag',
      'HTTPS://Example.com/X',
      "https://en.wikipedia.org/wiki/O'Brien",
      'https://th.wikipedia.org/wiki/หลวงปู่มั่น_ภูริทตฺโต',
      'https://example.com:8443/',
    ]) {
      assert.equal(ok(sourceUrl(url)).sources[0].url, url, url);
    }
    assert.equal(ok(sourceUrl('  https://example.com/a  ')).sources[0].url, 'https://example.com/a');
  });

  test('refuses other schemes, relative links, credentials, unsafe characters and long links', () => {
    const cases = {
      'http://example.com': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
      'javascript:alert(1)': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
      'JavaScript:alert(1)//https://x': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
      'data:text/html;base64,PHNjcmlwdD4=': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
      'vbscript:msgbox(1)': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
      'ftp://example.com/x': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
      'mailto:a@example.com': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
      '//example.com/x': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
      '/relative/path': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
      'example.com': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
      'https://': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
      // new URL() reads these as https://host, but a browser resolves them against the page,
      // so the published link would point into kammathanclub.com.
      'https:/example.com/x': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
      'https:example.com/x': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
      'HTTPS:/example.com': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
      'https:.': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
      'https:/so07.tci-thaijo.org/index.php/JMCR/article/view/10373': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
      // A browser reads these as https://example.com, but exactly two slashes belong after "https:".
      'https:///example.com/x': 'หลัง https: ต้องมีเครื่องหมาย / สองตัวพอดี กรุณาลบ / ที่เกินมาออก',
      'HTTPS:////example.com': 'หลัง https: ต้องมีเครื่องหมาย / สองตัวพอดี กรุณาลบ / ที่เกินมาออก',
      'https://user:pass@example.com/': 'ลิงก์ต้องไม่มีชื่อผู้ใช้หรือรหัสผ่าน',
      'https://user@example.com/': 'ลิงก์ต้องไม่มีชื่อผู้ใช้หรือรหัสผ่าน',
      'https://trusted.example@evil.example/': 'ลิงก์ต้องไม่มีชื่อผู้ใช้หรือรหัสผ่าน',
      'https://example.com/a b': 'ลิงก์มีช่องว่างหรือเครื่องหมายที่ใช้ในลิงก์ไม่ได้',
      'https://example.com/"onmouseover="alert(1)': 'ลิงก์มีช่องว่างหรือเครื่องหมายที่ใช้ในลิงก์ไม่ได้',
      'https://example.com/<script>': 'ลิงก์มีช่องว่างหรือเครื่องหมายที่ใช้ในลิงก์ไม่ได้',
      'https://example.com/`x`': 'ลิงก์มีช่องว่างหรือเครื่องหมายที่ใช้ในลิงก์ไม่ได้',
      'https:\\\\evil.example\\x': 'ลิงก์มีช่องว่างหรือเครื่องหมายที่ใช้ในลิงก์ไม่ได้',
      'java\tscript:alert(1)': 'ลิงก์มีช่องว่างหรือเครื่องหมายที่ใช้ในลิงก์ไม่ได้',
      ['https://example.com/' + 'a'.repeat(1981)]: 'ลิงก์ยาวเกิน 2,000 ตัวอักษร',
    };
    for (const [url, message] of Object.entries(cases)) {
      assert.deepEqual(fields(sourceUrl(url)), { 'sources.0.url': message }, url);
      assert.deepEqual(fields(createArticle({ ...A, url })), { url: message }, url);
      assert.deepEqual(fields(createArticle({ ...A, pdf: url })), { pdf: message }, url);
    }
    assert.equal(ok(sourceUrl('https://example.com/' + 'a'.repeat(1980))).sources[0].url.length, 2000);
  });
});

// ---------------------------------------------------------------- teachers

describe('validateTeacher: create', () => {
  test('a minimal new entry gets featured: false and image: null, in canonical key order', () => {
    const v = ok(createTeacher(T));
    assert.deepEqual(v, { id: 'luangpu-test', name: 'หลวงปู่ทดสอบ', featured: false, status: 'pending', image: null });
    assert.deepEqual(Object.keys(v), ['id', 'name', 'featured', 'status', 'image']);
  });

  test('a full new entry is in canonical key order', () => {
    const input = {
      sources: [{ title: 'แหล่ง', url: 'https://example.com' }], disciples: ['ศิษย์'], works: ['งาน'],
      teachingText: 'คำสอน', bioText: 'ประวัติ', summary: 'สรุป', temple: 'วัด', age: 'อายุ', died: 'มรณภาพ',
      ordained: 'อุปสมบท', bornPlace: 'ภูมิลำเนา', born: 'เกิด', role: 'บทบาท', fullName: 'ชื่อเต็ม', name: 'ชื่อ',
      status: 'compiled', id: 'luangpu-test',
    };
    assert.deepEqual(Object.keys(ok(createTeacher(input))), [
      'id', 'name', 'fullName', 'role', 'born', 'bornPlace', 'ordained', 'died', 'age', 'temple',
      'featured', 'status', 'image', 'summary', 'bio', 'teaching', 'works', 'disciples', 'sources',
    ]);
  });

  test('never adds empty optional keys', () => {
    const empty = { fullName: '', role: '  ', born: null, bornPlace: undefined, ordained: '\x00', died: '\u{202E}',
      age: '', temple: '', summary: '', bioText: '\n\n', teachingText: '', works: ['', ' '], disciples: [], sources: [{ title: '', url: '' }, null] };
    assert.deepEqual(Object.keys(ok(createTeacher({ ...T, ...empty }))), ['id', 'name', 'featured', 'status', 'image']);
  });

  test('the id comes from the request path; a different or invalid id is refused', () => {
    assert.equal(ok(createTeacher({ ...T, id: 'luangpu-test' })).id, 'luangpu-test');
    assert.deepEqual(fields(createTeacher({ ...T, id: 'other-id' })), { id: 'รหัสไม่ตรงกับรายการที่กำลังบันทึก กรุณาโหลดหน้าใหม่' });
    assert.deepEqual(fields(createTeacher(T, 'Bad_Id')), { id: 'ใช้ได้เฉพาะ a–z ตัวเลข และขีดกลาง ยาว 3–60 ตัวอักษร' });
    assert.deepEqual(fields(validateTeacher(T, { isCreate: true })), { id: 'ใช้ได้เฉพาะ a–z ตัวเลข และขีดกลาง ยาว 3–60 ตัวอักษร' });
    assert.equal(ok(validateTeacher({ ...T, id: 'from-body' }, { isCreate: true })).id, 'from-body');
    assert.equal(fields(createTeacher(T, 'a'.repeat(61))).id, 'ใช้ได้เฉพาะ a–z ตัวเลข และขีดกลาง ยาว 3–60 ตัวอักษร');
  });

  test('image, featured, raw HTML and unknown input keys are ignored', () => {
    const v = ok(createTeacher({ ...T, image: 'https://evil.example/x.jpg', featured: true, bio: '<script>x</script>',
      teaching: '<b>x</b>', sample: true, hash: 'abc', bioHasMarkup: true, imageUrl: 'x', extra: 1,
      ...JSON.parse('{"__proto__": {"polluted": true}}') }));
    assert.deepEqual(v, { id: 'luangpu-test', name: 'หลวงปู่ทดสอบ', featured: false, status: 'pending', image: null });
    assert.equal({}.polluted, undefined);
    assert.equal(Object.getPrototypeOf(v), Object.prototype);
  });

  test('name and status are required; compiled needs a bio', () => {
    assert.deepEqual(fields(createTeacher({ status: 'pending' })), { name: 'กรุณากรอกชื่อ' });
    assert.deepEqual(fields(createTeacher({ ...T, name: '   ' })), { name: 'กรุณากรอกชื่อ' });
    for (const status of [undefined, '', 'draft', 'Compiled', ['compiled'], 1]) {
      assert.deepEqual(fields(createTeacher({ ...T, status })), { status: 'กรุณาเลือกสถานะ' }, String(status));
    }
    assert.deepEqual(fields(createTeacher({ ...T, status: 'compiled' })), { bioText: 'กรุณากรอกชีวประวัติ หรือเปลี่ยนสถานะเป็น “รอประวัติ”' });
    assert.deepEqual(fields(createTeacher({ ...T, status: 'compiled', bioText: ' \n\n ' })), { bioText: 'กรุณากรอกชีวประวัติ หรือเปลี่ยนสถานะเป็น “รอประวัติ”' });
    assert.equal(ok(createTeacher({ ...T, status: 'compiled', bioText: 'ประวัติ' })).bio, '<p>ประวัติ</p>');
    assert.equal(ok(createTeacher({ ...T, status: ' compiled ', bioText: 'ประวัติ' })).status, 'compiled');
    // A stored status that is no option is not kept, unlike a choice of media, activities and
    // articles (choiceField): the form selects no option, and the editor must choose one.
    const draft = { ...PENDING, status: 'draft' };
    assert.deepEqual(fields(updateTeacher(draft, teacherInputFrom(draft))), { status: 'กรุณาเลือกสถานะ' });
    assert.equal(ok(updateTeacher(draft, { ...teacherInputFrom(draft), status: 'pending' })).status, 'pending');
  });

  test('every single-line limit', () => {
    const limits = { name: 120, fullName: 300, role: 200, born: 120, bornPlace: 300, ordained: 400, died: 300, age: 120, temple: 300, summary: 600 };
    for (const [key, max] of Object.entries(limits)) {
      assert.equal(ok(createTeacher({ ...T, [key]: 'ก'.repeat(max) }))[key].length, max, key);
      const message = fields(createTeacher({ ...T, [key]: 'ก'.repeat(max + 1) }))[key];
      assert.equal(message, `ยาวเกินไป ใส่ได้ไม่เกิน ${max} ตัวอักษร`, key);
    }
  });

  test('bioText and teachingText: 20,000 characters in all and 4,000 per paragraph', () => {
    const para = (n) => 'ก'.repeat(n);
    const fiveParagraphs = Array.from({ length: 5 }, () => para(3998)).join('\n\n'); // 19,998 characters
    for (const key of ['bioText', 'teachingText']) {
      ok(createTeacher({ ...T, [key]: para(4000) }));
      ok(createTeacher({ ...T, [key]: fiveParagraphs }));
      assert.deepEqual(fields(createTeacher({ ...T, [key]: para(4001) })), { [key]: 'มีย่อหน้าที่ยาวเกิน 4,000 ตัวอักษร กรุณาแบ่งเป็นย่อหน้าที่สั้นลง' });
      assert.deepEqual(fields(createTeacher({ ...T, [key]: fiveParagraphs + '\n\nกขค' })), { [key]: 'ยาวเกินไป ใส่ได้ไม่เกิน 20,000 ตัวอักษร' });
      // Lines joined into one paragraph count together.
      assert.deepEqual(fields(createTeacher({ ...T, [key]: para(2500) + '\n' + para(2500) }))[key], 'มีย่อหน้าที่ยาวเกิน 4,000 ตัวอักษร กรุณาแบ่งเป็นย่อหน้าที่สั้นลง');
      assert.deepEqual(fields(createTeacher({ ...T, [key]: { text: 'x' } })), { [key]: 'รูปแบบข้อมูลไม่ถูกต้อง' });
    }
  });

  test('works: 30 items of 400; disciples: 80 items of 120; empty items are dropped', () => {
    for (const [key, maxItems, maxLength] of [['works', 30, 400], ['disciples', 80, 120]]) {
      const full = Array.from({ length: maxItems }, (_, i) => `รายการ ${i}`);
      assert.equal(ok(createTeacher({ ...T, [key]: full }))[key].length, maxItems);
      assert.deepEqual(fields(createTeacher({ ...T, [key]: [...full, 'เกิน'] })), { [key]: `ใส่ได้ไม่เกิน ${maxItems} รายการ` });
      assert.equal(ok(createTeacher({ ...T, [key]: [...full, '', '  ', null] }))[key].length, maxItems, 'empty items do not count');
      assert.deepEqual(ok(createTeacher({ ...T, [key]: ['', ' ก ', null, 'ข'] }))[key], ['ก', 'ข']);
      ok(createTeacher({ ...T, [key]: ['ก'.repeat(maxLength)] }));
      assert.deepEqual(fields(createTeacher({ ...T, [key]: ['ok', 'ก'.repeat(maxLength + 1)] })), { [`${key}.1`]: `ยาวเกินไป ใส่ได้ไม่เกิน ${maxLength} ตัวอักษร` });
      assert.deepEqual(fields(createTeacher({ ...T, [key]: ['ok', { x: 1 }] })), { [`${key}.1`]: 'รูปแบบข้อมูลไม่ถูกต้อง' });
      assert.deepEqual(fields(createTeacher({ ...T, [key]: 'not a list' })), { [key]: 'รูปแบบข้อมูลไม่ถูกต้อง' });
      // A huge list is refused as a whole, without one error per item.
      assert.deepEqual(fields(createTeacher({ ...T, [key]: Array.from({ length: 501 }, () => ({})) })), { [key]: `ใส่ได้ไม่เกิน ${maxItems} รายการ` });
    }
  });

  test('sources: 30 entries of { title (required, 300), url (optional, https) }', () => {
    const src = (i) => ({ title: `แหล่ง ${i}`, url: `https://example.com/${i}` });
    const full = Array.from({ length: 30 }, (_, i) => src(i));
    assert.deepEqual(ok(createTeacher({ ...T, sources: full })).sources, full);
    assert.deepEqual(fields(createTeacher({ ...T, sources: [...full, src(30)] })), { sources: 'ใส่ได้ไม่เกิน 30 รายการ' });
    assert.deepEqual(ok(createTeacher({ ...T, sources: [null, { title: ' ', url: '' }, src(1)] })).sources, [src(1)]);
    // A printed book has no link: the source is its title alone, with no url key.
    assert.deepEqual(ok(createTeacher({ ...T, sources: [{ title: 'ก', url: '' }] })).sources, [{ title: 'ก' }]);
    assert.deepEqual(ok(createTeacher({ ...T, sources: [{ title: 'ก' }] })).sources, [{ title: 'ก' }]);
    assert.deepEqual(ok(createTeacher({ ...T, sources: [{ title: 'ก', url: '  ' }, src(2)] })).sources, [{ title: 'ก' }, src(2)]);
    assert.deepEqual(fields(createTeacher({ ...T, sources: [{ title: 'ก', url: 'https:/x.org' }] })), { 'sources.0.url': 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://' });
    assert.deepEqual(fields(createTeacher({ ...T, sources: [src(0), { title: '', url: 'https://example.com' }] })), { 'sources.1.title': 'กรุณากรอกชื่อแหล่งอ้างอิง' });
    assert.deepEqual(fields(createTeacher({ ...T, sources: [{ title: 'ก'.repeat(301), url: 'https://example.com' }] })), { 'sources.0.title': 'ยาวเกินไป ใส่ได้ไม่เกิน 300 ตัวอักษร' });
    assert.deepEqual(fields(createTeacher({ ...T, sources: ['https://example.com'] })), { 'sources.0': 'รูปแบบข้อมูลไม่ถูกต้อง' });
    assert.deepEqual(fields(createTeacher({ ...T, sources: [{ title: ['x'], url: 'https://example.com' }] })), { 'sources.0.title': 'รูปแบบข้อมูลไม่ถูกต้อง' });
    assert.deepEqual(ok(createTeacher({ ...T, sources: [{ url: 'https://example.com', title: 'ก', note: 'ignored' }] })).sources, [{ title: 'ก', url: 'https://example.com' }]);
  });
});

describe('validateTeacher: update', () => {
  test('a no-op save of a stored entry changes nothing', () => {
    const stored = {
      id: 'luangpu-mun', name: 'หลวงปู่มั่น', fullName: 'ชื่อเต็ม', featured: true, status: 'compiled', image: null,
      summary: 'สรุป', bio: '\n      <p>ย่อหน้า <em>หนึ่ง</em></p>\n      <p>สอง</p>\n    ', teaching: '<p>คำสอน</p>',
      works: [], disciples: ['ศิษย์'], sources: [{ title: 'แหล่ง', url: 'https://th.wikipedia.org/wiki/หลวงปู่มั่น' }],
    };
    const v = ok(updateTeacher(stored, teacherInputFrom(stored)));
    assert.equal(JSON.stringify(v), JSON.stringify(stored));
    // A source added by hand without a link stays as it is, and the entry stays editable.
    const book = { ...stored, sources: [...stored.sources, { title: 'มุตโตทัย (หนังสือฉบับพิมพ์)' }] };
    assert.equal(JSON.stringify(ok(updateTeacher(book, teacherInputFrom(book)))), JSON.stringify(book));
    const edited = ok(updateTeacher(book, { ...teacherInputFrom(book), summary: 'สรุปใหม่' }));
    assert.deepEqual(edited.sources, book.sources);
    assert.equal(edited.summary, 'สรุปใหม่');
    assert.equal(JSON.stringify(ok(updateTeacher(PENDING, teacherInputFrom(PENDING)))), JSON.stringify(PENDING));
  });

  test('an emptied optional field keeps its key, as "" or []', () => {
    const stored = { ...PENDING, fullName: 'ชื่อเต็ม', works: ['งาน'], bio: '<p>ประวัติ</p>' };
    const v = ok(updateTeacher(stored, { ...teacherInputFrom(stored), fullName: '', works: [], bioText: '', summary: ' ' }));
    assert.equal(v.fullName, '');
    assert.deepEqual(v.works, []);
    assert.equal(v.bio, '');
    assert.equal(v.summary, '');
    assert.deepEqual(Object.keys(v), Object.keys(stored));
  });

  test('an empty field the entry does not have is not added', () => {
    const v = ok(updateTeacher(PENDING, { ...teacherInputFrom(PENDING), born: '', works: [], teachingText: '' }));
    assert.deepEqual(Object.keys(v), Object.keys(PENDING));
  });

  test('keys the entry gains go to their canonical place; existing order and unknown keys stay', () => {
    const input = { ...teacherInputFrom(PENDING), fullName: 'ชื่อเต็ม', born: 'เกิด', bioText: 'ประวัติ', works: ['งาน'], disciples: ['ศิษย์'] };
    assert.deepEqual(Object.keys(ok(updateTeacher(PENDING, input))), [
      'id', 'name', 'fullName', 'born', 'temple', 'status', 'image', 'summary', 'bio', 'works', 'disciples', 'sources',
    ]);
    const odd = { name: 'ชื่อ', id: 'odd-order', zeta: 1, status: 'pending', sample: true, image: null };
    const v = ok(updateTeacher(odd, { name: 'ชื่อใหม่', status: 'pending', summary: 'สรุป' }));
    assert.deepEqual(Object.keys(v), ['name', 'id', 'zeta', 'status', 'sample', 'image', 'summary']);
    assert.equal(v.name, 'ชื่อใหม่');
  });

  test('unknown stored keys, image and featured are preserved untouched', () => {
    const stored = { ...PENDING, featured: true, image: 'assets/images/teachers/luangpu-sing-20261130120000.jpg', sample: true, extra: { nested: [1, 'ก'] } };
    const v = ok(updateTeacher(stored, { ...teacherInputFrom(stored), image: null, featured: false, sample: false, extra: 'x', id: 'renamed' }));
    assert.equal(v.image, stored.image);
    assert.equal(v.featured, true);
    assert.equal(v.sample, true);
    assert.deepEqual(v.extra, { nested: [1, 'ก'] });
    assert.notEqual(v.extra, stored.extra, 'the value is a copy');
    assert.equal(v.id, 'luangpu-sing', 'the id never changes');
  });

  test('bio and teaching keep their stored HTML when the text is unchanged', () => {
    const stored = { ...PENDING, status: 'compiled', bio: '\n      <p>ครูสอนว่า <em>พุทโธ</em> &amp; ภาวนา</p>\n      <p>ย่อหน้าสอง</p>\n    ', teaching: '<p><strong>สำคัญ</strong></p>' };
    const view = teacherInputFrom(stored);
    assert.equal(view.bioText, 'ครูสอนว่า พุทโธ & ภาวนา\n\nย่อหน้าสอง');
    const same = ok(updateTeacher(stored, { ...view, summary: 'แก้ช่องอื่น' }));
    assert.equal(same.bio, stored.bio);
    assert.equal(same.teaching, stored.teaching);
    // Whitespace differences, CRLF and an extra blank line do not count as an edit.
    const sloppy = ok(updateTeacher(stored, { ...view, bioText: '  ครูสอนว่า  พุทโธ & ภาวนา \r\n\r\n\r\n ย่อหน้าสอง\n' }));
    assert.equal(sloppy.bio, stored.bio);
    // A real edit stores fresh paragraphs (the <em> is gone, as the UI warns).
    const edited = ok(updateTeacher(stored, { ...view, bioText: 'ครูสอนว่า พุทโธ & ภาวนา\n\nย่อหน้าสอง แก้แล้ว' }));
    assert.equal(edited.bio, '<p>ครูสอนว่า พุทโธ &amp; ภาวนา</p>\n<p>ย่อหน้าสอง แก้แล้ว</p>');
    const editedTeaching = ok(updateTeacher(stored, { ...view, teachingText: 'สำคัญมาก' }));
    assert.equal(editedTeaching.teaching, '<p>สำคัญมาก</p>');
    assert.equal(editedTeaching.bio, stored.bio);
  });

  test('options are checked: create with an entry, update without one, a mismatched id', () => {
    assert.throws(() => validateTeacher(T, { isCreate: true, existing: PENDING, id: 'luangpu-sing' }), TypeError);
    assert.throws(() => validateTeacher(T, { isCreate: false, id: 'luangpu-sing' }), TypeError);
    assert.throws(() => validateTeacher(T), TypeError);
    assert.throws(() => validateTeacher(T, { existing: PENDING, id: 'luangpu-dune' }), TypeError);
    for (const input of [null, 'x', [], 5]) {
      assert.deepEqual(validateTeacher(input, { isCreate: true, id: 'abc' }), { ok: false, fields: { item: 'รูปแบบข้อมูลไม่ถูกต้อง' } });
    }
  });

  test('the stored entry is never modified', () => {
    const stored = structuredClone({ ...PENDING, works: ['ก'] });
    const before = JSON.stringify(stored);
    ok(updateTeacher(stored, { ...teacherInputFrom(stored), works: ['ข'], name: 'ใหม่', bioText: 'ประวัติ' }));
    assert.equal(JSON.stringify(stored), before);
  });
});

// ---------------------------------------------------------------- academic

describe('validateAcademic', () => {
  test('a minimal new article: default type, canonical order, no empty keys', () => {
    const v = ok(createArticle({ title: ' ชื่อ ', journal: 'วารสาร', authors: [{ name: 'ผู้แต่ง' }], volume: '', issue: null,
      published: '2026-06-27', keywords: [], url: '', pdf: '', summary: '', rights: '', titleEn: '', issueMonths: '', pages: '', issn: '' }));
    assert.deepEqual(v, { id: 'jmcr-1-1-1', type: 'บทความวิชาการ', title: 'ชื่อ', authors: [{ name: 'ผู้แต่ง' }], journal: 'วารสาร', published: '2026-06-27' });
    assert.deepEqual(Object.keys(v), ['id', 'type', 'title', 'authors', 'journal', 'published']);
  });

  test('a full article is in canonical order and numbers are stored as numbers', () => {
    const input = {
      rights: 'ลิขสิทธิ์', pdf: 'https://example.com/p', url: 'https://example.com/a', summary: 'สรุป\nหลายบรรทัด',
      keywords: ['คำ'], issn: '2774-0978', published: '2026-06-27', pages: '836–851', issueMonths: 'พ.ค. – มิ.ย. 2569',
      issue: '3', volume: 9, journal: 'วารสาร', authors: [{ affiliation: 'สังกัด', name: 'ชื่อ' }], titleEn: 'Title',
      title: 'ชื่อ', type: 'บทความวิจัย',
    };
    const v = ok(createArticle(input));
    assert.deepEqual(Object.keys(v), ['id', 'type', 'title', 'titleEn', 'authors', 'journal', 'volume', 'issue',
      'issueMonths', 'pages', 'published', 'issn', 'keywords', 'summary', 'url', 'pdf', 'rights']);
    assert.equal(v.volume, 9);
    assert.equal(v.issue, 3);
    assert.equal(v.summary, 'สรุป หลายบรรทัด', 'newlines collapse to spaces');
    assert.deepEqual(v.authors, [{ name: 'ชื่อ', affiliation: 'สังกัด' }]);
  });

  test('title, journal, at least one author and the published date are required', () => {
    const P = { published: A.published };
    assert.deepEqual(fields(createArticle({ ...P, journal: 'ว', authors: A.authors })), { title: 'กรุณากรอกชื่อบทความ' });
    assert.deepEqual(fields(createArticle({ ...P, title: 'ช', authors: A.authors })), { journal: 'กรุณากรอกชื่อวารสาร' });
    assert.deepEqual(fields(createArticle({ ...P, title: 'ช', journal: 'ว' })), { authors: 'กรุณาใส่ผู้แต่งอย่างน้อย 1 คน' });
    assert.deepEqual(fields(createArticle({ ...P, title: 'ช', journal: 'ว', authors: [{ name: '', affiliation: '' }, null] })), { authors: 'กรุณาใส่ผู้แต่งอย่างน้อย 1 คน' });
    // The public citation reads "(<year>)": without a date it would show "()".
    for (const published of [undefined, null, '', '   ']) {
      assert.deepEqual(fields(createArticle({ ...A, published })), { published: 'กรุณาใส่วันที่เผยแพร่' }, String(published));
    }
    assert.deepEqual(fields(createArticle({ ...A, authors: [{ name: '', affiliation: 'สังกัด' }] })), { 'authors.0.name': 'กรุณากรอกชื่อผู้แต่ง' });
    assert.deepEqual(fields(createArticle({ ...A, authors: 'ผู้แต่ง' })), { authors: 'รูปแบบข้อมูลไม่ถูกต้อง' });
  });

  test('every limit', () => {
    const limits = { type: 60, title: 500, titleEn: 500, journal: 200, issueMonths: 100, pages: 40, issn: 60, summary: 3000, rights: 300 };
    for (const [key, max] of Object.entries(limits)) {
      assert.equal(ok(createArticle({ ...A, [key]: 'ก'.repeat(max) }))[key].length, max, key);
      assert.deepEqual(fields(createArticle({ ...A, [key]: 'ก'.repeat(max + 1) })), { [key]: `ยาวเกินไป ใส่ได้ไม่เกิน ${max.toLocaleString('en-US')} ตัวอักษร` }, key);
    }
    const authors = Array.from({ length: 30 }, (_, i) => ({ name: `ผู้แต่ง ${i}` }));
    assert.equal(ok(createArticle({ ...A, authors })).authors.length, 30);
    assert.deepEqual(fields(createArticle({ ...A, authors: [...authors, { name: 'เกิน' }] })), { authors: 'ใส่ได้ไม่เกิน 30 รายการ' });
    assert.deepEqual(fields(createArticle({ ...A, authors: [{ name: 'ก'.repeat(151) }] })), { 'authors.0.name': 'ยาวเกินไป ใส่ได้ไม่เกิน 150 ตัวอักษร' });
    assert.deepEqual(fields(createArticle({ ...A, authors: [{ name: 'ก', affiliation: 'ก'.repeat(301) }] })), { 'authors.0.affiliation': 'ยาวเกินไป ใส่ได้ไม่เกิน 300 ตัวอักษร' });
    const keywords = Array.from({ length: 20 }, (_, i) => `คำ ${i}`);
    assert.equal(ok(createArticle({ ...A, keywords })).keywords.length, 20);
    assert.deepEqual(fields(createArticle({ ...A, keywords: [...keywords, 'เกิน'] })), { keywords: 'ใส่ได้ไม่เกิน 20 รายการ' });
    assert.deepEqual(fields(createArticle({ ...A, keywords: ['ก'.repeat(101)] })), { 'keywords.0': 'ยาวเกินไป ใส่ได้ไม่เกิน 100 ตัวอักษร' });
    assert.equal(fields(createArticle({ ...A }, 'a'.repeat(81))).id, 'ใช้ได้เฉพาะ a–z ตัวเลข และขีดกลาง ยาว 3–80 ตัวอักษร');
    assert.equal(ok(createArticle({ ...A }, 'a'.repeat(80))).id.length, 80);
  });

  test('volume is an integer 1-9999 and issue 1-999, or empty', () => {
    const good = [[1, 1], [9999, 9999], ['9', 9], [' 12 ', 12], ['0009', 9], ['\u{E59}', 9], ['\u{E51}\u{E52}', 12]];
    for (const [value, stored] of good) assert.equal(ok(createArticle({ ...A, volume: value })).volume, stored, String(value));
    for (const value of [0, 10000, -1, 1.5, '1.5', '1e3', 'abc', '9a', true, {}, [], NaN, '1,000']) {
      assert.deepEqual(fields(createArticle({ ...A, volume: value })), { volume: 'กรุณาใส่ตัวเลข 1–9999 หรือเว้นว่างไว้' }, String(value));
    }
    assert.equal(ok(createArticle({ ...A, issue: 999 })).issue, 999);
    assert.deepEqual(fields(createArticle({ ...A, issue: 1000 })), { issue: 'กรุณาใส่ตัวเลข 1–999 หรือเว้นว่างไว้' });
    assert.equal('volume' in ok(createArticle({ ...A, volume: '  ' })), false);
  });

  test('published is a real date from 1900 to 2100', () => {
    for (const date of ['2026-06-27', '1900-01-01', '2100-12-31', '2024-02-29', '2000-02-29']) {
      assert.equal(ok(createArticle({ ...A, published: date })).published, date);
    }
    const message = 'วันที่ไม่ถูกต้อง กรุณาใส่วันที่ที่มีอยู่จริงแบบ ปี-เดือน-วัน (ปี ค.ศ. 1900–2100) เช่น 2026-06-27';
    for (const date of ['1899-12-31', '2101-01-01', '2026-02-29', '1900-02-29', '2100-02-29', '2026-04-31', '2026-13-01',
      '2026-00-10', '2026-01-00', '2026-6-27', '27/06/2026', '2569-06-27', '2026-06-27T00:00:00Z', 'พรุ่งนี้']) {
      assert.deepEqual(fields(createArticle({ ...A, published: date })), { published: message }, date);
    }
    assert.deepEqual(fields(createArticle({ ...A, published: {} })), { published: 'รูปแบบข้อมูลไม่ถูกต้อง' });
  });

  test('update: emptied keys are kept ("" / [] / null), absent ones are not added, unknown keys stay', () => {
    const stored = { id: 'jmcr-9-3-836', type: 'บทความวิชาการ', title: 'ช', authors: [{ name: 'ก', affiliation: 'ข' }], journal: 'ว',
      volume: 9, published: '2026-06-27', keywords: ['คำ'], url: 'https://example.com', sample: true };
    const v = ok(updateArticle(stored, { ...stored, volume: '', issue: '', keywords: [], url: '', pdf: '', type: '' }));
    assert.equal(v.volume, null);
    assert.equal(v.published, '2026-06-27');
    assert.deepEqual(fields(updateArticle(stored, { ...stored, published: '' })), { published: 'กรุณาใส่วันที่เผยแพร่' });
    // An article stored without a date (added by hand) gets one on its next save.
    const { published, ...undated } = stored;
    assert.deepEqual(fields(updateArticle(undated, { ...undated })), { published: 'กรุณาใส่วันที่เผยแพร่' });
    assert.equal(ok(updateArticle(undated, { ...undated, published })).published, published);
    assert.deepEqual(v.keywords, []);
    assert.equal(v.url, '');
    assert.equal(v.type, 'บทความวิชาการ');
    assert.equal(v.sample, true);
    assert.equal('issue' in v, false);
    assert.equal('pdf' in v, false);
    assert.deepEqual(Object.keys(v), Object.keys(stored));
    const noop = ok(updateArticle(stored, { ...stored }));
    assert.equal(JSON.stringify(noop), JSON.stringify(stored));
  });
});

// ---------------------------------------------------------------- secrets and reserved ids

describe('secret-shaped text the editor enters is refused in every text and link field', () => {
  // Built from pieces at run time, so this file holds nothing a secret scan would flag.
  const piece = (...parts) => parts.join('');
  const token = piece('gh', 'p_', 'Ab1Cd2Ef3'.repeat(4));
  const apiKey = piece('AI', 'za', 'Q7'.repeat(17), 'x');
  const keyLink = piece('https://maps.example.com/embed?q=wat&', 'key=', 'abc123');
  // The message names the part to remove: the start of a key or token, or a link parameter.
  const inText = (part) => `ข้อความนี้มีส่วนที่ดูเหมือนรหัสลับ (${part}) กรุณาลบส่วนนั้นออกก่อนบันทึก`;
  const inLink = (part) => `ลิงก์นี้มีส่วนที่ดูเหมือนรหัสลับ (${part}) กรุณาลบส่วนนั้นออกก่อนบันทึก`;
  const start = (secret) => `${secret.slice(0, 16)}…`;
  const TOKEN = inText(start(token));
  const API_KEY = inText(start(apiKey));

  test('teacher: every single-line field, list item, source and paragraph field', () => {
    for (const key of ['name', 'fullName', 'role', 'born', 'bornPlace', 'ordained', 'died', 'age', 'temple', 'summary']) {
      assert.deepEqual(fields(createTeacher({ ...T, [key]: `ข้อความ ${token}` })), { [key]: TOKEN }, key);
    }
    assert.deepEqual(fields(createTeacher({ ...T, works: ['งาน', `ดู ${apiKey}`] })), { 'works.1': API_KEY });
    assert.deepEqual(fields(createTeacher({ ...T, disciples: [token] })), { 'disciples.0': TOKEN });
    assert.deepEqual(fields(createTeacher({ ...T, sources: [{ title: 'แผนที่', url: keyLink }] })), { 'sources.0.url': inLink('key=') });
    assert.deepEqual(fields(createTeacher({ ...T, sources: [{ title: token }] })), { 'sources.0.title': TOKEN });
    assert.deepEqual(fields(createTeacher({ ...T, bioText: `ย่อหน้าแรก\n\n${apiKey}` })), { bioText: API_KEY });
    assert.deepEqual(fields(createTeacher({ ...T, teachingText: `ลิงก์ ${keyLink}` })), { teachingText: inText('key=') });
  });

  test('teacher: what is stored and kept as it is, is not checked again; what the editor changes is', () => {
    // A hand-written bio with the key inside an attribute, which the bio field never shows, and
    // secret-looking values that were stored before (by hand, or before a rule existed).
    const stored = {
      id: 'luangpu-test', name: 'ชื่อ', role: `บทบาท ${token}`, featured: false, status: 'compiled', image: null,
      bio: `<p>ดูแผนที่ <a href="${keyLink.replace('&', '&amp;')}">ที่นี่</a></p>`,
      teaching: `<p>${apiKey}</p>`,
      works: [`งาน ${apiKey}`], disciples: [token],
      sources: [{ title: 'แผนที่', url: keyLink }, { title: 'หนังสือ' }],
    };
    const same = teacherInputFrom(stored);
    assert.equal(same.bioText, 'ดูแผนที่ ที่นี่', 'the attribute is not in the field');
    assert.deepEqual(ok(updateTeacher(stored, same)), stored, 'an unchanged save keeps everything');
    // Saving another field keeps the stored HTML and the other stored values.
    const edited = ok(updateTeacher(stored, { ...same, summary: 'สรุปใหม่' }));
    assert.equal(edited.bio, stored.bio);
    assert.equal(edited.summary, 'สรุปใหม่');
    // Kept list items and source parts stay saveable in any order, beside new ones.
    const reordered = ok(updateTeacher(stored, { ...same, sources: [stored.sources[1], stored.sources[0]], works: ['งานใหม่', ...stored.works] }));
    assert.deepEqual(reordered.sources, [stored.sources[1], stored.sources[0]]);
    // An edited bio is checked, and stored as new paragraphs: the attribute is gone.
    assert.equal(ok(updateTeacher(stored, { ...same, bioText: 'ดูแผนที่ ที่นี่ และที่วัด' })).bio, '<p>ดูแผนที่ ที่นี่ และที่วัด</p>');
    assert.deepEqual(fields(updateTeacher(stored, { ...same, bioText: `ดูแผนที่ ${keyLink}` })), { bioText: inText('key=') });
    // A changed or new value is checked, even when the same text is stored in another field.
    assert.deepEqual(fields(updateTeacher(stored, { ...same, role: `บทบาทใหม่ ${token}` })), { role: TOKEN });
    assert.deepEqual(fields(updateTeacher(stored, { ...same, summary: stored.role })), { summary: TOKEN });
    assert.deepEqual(fields(updateTeacher(stored, { ...same, works: [...stored.works, token] })), { 'works.1': TOKEN });
    assert.deepEqual(fields(updateTeacher(stored, { ...same, sources: [...stored.sources, { title: 'อีกแห่ง', url: `${keyLink}0` }] })),
      { 'sources.2.url': inLink('key=') });
    assert.deepEqual(fields(updateTeacher(stored, { ...same, sources: [{ title: keyLink }] })), { 'sources.0.title': inLink('key=') },
      'a stored url is not a stored title');
  });

  test('article: every text, author, keyword and link field', () => {
    for (const key of ['type', 'title', 'titleEn', 'journal', 'issueMonths', 'issn', 'summary', 'rights']) {
      assert.deepEqual(fields(createArticle({ ...A, [key]: token })), { [key]: TOKEN }, key);
    }
    const refresh = piece('1/', '/0', 'x'.repeat(31));
    assert.deepEqual(fields(createArticle({ ...A, pages: refresh })), { pages: inText(start(refresh)) });
    assert.deepEqual(fields(createArticle({ ...A, authors: [{ name: 'ก', affiliation: apiKey }] })), { 'authors.0.affiliation': API_KEY });
    assert.deepEqual(fields(createArticle({ ...A, keywords: ['คำ', token] })), { 'keywords.1': TOKEN });
    for (const key of ['url', 'pdf']) {
      assert.deepEqual(fields(createArticle({ ...A, [key]: keyLink })), { [key]: inLink('key=') }, key);
      assert.deepEqual(fields(createArticle({ ...A, [key]: piece('https://x.example/f.pdf?X-Amz-', 'Signature=ab12') })),
        { [key]: inLink('X-Amz-Signature=') }, key);
    }
  });

  test('article: stored values kept as they are stay saveable; changed ones are checked', () => {
    const stored = { id: 'jmcr-1-1-1', type: token, title: 'ชื่อบทความ', authors: [{ name: 'ผู้แต่ง', affiliation: apiKey }],
      journal: 'วารสาร', published: '2026-06-27', keywords: [token], url: keyLink };
    const same = { ...stored, volume: '', issue: '' };
    delete same.id;
    assert.deepEqual(ok(updateArticle(stored, same)), stored);
    assert.deepEqual(fields(updateArticle(stored, { ...same, url: `${keyLink}0` })), { url: inLink('key=') });
    assert.deepEqual(fields(updateArticle(stored, { ...same, type: `${token}0` })), { type: inText(start(token)) });
  });

  test('the "sig" of an Azure Storage SAS link is refused in every link and text field', () => {
    const sas = piece('https://acct.blob.core.windows.net/c/b.pdf?sv=2022-11-02&sr=b&sp=r&', 'si', 'g=AbC12dEf');
    assert.deepEqual(fields(createTeacher({ ...T, sources: [{ title: 'ไฟล์', url: sas }] })), { 'sources.0.url': inLink('sig=') });
    assert.deepEqual(fields(createTeacher({ ...T, bioText: `อ่านที่ ${sas}` })), { bioText: inText('sig=') });
    assert.deepEqual(fields(createArticle({ ...A, pdf: sas })), { pdf: inLink('sig=') });
    assert.deepEqual(fields(createArticle({ ...A, keywords: ['คำ', `ไฟล์ ${sas}`] })), { 'keywords.1': inText('sig=') });
    // On an Azure Storage host, a "sig" alone is enough.
    assert.deepEqual(fields(createArticle({ ...A, url: piece('https://acct.blob.core.windows.net/c/b.pdf?', 'si', 'g=x') })),
      { url: inLink('sig=') });
  });

  test('a Service Bus SAS token whose "sig" comes first, and an Azure connection-string key, are refused', () => {
    const sasToken = piece('Shared', 'AccessSignature ', 'si', 'g=AbC12dEf&se=1767225600&skn=RootManage&sr=x');
    assert.deepEqual(fields(createTeacher({ ...T, bioText: `ใส่ค่า ${sasToken}` })), { bioText: inText('sig=') });
    assert.deepEqual(fields(createArticle({ ...A, keywords: [sasToken] })), { 'keywords.0': inText('sig=') });
    const storage = piece('DefaultEndpointsProtocol=https;AccountName=acct;Account', 'Key=', 'Zm9v'.repeat(8), ';EndpointSuffix=core.windows.net');
    const bus = piece('Endpoint=sb://ns.servicebus.windows.net/;SharedAccessKeyName=Root;SharedAccess', 'Key=', 'Zm9v'.repeat(8));
    assert.deepEqual(fields(createArticle({ ...A, summary: storage })), { summary: inText('AccountKey=') });
    assert.deepEqual(fields(createTeacher({ ...T, teachingText: `ย่อหน้าแรก\n\n${bus}` })), { teachingText: inText('SharedAccessKey=') });
    assert.deepEqual(fields(createArticle({ ...A, url: `https://x.example/?cs=${encodeURIComponent(storage)}` })), { url: inLink('AccountKey=') });
  });

  test('an id that looks like a token is refused when the entry is created', () => {
    const slackLike = piece('xo', 'xb-', '1234567890-abcdef');
    assert.deepEqual(fields(createTeacher(T, slackLike)), { id: inText(start(slackLike)) });
  });

  test('ordinary text and links are fine, Google Books links included', () => {
    const books = 'https://books.google.co.th/books?id=Ab12Cd34EfGH&pg=PA15&ots=aBcD12-x9Z&sig=AbC12dEf-g_HiJ3kL&hl=th';
    const v = ok(createArticle({ ...A, keywords: ['keyword', 'token economy'], url: books,
      summary: 'บทความกล่าวถึง API key และ token ในเชิงแนวคิด' }));
    assert.deepEqual(v.keywords, ['keyword', 'token economy']);
    assert.equal(v.url, books);
    assert.deepEqual(ok(createTeacher({ ...T, sources: [{ title: 'หนังสือ', url: books }], bioText: `อ่านได้ที่ ${books}` })).sources,
      [{ title: 'หนังสือ', url: books }]);
  });
});

describe('reserved article ids', () => {
  test('a new article cannot take an id that academic.html already uses', () => {
    const message = 'รหัสนี้ตรงกับชื่อที่หน้าเว็บใช้อยู่แล้ว กรุณาตั้งรหัสอื่น';
    for (const id of ['main', 'site-header', 'site-footer', 'site-nav', 'site-toast', 'academic-list', 'paper-1-title', 'paper-12-title']) {
      assert.deepEqual(fields(createArticle(A, id)), { id: message }, id);
    }
    for (const id of ['paper-title', 'main-street', 'site-toasts', 'paper-1-titles']) assert.equal(ok(createArticle(A, id)).id, id);
    // Teacher ids are never page element ids.
    assert.equal(ok(createTeacher(T, 'site-toast')).id, 'site-toast');
  });
});

// ---------------------------------------------------------------- XSS

describe('XSS attempts in every text field', () => {
  const ATTACKS = [
    '<script>alert(1)</script>',
    '"><img src=x onerror=alert(1)>',
    "'><svg onload=alert(1)>",
    '</p><script>alert(1)</script><p>',
    '<a href="javascript:alert(1)">ลิงก์</a>',
    '&lt;script&gt;alert(1)&lt;/script&gt;',
  ];

  /** Builds the page the way js/teacher.js does: esc() for text fields, bio and teaching as HTML. */
  function renderTeacherLikeSite(t) {
    const esc = escapeHtml;
    const facts = ['fullName', 'born', 'bornPlace', 'ordained', 'died', 'age', 'temple'].map((k) => (t[k] ? `<li>${esc(t[k])}</li>` : '')).join('');
    return `<p>${esc(t.role)}</p><h1>${esc(t.name)}</h1><p>${esc(t.summary)}</p><ul>${facts}</ul>` +
      (t.bio || '') + (t.teaching || '') +
      (t.works || []).map((w) => `<li>${esc(w)}</li>`).join('') +
      (t.disciples || []).map((d) => `<span>${esc(d)}</span>`).join('') +
      (t.sources || []).map((s) => `<a href="${esc(s.url)}">${esc(s.title)}</a>`).join('');
  }

  /** Every tag in the rendered page is one the renderer itself wrote. */
  function assertOnlyRendererTags(html) {
    for (const [tag] of html.matchAll(/<[^>]*>/g)) {
      assert.match(tag, /^<\/?(?:p|h1|ul|li|span|a)(?: href="https:\/\/example\.com\/[^"<>]*")?>$/, `unexpected tag ${tag} in ${html}`);
    }
  }

  test('teacher: stored HTML is escaped and text fields stay text', () => {
    for (const attack of ATTACKS) {
      const text = `ก ${attack} ข`;
      const input = { status: 'compiled', bioText: `${text}\n\n${text}`, teachingText: text, works: [text], disciples: [text],
        sources: [{ title: text, url: 'https://example.com/x' }] };
      for (const key of ['name', 'fullName', 'role', 'born', 'bornPlace', 'ordained', 'died', 'age', 'temple', 'summary']) input[key] = text;
      const v = ok(createTeacher(input));
      for (const html of [v.bio, v.teaching]) {
        assert.ok(!/[<>"']/.test(html.replace(/<\/?p>/g, '')), html);
        assert.equal(paragraphsToText(html).text.split('\n\n')[0], text);
      }
      for (const key of ['name', 'fullName', 'role', 'born', 'bornPlace', 'ordained', 'died', 'age', 'temple', 'summary']) {
        assert.equal(v[key], text, `${key} is stored as plain text, which the site escapes`);
      }
      assertOnlyRendererTags(renderTeacherLikeSite(v));
    }
  });

  test('article: every field is stored as text, and links must be plain https', () => {
    for (const attack of ATTACKS) {
      const text = `ก ${attack} ข`;
      const input = { authors: [{ name: text, affiliation: text }], keywords: [text], published: A.published };
      for (const key of ['type', 'title', 'titleEn', 'journal', 'issueMonths', 'issn', 'summary', 'rights']) input[key] = text.slice(0, 60);
      input.pages = text.slice(0, 40);
      const v = ok(createArticle(input));
      for (const key of ['type', 'title', 'titleEn', 'journal', 'issueMonths', 'issn', 'summary', 'rights']) assert.equal(v[key], text.slice(0, 60).trim());
      assert.ok(!/[<>"']/.test(escapeHtml(v.title)));
      const url = `https://example.com/${attack}`;
      if (/[\s<>"]/.test(attack)) {
        assert.equal(fields(createArticle({ ...A, url })).url, 'ลิงก์มีช่องว่างหรือเครื่องหมายที่ใช้ในลิงก์ไม่ได้');
      } else {
        assert.equal(ok(createArticle({ ...A, url })).url, url, 'already-escaped text is a harmless path');
      }
    }
  });
});

test('ValidationError carries the fields for a 400 invalid answer', () => {
  const err = new ValidationError({ name: 'กรุณากรอกชื่อ' });
  assert.ok(err instanceof Error);
  assert.equal(err.name, 'ValidationError');
  assert.equal(err.code, 'invalid');
  assert.equal(err.status, 400);
  assert.deepEqual(err.fields, { name: 'กรุณากรอกชื่อ' });
});
