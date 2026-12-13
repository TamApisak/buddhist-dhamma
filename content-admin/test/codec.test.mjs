// Tests for src/codec.js: the canonical content-file format (DESIGN.md §8).
// Invisible characters are written as \u{…} or \x.. escapes, never raw.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import vm from 'node:vm';
import { entryHash, FormatError, KEY_ORDER, KINDS, orderKeys, parseContentFile, serializeContentFile } from '../src/codec.js';

const HEADER = '/* =====\n   ทดสอบส่วนหัว\n   ===== */';
const wrap = (json, globalName = 'TEACHERS', header = HEADER) => `${header}\nwindow.${globalName} = ${json};\n`;

function assertFormatError(text, globalName = 'TEACHERS') {
  assert.throws(
    () => parseContentFile(text, globalName),
    (err) => err instanceof FormatError && err.code === 'format' && err.status === 409,
    `should be a FormatError: ${JSON.stringify(text).slice(0, 120)}`,
  );
}

test('KINDS names the content files and their globals', () => {
  assert.deepEqual(KINDS, {
    teachers: { path: 'content/teachers.js', global: 'TEACHERS' },
    academic: { path: 'content/academic.js', global: 'ACADEMIC' },
    journals: { path: 'content/journals.js', global: 'JOURNALS' },
    media: { path: 'content/media.js', global: 'MEDIA' },
    activities: { path: 'content/activities.js', global: 'ACTIVITIES' },
    articles: { path: 'content/articles.js', global: 'ARTICLES' },
    teachings: { path: 'content/teachings.js', global: 'TEACHINGS' },
    'club-journal': { path: 'content/club-journal.js', global: 'CLUB_JOURNAL' },
    'home-banner': { path: 'content/home-banner.js', global: 'HOME_BANNER' },
    'site-text': { path: 'content/site-text.js', global: 'SITE_TEXT' },
    'page-text': { path: 'content/page-text.js', global: 'PAGE_TEXT' },
    'journal-text': { path: 'content/journal-text.js', global: 'JOURNAL_TEXT' },
  });
  assert.ok(Object.isFrozen(KINDS) && Object.values(KINDS).every((k) => Object.isFrozen(k)));
  assert.deepEqual(Object.keys(KEY_ORDER), Object.keys(KINDS), 'every kind has a canonical key order');
});

test('KEY_ORDER is the canonical order from the design', () => {
  assert.deepEqual(KEY_ORDER.teachers, [
    'id', 'name', 'fullName', 'role', 'born', 'bornPlace', 'ordained', 'died', 'age', 'temple',
    'featured', 'status', 'image', 'summary', 'bio', 'teaching', 'works', 'disciples', 'sources',
  ]);
  assert.deepEqual(KEY_ORDER.academic, [
    'id', 'type', 'title', 'titleEn', 'authors', 'journal', 'volume', 'issue', 'issueMonths', 'pages',
    'published', 'issn', 'keywords', 'summary', 'url', 'pdf', 'rights',
  ]);
  // The order of content/club-journal.js as it was written by hand (2a230bb).
  assert.deepEqual(KEY_ORDER['club-journal'], ['id', 'volume', 'number', 'year', 'months', 'scene', 'link', 'contents']);
});

test('serializeContentFile follows the formula exactly', () => {
  const items = [{ id: 'a-1', name: 'ก' }, { id: 'b-2', list: [1, 2], nested: { x: null } }];
  const out = serializeContentFile(HEADER + '  \n\n', 'TEACHERS', items);
  assert.equal(out, HEADER + '\n' + 'window.TEACHERS = ' + JSON.stringify(items, null, 2) + ';\n');
  assert.equal(serializeContentFile(HEADER, 'ACADEMIC', []), HEADER + '\nwindow.ACADEMIC = [];\n');
});

test('round trip: parse(serialize(x)) deep-equals x, and re-serializing is byte-identical', () => {
  const samples = [
    [],
    [{}],
    [
      {
        id: 'quotes',
        text: 'มี "คำพูด" \\ แบ็กสแลช </script> <!-- และ --> window.TEACHERS = [ ในข้อความ',
        int: 9,
        float: 1.5,
        yes: true,
        no: false,
        nothing: null,
        list: [],
        nested: { a: [1, { b: 'c' }], empty: {} },
      },
    ],
    [{ id: 'odd-characters', s: '😀 \u{2028} \u{2029} \u{FEFF} \x00 \x1F \u{FFFD} \u{202E}' }],
    [{ id: 'line-start', s: '\u{2028}window.TEACHERS = [1];' }],
  ];
  for (const items of samples) {
    for (const globalName of ['TEACHERS', 'ACADEMIC']) {
      const text = serializeContentFile(HEADER, globalName, items);
      const parsed = parseContentFile(text, globalName);
      assert.equal(parsed.header, HEADER);
      assert.deepStrictEqual(parsed.items, items);
      assert.equal(serializeContentFile(parsed.header, globalName, parsed.items), text);
      // The file is also a valid classic script that sets the same data (U+2028 included).
      const sandbox = { window: {} };
      vm.runInNewContext(text, sandbox);
      assert.equal(JSON.stringify(sandbox.window[globalName]), JSON.stringify(items));
    }
  }
});

test('parseContentFile accepts whitespace around the header, CRLF and a BOM', () => {
  const crlf = '/* หัว */\r\nwindow.TEACHERS = [\r\n  {"id": "abc"}\r\n];\r\n';
  assert.deepEqual(parseContentFile(crlf, 'TEACHERS'), { header: '/* หัว */', items: [{ id: 'abc' }] });
  const padded = '\u{FEFF}\n  /* หัว */  \n\n\nwindow.TEACHERS = [] ;  \n\n\t';
  assert.deepEqual(parseContentFile(padded, 'TEACHERS'), { header: '/* หัว */', items: [] });
  // Canonical output after a parse of a non-canonical file.
  const { header, items } = parseContentFile(crlf, 'TEACHERS');
  assert.equal(serializeContentFile(header, 'TEACHERS', items), '/* หัว */\nwindow.TEACHERS = [\n  {\n    "id": "abc"\n  }\n];\n');
});

test('the marker may appear inside the data and in the middle of a header line', () => {
  const inData = wrap('[{"s": "window.TEACHERS = [];"}, {"t": "x\\nwindow.TEACHERS = "}]');
  assert.equal(parseContentFile(inData, 'TEACHERS').items.length, 2);
  const inHeader = wrap('[]', 'TEACHERS', '/* ใช้รูปแบบ window.TEACHERS = [ … ]; */');
  assert.equal(parseContentFile(inHeader, 'TEACHERS').header, '/* ใช้รูปแบบ window.TEACHERS = [ … ]; */');
});

test('parseContentFile rejects everything that is not the canonical shape', () => {
  const bad = [
    '',
    'window.TEACHERS = [];\n', // no header
    '// หัว\nwindow.TEACHERS = [];\n', // a line comment is not a block comment
    '/* a */\n/* b */\nwindow.TEACHERS = [];\n', // two comments
    '/* a */ /* b */\nwindow.TEACHERS = [];\n',
    '/* a */\nvar x = 1;\nwindow.TEACHERS = [];\n', // code before the assignment
    'x;\n/* a */\nwindow.TEACHERS = [];\n',
    '/* a \nwindow.TEACHERS = [];\n', // the header is not closed
    '/* a */ b */\nwindow.TEACHERS = [];\n', // "*/" inside the header
    '/*/\nwindow.TEACHERS = [];\n',
    '/* a */\nwindow.ACADEMIC = [];\n', // another global
    '/* a */ window.TEACHERS = [];\n', // the marker does not start a line
    '/* a */\nwindow.TEACHERS=[];\n', // spacing differs from the marker
    '/* a */\nwindow.TEACHERS = [];\nwindow.TEACHERS = [];\n', // the marker twice
    '/*\nwindow.TEACHERS = \n*/\nwindow.TEACHERS = [];\n', // the marker starts a line inside the header
    '/* a */\nwindow.TEACHERS = []\n', // no ";"
    '/* a */\nwindow.TEACHERS = [];;\n',
    '/* a */\nwindow.TEACHERS = [];\nconsole.log(1);\n', // code after
    '/* a */\nwindow.TEACHERS = [];\n// ท้ายไฟล์\n', // comment after
    '/* a */\nwindow.TEACHERS = [];\n/* ท้ายไฟล์ */\n',
    wrap('[{ id: "x" }]'), // JavaScript, not JSON
    wrap(`[{"id": 'x'}]`),
    wrap('[{"id": "x"},]'),
    wrap('[{"id": "x",}]'),
    wrap('[/* comment */ {"id": "x"}]'),
    wrap('[{"id": "x"} // comment\n]'),
    wrap('[{"id": `x`}]'),
    wrap('[{"n": NaN}]'),
    wrap('[{"n": 1e999}]'), // JSON, but too large for JavaScript: read as Infinity, which no save could write back
    wrap('[{"a": {"b": [-1e400]}}]'),
    wrap('[{"n": 0x10}]'),
    wrap('{}'), // not an array
    wrap('"x"'),
    wrap('null'),
    wrap('[1]'), // not objects
    wrap('[null]'),
    wrap('[[]]'),
    wrap('["x"]'),
    wrap('[{"__proto__": {"bio": "<script>x</script>"}}]'), // a browser would set the prototype
    wrap('[{"a": {"b": [{"__proto__": null}]}}]'),
  ];
  for (const text of bad) assertFormatError(text);
  assert.throws(() => parseContentFile(42, 'TEACHERS'), FormatError);
});

test('FormatError for bad JSON points at the file line and never quotes the content', () => {
  const text = wrap('[\n  {"id": "abc", "secret": "ข้อความลับมาก"},\n  {"id": "x" "y": 1}\n]');
  try {
    parseContentFile(text, 'TEACHERS');
    assert.fail('should throw');
  } catch (err) {
    assert.ok(err instanceof FormatError);
    assert.equal(err.name, 'FormatError');
    assert.ok(!err.message.includes('ข้อความลับมาก') && !err.message.includes('"y"'), err.message);
    assert.equal(err.line, 6); // the header takes 3 lines, the marker line is 4
    assert.equal(typeof err.column, 'number');
  }
});

test('a bad globalName is a programming error (TypeError)', () => {
  for (const name of ['', 'a.b', 'TEACHERS; alert(1)', '1x', null]) {
    assert.throws(() => parseContentFile(wrap('[]'), name), TypeError);
    assert.throws(() => serializeContentFile(HEADER, name, []), TypeError);
  }
});

test('serializeContentFile refuses output that would not parse back to the same data', () => {
  const refusedHeaders = ['x', '// a', '/* a */ /* b */', '/* a', '/*/', '/*\nwindow.TEACHERS = \n*/', 7];
  for (const header of refusedHeaders) assert.throws(() => serializeContentFile(header, 'TEACHERS', []), TypeError, String(header));
  const sparse = [];
  sparse[1] = 'x';
  const refusedItems = [
    {},
    'x',
    [null],
    [[]],
    ['x'],
    [{ a: undefined }],
    [{ a: NaN }],
    [{ a: Infinity }],
    [{ a: () => 1 }],
    [{ a: Symbol('s') }],
    [{ a: 10n }],
    [{ a: new Date(0) }],
    [{ a: new Map() }],
    [{ a: sparse }],
    [JSON.parse('{"__proto__": 1}')],
    [{ a: { [Symbol('k')]: 1 } }],
  ];
  for (const items of refusedItems) assert.throws(() => serializeContentFile(HEADER, 'TEACHERS', items), TypeError);
});

test('entryHash is the first 32 hex characters of SHA-256 over JSON.stringify(entry)', async () => {
  const entry = { id: 'luangpu-mun', name: 'หลวงปู่มั่น ภูริทตฺโต', list: [1, 'ก'], n: null };
  const expected = createHash('sha256').update(JSON.stringify(entry), 'utf8').digest('hex').slice(0, 32);
  const promise = entryHash(entry);
  assert.ok(promise instanceof Promise);
  const hash = await promise;
  assert.equal(hash, expected);
  assert.match(hash, /^[0-9a-f]{32}$/);
  assert.equal(await entryHash(structuredClone(entry)), hash, 'stable for equal entries');
  // Key order is part of the stored form, so it changes the hash.
  assert.notEqual(await entryHash({ name: entry.name, id: entry.id, list: entry.list, n: null }), hash);
  assert.notEqual(await entryHash({ ...entry, n: 0 }), hash);
  await assert.rejects(entryHash(undefined), TypeError);
});

test('orderKeys puts canonical keys first, then unknown keys in their existing order', () => {
  const teacher = { sources: [], zeta: 1, name: 'n', id: 'x', bio: 'b', alpha: 2, featured: false, status: 'pending' };
  const ordered = orderKeys(teacher, 'teachers');
  assert.deepEqual(Object.keys(ordered), ['id', 'name', 'featured', 'status', 'bio', 'sources', 'zeta', 'alpha']);
  assert.deepEqual(ordered, teacher);
  assert.deepEqual(Object.keys(teacher), ['sources', 'zeta', 'name', 'id', 'bio', 'alpha', 'featured', 'status'], 'input unchanged');
  assert.notEqual(ordered, teacher);

  const article = { rights: 'r', url: 'u', sample: true, title: 't', id: 'a-b-c', authors: [], type: 'x' };
  assert.deepEqual(Object.keys(orderKeys(article, 'academic')), ['id', 'type', 'title', 'authors', 'url', 'rights', 'sample']);

  // A "__proto__" own key stays an own key and never becomes the prototype.
  const odd = orderKeys(JSON.parse('{"__proto__": {"x": 1}, "id": "abc"}'), 'teachers');
  assert.equal(Object.getPrototypeOf(odd), Object.prototype);
  assert.ok(Object.hasOwn(odd, '__proto__'));
  assert.deepEqual(Object.keys(odd), ['id', '__proto__']);

  assert.throws(() => orderKeys({}, 'teacher'), TypeError);
  assert.throws(() => orderKeys({}, 'constructor'), TypeError);
  assert.throws(() => orderKeys(null, 'teachers'), TypeError);
});
