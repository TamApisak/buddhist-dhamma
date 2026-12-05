// The real content files (content/teachers.js, content/academic.js) and tools/content-format.mjs.
// DESIGN.md §8 and §14: the files parse, re-serializing them is byte-identical, and the one-time
// converter keeps the data exactly.
//
// The deploy workflow runs these tests before the admin is deployed, so the tests of the real
// files check only what every save keeps true (the file parses, is canonical, compiles, has valid
// unique ids). Content that editors or hand edits may legitimately change (an empty list, a source
// without a link, an unusual header) must never block a deploy of the admin's code; check reports
// such entries as warnings instead. The validator round trips run on test/fixtures/, frozen copies
// of the content files of 30 Nov 2026.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { KINDS, parseContentFile, serializeContentFile } from '../src/codec.js';
import { paragraphsToText } from '../src/text.js';
import { validateAcademic, validateId, validateTeacher } from '../src/validate.js';
import {
  ADMIN_LINES,
  buildHeader,
  checkText,
  convertText,
  evaluateContentScript,
  sameData,
} from '../tools/content-format.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TOOL = fileURLToPath(new URL('../tools/content-format.mjs', import.meta.url));
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

describe('the real content files', () => {
  for (const [kind, { path: rel, global }] of Object.entries(KINDS)) {
    test(`${rel} parses and re-serializes byte-identically`, () => {
      const text = read(rel);
      const { header, items } = parseContentFile(text, global);
      assert.ok(Array.isArray(items)); // an empty list is valid: the site then shows its empty state
      assert.equal(serializeContentFile(header, global, items), text);
      assert.ok(header.includes(ADMIN_LINES[0]), 'the header says the file is edited through the content admin');
      assert.equal(header.split(ADMIN_LINES[0]).length, 2, 'once');
    });

    test(`${rel}: a browser running the file sees exactly the parsed data`, () => {
      const text = read(rel);
      assert.ok(sameData(evaluateContentScript(text, global, rel), parseContentFile(text, global).items));
    });

    test(`${rel}: ids are valid and unique`, () => {
      const { items } = parseContentFile(read(rel), global);
      const ids = items.map((item) => item.id);
      for (const id of ids) assert.equal(validateId(id, kind), true, id);
      assert.equal(new Set(ids).size, ids.length);
    });

    test(`${rel} passes node --check`, () => {
      const run = spawnSync(process.execPath, ['--check', path.join(ROOT, rel)], { encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
    });
  }

  test('content-format.mjs check passes', () => {
    const run = spawnSync(process.execPath, [TOOL, 'check'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /OK {4}content\/teachers\.js/);
    assert.match(run.stdout, /OK {4}content\/academic\.js/);
  });

});

describe('the content as converted on 30 Nov 2026 (test/fixtures/)', () => {
  const fixture = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');

  test('the fixtures keep the converted header and the note that used to sit inside the list', () => {
    const { header, items } = parseContentFile(fixture('teachers.js'), 'TEACHERS');
    assert.ok(header.startsWith('/* =====') && header.includes('ครูบาอาจารย์ในสายพระกรรมฐานวัดป่า'));
    assert.ok(header.includes('รายการ luangpu-sing ถึง luangta-bua — ศิษย์ในองค์หลวงปู่มั่น: มีเพียงชื่อและวัดที่เกี่ยวข้อง รอประวัติที่ตรวจสอบแล้วจากชมรม'));
    assert.equal(items.length, 12);
    assert.equal(parseContentFile(fixture('academic.js'), 'ACADEMIC').items.length, 1);
  });

  test('saving any real teacher without changes is a no-op', () => {
    const { items } = parseContentFile(fixture('teachers.js'), 'TEACHERS');
    for (const t of items) {
      const s = (k) => t[k] ?? '';
      const input = {
        name: s('name'), fullName: s('fullName'), role: s('role'), born: s('born'), bornPlace: s('bornPlace'),
        ordained: s('ordained'), died: s('died'), age: s('age'), temple: s('temple'), summary: s('summary'), status: t.status,
        bioText: paragraphsToText(t.bio).text, teachingText: paragraphsToText(t.teaching).text,
        works: t.works ?? [], disciples: t.disciples ?? [], sources: t.sources ?? [],
      };
      const r = validateTeacher(input, { existing: t, isCreate: false, id: t.id });
      assert.equal(r.ok, true, `${t.id}: ${JSON.stringify(r.fields)}`);
      assert.equal(JSON.stringify(r.value), JSON.stringify(t), t.id);
    }
  });

  test('saving any real article without changes is a no-op (numbers may come back as text)', () => {
    const { items } = parseContentFile(fixture('academic.js'), 'ACADEMIC');
    for (const a of items) {
      for (const asText of [false, true]) {
        const input = { ...a };
        if (asText) {
          input.volume = a.volume == null ? '' : String(a.volume);
          input.issue = a.issue == null ? '' : String(a.issue);
        }
        const r = validateAcademic(input, { existing: a, isCreate: false, id: a.id });
        assert.equal(r.ok, true, `${a.id}: ${JSON.stringify(r.fields)}`);
        assert.equal(JSON.stringify(r.value), JSON.stringify(a), a.id);
      }
    }
  });
});

// ---------------------------------------------------------------- the converter

const BT = '`';
const LEGACY_TEACHERS = [
  '/* =====================================================================',
  '   ครูบาอาจารย์ (ทดสอบ)',
  '   -------------------------------------------------------------------',
  '   status: "compiled" หรือ "pending"',
  '   ===================================================================== */',
  'window.TEACHERS = [',
  '  {',
  "    id: 'luangpu-a',   // หมายเหตุในรายการ",
  '    name: "หลวงปู่ ก \\"อ้างอิง\\"",',
  '    status: "compiled",',
  '    image: null,',
  `    bio: ${BT}`,
  '      <p>ย่อหน้า "หนึ่ง" มี \'เครื่องหมาย\'</p>',
  '      <p>สอง</p>',
  `    ${BT},`,
  "    works: ['ก', \"ข\",],",
  '    sources: [{ title: "แหล่ง // ไม่ใช่คอมเมนต์", url: "https://example.com/a/*b*/" },],',
  '  },',
  '',
  '  /* ---- กลุ่มรอประวัติ: มีเพียงชื่อ ---- */',
  '  { id: "luangpu-b", name: \'ข\', status: "pending", image: null, sources: [] },',
  '  { id: "luangpu-c", name: \'ค\', status: "pending", image: null, sources: [] },',
  '];',
  '',
].join('\n');

describe('content-format convert', () => {
  test('converts a hand-written file: same data, header kept, comments moved, admin lines added', () => {
    const original = evaluateContentScript(LEGACY_TEACHERS, 'TEACHERS');
    assert.equal(original[0].bio, '\n      <p>ย่อหน้า "หนึ่ง" มี \'เครื่องหมาย\'</p>\n      <p>สอง</p>\n    ');
    const { output, items, notes, kind } = convertText(LEGACY_TEACHERS, 'TEACHERS');
    assert.equal(kind, 'legacy');
    assert.ok(sameData(items, original));
    assert.deepEqual(notes, [
      'ในรายการ luangpu-a — หมายเหตุในรายการ',
      'รายการ luangpu-b ถึง luangpu-c — กลุ่มรอประวัติ: มีเพียงชื่อ',
    ]);
    const parsed = parseContentFile(output, 'TEACHERS');
    assert.ok(sameData(parsed.items, original), 'exactly the same data, whitespace in bio included');
    assert.ok(sameData(evaluateContentScript(output, 'TEACHERS'), original));
    for (const original of LEGACY_TEACHERS.slice(0, LEGACY_TEACHERS.indexOf('window.')).trim().split('\n').slice(0, -1)) {
      assert.ok(parsed.header.includes(original), `header line kept: ${original}`);
    }
    for (const note of notes) assert.ok(parsed.header.includes(note));
    for (const adminLine of ADMIN_LINES) assert.ok(parsed.header.includes(adminLine));
    assert.ok(parsed.header.endsWith('===================================================================== */'));
    // Running it again changes nothing.
    const again = convertText(output, 'TEACHERS');
    assert.equal(again.kind, 'canonical');
    assert.equal(again.output, output);
  });

  test('a valid but non-canonical file is reformatted without changing its data', () => {
    const canonical = convertText(LEGACY_TEACHERS, 'TEACHERS').output;
    const compact = canonical.replace(/\nwindow\.TEACHERS = [\s\S]*$/, '\nwindow.TEACHERS = ' + JSON.stringify(parseContentFile(canonical, 'TEACHERS').items) + ';\n');
    assert.equal(checkText(compact, 'TEACHERS').ok, false);
    const { output, kind } = convertText(compact, 'TEACHERS');
    assert.equal(kind, 'reformatted');
    assert.equal(output, canonical);
  });

  test('refuses files whose data JSON cannot hold, or that do more than set the list', () => {
    const bad = [
      'window.TEACHERS = [{ id: "x", a: undefined }];',
      'window.TEACHERS = [{ id: "x", a: NaN }];',
      'window.TEACHERS = [{ id: "x", f() { return 1; } }];',
      'window.TEACHERS = [{ id: "x", get g() { return 1; } }];',
      'window.TEACHERS = [{ id: "x", __proto__: { bio: "x" } }];',
      'window.TEACHERS = [{ id: "x", d: new Date(0) }];',
      'window.TEACHERS = [1, 2];',
      'window.TEACHERS = [{ id: "x" }];\nwindow.OTHER = 1;',
      'window.TEACHERS = [{ id: "x" }];\nconsole.log(1);',
      'window.TEACHERS = [{ id: "x", t: `${1 + 1}` }];',
      'var a = 1;\nwindow.TEACHERS = [];',
      'window.TEACHERS = [{ id: "x" }]; window.TEACHERS[0].id = "y";',
    ];
    for (const text of bad) assert.throws(() => convertText(text, 'TEACHERS'), Error, text);
  });

  test('checkText reports the format problem', () => {
    const canonical = convertText(LEGACY_TEACHERS, 'TEACHERS').output;
    assert.deepEqual(checkText(canonical, 'TEACHERS'), { ok: true, count: 3 });
    assert.equal(checkText(canonical + '\n', 'TEACHERS').ok, false);
    const legacy = checkText(LEGACY_TEACHERS, 'TEACHERS');
    assert.equal(legacy.ok, false);
    assert.match(legacy.problem, /not valid JSON/);
  });

  test('buildHeader is idempotent and handles other header shapes', () => {
    const h = buildHeader('/* =====\n   หัว\n   ===== */');
    assert.equal(buildHeader(h), h);
    const short = buildHeader('/* หัวสั้น */');
    assert.ok(short.startsWith('/* หัวสั้น') && short.endsWith('*/') && short.includes(ADMIN_LINES[0]));
    const fresh = buildHeader(null, ['หมายเหตุ']);
    for (const header of [short, fresh]) {
      assert.ok(parseContentFile(serializeContentFile(header, 'TEACHERS', []), 'TEACHERS'));
    }
    assert.ok(buildHeader('/* x */', ['มี */ ในข้อความ']).length > 0);
  });

  /** The content files a test does not care about: valid, empty lists. */
  const writeOtherKinds = (root, skip) => {
    for (const { path: rel, global } of Object.values(KINDS)) {
      if (skip.includes(global)) continue;
      writeFileSync(path.join(root, rel), serializeContentFile(buildHeader('/* ทดสอบ */'), global, []));
    }
  };

  test('the command converts files in place, verifies them, and a second run changes nothing', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'content-format-test-'));
    try {
      mkdirSync(path.join(root, 'content'));
      const legacyAcademic = 'window.ACADEMIC = [\n  { id: "jmcr-1-2-3", title: \'ชื่อ\', volume: 9, authors: [{ name: "ก" }], },\n];\n';
      writeFileSync(path.join(root, 'content/teachers.js'), LEGACY_TEACHERS);
      writeFileSync(path.join(root, 'content/academic.js'), legacyAcademic);
      writeOtherKinds(root, ['TEACHERS', 'ACADEMIC']);
      const dry = spawnSync(process.execPath, [TOOL, 'convert', '--dry-run', '--root', root], { encoding: 'utf8' });
      assert.equal(dry.status, 0, dry.stdout + dry.stderr);
      assert.equal(readFileSync(path.join(root, 'content/teachers.js'), 'utf8'), LEGACY_TEACHERS, 'a dry run writes nothing');

      const run = spawnSync(process.execPath, [TOOL, 'convert', '--root', root], { encoding: 'utf8' });
      assert.equal(run.status, 0, run.stdout + run.stderr);
      assert.match(run.stdout, /DONE {2}content\/teachers\.js: legacy -> canonical/);
      const teachers = readFileSync(path.join(root, 'content/teachers.js'), 'utf8');
      const academic = readFileSync(path.join(root, 'content/academic.js'), 'utf8');
      assert.ok(sameData(parseContentFile(teachers, 'TEACHERS').items, evaluateContentScript(LEGACY_TEACHERS, 'TEACHERS')));
      assert.ok(sameData(parseContentFile(academic, 'ACADEMIC').items, evaluateContentScript(legacyAcademic, 'ACADEMIC')));
      assert.ok(parseContentFile(academic, 'ACADEMIC').header.includes(ADMIN_LINES[0]), 'a file without a header gets one');

      const second = spawnSync(process.execPath, [TOOL, 'convert', '--root', root], { encoding: 'utf8' });
      assert.equal(second.status, 0);
      assert.match(second.stdout, /SAME {2}content\/teachers\.js/);
      assert.equal(readFileSync(path.join(root, 'content/teachers.js'), 'utf8'), teachers);

      writeFileSync(path.join(root, 'content/academic.js'), academic.replace('"title"', 'title'));
      const check = spawnSync(process.execPath, [TOOL, 'check', '--root', root], { encoding: 'utf8' });
      assert.equal(check.status, 1);
      assert.match(check.stdout, /FAIL {2}content\/academic\.js/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('check warns about entries the admin could not save as they are, and never fails for them', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'content-format-check-'));
    const check = () => spawnSync(process.execPath, [TOOL, 'check', '--root', root], { encoding: 'utf8' });
    try {
      mkdirSync(path.join(root, 'content'));
      const header = buildHeader('/* ทดสอบ */');
      const teachers = [
        { id: 'luangpu-a', name: 'ก', featured: false, status: 'pending', image: null, sources: [{ title: 'หนังสือฉบับพิมพ์' }] },
        { id: 'luangpu-b', name: 'ข  ค', featured: false, status: 'pending', image: null }, // two spaces: rewritten on save
      ];
      writeFileSync(path.join(root, 'content/teachers.js'), serializeContentFile(header, 'TEACHERS', teachers));
      // Every article deleted through the admin: a valid, empty list.
      writeFileSync(path.join(root, 'content/academic.js'), serializeContentFile(header, 'ACADEMIC', []));
      writeOtherKinds(root, ['TEACHERS', 'ACADEMIC']);
      let run = check();
      assert.equal(run.status, 0, run.stdout + run.stderr);
      assert.match(run.stdout, /OK {4}content\/academic\.js \(0 รายการ\)/);
      assert.match(run.stdout, /WARN {2}content\/teachers\.js: luangpu-b: the admin would rewrite this entry on its next save/);
      assert.ok(!run.stdout.includes('luangpu-a'), 'a source without a link is fine');

      const article = { id: 'jmcr-1-1-1', type: 'บทความวิชาการ', title: 'ช', authors: [{ name: 'ก' }], journal: 'ว',
        published: '2026-01-01', url: 'http://insecure.example' };
      writeFileSync(path.join(root, 'content/academic.js'), serializeContentFile(header, 'ACADEMIC', [article]));
      run = check();
      assert.equal(run.status, 0, run.stdout + run.stderr);
      assert.match(run.stdout, /WARN {2}content\/academic\.js: jmcr-1-1-1: \{"url":"กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https:\/\/"\}/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
