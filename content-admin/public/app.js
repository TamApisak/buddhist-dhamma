/*
 * ระบบผู้ดูแลเนื้อหา — the editor UI of the content admin (DESIGN.md §13).
 *
 * Editors keep the site's content lists up to date: teacher biographies (content/teachers.js),
 * academic articles (academic.js), the club's own journal with its covers (club-journal.js),
 * journals (journals.js), Dhamma media (media.js), activities (activities.js), Dhamma articles
 * (articles.js), the Buddha's words on the home page (teachings.js) and the banner on top of the
 * home page with its image (home-banner.js). Each kind's form is declared in KINDS and its field specs. Every save goes to the Worker's /api (DESIGN.md §6),
 * which commits to GitHub; the public site redeploys within about 2–10 minutes.
 *
 * Plain ES2022 module: no build step, no dependencies. Two small modules beside it:
 *   rules.js      the Worker's text normalization (cleanLine, cleanText), its link, secret and
 *                 reserved-id rules, the bio HTML it stores (textToParagraphs, checked by
 *                 paragraphsSecretProblem), the article body check (articleBodyCheck, and
 *                 articleTextLength for the counter), the club journal's rules (its months,
 *                 limits, id, year and link), the home page banner's shape (HOME_BANNER) and the
 *                 entries a fixed page links to (linkedFrom), shared with the Worker (src/validate.js)
 *   form-diff.js  comparing form values: which fields the editor changed (for the box after
 *                 "โหลดข้อมูลล่าสุด"), and which bio, teaching or article text the Worker keeps
 *                 as it is stored (sameParagraphs, sameArticleBody)
 * Sections:
 *   1. Constants: server messages, field definitions (the labels of §13.1), limits
 *   2. Small helpers: DOM building, icons, text, dates and links
 *   3. Feedback: announcements, toasts, the confirm dialog, the session banner
 *   4. API client
 *   5. State, data cache and routing (hash routes and the unsaved-change guard)
 *   6. Screens: lists, history, not found, errors
 *   7. The edit form (FormView): fields, repeatable rows, checks, save, delete, conflicts
 *   8. Photos (PhotoPanel): resize in the browser, preview, upload, delete; and the images sent
 *      with a save (CoverField): the club journal's covers (cropped to the cover's shape) and the
 *      home page banner (resized, kept at its own shape), made in the browser
 *   9. Start-up
 *
 * Rules kept throughout:
 *   - data from the API is written only with textContent and attributes, never innerHTML;
 *   - no inline styles or scripts (the CSP allows neither), no third-party requests;
 *   - links built from data must be http(s), commit links must point to github.com;
 *   - every write sends X-Content-Admin: 1 and Content-Type: application/json with same-origin
 *     credentials; every request sends X-Requested-With so Cloudflare Access answers an expired
 *     session with 401 instead of a redirect to its login page.
 */

import {
  ARTICLE_TOPICS, CLUB_JOURNAL_LIMITS, CLUB_JOURNAL_MONTHS, HOME_BANNER, RULE_MESSAGES, articleBodyCheck, articleStoredText,
  articleTextLength, bannerSmallHeight, buddhistYearProblem, cleanLine, cleanText, clubJournalId, issueLinkProblem, linkedFrom,
  paragraphsSecretProblem, reservedIdProblem, secretProblem, sitePathProblem, urlProblem, youtubeIdOf,
  TEXT_FORMATS, TEXT_PAGES, TEXT_REQUIRED, textSlotClean, textSlotProblem,
} from './rules.js';
import {
  displayText, editorChanges, isObject, mergeTyped, paragraphsOf, previousRows, sameParagraphs,
} from './form-diff.js';

/* ======================================================================== 1. constants */

const READ_TIMEOUT_MS = 30000;
const WRITE_TIMEOUT_MS = 90000; // a commit can take a few GitHub round trips and retries
const RETRY_PAUSE_MS = 1500; // before sending a save again whose answer was lost
const LIST_MAX_AGE_MS = 60000; // a list is fetched again after a minute
const TOAST_MS = 7000;

const PHOTO_MAX_SIDE = 800;
const PHOTO_QUALITIES = [0.85, 0.75, 0.65, 0.55];
const PHOTO_MAX_BYTES = 512000; // 500 KB, the server's cap after decoding (DESIGN.md §11)
const PHOTO_MAX_INPUT_BYTES = 40 * 1024 * 1024;
const PHOTO_NOTE_MAX = 300;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

// The club journal's two cover files (DESIGN.md §11.1): JPEGs of exactly these sizes, each at most
// 300 KB (COVER_SIZES and COVER_MAX_BYTES in src/app.js). The picked image is cropped to the
// cover's shape around its middle; a crop of more than COVER_CROP_NOTE of it is pointed out.
const COVER_SIZES = Object.freeze([
  Object.freeze({ key: 'image906', width: 906, height: 1280 }),
  Object.freeze({ key: 'image453', width: 453, height: 640 }),
]);
const COVER_MAX_BYTES = 307200;
const COVER_QUALITIES = [0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55];
const COVER_CROP_NOTE = 0.03;
// The home page banner's two files (DESIGN.md §11.2) have the shape of HOME_BANNER (public/rules.js).
// A picked image outside that shape is cut around its middle; a cut of more than this is pointed out.
const BANNER_CROP_NOTE = 0.005;

/** The server's Thai messages (DESIGN.md §6), used when a response carries none. */
const MESSAGES = Object.freeze({
  not_configured: 'ระบบยังตั้งค่าไม่ครบ กรุณาแจ้งผู้ดูแลระบบ',
  unauthenticated: 'กรุณาเข้าสู่ระบบใหม่',
  not_editor: 'บัญชีอีเมลนี้ยังไม่มีสิทธิ์แก้ไขเนื้อหา',
  csrf: 'คำขอไม่ถูกต้อง กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง',
  too_large: 'ข้อมูลใหญ่เกินกำหนด',
  rate_limited: 'บันทึกครบ 60 ครั้งในหนึ่งชั่วโมงแล้ว กรุณารอไม่เกิน 1 ชั่วโมงแล้วลองใหม่',
  invalid: 'ข้อมูลบางช่องไม่ถูกต้อง',
  exists: 'มีรายการรหัสนี้อยู่แล้ว',
  gone: 'รายการนี้ถูกลบไปแล้ว',
  conflict: 'มีผู้แก้ไขรายการนี้ก่อนคุณ กรุณาโหลดข้อมูลล่าสุด',
  format: 'ไฟล์เนื้อหาถูกแก้ด้วยมือในรูปแบบที่ระบบอ่านไม่ได้ กรุณาแจ้งผู้ดูแลระบบ',
  linked: 'หน้าอื่นของเว็บไซต์มีลิงก์มาที่รายการนี้ จึงลบจากระบบนี้ไม่ได้ ถ้าต้องการลบ กรุณาแจ้งผู้ดูแลระบบ',
  github_auth: 'ระบบบันทึกไม่ได้ เพราะสิทธิ์เข้าถึง GitHub ไม่ถูกต้องหรือหมดอายุ กรุณาแจ้งผู้ดูแลระบบ',
  github_unavailable: 'GitHub ไม่ตอบสนอง กรุณาลองใหม่อีกครั้ง',
  busy: 'มีการบันทึกพร้อมกันหลายรายการ ยังไม่ได้บันทึก กรุณากดบันทึกอีกครั้ง',
  not_found: 'ไม่พบสิ่งที่ขอ',
  internal: 'เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง',
  // Not from the server: the request got no answer (offline, a dropped connection, a timeout).
  network: 'เชื่อมต่อไม่ได้ กรุณาตรวจการเชื่อมต่ออินเทอร์เน็ตแล้วลองอีกครั้ง',
});

/** Codes for an error response without a JSON body (for example a proxy page). */
const STATUS_CODES = Object.freeze({ 400: 'invalid', 404: 'not_found', 409: 'conflict', 413: 'too_large', 429: 'rate_limited' });

const SAVED_MESSAGE = 'บันทึกแล้ว เว็บไซต์จะอัปเดตภายในราว 2–10 นาที';
const UNCHANGED_MESSAGE = 'ไม่มีการเปลี่ยนแปลง ข้อมูลบนเว็บไซต์ยังเหมือนเดิม';
const DELETED_MESSAGE = 'ลบแล้ว เว็บไซต์จะอัปเดตภายในราว 2–10 นาที';
const BUSY_MESSAGE = 'กำลังบันทึก กรุณารอสักครู่';
const PUBLISH_NOTE = 'เมื่อกดบันทึก ข้อมูลจะเผยแพร่เลยโดยไม่มีขั้นตรวจ หน้าเว็บจะเปลี่ยนภายในราว 2–10 นาที';
// A write whose answer was lost twice: it may or may not have been saved.
const UNKNOWN_TITLE = 'ยังไม่ทราบว่าบันทึกสำเร็จหรือไม่';
const UNKNOWN_TEXT = 'การเชื่อมต่อขาดหายระหว่างบันทึก ข้อความที่พิมพ์ไว้ยังอยู่ในหน้านี้ ตรวจการเชื่อมต่ออินเทอร์เน็ตแล้วลองอีกครั้ง ถ้าครั้งก่อนบันทึกสำเร็จแล้ว ระบบจะไม่บันทึกซ้ำ';
// Shown when the stored HTML has a tag other than a plain <p> (italics, a link, a line break, a <p>
// with a class or style…): an edit of the field stores plain paragraphs, without that formatting
// (bioHasMarkup, DESIGN.md §13).
const MARKUP_NOTE = 'ข้อความเดิมมีการจัดรูปแบบ เช่น ตัวเอียงหรือลิงก์ ถ้าแก้ช่องนี้ การจัดรูปแบบเหล่านั้นจะหายไป';
const PARAGRAPH_HINT = 'เว้นบรรทัดว่างระหว่างย่อหน้า';
const LOAD_LATEST = 'โหลดข้อมูลล่าสุด';
const LOADED_LATEST = 'โหลดข้อมูลล่าสุดแล้ว';

const fmtNum = (n) => Number(n).toLocaleString('en-US'); // 20,000 (Arabic digits, like the server)

/** Field messages, worded like the server's validator (src/validate.js) so both read the same. */
const V = Object.freeze({
  tooLong: (n) => `ยาวเกินไป ใส่ได้ไม่เกิน ${fmtNum(n)} ตัวอักษร`,
  tooMany: (n) => `ใส่ได้ไม่เกิน ${fmtNum(n)} รายการ`,
  paragraph: (n) => `มีย่อหน้าที่ยาวเกิน ${fmtNum(n)} ตัวอักษร กรุณาแบ่งเป็นย่อหน้าที่สั้นลง`,
  id: (max) => `ใช้ได้เฉพาะ a–z ตัวเลข และขีดกลาง ยาว 3–${max} ตัวอักษร`,
  compiledNeedsBio: 'กรุณากรอกชีวประวัติ หรือเปลี่ยนสถานะเป็น “รอประวัติ”',
  published: 'วันที่ไม่ถูกต้อง กรุณาใส่แบบ ปี ค.ศ.-เดือน-วัน เช่น 2026-06-27 (ปี 1900–2100)',
  publishedBuddhistYear: 'ปีนี้น่าจะเป็นปี พ.ศ. กรุณาใช้ปี ค.ศ. (ลบ 543) เช่น พ.ศ. 2569 คือ ค.ศ. 2026',
  rights: 'กรุณาติ๊กยืนยันว่าชมรมมีสิทธิ์ใช้รูปนี้',
  noPhoto: 'กรุณาเลือกรูปก่อน',
});

/*
 * Field types:
 *   id          the entry id, typed once when creating (shown read-only afterwards)
 *   line        one line of text
 *   longline    one paragraph of text in a growing box (the server joins line breaks with spaces)
 *   paragraphs  several paragraphs separated by blank lines (bioText, teachingText)
 *   article     an article body: paragraphs with headings, lists and quotes (bodyText, the marks
 *               of articleTextToHtml in rules.js)
 *   url         an https link
 *   youtube     a YouTube link or video id (media)
 *   sitelink    an https link or a page of this site (a journal's related articles)
 *   issuelink   an https link or a file of this site under assets/ (a club journal issue)
 *   int         a whole number, or empty
 *   date        YYYY-MM-DD, or empty
 *   radio       one of `options`
 *   list        repeatable rows of one text each (`item` is line or longline)
 *   pairs       repeatable rows of several texts each (`sub`)
 *   cover       the club journal's cover image (CoverField), sent with the save
 * Optional spec keys: requiredMsg (the field is required; its label says so), requiredIf(item)
 * (the label says so for that entry; validate() has the rule), onlyIf(item) (the field is shown
 * and sent only for such an entry), keepStored (a radio: a stored text that is not an option is
 * offered as an extra option, as the Worker keeps it; choiceField), problem(n) (an int: its
 * message for a number, null when the number is fine), fixed (typed once when creating, shown
 * read-only afterwards, like an id), hint and hint2, defaultNew, markupKey.
 */
const TEACHER_FIELDS = {
  id: { type: 'id', max: 60, label: 'รหัสหน้า (ภาษาอังกฤษ)', hint: 'ใช้ในลิงก์ เช่น luangpu-thet ใช้ a–z ตัวเลข และขีดกลาง ตั้งแล้วเปลี่ยนไม่ได้' },
  name: { type: 'line', max: 120, label: 'ชื่อที่ใช้แสดง', requiredMsg: 'กรุณากรอกชื่อ' },
  fullName: { type: 'longline', max: 300, label: 'ชื่อเต็มหรือสมณศักดิ์' },
  role: { type: 'longline', max: 200, label: 'บทบาท (แสดงเหนือชื่อ)' },
  born: { type: 'line', max: 120, label: 'เกิด' },
  bornPlace: { type: 'longline', max: 300, label: 'ภูมิลำเนา' },
  ordained: { type: 'longline', max: 400, label: 'อุปสมบท' },
  died: { type: 'longline', max: 300, label: 'มรณภาพ' },
  age: { type: 'line', max: 120, label: 'อายุและพรรษา' },
  temple: { type: 'longline', max: 300, label: 'วัด' },
  summary: { type: 'longline', max: 600, rows: 3, label: 'สรุปสั้น ๆ' },
  status: {
    type: 'radio',
    label: 'สถานะ',
    requiredMsg: 'กรุณาเลือกสถานะ',
    defaultNew: 'pending',
    options: [
      { value: 'compiled', title: 'มีประวัติแล้ว:', desc: 'แสดงหน้าประวัติเต็ม' },
      { value: 'pending', title: 'รอประวัติ:', desc: 'แสดงเฉพาะชื่อและวัด' },
    ],
  },
  bioText: { type: 'paragraphs', max: 20000, paraMax: 4000, rows: 8, label: 'ชีวประวัติโดยย่อ', hint: PARAGRAPH_HINT, markupKey: 'bioHasMarkup' },
  teachingText: { type: 'paragraphs', max: 20000, paraMax: 4000, rows: 6, label: 'แนวทางคำสอน', hint: PARAGRAPH_HINT, markupKey: 'teachingHasMarkup' },
  works: {
    type: 'list', item: 'longline', itemMax: 400, maxItems: 30,
    label: 'คำสอนที่บันทึกไว้เป็นลายลักษณ์อักษร', itemName: 'รายการ', addLabel: 'เพิ่มรายการ',
  },
  disciples: {
    type: 'list', item: 'line', itemMax: 120, maxItems: 80,
    label: 'ศิษย์สำคัญ', itemName: 'ชื่อศิษย์', addLabel: 'เพิ่มชื่อศิษย์',
  },
  sources: {
    type: 'pairs', maxItems: 30,
    label: 'แหล่งอ้างอิง', hint: 'ชื่อแหล่งอ้างอิง และลิงก์ (https) ถ้ามี', itemName: 'แหล่งอ้างอิง', addLabel: 'เพิ่มแหล่งอ้างอิง',
    sub: [
      { key: 'title', type: 'longline', max: 300, label: 'ชื่อแหล่งอ้างอิง', requiredMsg: 'กรุณากรอกชื่อแหล่งอ้างอิง' },
      // A printed book may have no link; the site then shows the title alone.
      { key: 'url', type: 'url', label: 'ลิงก์ (https) ถ้ามี' },
    ],
  },
};

const ACADEMIC_FIELDS = {
  id: { type: 'id', max: 80, label: 'รหัสบทความ (ภาษาอังกฤษ)', hint: 'เช่น jmcr-9-3-836' },
  type: { type: 'line', max: 60, label: 'ประเภท', defaultNew: 'บทความวิชาการ', hint: 'ถ้าเว้นว่าง ระบบจะใช้ “บทความวิชาการ”' },
  title: { type: 'longline', max: 500, label: 'ชื่อบทความ (ภาษาไทย)', requiredMsg: 'กรุณากรอกชื่อบทความ' },
  titleEn: { type: 'longline', max: 500, label: 'ชื่อบทความ (ภาษาอังกฤษ)', lang: 'en' },
  authors: {
    type: 'pairs', maxItems: 30, minItems: 1, minMsg: 'กรุณาใส่ผู้แต่งอย่างน้อย 1 คน',
    label: 'ผู้แต่ง', hint: 'ชื่อ + สังกัด', itemName: 'ผู้แต่ง', addLabel: 'เพิ่มผู้แต่ง',
    sub: [
      { key: 'name', type: 'line', max: 150, label: 'ชื่อผู้แต่ง', requiredMsg: 'กรุณากรอกชื่อผู้แต่ง' },
      { key: 'affiliation', type: 'longline', max: 300, label: 'สังกัด' },
    ],
  },
  journal: { type: 'line', max: 200, label: 'ชื่อวารสาร', requiredMsg: 'กรุณากรอกชื่อวารสาร' },
  volume: { type: 'int', max: 9999, label: 'ปีที่', msg: 'กรุณาใส่ตัวเลข 1–9999 หรือเว้นว่างไว้' },
  issue: { type: 'int', max: 999, label: 'ฉบับที่', msg: 'กรุณาใส่ตัวเลข 1–999 หรือเว้นว่างไว้' },
  pages: { type: 'line', max: 40, label: 'เลขหน้า' },
  issueMonths: { type: 'line', max: 100, label: 'ช่วงเดือนของฉบับ' },
  // Required: the site's citation reads "(year)", which would show "()" without a date.
  published: { type: 'date', label: 'วันที่เผยแพร่', requiredMsg: 'กรุณาใส่วันที่เผยแพร่' },
  issn: { type: 'line', max: 60, label: 'ISSN', lang: 'en' },
  keywords: {
    type: 'list', item: 'line', itemMax: 100, maxItems: 20,
    label: 'คำสำคัญ', itemName: 'คำสำคัญ', addLabel: 'เพิ่มคำสำคัญ',
  },
  summary: {
    type: 'longline', max: 3000, rows: 6, label: 'สาระสำคัญโดยสรุป',
    hint: 'สรุปด้วยถ้อยคำของชมรมเอง อย่าคัดลอกบทคัดย่อของวารสาร', hint2: 'ข้อความทั้งหมดจะแสดงเป็นย่อหน้าเดียว',
  },
  url: { type: 'url', label: 'ลิงก์หน้าบทความ' },
  pdf: { type: 'url', label: 'ลิงก์หน้าเปิดอ่าน PDF บนเว็บไซต์ของวารสาร' },
  rights: { type: 'longline', max: 300, label: 'ข้อความลิขสิทธิ์' },
};

const JOURNAL_FIELDS = {
  id: { type: 'id', max: 60, label: 'รหัสวารสาร (ภาษาอังกฤษ)', hint: 'เช่น jmcr ใช้ a–z ตัวเลข และขีดกลาง ตั้งแล้วเปลี่ยนไม่ได้' },
  name: { type: 'longline', max: 300, label: 'ชื่อวารสาร (ภาษาไทย)', requiredMsg: 'กรุณากรอกชื่อวารสาร' },
  nameEn: { type: 'longline', max: 300, label: 'ชื่อวารสาร (ภาษาอังกฤษ)', lang: 'en' },
  office: { type: 'longline', max: 300, label: 'ที่ตั้งหรือกองบรรณาธิการ' },
  issn: { type: 'line', max: 120, label: 'ISSN' },
  frequency: { type: 'line', max: 120, label: 'กำหนดออก', hint: 'เช่น ปีละ 6 ฉบับ (ทุก 2 เดือน)' },
  field: { type: 'line', max: 200, label: 'สาขา' },
  tci: { type: 'line', max: 100, label: 'ฐานข้อมูล TCI', hint: 'เช่น TCI กลุ่มที่ 2' },
  language: { type: 'line', max: 100, label: 'ภาษา' },
  scope: { type: 'longline', max: 2000, rows: 5, label: 'ขอบเขตของวารสาร', hint: 'สรุปด้วยถ้อยคำของชมรมเอง อย่าคัดลอกข้อความของวารสาร' },
  related: {
    type: 'pairs', maxItems: 30,
    label: 'บทความเกี่ยวกับชมรมในวารสารนี้', itemName: 'บทความ', addLabel: 'เพิ่มบทความ',
    sub: [
      { key: 'title', type: 'longline', max: 500, label: 'ชื่อบทความ', requiredMsg: 'กรุณากรอกชื่อบทความ' },
      { key: 'link', type: 'sitelink', label: 'ลิงก์ (https://… หรือหน้าในเว็บชมรม เช่น academic.html#รหัสบทความ)', requiredMsg: 'กรุณาใส่ลิงก์ของบทความ' },
    ],
  },
  url: { type: 'url', label: 'เว็บไซต์ของวารสาร' },
  currentUrl: { type: 'url', label: 'หน้าฉบับปัจจุบัน' },
  archiveUrl: { type: 'url', label: 'หน้าฉบับย้อนหลัง' },
  links: {
    type: 'pairs', maxItems: 30,
    label: 'ลิงก์สำหรับผู้เขียนและผู้สนใจ', itemName: 'ลิงก์', addLabel: 'เพิ่มลิงก์',
    sub: [
      { key: 'label', type: 'line', max: 200, label: 'ชื่อลิงก์', requiredMsg: 'กรุณากรอกชื่อลิงก์' },
      { key: 'url', type: 'url', label: 'ลิงก์ (https)', requiredMsg: 'กรุณาใส่ลิงก์' },
    ],
  },
  checked: { type: 'date', label: 'วันที่ตรวจข้อมูล', hint: 'หน้าเว็บแสดงว่า "ตรวจสอบเมื่อ" วันนี้' },
};

/**
 * `sample` of media, activities and articles: shown only on demo content from when the site was
 * built, so the club can mark it as its own once rewritten (sampleField in src/validate.js).
 */
const SAMPLE_FIELD = {
  type: 'radio', label: 'เนื้อหาตัวอย่าง', onlyIf: (item) => Boolean(item && item.sample === true),
  requiredMsg: 'กรุณาเลือกว่ารายการนี้ยังเป็นเนื้อหาตัวอย่างหรือไม่',
  hint: 'รายการนี้เป็นเนื้อหาสาธิตที่ใส่ไว้ตอนจัดทำเว็บไซต์ เมื่อแก้เป็นเนื้อหาของชมรมแล้ว ให้เลือก “เป็นเนื้อหาจริงของชมรมแล้ว”',
  options: [
    { value: 'true', title: 'ยังเป็นเนื้อหาตัวอย่าง:', desc: 'หน้าเว็บแสดงป้าย “ตัวอย่าง”' },
    { value: 'false', title: 'เป็นเนื้อหาจริงของชมรมแล้ว:', desc: 'เอาป้าย “ตัวอย่าง” ออก' },
  ],
};

const MEDIA_FIELDS = {
  id: { type: 'id', max: 80, label: 'รหัสรายการ (ภาษาอังกฤษ)', hint: 'เช่น luangpu-mun-desana-1 ใช้ a–z ตัวเลข และขีดกลาง ตั้งแล้วเปลี่ยนไม่ได้' },
  type: {
    type: 'radio', label: 'ประเภท', requiredMsg: 'กรุณาเลือกประเภทสื่อ', defaultNew: 'audio', keepStored: true,
    options: [
      { value: 'audio', title: 'เสียงธรรม:', desc: 'แสดงป้าย "เสียงธรรม"' },
      { value: 'video', title: 'วิดีโอ:', desc: 'แสดงป้าย "วิดีโอ"' },
    ],
  },
  title: { type: 'longline', max: 300, label: 'ชื่อรายการ', requiredMsg: 'กรุณากรอกชื่อรายการ' },
  speaker: { type: 'longline', max: 300, label: 'ผู้แสดงธรรม / ผู้อ่าน' },
  youtubeId: {
    type: 'youtube', label: 'ลิงก์ YouTube', lang: 'en',
    // Required unless the item plays a file of the club's own (src), which the admin cannot add.
    requiredIf: (item) => !(item && item.src),
    hint: 'วางลิงก์วิดีโอจาก YouTube เช่น https://www.youtube.com/watch?v=… ระบบจะเก็บเฉพาะรหัสวิดีโอ',
  },
  duration: { type: 'line', max: 20, label: 'ความยาว', hint: 'เช่น 45:12 หรือ 1:02:30' },
  recorded: { type: 'longline', max: 300, label: 'วันที่แสดงธรรม (ถ้าทราบ)' },
  source: { type: 'longline', max: 300, label: 'แหล่งที่มา', hint: 'เช่น ชื่อช่อง YouTube' },
  description: { type: 'longline', max: 2000, rows: 4, label: 'คำอธิบายสั้น ๆ' },
  sample: SAMPLE_FIELD,
};

const ACTIVITY_FIELDS = {
  id: { type: 'id', max: 80, label: 'รหัสกิจกรรม (ภาษาอังกฤษ)', hint: 'เช่น 2027-01-15-dhamma-camp ใช้ a–z ตัวเลข และขีดกลาง ตั้งแล้วเปลี่ยนไม่ได้' },
  title: { type: 'longline', max: 300, label: 'ชื่อกิจกรรม', requiredMsg: 'กรุณากรอกชื่อกิจกรรม' },
  status: {
    type: 'radio', label: 'สถานะที่แสดง', requiredMsg: 'กรุณาเลือกการแสดงสถานะ', defaultNew: 'auto', keepStored: true,
    options: [
      { value: 'auto', title: 'ตามวันที่:', desc: 'ระบบแยก "กำลังจะมาถึง" กับ "ผ่านไปแล้ว" ให้เอง' },
      { value: 'upcoming', title: 'กำลังจะมาถึง:', desc: 'แสดงในกิจกรรมที่กำลังจะมาถึงเสมอ' },
      { value: 'past', title: 'ผ่านไปแล้ว:', desc: 'แสดงในกิจกรรมที่ผ่านมา' },
    ],
  },
  date: { type: 'date', label: 'วันที่จัด', requiredMsg: 'กรุณาใส่วันที่จัด' },
  endDate: { type: 'date', label: 'วันสิ้นสุด (ถ้าจัดหลายวัน)' },
  time: { type: 'line', max: 100, label: 'เวลา', hint: 'เช่น 08.30–14.30 น.' },
  location: { type: 'longline', max: 300, label: 'สถานที่' },
  description: { type: 'longline', max: 3000, rows: 5, label: 'รายละเอียด' },
  link: { type: 'url', label: 'ลิงก์โพสต์ประกาศ (เช่น Facebook)' },
  sample: SAMPLE_FIELD,
};

const BODY_HINT = 'ย่อหน้าใหม่ให้เว้นบรรทัดว่าง บรรทัดที่ขึ้นต้นด้วย ## เป็นหัวข้อ (### หัวข้อย่อย) ขึ้นต้นด้วย - เป็นรายการ และ 1. 2. 3. เป็นรายการเรียงลำดับ';
const BODY_HINT2 = 'บรรทัดที่ขึ้นต้นด้วย > อยู่ในกรอบพุทธพจน์ (> บาลี: … เป็นภาษาบาลี และ > — … หรือ > - … เป็นที่มา) ใส่ **คำ** เพื่อทำตัวหนา';

const ARTICLE_FIELDS = {
  id: { type: 'id', max: 80, label: 'รหัสบทความ (ภาษาอังกฤษ)', hint: 'ใช้ในลิงก์ article.html?id=… เช่น anapanasati-basics ตั้งแล้วเปลี่ยนไม่ได้' },
  title: { type: 'longline', max: 300, label: 'ชื่อบทความ', requiredMsg: 'กรุณากรอกชื่อบทความ' },
  topic: {
    type: 'radio', label: 'หมวดธรรมะ', requiredMsg: 'กรุณาเลือกหมวดธรรมะ', keepStored: true,
    options: ARTICLE_TOPICS.map((t) => ({ value: t, title: t, desc: '' })),
  },
  excerpt: { type: 'longline', max: 600, rows: 3, label: 'คำโปรย', requiredMsg: 'กรุณากรอกคำโปรย', hint: '1–2 ประโยค แสดงบนการ์ดบทความ' },
  bodyText: {
    type: 'article', max: 20000, paraMax: 4000, rows: 14, label: 'เนื้อหาบทความ', requiredMsg: 'กรุณากรอกเนื้อหาบทความ',
    hint: BODY_HINT, hint2: BODY_HINT2, markupKey: 'bodyHasMarkup',
  },
  author: { type: 'line', max: 150, label: 'ผู้เขียน / ผู้เรียบเรียง' },
  teacher: { type: 'line', max: 150, label: 'ครูบาอาจารย์ (ถ้าเป็นคำสอนที่ถอดความ)', hint: 'ถ้าใส่ หน้าเว็บจะแสดงชื่อนี้แทนผู้เขียน' },
  date: { type: 'date', label: 'วันที่เผยแพร่', requiredMsg: 'กรุณาใส่วันที่เผยแพร่' },
  source: { type: 'longline', max: 300, label: 'แหล่งที่มาโดยสรุป', hint: 'แสดงใต้ชื่อบทความ' },
  sources: {
    type: 'list', item: 'longline', itemMax: 400, maxItems: 30,
    label: 'เอกสารอ้างอิง', itemName: 'รายการอ้างอิง', addLabel: 'เพิ่มรายการอ้างอิง',
  },
  tags: {
    type: 'list', item: 'line', itemMax: 60, maxItems: 20,
    label: 'คำสำคัญ', itemName: 'คำสำคัญ', addLabel: 'เพิ่มคำสำคัญ',
  },
  sample: SAMPLE_FIELD,
};

const TEACHING_FIELDS = {
  id: { type: 'id', max: 60, label: 'รหัส (ภาษาอังกฤษ)', hint: 'เช่น dhp-183 สำหรับธรรมบท คาถาที่ 183 ตั้งแล้วเปลี่ยนไม่ได้' },
  pali: { type: 'longline', max: 1000, rows: 3, label: 'พุทธพจน์ภาษาบาลี', requiredMsg: 'กรุณากรอกพุทธพจน์ภาษาบาลี', lang: 'pi' },
  thai: { type: 'longline', max: 1000, rows: 3, label: 'คำแปลภาษาไทย', requiredMsg: 'กรุณากรอกคำแปลภาษาไทย' },
  source: { type: 'longline', max: 300, label: 'ที่มา', requiredMsg: 'กรุณากรอกที่มา', hint: 'เช่น พระไตรปิฎก ขุททกนิกาย ธรรมบท คาถาที่ 183' },
  topic: { type: 'line', max: 60, label: 'หมวด (ไม่แสดงบนเว็บ)', hint: 'เช่น ศีล สมาธิ หรือ ปัญญา' },
};

// Worded like the Worker's messages (MSG in src/validate.js), so both read the same.
const CLUB_VOLUME_MSG = `กรุณาใส่ปีที่ของวารสาร เป็นตัวเลข 1–${CLUB_JOURNAL_LIMITS.volumeMax}`;
const CLUB_NUMBER_MSG = `กรุณาใส่ฉบับที่ เป็นตัวเลข 1–${CLUB_JOURNAL_LIMITS.numberMax}`;
const between = (min, max, message) => (n) => (Number.isInteger(n) && n >= min && n <= max ? null : message);

/**
 * The club's own journal, one entry per issue (content/club-journal.js, DESIGN.md §11.1). Its id
 * is y<volume>-n<number>, made from the two numbers when the issue is added, so they are fixed
 * afterwards. Everything here is printed on the cover; the cover itself is sent with the save.
 */
const CLUB_JOURNAL_FIELDS = {
  volume: {
    type: 'int', label: 'ปีที่', fixed: true, requiredMsg: CLUB_VOLUME_MSG,
    problem: between(1, CLUB_JOURNAL_LIMITS.volumeMax, CLUB_VOLUME_MSG),
  },
  number: {
    type: 'int', label: 'ฉบับที่', fixed: true, requiredMsg: CLUB_NUMBER_MSG,
    problem: between(1, CLUB_JOURNAL_LIMITS.numberMax, CLUB_NUMBER_MSG),
  },
  year: { type: 'int', label: 'ปี พ.ศ.', requiredMsg: RULE_MESSAGES.year, problem: buddhistYearProblem, hint: 'ตามที่พิมพ์บนปก เช่น 2570' },
  months: {
    type: 'radio', label: 'ช่วงเดือน', requiredMsg: 'กรุณาเลือกช่วงเดือนที่พิมพ์บนปก', keepStored: true,
    hint: 'ตามที่พิมพ์บนปก',
    options: CLUB_JOURNAL_MONTHS.map((m) => ({ value: m, title: m, desc: '' })),
  },
  cover: { type: 'cover', label: 'ภาพปก', requiredMsg: 'กรุณาเลือกภาพปก' },
  scene: {
    type: 'longline', max: 300, label: 'คำบรรยายภาพปก', requiredMsg: 'กรุณาบรรยายภาพบนปก',
    hint: 'บรรยายสั้น ๆ ว่าบนปกเป็นภาพอะไร เช่น ดอกบัวสีชมพูบานเหนือผิวน้ำ ข้อความนี้แสดงในหัวข้อ “ภาพปก” ของฉบับล่าสุดบนหน้าเว็บ และใช้อธิบายภาพปกให้ผู้ที่มองไม่เห็นภาพ',
  },
  link: {
    type: 'issuelink', label: 'ลิงก์อ่านฉบับเต็ม (ถ้ามี)',
    hint: 'ลิงก์ https:// ของไฟล์ PDF หรือหน้าที่เปิดอ่านฉบับนี้ได้ หรือที่อยู่ไฟล์ในเว็บไซต์ที่ขึ้นต้นด้วย assets/ เช่น assets/journals/y2-n1.pdf ถ้ามีลิงก์ หน้าเว็บจะแสดงปุ่ม “อ่านฉบับนี้” ถ้าเว้นว่างไว้ จะแสดงเฉพาะปก',
  },
  // The issue's articles in their order (clubJournalRules in src/validate.js); an issue without any shows no contents.
  contents: {
    type: 'pairs', maxItems: 30,
    label: 'สารบัญ (ถ้ามี)', itemName: 'เรื่อง', addLabel: 'เพิ่มเรื่อง',
    hint: 'เรื่องในฉบับนี้ตามลำดับในสารบัญของเล่ม ชื่อผู้เขียนและเลขหน้าใส่หรือเว้นว่างก็ได้ หน้าเว็บแสดงสารบัญใต้ชั้นหนังสือ',
    sub: [
      { key: 'title', type: 'longline', max: 300, label: 'ชื่อเรื่อง', requiredMsg: 'กรุณากรอกชื่อเรื่อง' },
      { key: 'authors', type: 'longline', max: 300, label: 'ผู้เขียน (ถ้ามี)' },
      { key: 'page', type: 'line', max: 20, label: 'หน้า (ถ้ามี)' },
    ],
  },
};

/**
 * The banner on top of the home page (content/home-banner.js, DESIGN.md §11.2): one entry, edited
 * on a screen of its own (KINDS 'home-banner', single). Its image is sent with the save (CoverField).
 */
const HOME_BANNER_FIELDS = {
  banner: { type: 'cover', label: 'ภาพแบนเนอร์', requiredMsg: 'กรุณาเลือกภาพแบนเนอร์' },
  alt: {
    type: 'longline', max: HOME_BANNER.altMax, rows: 4, label: 'คำอธิบายภาพ', requiredMsg: 'กรุณาใส่คำอธิบายภาพ',
    hint: 'ใส่ข้อความที่พิมพ์อยู่บนภาพให้ครบ และบอกสั้น ๆ ว่าในภาพมีอะไร ผู้ที่มองไม่เห็นภาพจะได้ยินข้อความนี้แทนภาพ เมื่อเปลี่ยนภาพ อย่าลืมแก้คำอธิบายภาพให้ตรงกับภาพใหม่',
  },
};

const joinParts = (parts) => parts.filter(Boolean).map(String).join(' · ');
const sampleBadge = (item) => (item && item.sample === true ? { text: 'ตัวอย่าง', cls: 'badge-wait' } : null);

/** True when a club journal issue has its volume and number (the site leaves out one without). */
const issueNumbers = (item) => Number(item.volume) > 0 && Number(item.number) > 0;

/** Club journal issues newest first: by volume, then number, as the site orders them (js/journals.js). */
/*
 * Text spots of the site's pages (DESIGN.md §11.3): content/page-text.js, journal-text.js and
 * site-text.js. Every entry is one spot of a page with one field, `text`, read in the entry's own
 * format (TEXT_FORMATS); the hint says how the site (js/text-slots.js) reads it. The spots are set
 * with the pages' HTML, so the admin never adds or deletes one (KINDS[kind].fixed).
 */
const TEXT_LINK_HINT = 'ลิงก์: [ข้อความ](https://…) หรือ [ข้อความ](contact.html) หรือ [ข้อความ](facebook) สำหรับเพจ Facebook ของชมรม ลิงก์ https:// และอีเมลที่พิมพ์ไว้เฉย ๆ เป็นลิงก์ให้เอง ตัวหนา: **ข้อความ**';
const TEXT_HINTS = {
  line: 'ข้อความสั้น ขึ้นบรรทัดใหม่ได้ไม่เกิน 3 บรรทัด (ใช้ตัดบรรทัดในหัวข้อ)',
  para: 'ย่อหน้าเดียว ถ้าขึ้นบรรทัดใหม่ หน้าเว็บจะต่อเป็นบรรทัดเดียวกัน',
  paras: 'เว้นบรรทัดว่าง 1 บรรทัดระหว่างย่อหน้า',
  list: 'บรรทัดละ 1 ข้อ',
  pairs: 'แต่ละข้อ: บรรทัดแรกเป็นหัวข้อ บรรทัดต่อไปเป็นรายละเอียด และเว้นบรรทัดว่าง 1 บรรทัดระหว่างข้อ',
  doc: 'เว้นบรรทัดว่างระหว่างย่อหน้า · ## หัวข้อ · ### หัวข้อย่อย · #### ป้ายกำกับเล็ก · > ตัวอย่าง (กล่องสีครีม บรรทัดละกล่อง) · - รายการจุด · 1. หรือ (1) หรือ 1.1 นำหน้ารายการที่มีเลข · | ช่อง | ช่อง | แถวของตาราง (แถวแรกเป็นหัวตาราง)',
  url: 'ลิงก์เต็มที่ขึ้นต้นด้วย https://',
};
const TEXT_ROWS = { line: 2, para: 4, paras: 8, list: 8, pairs: 10, doc: 18, url: 1 };

/** The `text` field of a spot, for its format. */
function textFieldsFor(item) {
  const format = item && Object.hasOwn(TEXT_FORMATS, item.format) ? item.format : 'para';
  const required = format === 'url' || Boolean(item && TEXT_REQUIRED.includes(item.id));
  // The format's marks, then (in its own paragraph) the links and bold, and what an empty text does.
  const hint = required ? TEXT_HINTS[format] : `${TEXT_HINTS[format]} (ถ้าลบข้อความทั้งหมด ส่วนนี้จะไม่แสดงบนเว็บ)`;
  return {
    text: {
      type: 'pagetext', input: format === 'url' ? 'url' : null, format, max: TEXT_FORMATS[format].max, rows: TEXT_ROWS[format],
      label: 'ข้อความ', hint, hint2: ['line', 'url'].includes(format) ? null : TEXT_LINK_HINT, requiredMsg: required ? 'กรุณาใส่ข้อความ' : null,
    },
  };
}

/** A spot's text in one short line, for its card. */
function textPreview(text) {
  const flat = String(text || '').replace(/\s*\n+\s*/g, ' / ').trim();
  return flat.length > 140 ? `${flat.slice(0, 140)}…` : flat;
}

const TEXT_KIND = {
  fixed: true,
  fields: textFieldsFor(null),
  fieldsFor: textFieldsFor,
  sections: [{ title: 'ข้อความ', fields: ['text'] }],
  inputKeys: ['text'],
  groupOf: (item) => item.page,
  groupTitle: (group) => (Object.hasOwn(TEXT_PAGES, group) ? TEXT_PAGES[group].title : String(group)),
  groupOrder: Object.keys(TEXT_PAGES),
  nameOf: (item) => (item && (item.label || item.id)) || '',
  card: (item) => ({ title: item.label || item.id, sub: textPreview(item.text) || '(ไม่แสดงบนเว็บ: ข้อความว่าง)' }),
};

function newestIssueFirst(a, b) {
  const key = (x) => (issueNumbers(x) ? [Number(x.volume), Number(x.number)] : [0, 0]);
  const [av, an] = key(a);
  const [bv, bn] = key(b);
  return (bv - av) || (bn - an);
}

/** Everything that differs between the kinds of content. */
const KINDS = {
  teachers: {
    title: 'ครูบาอาจารย์',
    intro: 'ประวัติที่แสดงในหน้าครูบาอาจารย์ของเว็บไซต์ เรียงตามลำดับบนหน้าเว็บ',
    addLabel: 'เพิ่มครูบาอาจารย์',
    newTitle: 'เพิ่มครูบาอาจารย์',
    editEyebrow: 'แก้ไขประวัติครูบาอาจารย์',
    backLabel: 'กลับไปรายการครูบาอาจารย์',
    emptyText: 'ยังไม่มีรายการ กด “เพิ่มครูบาอาจารย์” เพื่อเริ่ม',
    deleteText: 'ลบประวัตินี้ออกจากเว็บไซต์ทั้งรายการ รวมทั้งรูป (ถ้ามี)',
    deleteConfirm: 'ประวัติและรูปของรายการนี้จะหายจากเว็บไซต์ภายในราว 2–10 นาที ถ้าลบผิด ต้องให้ผู้ดูแลระบบช่วยกู้คืน',
    fields: TEACHER_FIELDS,
    sections: [
      { title: 'ข้อมูลหลัก', fields: ['id', 'name', 'fullName', 'role', 'status', 'summary'] },
      { title: 'ข้อมูลโดยสังเขป', fields: ['born', 'bornPlace', 'ordained', 'died', 'age', 'temple'] },
      { title: 'ชีวประวัติและแนวทางคำสอน', fields: ['bioText', 'teachingText'] },
      { title: 'คำสอน ศิษย์ และแหล่งอ้างอิง', fields: ['works', 'disciples', 'sources'] },
    ],
    // TeacherInput without id (DESIGN.md §6); `image` and `featured` are not inputs.
    inputKeys: ['name', 'fullName', 'role', 'born', 'bornPlace', 'ordained', 'died', 'age', 'temple',
      'summary', 'status', 'bioText', 'teachingText', 'works', 'disciples', 'sources'],
    nameOf: (item) => (item && (item.name || item.id)) || '',
  },
  academic: {
    title: 'บทความวิชาการ',
    intro: 'บทความที่แสดงในหน้าบทความวิชาการของเว็บไซต์ บทความใหม่จะอยู่บนสุด',
    addLabel: 'เพิ่มบทความ',
    newTitle: 'เพิ่มบทความ',
    editEyebrow: 'แก้ไขบทความวิชาการ',
    backLabel: 'กลับไปรายการบทความวิชาการ',
    emptyText: 'ยังไม่มีบทความ กด “เพิ่มบทความ” เพื่อเริ่ม',
    deleteText: 'ลบบทความนี้ออกจากเว็บไซต์',
    deleteConfirm: 'บทความนี้จะหายจากเว็บไซต์ภายในราว 2–10 นาที ถ้าลบผิด ต้องให้ผู้ดูแลระบบช่วยกู้คืน',
    fields: ACADEMIC_FIELDS,
    sections: [
      { title: 'ข้อมูลบทความ', fields: ['id', 'type', 'title', 'titleEn', 'authors'] },
      { title: 'ข้อมูลการตีพิมพ์', fields: ['journal', ['volume', 'issue', 'pages'], 'issueMonths', 'published', 'issn'] },
      { title: 'คำสำคัญและสาระสำคัญ', fields: ['keywords', 'summary'] },
      { title: 'ลิงก์และลิขสิทธิ์', fields: ['url', 'pdf', 'rights'] },
    ],
    inputKeys: ['type', 'title', 'titleEn', 'authors', 'journal', 'volume', 'issue', 'issueMonths',
      'pages', 'published', 'issn', 'keywords', 'summary', 'url', 'pdf', 'rights'],
    nameOf: (item) => (item && (item.title || item.id)) || '',
  },
  'club-journal': {
    title: 'วารสารชมรม',
    intro: 'วารสารของชมรมแต่ละฉบับพร้อมภาพปก ที่แสดงบนชั้นหนังสือในหน้าวารสารของเว็บไซต์ เรียงจากฉบับใหม่สุด ฉบับบนสุดแสดงเป็น “ฉบับล่าสุด” บนหน้าเว็บ',
    addLabel: 'เพิ่มฉบับใหม่',
    newTitle: 'เพิ่มวารสารชมรมฉบับใหม่',
    editEyebrow: 'แก้ไขวารสารชมรม',
    backLabel: 'กลับไปรายการวารสารชมรม',
    emptyText: 'ยังไม่มีวารสาร กด “เพิ่มฉบับใหม่” เพื่อเริ่ม',
    deleteText: 'ลบฉบับนี้ออกจากหน้าวารสาร รวมทั้งภาพปกทั้ง 2 ขนาด',
    deleteConfirm: 'ฉบับนี้และภาพปกจะหายจากเว็บไซต์ภายในราว 2–10 นาที ถ้าลบผิด ต้องให้ผู้ดูแลระบบช่วยกู้คืน',
    fields: CLUB_JOURNAL_FIELDS,
    sections: [
      {
        title: 'ข้อมูลฉบับ',
        fields: [['volume', 'number'], 'year', 'months'],
        note: {
          create: 'ใส่ตามที่พิมพ์บนปก ปีที่และฉบับที่ตั้งแล้วเปลี่ยนไม่ได้ เพราะใช้เป็นรหัสของฉบับและชื่อไฟล์ภาพปก',
          edit: 'ปีที่และฉบับที่เปลี่ยนไม่ได้ เพราะใช้เป็นรหัสของฉบับและชื่อไฟล์ภาพปก ถ้าใส่ผิด ให้ลบฉบับนี้แล้วเพิ่มใหม่',
        },
      },
      { title: 'ภาพปกและคำบรรยาย', fields: ['cover', 'scene'] },
      { title: 'ลิงก์และสารบัญ', fields: ['link', 'contents'] },
    ],
    // ClubJournalInput (DESIGN.md §6): the Worker reads volume and number only for a new issue.
    inputKeys: ['volume', 'number', 'year', 'months', 'scene', 'link', 'contents'],
    // The id of a new issue, from its numbers (payload() has them as numbers).
    idOf: (item) => clubJournalId(item.volume, item.number),
    idField: 'number', // where "this issue exists" is shown
    existsMessage: (item) => `มีวารสารปีที่ ${item.volume} ฉบับที่ ${item.number} อยู่แล้ว`,
    existsAdvice: 'ฉบับนี้อาจเป็นฉบับที่บันทึกไว้แล้ว กด “โหลดข้อมูลล่าสุด” เพื่อเปิดฉบับนั้น ระบบจะแสดงช่องที่คุณพิมพ์ไว้ให้เทียบ ถ้าเป็นฉบับอื่น ให้แก้ปีที่หรือฉบับที่ แล้วกดบันทึกอีกครั้ง',
    nameOf: (item) => (item && issueNumbers(item) ? `ปีที่ ${item.volume} ฉบับที่ ${item.number}` : (item && item.id) || ''),
    // Newest first, as the site's shelves read (js/journals.js): the first one is the latest issue.
    listOrder: (items) => items.slice().sort(newestIssueFirst),
  },
  journals: {
    title: 'วารสารวิชาการ',
    intro: 'วารสารที่แสดงในส่วนวารสารวิชาการของหน้าวารสารบนเว็บไซต์ เรียงตามลำดับบนหน้าเว็บ (วารสารของชมรมแต่ละฉบับอยู่ในแท็บ “วารสารชมรม”)',
    addLabel: 'เพิ่มวารสาร',
    newTitle: 'เพิ่มวารสาร',
    editEyebrow: 'แก้ไขวารสารวิชาการ',
    backLabel: 'กลับไปรายการวารสาร',
    emptyText: 'ยังไม่มีวารสาร กด “เพิ่มวารสาร” เพื่อเริ่ม',
    deleteText: 'ลบวารสารนี้ออกจากเว็บไซต์',
    deleteConfirm: 'วารสารนี้จะหายจากเว็บไซต์ภายในราว 2–10 นาที ถ้าลบผิด ต้องให้ผู้ดูแลระบบช่วยกู้คืน',
    fields: JOURNAL_FIELDS,
    sections: [
      { title: 'ข้อมูลวารสาร', fields: ['id', 'name', 'nameEn', 'office'] },
      { title: 'ข้อมูลโดยสังเขป', fields: ['issn', 'frequency', 'field', 'tci', 'language'] },
      { title: 'ขอบเขตและบทความเกี่ยวกับชมรม', fields: ['scope', 'related'] },
      { title: 'ลิงก์', fields: ['url', 'currentUrl', 'archiveUrl', 'links', 'checked'] },
    ],
    inputKeys: ['name', 'nameEn', 'office', 'issn', 'frequency', 'field', 'tci', 'language', 'scope',
      'related', 'links', 'url', 'currentUrl', 'archiveUrl', 'checked'],
    nameOf: (item) => (item && (item.name || item.id)) || '',
    card: (item) => ({ sub: joinParts([item.issn ? `ISSN ${item.issn}` : '', item.tci]) }),
  },
  media: {
    title: 'สื่อธรรมะ',
    intro: 'เสียงธรรมและวิดีโอในหน้าสื่อธรรมะ รายการใหม่จะอยู่บนสุด',
    addLabel: 'เพิ่มสื่อ',
    newTitle: 'เพิ่มสื่อธรรมะ',
    editEyebrow: 'แก้ไขสื่อธรรมะ',
    backLabel: 'กลับไปรายการสื่อธรรมะ',
    emptyText: 'ยังไม่มีรายการ กด “เพิ่มสื่อ” เพื่อเริ่ม',
    deleteText: 'ลบรายการนี้ออกจากหน้าสื่อธรรมะ',
    deleteConfirm: 'รายการนี้จะหายจากเว็บไซต์ภายในราว 2–10 นาที ถ้าลบผิด ต้องให้ผู้ดูแลระบบช่วยกู้คืน',
    fields: MEDIA_FIELDS,
    sections: [
      { title: 'ข้อมูลรายการ', fields: ['id', 'sample', 'type', 'title', 'speaker'] },
      { title: 'ลิงก์และรายละเอียด', fields: ['youtubeId', 'duration', 'recorded', 'source', 'description'] },
    ],
    inputKeys: ['type', 'title', 'speaker', 'duration', 'recorded', 'source', 'description', 'youtubeId', 'sample'],
    nameOf: (item) => (item && (item.title || item.id)) || '',
    card: (item) => ({
      badges: [{ text: item.type === 'video' ? 'วิดีโอ' : 'เสียงธรรม', cls: 'badge-type' }, sampleBadge(item)],
      sub: joinParts([item.speaker, item.duration]),
    }),
  },
  activities: {
    title: 'กิจกรรม',
    intro: 'กิจกรรมและจิตอาสา หน้าเว็บแยกกิจกรรมที่กำลังจะมาถึงกับที่ผ่านมาตามวันที่ให้เอง',
    addLabel: 'เพิ่มกิจกรรม',
    newTitle: 'เพิ่มกิจกรรม',
    editEyebrow: 'แก้ไขกิจกรรม',
    backLabel: 'กลับไปรายการกิจกรรม',
    emptyText: 'ยังไม่มีกิจกรรม กด “เพิ่มกิจกรรม” เพื่อเริ่ม',
    deleteText: 'ลบกิจกรรมนี้ออกจากเว็บไซต์',
    deleteConfirm: 'กิจกรรมนี้จะหายจากเว็บไซต์ภายในราว 2–10 นาที ถ้าลบผิด ต้องให้ผู้ดูแลระบบช่วยกู้คืน',
    fields: ACTIVITY_FIELDS,
    sections: [
      { title: 'ข้อมูลกิจกรรม', fields: ['id', 'sample', 'title', 'status'] },
      { title: 'วัน เวลา และสถานที่', fields: ['date', 'endDate', 'time', 'location'] },
      { title: 'รายละเอียด', fields: ['description', 'link'] },
    ],
    inputKeys: ['title', 'date', 'endDate', 'time', 'location', 'description', 'status', 'link', 'sample'],
    nameOf: (item) => (item && (item.title || item.id)) || '',
    card: (item) => ({
      badges: [sampleBadge(item)],
      sub: joinParts([typeof item.date === 'string' ? thaiDate(item.date) : '', item.location]),
    }),
  },
  articles: {
    title: 'บทความธรรมะ',
    intro: 'บทความในคลังธรรมะ และบทความล่าสุดบนหน้าแรก หน้าเว็บเรียงบทความตามวันที่เผยแพร่ ใหม่สุดก่อน',
    addLabel: 'เพิ่มบทความ',
    newTitle: 'เพิ่มบทความธรรมะ',
    editEyebrow: 'แก้ไขบทความธรรมะ',
    backLabel: 'กลับไปรายการบทความธรรมะ',
    emptyText: 'ยังไม่มีบทความ กด “เพิ่มบทความ” เพื่อเริ่ม',
    deleteText: 'ลบบทความนี้ออกจากเว็บไซต์',
    deleteConfirm: 'บทความนี้จะหายจากเว็บไซต์ภายในราว 2–10 นาที ถ้าลบผิด ต้องให้ผู้ดูแลระบบช่วยกู้คืน',
    fields: ARTICLE_FIELDS,
    sections: [
      { title: 'ข้อมูลบทความ', fields: ['id', 'sample', 'title', 'topic', 'excerpt'] },
      { title: 'เนื้อหา', fields: ['bodyText'] },
      { title: 'ผู้เขียนและการเผยแพร่', fields: ['author', 'teacher', 'date', 'source'] },
      { title: 'อ้างอิงและคำสำคัญ', fields: ['sources', 'tags'] },
    ],
    inputKeys: ['title', 'topic', 'tags', 'author', 'teacher', 'source', 'sources', 'date', 'excerpt', 'bodyText', 'sample'],
    nameOf: (item) => (item && (item.title || item.id)) || '',
    card: (item) => ({
      badges: [item.topic ? { text: String(item.topic), cls: 'badge-type' } : null, sampleBadge(item)],
      sub: joinParts([typeof item.date === 'string' ? thaiDate(item.date) : '', item.teacher || item.author]),
    }),
  },
  teachings: {
    title: 'พุทธพจน์',
    intro: 'พุทธพจน์บนหน้าแรก หน้าเว็บแสดง 3 บทแรก บทที่เพิ่มใหม่จะอยู่บนสุด',
    addLabel: 'เพิ่มพุทธพจน์',
    newTitle: 'เพิ่มพุทธพจน์',
    editEyebrow: 'แก้ไขพุทธพจน์',
    backLabel: 'กลับไปรายการพุทธพจน์',
    emptyText: 'ยังไม่มีพุทธพจน์ กด “เพิ่มพุทธพจน์” เพื่อเริ่ม',
    deleteText: 'ลบพุทธพจน์บทนี้ออกจากเว็บไซต์',
    deleteConfirm: 'พุทธพจน์บทนี้จะหายจากเว็บไซต์ภายในราว 2–10 นาที ถ้าลบผิด ต้องให้ผู้ดูแลระบบช่วยกู้คืน',
    fields: TEACHING_FIELDS,
    sections: [{ title: 'พุทธพจน์', fields: ['id', 'pali', 'thai', 'source', 'topic'] }],
    inputKeys: ['pali', 'thai', 'source', 'topic'],
    nameOf: (item) => (item && (item.source || item.id)) || '',
    card: (item) => ({ title: item.thai, sub: item.source }),
  },
  'home-banner': {
    title: 'ภาพหน้าแรก',
    intro: 'ภาพแบนเนอร์บนสุดของหน้าแรกของเว็บไซต์ เปลี่ยนภาพหรือแก้คำอธิบายภาพได้ที่หน้านี้',
    // One entry (HOME_BANNER.id) on a screen of its own: no list, no adding another, no deleting.
    single: true,
    newTitle: 'ภาพหน้าแรก',
    editEyebrow: 'ภาพหน้าแรก',
    backLabel: 'ภาพหน้าแรก',
    fields: HOME_BANNER_FIELDS,
    sections: [{ title: 'ภาพแบนเนอร์และคำอธิบายภาพ', fields: ['banner', 'alt'] }],
    // HomeBannerInput (DESIGN.md §6): width, height and v come from the image files.
    inputKeys: ['alt'],
    idOf: () => HOME_BANNER.id,
    idField: 'banner',
    existsMessage: () => 'มีภาพหน้าแรกอยู่แล้ว',
    existsAdvice: 'มีผู้ตั้งภาพหน้าแรกไว้แล้ว กด “โหลดข้อมูลล่าสุด” เพื่อเปิดภาพนั้น ระบบจะแสดงช่องที่คุณพิมพ์ไว้ให้เทียบ',
    nameOf: () => 'ภาพแบนเนอร์หน้าแรก',
  },
  'page-text': {
    ...TEXT_KIND,
    title: 'ข้อความหน้าเว็บ',
    intro: 'ข้อความในหน้าแรก ชมรมญาติธรรมฯ ชมรมพุทธธรรมกรรมฐาน และติดต่อเรา แต่ละรายการคือข้อความหนึ่งจุดบนหน้าเว็บ เลือกรายการที่ต้องการแก้',
    editEyebrow: 'แก้ไขข้อความหน้าเว็บ',
    backLabel: 'กลับไปรายการข้อความหน้าเว็บ',
    emptyText: 'ยังไม่มีข้อความ',
  },
  'journal-text': {
    ...TEXT_KIND,
    title: 'เกี่ยวกับวารสาร',
    intro: 'ข้อความในหน้าวารสาร: คำนำบนสุดของหน้า และส่วน “เกี่ยวกับวารสาร” ทั้งหมด รวม 4 หัวข้อที่พับไว้ (ขั้นตอนการพิจารณาบทความ จริยธรรม รูปแบบบทความ และหลักเกณฑ์การอ้างอิง)',
    editEyebrow: 'แก้ไขข้อความเกี่ยวกับวารสาร',
    backLabel: 'กลับไปรายการข้อความเกี่ยวกับวารสาร',
    emptyText: 'ยังไม่มีข้อความ',
  },
  'site-text': {
    ...TEXT_KIND,
    title: 'ข้อมูลทั่วไป',
    intro: 'ข้อความในส่วนท้ายของทุกหน้า และลิงก์เพจ Facebook ของชมรม ซึ่งปุ่มและลิงก์ Facebook ทุกจุดของเว็บไซต์ใช้',
    editEyebrow: 'แก้ไขข้อมูลทั่วไป',
    backLabel: 'กลับไปรายการข้อมูลทั่วไป',
    emptyText: 'ยังไม่มีข้อมูล',
  },
};

/**
 * The image a form sends with its save (CoverField, DESIGN.md §11.1 and §11.2). `noun` names it in
 * every message, `bodyKey` is where the save sends it (the server's field errors for it come back
 * under the same name), `prepare` makes its two files from the picked file, `body` turns them into
 * the save's base64, and `current` is the image the entry has on the site.
 */
const IMAGE_FIELDS = {
  'club-journal': {
    noun: 'ภาพปก',
    bodyKey: 'cover',
    wrapClass: 'cover-field',
    hint: 'ใช้ไฟล์ JPG, PNG หรือ WebP ของหน้าปกทั้งหน้า ระบบจะตัดขอบให้ได้สัดส่วนของปก แล้วย่อเป็น 2 ขนาด (906 × 1280 และ 453 × 640 พิกเซล ไม่เกิน 300 KB ต่อไฟล์) ภาพปกจะบันทึกพร้อมข้อมูลฉบับเมื่อกด “บันทึก”',
    prepare: (file) => prepareCover(file),
    body: (files) => coverBody(files),
    current: (item) => ({
      url: safeHttpUrl(item.coverUrl), width: 453, height: 640, alt: `ภาพปกปัจจุบันของ${KINDS['club-journal'].nameOf(item)}`,
    }),
  },
  'home-banner': {
    noun: 'ภาพแบนเนอร์',
    bodyKey: 'banner',
    wrapClass: 'cover-field banner-field',
    hint: 'ใช้ไฟล์ JPG, PNG หรือ WebP ของภาพแนวนอนที่กว้างอย่างน้อย 1,000 และสูงอย่างน้อย 250 พิกเซล แนะนำภาพที่กว้าง 2 เท่าของความสูง ขนาด 2,000 × 1,000 พิกเซลขึ้นไป ระบบจะย่อเป็น 2 ขนาด กว้าง 2,000 และ 1,000 พิกเซล โดยไม่ตัดภาพที่กว้าง 1.5 ถึง 4 เท่าของความสูง ภาพจะบันทึกพร้อมคำอธิบายภาพเมื่อกด “บันทึก”',
    prepare: (file) => prepareBanner(file),
    body: (files) => bannerBody(files),
    current: (item) => {
      const height = Number.isInteger(item.height) && item.height > 0 ? bannerSmallHeight(item.height) : null;
      return { url: safeHttpUrl(item.imageUrl), width: height ? HOME_BANNER.files[1].width : null, height, alt: 'ภาพแบนเนอร์ปัจจุบันของหน้าแรก' };
    },
  },
};

/** The kinds whose id is part of a page link on the site (teacher.html?id=…, academic.html#…). */
const ID_IN_LINK = new Set(['teachers', 'academic', 'journals', 'articles']);

/** The kinds whose new entries go first in their file (src/app.js NEW_FIRST). */
const NEW_FIRST = new Set(['academic', 'club-journal', 'media', 'activities', 'articles', 'teachings']);

/** History rows (the server's commit subjects, DESIGN.md §10). */
const ACTION_LABELS = {
  teachers: {
    create: 'เพิ่มประวัติครูบาอาจารย์',
    update: 'แก้ไขประวัติครูบาอาจารย์',
    delete: 'ลบประวัติครูบาอาจารย์',
    photo: 'เปลี่ยนรูปครูบาอาจารย์',
    'photo-delete': 'ลบรูปครูบาอาจารย์',
  },
  academic: {
    create: 'เพิ่มบทความวิชาการ',
    update: 'แก้ไขบทความวิชาการ',
    delete: 'ลบบทความวิชาการ',
  },
  'club-journal': { create: 'เพิ่มวารสารของชมรม', update: 'แก้ไขวารสารของชมรม', delete: 'ลบวารสารของชมรม' },
  journals: { create: 'เพิ่มวารสารวิชาการ', update: 'แก้ไขวารสารวิชาการ', delete: 'ลบวารสารวิชาการ' },
  media: { create: 'เพิ่มสื่อธรรมะ', update: 'แก้ไขสื่อธรรมะ', delete: 'ลบสื่อธรรมะ' },
  activities: { create: 'เพิ่มกิจกรรม', update: 'แก้ไขกิจกรรม', delete: 'ลบกิจกรรม' },
  articles: { create: 'เพิ่มบทความธรรมะ', update: 'แก้ไขบทความธรรมะ', delete: 'ลบบทความธรรมะ' },
  teachings: { create: 'เพิ่มพุทธพจน์', update: 'แก้ไขพุทธพจน์', delete: 'ลบพุทธพจน์' },
  'home-banner': { create: 'ตั้งภาพหน้าแรก', update: 'แก้ไขภาพหน้าแรก' },
  'site-text': { update: 'แก้ไขข้อมูลทั่วไปของเว็บไซต์' },
  'page-text': { update: 'แก้ไขข้อความหน้าเว็บ' },
  'journal-text': { update: 'แก้ไขข้อความเกี่ยวกับวารสาร' },
};

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/* ======================================================================== 2. helpers */

const $ = (selector, root = document) => root.querySelector(selector);

let uidCounter = 0;
/** A unique element id. */
const uid = (prefix) => `${prefix}-${++uidCounter}`;

/**
 * Builds an element. `attrs` are attributes, except: class, text (textContent), on ({ event: fn }),
 * and the properties value, checked, hidden and disabled. There is deliberately no way to set
 * innerHTML, style or on* attributes.
 */
function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'on') {
        for (const [type, fn] of Object.entries(value)) node.addEventListener(type, fn);
      } else if (key === 'class') {
        node.className = value;
      } else if (key === 'text') {
        node.textContent = value;
      } else if (key === 'value' || key === 'checked' || key === 'hidden' || key === 'disabled') {
        node[key] = value;
      } else if (key === 'style' || key === 'innerHTML' || /^on/i.test(key)) {
        throw new Error(`el(): ${key} is not allowed`);
      } else {
        node.setAttribute(key, value === true ? '' : String(value));
      }
    }
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false || child === '') continue;
    node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  plus: 'M12 5v14M5 12h14',
  edit: 'M4 20l1.2-4.6L15.8 4.8a2.1 2.1 0 0 1 3 3L8.2 18.4 4 20zM13.8 6.8l3 3',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  back: 'M15 18l-6-6 6-6',
  close: 'M6 6l12 12M18 6L6 18',
  alert: 'M12 8v5M12 16.5v.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  info: 'M12 11v6M12 7.5v.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 2.5-2.5L20 17M15.5 9.5h.01',
  upload: 'M12 16V4M7 9l5-5 5 5M5 20h14',
  refresh: 'M20.5 12a8.5 8.5 0 1 1-2.5-6M20.5 4v6h-6',
};

/** A decorative stroke icon. */
function icon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'ico');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

/** The club's lotus mark, used where a teacher has no photo. */
function lotus() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('class', 'lotus');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const d of [
    'M24 10c4 4.6 6 9.4 6 14s-2.4 8.4-6 11c-3.6-2.6-6-6.4-6-11s2-9.4 6-14z',
    'M22.6 35.2C16.4 34.8 11.4 31 9.6 24.2c5.2-.2 9.4 2.1 12 6zM25.4 35.2c6.2-.4 11.2-4.2 13-11-5.2-.2-9.4 2.1-12 6z',
    'M13 37.5h22v2H13z',
  ]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

/** A link that opens in a new tab, with the new-tab hint for screen readers. */
function externalLink(href, text, className) {
  return el('a', { class: className, href, target: '_blank', rel: 'noopener noreferrer' },
    el('span', { text }), icon('external'), el('span', { class: 'visually-hidden', text: ' (เปิดในแท็บใหม่)' }));
}

/** The URL when it is a valid http(s) URL, else null. */
function safeHttpUrl(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** Thai digits ๐–๙ become 0–9 (editors may type either in the number fields). */
const arabicDigits = (s) => String(s ?? '').replace(/[๐-๙]/g, (d) => String(d.charCodeAt(0) - 0x0e50));

/** True for a real calendar date YYYY-MM-DD from 1900 to 2100. */
function isRealDate(value) {
  const m = ISO_DATE.exec(value);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function dateProblem(value) {
  const m = ISO_DATE.exec(value);
  if (m && Number(m[1]) > 2100 && isRealDate(`${Number(m[1]) - 543}-${m[2]}-${m[3]}`)) return V.publishedBuddhistYear;
  return isRealDate(value) ? null : V.published;
}

// Thai dates (Buddhist era is the th-TH default); times are shown in Thailand's time zone.
const TH_DAY = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' });
const TH_TIME = new Intl.DateTimeFormat('th-TH', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Bangkok' });
const TH_DATE_LONG = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const TH_DATE_SHORT = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function thaiDateTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso ?? '');
  return `${TH_DAY.format(d)} เวลา ${TH_TIME.format(d)} น.`;
}

/** A YYYY-MM-DD date in Thai, or '' when it is not a real date. */
function thaiDate(value, long = false) {
  if (!isRealDate(value)) return '';
  const d = new Date(`${value}T00:00:00Z`);
  return (long ? TH_DATE_LONG : TH_DATE_SHORT).format(d);
}

/** The public page of an entry (DESIGN.md §13 "After a save"). */
function publicPageUrl(kind, item) {
  if (!state.siteUrl || !item || typeof item.id !== 'string') return null;
  const id = encodeURIComponent(item.id);
  if (kind === 'teachers') {
    return item.status === 'compiled' && item.bioText ? `${state.siteUrl}/teacher.html?id=${id}` : `${state.siteUrl}/teachers.html`;
  }
  if (kind === 'academic' || kind === 'journals') return `${state.siteUrl}/${kind}.html#${id}`;
  // The shelf of the issue's volume (js/journals.js names it cj-year-<volume>).
  if (kind === 'club-journal' && issueNumbers(item)) return `${state.siteUrl}/journals.html#cj-year-${Number(item.volume)}`;
  if (kind === 'articles') return `${state.siteUrl}/article.html?id=${id}`;
  if (KINDS[kind].fixed) return Object.hasOwn(TEXT_PAGES, item.page) ? `${state.siteUrl}/${TEXT_PAGES[item.page].href}` : null;
  if (kind === 'activities' && isPastActivity(item)) return `${publicListUrl(kind)}?tab=past`;
  return publicListUrl(kind);
}

/** Today in Thailand, YYYY-MM-DD (the site compares an activity's date with the visitor's today). */
function todayInThailand() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date());
}

/**
 * True when activities.html lists the activity under "กิจกรรมที่ผ่านมา" (js/main.js
 * activityStatus): status past, or status auto (stored null) with its last day before today.
 */
function isPastActivity(item) {
  if (item.status === 'past') return true;
  if (item.status === 'upcoming') return false;
  const last = typeof item.endDate === 'string' && item.endDate ? item.endDate : item.date;
  return !isRealDate(last) || last < todayInThailand();
}

/** The public page that lists a kind (the home page shows the teachings). */
const LIST_PAGES = {
  teachers: 'teachers.html', academic: 'academic.html', 'club-journal': 'journals.html', journals: 'journals.html',
  media: 'media.html', activities: 'activities.html', articles: 'dhamma.html', teachings: '', 'home-banner': '',
  'site-text': '', 'page-text': '', 'journal-text': 'journals.html',
};

function publicListUrl(kind) {
  return state.siteUrl ? `${state.siteUrl}/${LIST_PAGES[kind] || ''}` : null;
}

const supportsFieldSizing = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content');

/**
 * Grows a textarea with its text, for browsers without `field-sizing: content`. It changes the
 * rows attribute (never an inline style, which the CSP forbids).
 */
function autoGrow(textarea) {
  if (supportsFieldSizing || !textarea.isConnected) return;
  const minRows = Number(textarea.dataset.rows) || 2;
  const scrollY = window.scrollY;
  textarea.rows = minRows;
  const cs = getComputedStyle(textarea);
  const lineHeight = parseFloat(cs.lineHeight);
  const padding = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  if (lineHeight > 0) {
    const needed = Math.ceil((textarea.scrollHeight - padding) / lineHeight);
    if (needed > minRows) textarea.rows = needed;
  }
  if (window.scrollY !== scrollY) window.scrollTo(window.scrollX, scrollY);
}

if (!supportsFieldSizing) {
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => document.querySelectorAll('textarea').forEach(autoGrow), 150);
  });
}

/* ======================================================================== 3. feedback */

/** Reads a message to screen readers (the two live regions of index.html). */
function announce(text, assertive = false) {
  const region = $(assertive ? '#sr-alert' : '#sr-status');
  region.textContent = '';
  setTimeout(() => { region.textContent = text; }, 80);
}

/**
 * A toast at the bottom of the screen, above the save bar when a form is open (CSS), announced
 * politely. One at a time: a new one replaces the old. It stays 7 seconds, longer while the
 * pointer or focus is on it, has a close button, and goes away as soon as the editor works in a
 * field, so it never sits over what is being typed. `href` adds a link (opens in a new tab).
 */
function toast(message, { kind = 'success', href = null, linkText = 'ดูหน้าบนเว็บไซต์' } = {}) {
  const box = $('#toasts');
  for (const old of [...box.children]) old.remove();
  const link = safeHttpUrl(href);
  const close = el('button', { type: 'button', class: 'toast-close', 'aria-label': 'ปิดข้อความแจ้งเตือน' }, icon('close'));
  const node = el('div', { class: `toast toast-${kind}` },
    icon(kind === 'success' ? 'check' : 'info'),
    el('div', { class: 'toast-body' },
      el('p', { class: 'toast-msg', text: message }),
      link ? externalLink(link, linkText, 'toast-link') : null),
    close);
  node.dataset.msg = message;
  let timer = 0;
  let hovering = false;
  const remove = () => {
    clearTimeout(timer);
    if (!node.isConnected) return;
    const hadFocus = node.contains(document.activeElement);
    node.remove();
    if (hadFocus) focusHeading({ scroll: false });
  };
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => (hovering || node.contains(document.activeElement) ? arm() : remove()), TOAST_MS);
  };
  close.addEventListener('click', remove);
  node.addEventListener('mouseenter', () => { hovering = true; });
  node.addEventListener('mouseleave', () => { hovering = false; });
  box.append(node);
  arm();
}

function clearToasts() {
  $('#toasts').replaceChildren();
}

/** Removes the toast when the editor starts working in a field (installed once, in boot()). */
function dismissToastOnFieldFocus(event) {
  const target = event.target;
  if (!(target instanceof Element) || !target.matches('input, textarea, select')) return;
  if (target.closest('#toasts, #dialog')) return;
  clearToasts();
}

// The open question of the confirm dialog: its resolver, and where focus goes back afterwards.
const dialogState = { resolve: null, returnFocus: null };

/**
 * Asks a yes/no question in the page's <dialog>. Resolves true for the OK button; Escape and the
 * cancel button resolve false. Focus starts on `focus` ('cancel' by default, the safe choice) and
 * returns to where it was. A new question answers an open one with "no".
 */
function confirmDialog({ title, message, okLabel = 'ตกลง', cancelLabel = 'ยกเลิก', danger = false, focus = 'cancel' }) {
  const dialog = $('#dialog');
  if (dialogState.resolve) settleDialog(false, { keepOpen: true });
  else dialogState.returnFocus = document.activeElement;
  $('#dialog-title').textContent = title;
  $('#dialog-msg').textContent = message;
  const ok = $('#dialog-ok');
  const cancel = $('#dialog-cancel');
  ok.textContent = okLabel;
  cancel.textContent = cancelLabel;
  ok.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
  return new Promise((resolve) => {
    dialogState.resolve = resolve;
    if (!dialog.open) dialog.showModal();
    (focus === 'ok' ? ok : cancel).focus();
  });
}

/** Answers the open question; closes the dialog unless another question replaces it. */
function settleDialog(answer, { keepOpen = false } = {}) {
  const { resolve } = dialogState;
  dialogState.resolve = null;
  if (!keepOpen) {
    const dialog = $('#dialog');
    if (dialog.open) dialog.close();
    const back = dialogState.returnFocus;
    dialogState.returnFocus = null;
    if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
  }
  if (resolve) resolve(answer);
}

function confirmLeave() {
  return confirmDialog({
    title: 'ยังไม่ได้บันทึก',
    message: 'ข้อความที่แก้ไว้ในหน้านี้ยังไม่ได้บันทึก ถ้าออกตอนนี้ ข้อความจะหายไป',
    okLabel: 'ออกโดยไม่บันทึก',
    cancelLabel: 'อยู่ต่อ',
    danger: true,
  });
}

/** The "กรุณาเข้าสู่ระบบใหม่" banner (a 401, or Access redirecting to its login page). */
function showSessionBanner() {
  const banner = $('#session-banner');
  if (!banner.hidden) return;
  banner.hidden = false;
  document.body.classList.add('has-session-banner');
  announce('กรุณาเข้าสู่ระบบใหม่ หมดเวลาเข้าสู่ระบบแล้ว', true);
  $('#session-reload').focus({ preventScroll: true });
}

/** Any later answer from the server shows the login is valid again: the banner goes. */
function hideSessionBanner() {
  const banner = $('#session-banner');
  if (banner.hidden) return;
  banner.hidden = true;
  document.body.classList.remove('has-session-banner');
}

/** Reloads on purpose: the editor was told to copy unsaved text first, so no second warning. */
function reloadPage() {
  state.allowUnload = true;
  window.location.reload();
}

/**
 * Leaves the page (a reload, or the logout link) after asking first when the form has unsaved
 * text: once the page goes, the text is gone, and iPhones never show the browser's own warning.
 */
async function leavePage(go) {
  if (blockedByWrite()) return;
  if (state.form && state.form.isDirty()) {
    const leave = await confirmDialog({
      title: 'ยังไม่ได้บันทึก',
      message: 'ข้อความที่แก้ไว้ในหน้านี้ยังไม่ได้บันทึก ถ้าต้องการเก็บไว้ ให้กด “อยู่ต่อ” แล้วคัดลอกข้อความก่อน ถ้าออกตอนนี้ ข้อความจะหายไป',
      okLabel: 'ออกโดยไม่บันทึก',
      cancelLabel: 'อยู่ต่อ',
      danger: true,
    });
    if (!leave) return;
  }
  state.allowUnload = true;
  go();
}

const reloadWithGuard = () => leavePage(() => window.location.reload());

/** The browser tab and window title follow the screen's heading. */
function syncTitle() {
  const heading = $('#main h1');
  const text = heading ? heading.textContent.replace(/\s+/g, ' ').trim() : '';
  document.title = text ? `${text} · ระบบผู้ดูแลเนื้อหา` : 'ระบบผู้ดูแลเนื้อหา · ชมรมญาติธรรม พุทธธรรมกรรมฐาน';
}

/** Moves focus to the screen's heading (DESIGN.md §13: focus follows screen changes). */
function focusHeading({ scroll = true } = {}) {
  const heading = $('#main h1');
  if (!heading) return;
  if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
  if (scroll) window.scrollTo(0, 0);
  heading.focus({ preventScroll: true });
}

/** An error box with the server's message in full, plus a way forward where there is one. */
function errorAlert(err, { level = 2 } = {}) {
  const actions = [];
  if (err.code === 'csrf') {
    // Asks first when the form has unsaved text (the reload would drop it).
    actions.push(el('button', { type: 'button', class: 'btn btn-ghost btn-sm', on: { click: reloadWithGuard } }, icon('refresh'), el('span', { text: 'โหลดหน้าใหม่' })));
  }
  if (err.code === 'not_editor') {
    actions.push(el('a', { class: 'btn btn-ghost btn-sm', href: '/cdn-cgi/access/logout' }, 'ออกจากระบบ'));
  }
  return el('div', { class: 'alert alert-error' },
    el(`h${level}`, { class: 'alert-title' }, icon('alert'), el('span', { text: err.message })),
    actions.length ? el('div', { class: 'alert-actions' }, actions) : null);
}

/* ======================================================================== 4. API client */

class ApiError extends Error {
  constructor(code, message, { status = 0, fields = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.fields = fields;
  }
}

/** Every unexpected exception becomes the generic Thai message (and is logged for maintainers). */
function asApiError(err) {
  if (err instanceof ApiError) return err;
  console.error(err);
  return new ApiError('internal', MESSAGES.internal);
}

/** The Access session is gone: show the banner; callers just stop. */
function sessionLost() {
  showSessionBanner();
  return new ApiError('session', MESSAGES.unauthenticated, { status: 401 });
}

/**
 * Calls the API. Resolves to the JSON body, or throws an ApiError:
 * - code 'session' for 401 or a redirect (the Access login page);
 * - code 'network' when no answer came (offline, a dropped connection, a timeout), and for a
 *   write whose success answer (2xx) cannot be read as a JSON object. For a write this means
 *   "result unknown": the server may have saved it (the callers check);
 * - otherwise the server's `error` code with its Thai `message` (and `fields` for invalid).
 */
async function api(method, path, body) {
  const write = method !== 'GET';
  const headers = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' };
  if (write) {
    headers['Content-Type'] = 'application/json';
    headers['X-Content-Admin'] = '1';
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), write ? WRITE_TIMEOUT_MS : READ_TIMEOUT_MS);
  let response;
  let data = null;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: write ? JSON.stringify(body ?? {}) : undefined,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'manual', // a redirect means Access wants a new login; never follow it
      signal: controller.signal,
    });
    if (response.type === 'opaqueredirect' || response.redirected || response.status === 401 ||
        (response.status >= 300 && response.status < 400)) {
      throw sessionLost();
    }
    if (/^application\/json\b/i.test(response.headers.get('Content-Type') || '')) {
      try {
        data = await response.json();
      } catch {
        data = null;
      }
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    // Offline, a dropped connection or the timeout. (With redirect: 'manual' an Access login
    // redirect is an answer, handled above, never a failure here.)
    throw new ApiError('network', MESSAGES.network);
  } finally {
    clearTimeout(timer);
  }

  if (response.ok) {
    hideSessionBanner();
    if (isObject(data)) return data;
    // A write the server answered with success, but whose answer could not be read (the
    // connection dropped while it arrived, or something in between replaced it): its result is
    // as unknown as with no answer at all, so the callers check before they say anything.
    if (write) throw new ApiError('network', MESSAGES.network, { status: response.status });
    throw new ApiError('internal', MESSAGES.internal, { status: response.status });
  }
  const code = isObject(data) && typeof data.error === 'string'
    ? data.error
    : STATUS_CODES[response.status] || 'internal';
  if (code === 'unauthenticated') throw sessionLost();
  const message = isObject(data) && typeof data.message === 'string' && data.message.trim()
    ? data.message
    : MESSAGES[code] || MESSAGES.internal;
  const fields = isObject(data) && isObject(data.fields) ? data.fields : null;
  throw new ApiError(code, message, { status: response.status, fields });
}

/* ======================================================================== 5. state and routing */

const state = {
  email: '',
  siteUrl: '',
  data: Object.fromEntries(Object.keys(KINDS).map((k) => [k, null])), // { items, at } per kind
  loading: Object.fromEntries(Object.keys(KINDS).map((k) => [k, null])), // the list request in flight
  localPhotos: new Map(), // teacher id -> { path, url }: a photo uploaded in this visit (the site lags)
  // localImageKey(kind, id) -> the image files saved with an entry in this visit ({ big, small }, the
  // site lags): a club journal issue's covers, the home page banner
  localCovers: new Map(),
  hash: '', // the route on screen
  form: null, // the FormView on screen, if any
  renderSeq: 0,
  expectHash: null, // a hash change this page made itself (no unsaved-change question)
  guardOpen: false,
  writing: false, // one write at a time
  allowUnload: false,
};

/** The entries of a kind, from the cache when it is fresh. */
function loadList(kind, { force = false } = {}) {
  const cached = state.data[kind];
  if (!force && cached && Date.now() - cached.at < LIST_MAX_AGE_MS) return Promise.resolve(cached.items);
  if (!force && state.loading[kind]) return state.loading[kind];
  const request = api('GET', `/api/${kind}`).then((res) => {
    const items = Array.isArray(res.items) ? res.items.filter((x) => isObject(x) && typeof x.id === 'string') : [];
    state.data[kind] = { items, at: Date.now() };
    return items;
  }).finally(() => {
    if (state.loading[kind] === request) state.loading[kind] = null;
  });
  state.loading[kind] = request;
  return request;
}

function findCached(kind, id) {
  const cached = state.data[kind];
  return cached ? cached.items.find((x) => x.id === id) || null : null;
}

/** The entry as the server has it now (a fresh list), or null when it is gone or unreachable. */
async function freshEntry(kind, id) {
  try {
    return (await loadList(kind, { force: true })).find((x) => x.id === id) || null;
  } catch {
    return null;
  }
}

/** Puts a saved entry into the cache where the server puts it (NEW_FIRST kinds go first). */
function upsertCached(kind, item) {
  const cached = state.data[kind];
  if (!cached) return;
  const i = cached.items.findIndex((x) => x.id === item.id);
  if (i !== -1) cached.items[i] = item;
  else if (NEW_FIRST.has(kind)) cached.items.unshift(item);
  else cached.items.push(item);
}

function removeCached(kind, id) {
  const cached = state.data[kind];
  if (cached) cached.items = cached.items.filter((x) => x.id !== id);
}

/*
 * Routes (hash based, so the phone's back button works):
 *   #/teachers  #/teachers/new  #/teachers/edit/<id>
 *   #/academic  #/academic/new  #/academic/edit/<id>   (and the same for every key of KINDS)
 *   #/home-banner   a kind with one entry (KINDS[kind].single) has its form there, and only there
 *   #/history
 */
const SECTIONS = Object.keys(KINDS).join('|');
const ROUTE_LIST = new RegExp(`^/(${SECTIONS})$`);
const ROUTE_NEW = new RegExp(`^/(${SECTIONS})/new$`);
const ROUTE_EDIT = new RegExp(`^/(${SECTIONS})/edit/([a-z0-9-]{1,80})$`);

function parseRoute(hash) {
  const path = String(hash || '').replace(/^#/, '');
  let m = ROUTE_LIST.exec(path);
  if (m) return { section: m[1], view: 'list' };
  m = ROUTE_NEW.exec(path);
  if (m) return { section: m[1], view: 'form', id: null };
  m = ROUTE_EDIT.exec(path);
  if (m) return { section: m[1], view: 'form', id: m[2] };
  if (path === '/history') return { section: 'history', view: 'history' };
  return null;
}

function updateTabs(route) {
  for (const tab of document.querySelectorAll('#tabs .tab')) {
    if (tab.dataset.section === route.section) tab.setAttribute('aria-current', route.view === 'form' ? 'true' : 'page');
    else tab.removeAttribute('aria-current');
  }
}

function disposeForm() {
  if (state.form) state.form.dispose();
  state.form = null;
}

/** Draws the screen for `hash`. A newer call wins over an older one still loading. */
async function render(hash, { force = false, initial = false } = {}) {
  const seq = ++state.renderSeq;
  let route = parseRoute(hash);
  if (!route) {
    hash = '#/teachers';
    history.replaceState(null, '', hash);
    route = parseRoute(hash);
  } else if (route.view === 'form' && !route.id && KINDS[route.section].fixed) {
    hash = `#/${route.section}`;
    history.replaceState(null, '', hash);
    route = parseRoute(hash);
  } else if (route.view === 'form' && KINDS[route.section].single) {
    hash = `#/${route.section}`;
    history.replaceState(null, '', hash);
    route = parseRoute(hash);
  }
  state.hash = hash;
  disposeForm();
  updateTabs(route);
  const main = $('#main');
  main.replaceChildren(el('p', { class: 'loading' }, el('span', { class: 'spinner', 'aria-hidden': 'true' }),
    el('span', { text: route.view === 'form' ? 'กำลังเปิดฟอร์ม…' : 'กำลังโหลดรายการ…' })));

  let screen;
  try {
    if (route.view === 'list' && KINDS[route.section].single) screen = await singleScreen(route.section, { force });
    else if (route.view === 'list') screen = await listScreen(route.section, { force });
    else if (route.view === 'history') screen = await historyScreen();
    else screen = await formScreen(route.section, route.id, { force });
  } catch (err) {
    screen = errorScreen(route, asApiError(err));
  }
  if (seq !== state.renderSeq) return;
  if (screen instanceof FormView) {
    state.form = screen;
    main.replaceChildren(screen.build());
    screen.mounted();
  } else {
    main.replaceChildren(screen);
  }
  syncTitle();
  if (!initial) focusHeading();
}

/** Puts a form view on screen without a fetch (after a save or "load latest"). */
function showForm(view, hash) {
  ++state.renderSeq;
  if (hash && window.location.hash !== hash) history.replaceState(null, '', hash);
  state.hash = window.location.hash;
  disposeForm();
  state.form = view;
  $('#main').replaceChildren(view.build());
  view.mounted();
  syncTitle();
  focusHeading();
}

/**
 * In-app navigation. Asks first when the form has unsaved changes; refuses while a save runs.
 * Resolves true when the page moved on.
 */
async function navigate(hash, { skipGuard = false } = {}) {
  if (blockedByWrite()) return false;
  if (!skipGuard && state.form && state.form.isDirty() && !(await confirmLeave())) return false;
  if (state.form) state.form.discarded = true;
  if (window.location.hash === hash) {
    await render(hash, { force: true }); // the same tab again: reload its data
    return true;
  }
  state.expectHash = hash;
  window.location.hash = hash;
  return true;
}

/** Back/forward buttons and typed URLs. The URL has already changed, so a "stay" puts it back. */
async function onHashChange() {
  const hash = window.location.hash;
  if (state.expectHash !== null) {
    const expected = state.expectHash;
    state.expectHash = null;
    if (hash === expected) {
      await render(hash);
      return;
    }
  }
  if (hash === state.hash) return;
  if (state.writing) {
    history.pushState(null, '', state.hash);
    toast(BUSY_MESSAGE, { kind: 'info' });
    return;
  }
  if (state.form && state.form.isDirty()) {
    if (state.guardOpen) return;
    state.guardOpen = true;
    const leave = await confirmLeave();
    state.guardOpen = false;
    if (!leave) {
      if (window.location.hash !== state.hash) history.pushState(null, '', state.hash);
      return;
    }
    state.form.discarded = true;
  }
  await render(window.location.hash);
}

/**
 * In-app links (#/…) go through navigate(), so the guard can ask before the URL changes. Links
 * that leave the page (ออกจากระบบ) ask first too when the form has unsaved text.
 */
function onDocumentClick(event) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (!link || link.target) return;
  const href = link.getAttribute('href');
  if (href === '#main') {
    event.preventDefault();
    focusHeading({ scroll: false });
    $('#main').scrollIntoView({ block: 'start' });
  } else if (href.startsWith('#/')) {
    event.preventDefault();
    navigate(href);
  } else if (!href.startsWith('#') && (state.writing || (state.form && state.form.isDirty()))) {
    event.preventDefault();
    leavePage(() => window.location.assign(link.href));
  }
}

function onBeforeUnload(event) {
  if (state.allowUnload) return;
  if (state.writing || (state.form && state.form.isDirty())) {
    event.preventDefault();
    event.returnValue = '';
  }
}

/**
 * True while a write runs. A tap on the busy button itself is ignored quietly (its label already
 * says "กำลังบันทึก…"); any other write or move gets a short note.
 */
function blockedByWrite(button = null) {
  if (!state.writing) return false;
  if (!(button && button.classList.contains('is-busy'))) toast(BUSY_MESSAGE, { kind: 'info' });
  return true;
}

/** Runs one write: blocks double submits, shows progress on the button, and always cleans up. */
async function runWrite(button, busyLabel, task) {
  if (blockedByWrite(button)) return;
  state.writing = true;
  document.body.classList.add('is-writing');
  const saved = button ? [...button.childNodes] : [];
  if (button) {
    button.classList.add('is-busy');
    button.setAttribute('aria-disabled', 'true');
    button.replaceChildren(el('span', { class: 'spinner', 'aria-hidden': 'true' }), el('span', { text: busyLabel }));
  }
  announce(busyLabel);
  try {
    await task();
  } finally {
    state.writing = false;
    document.body.classList.remove('is-writing');
    if (button) {
      button.classList.remove('is-busy');
      button.removeAttribute('aria-disabled');
      button.replaceChildren(...saved);
    }
  }
}

/* ======================================================================== 6. screens */

function screenHead(title, intro, action) {
  return el('div', { class: 'screen-head' },
    el('div', { class: 'screen-head-text' },
      el('h1', { tabindex: '-1', text: title }),
      intro ? el('p', { class: 'lead', text: intro }) : null),
    action || null);
}

async function listScreen(kind, { force }) {
  const items = await loadList(kind, { force });
  const cfg = KINDS[kind];
  const add = cfg.fixed ? null : el('a', { class: 'btn btn-primary', href: `#/${kind}/new` }, icon('plus'), el('span', { text: cfg.addLabel }));
  const card = (item, i) => {
    if (kind === 'teachers') return teacherCard(item);
    if (kind === 'academic') return articleCard(item);
    if (kind === 'club-journal') return coverCard(item, i === 0);
    return entryCard(kind, item);
  };
  const cards = (list) => el('ul', { class: `cards cards-${kind}`, role: 'list' }, list.map(card));
  let body;
  if (!items.length) body = el('div', { class: 'empty' }, el('p', { text: cfg.emptyText }));
  else if (cfg.groupOf) {
    // One heading per page, in the order of cfg.groupOrder (a page it does not name goes last).
    const groups = new Map();
    for (const item of items) {
      const g = cfg.groupOf(item);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(item);
    }
    const rank = (g) => (cfg.groupOrder.includes(g) ? cfg.groupOrder.indexOf(g) : cfg.groupOrder.length);
    body = el('div', { class: 'groups' }, [...groups.keys()].sort((a, b) => rank(a) - rank(b)).map((g) => {
      const id = uid('group');
      return el('section', { class: 'group', 'aria-labelledby': id },
        el('h2', { class: 'group-title', id, text: `${cfg.groupTitle(g)} (${fmtNum(groups.get(g).length)})` }), cards(groups.get(g)));
    }));
  } else body = cards(cfg.listOrder ? cfg.listOrder(items) : items);
  return el('section', { class: 'screen' },
    screenHead(cfg.title, cfg.intro, add),
    el('p', { class: 'count', text: `ทั้งหมด ${fmtNum(items.length)} รายการ` }),
    body);
}

/** The photo to show for a teacher: one uploaded in this visit first, then the public site's. */
function teacherPhotoSrc(item) {
  if (!item.image) return null;
  const local = state.localPhotos.get(item.id);
  if (local && local.path === item.image) return local.url;
  return safeHttpUrl(item.imageUrl);
}

function editLink(kind, id, name) {
  return el('a', { class: 'btn btn-secondary btn-sm card-edit', href: `#/${kind}/edit/${encodeURIComponent(id)}` },
    icon('edit'), el('span', { text: 'แก้ไข' }), el('span', { class: 'visually-hidden', text: ` ${name}` }));
}

function teacherCard(item) {
  const name = KINDS.teachers.nameOf(item);
  const compiled = item.status === 'compiled';
  const thumb = el('div', { class: 'thumb' });
  const src = teacherPhotoSrc(item);
  if (src) {
    const img = el('img', { src, alt: '', loading: 'lazy', decoding: 'async' });
    img.addEventListener('error', () => img.replaceWith(lotus()), { once: true }); // e.g. not on the site yet
    thumb.append(img);
  } else {
    thumb.append(lotus());
  }
  return el('li', { class: 'card' },
    thumb,
    el('div', { class: 'card-body' },
      el('h2', { class: 'card-title', text: name }),
      el('p', { class: 'card-badges' },
        el('span', { class: `badge ${compiled ? 'badge-ok' : 'badge-wait'}`, text: compiled ? 'มีประวัติแล้ว' : 'รอประวัติ' })),
      item.temple ? el('p', { class: 'card-sub', text: String(item.temple) }) : null,
      editLink('teachers', item.id, name)));
}

function articleCard(item) {
  const name = KINDS.academic.nameOf(item);
  const parts = [];
  if (item.journal) parts.push(String(item.journal));
  const volumeIssue = [item.volume ? `ปีที่ ${item.volume}` : '', item.issue ? `ฉบับที่ ${item.issue}` : ''].filter(Boolean).join(' ');
  if (volumeIssue) parts.push(volumeIssue);
  const published = typeof item.published === 'string' ? thaiDate(item.published) : '';
  if (published) parts.push(`เผยแพร่ ${published}`);
  return el('li', { class: 'card' },
    el('div', { class: 'card-body' },
      item.type ? el('p', { class: 'card-badges' }, el('span', { class: 'badge badge-type', text: String(item.type) })) : null,
      el('h2', { class: 'card-title clamp-3', text: name }),
      parts.length ? el('p', { class: 'card-sub', text: parts.join(' · ') }) : null,
      editLink('academic', item.id, name)));
}

/** The cover to show for a club journal issue: one saved in this visit first, then the public site's. */
function coverSrc(item) {
  const local = localCoverOf('club-journal', item);
  return local ? local.small.url : safeHttpUrl(item.coverUrl);
}

/** A club journal issue: its cover, the latest-issue badge for the first card, and its months. */
function coverCard(item, latest) {
  const name = KINDS['club-journal'].nameOf(item);
  const thumb = el('div', { class: 'thumb thumb-cover' });
  const src = coverSrc(item);
  if (src) {
    const img = el('img', { src, alt: '', loading: 'lazy', decoding: 'async' });
    img.addEventListener('error', () => img.replaceWith(lotus()), { once: true }); // e.g. not on the site yet
    thumb.append(img);
  } else {
    thumb.append(lotus());
  }
  const period = [item.months, item.year].filter((x) => x !== null && x !== undefined && x !== '').map(String).join(' ');
  return el('li', { class: 'card' },
    thumb,
    el('div', { class: 'card-body' },
      latest ? el('p', { class: 'card-badges' }, el('span', { class: 'badge badge-ok', text: 'ฉบับล่าสุด' })) : null,
      el('h2', { class: 'card-title', text: name }),
      period ? el('p', { class: 'card-sub', text: period }) : null,
      editLink('club-journal', item.id, name)));
}

/** A list card for the kinds after teachers and academic: KINDS[kind].card gives badges and a line. */
function entryCard(kind, item) {
  const cfg = KINDS[kind];
  const name = cfg.nameOf(item);
  const card = cfg.card(item);
  const badges = (card.badges || []).filter(Boolean);
  return el('li', { class: 'card' },
    el('div', { class: 'card-body' },
      badges.length ? el('p', { class: 'card-badges' }, badges.map((b) => el('span', { class: `badge ${b.cls}`, text: b.text }))) : null,
      // Under a page's heading (cfg.groupOf) a card's title is one level lower.
      el(cfg.groupOf ? 'h3' : 'h2', { class: 'card-title clamp-3', text: card.title || name }),
      card.sub ? el('p', { class: 'card-sub clamp-3', text: card.sub }) : null,
      editLink(kind, item.id, name)));
}

async function historyScreen() {
  const res = await api('GET', '/api/history?limit=50');
  const items = Array.isArray(res.items) ? res.items.filter(isObject) : [];
  // The lists give names to the ids; they are usually cached, and their failure does not matter here.
  const kinds = [...new Set(items.map((e) => e.kind))].filter((k) => typeof k === 'string' && Object.hasOwn(KINDS, k));
  await Promise.all(kinds.map((k) => loadList(k).catch(() => null)));
  const body = items.length
    ? el('ol', { class: 'history', role: 'list' }, items.map(historyItem))
    : el('div', { class: 'empty' }, el('p', { text: 'ยังไม่มีประวัติการแก้ไข' }));
  return el('section', { class: 'screen' },
    screenHead('ประวัติการแก้ไข', 'การแก้ไขล่าสุด 50 รายการ เรียงจากใหม่ไปเก่า'),
    body);
}

function historyItem(entry) {
  const kind = typeof entry.kind === 'string' && Object.hasOwn(KINDS, entry.kind) ? entry.kind : null;
  const label = (kind && ACTION_LABELS[kind][entry.action]) || 'แก้ไขเนื้อหา';
  const id = typeof entry.id === 'string' ? entry.id : '';
  const cached = kind && id ? findCached(kind, id) : null;
  const name = cached ? KINDS[kind].nameOf(cached) : id;
  const commit = typeof entry.commitUrl === 'string' && /^https:\/\/github\.com\//.test(entry.commitUrl) ? entry.commitUrl : null;
  return el('li', { class: 'hist' },
    el('p', { class: 'hist-time' }, el('time', { datetime: typeof entry.at === 'string' ? entry.at : null, text: thaiDateTime(entry.at) })),
    el('p', { class: 'hist-what', text: name ? `${label}: ${name}` : label }),
    entry.email ? el('p', { class: 'hist-who', text: `โดย ${entry.email}` }) : null,
    commit ? externalLink(commit, 'ดูการเปลี่ยนแปลงบน GitHub', 'ext-link') : null);
}

async function formScreen(kind, id, { force }) {
  if (!id) {
    loadList(kind).catch(() => {}); // only to warn early about an id that is taken
    return new FormView(kind, null);
  }
  const items = await loadList(kind, { force });
  const item = items.find((x) => x.id === id);
  if (!item) {
    return el('section', { class: 'screen' },
      screenHead('ไม่พบรายการนี้', 'รายการอาจถูกลบไปแล้ว หรือลิงก์ไม่ถูกต้อง'),
      el('a', { class: 'btn btn-secondary', href: `#/${kind}` }, icon('back'), el('span', { text: KINDS[kind].backLabel })));
  }
  return new FormView(kind, item);
}

/** The form of a kind with one entry (KINDS[kind].single): that entry, or a new one when the file has none. */
async function singleScreen(kind, { force }) {
  const items = await loadList(kind, { force });
  return new FormView(kind, items.find((x) => x.id === KINDS[kind].idOf({})) || null);
}

/** The address of an entry's form. A kind with one entry has only its own (#/home-banner). */
function formHash(kind, id) {
  return KINDS[kind].single ? `#/${kind}` : `#/${kind}/edit/${encodeURIComponent(id)}`;
}

function errorScreen(route, err) {
  const title = route.view === 'history' ? 'ประวัติการแก้ไข' : KINDS[route.section].title;
  const session = err.code === 'session';
  const retry = el('button', {
    type: 'button',
    class: 'btn btn-primary',
    on: { click: () => (session ? reloadPage() : render(state.hash, { force: true })) },
  }, icon('refresh'), el('span', { text: session ? 'โหลดหน้าใหม่' : 'ลองอีกครั้ง' }));
  // A network failure shows MESSAGES.network with "ลองอีกครั้ง" (the session is fine).
  const shown = session ? new ApiError('session', 'ยังโหลดข้อมูลไม่ได้ กรุณาเข้าสู่ระบบใหม่ แล้วลองอีกครั้ง') : err;
  const box = errorAlert(shown);
  box.append(el('div', { class: 'alert-actions' }, retry));
  return el('section', { class: 'screen' }, screenHead(title), box);
}

/** Full-page messages when the session check at start-up fails. */
function showFatal(err) {
  let title;
  const texts = [];
  const actions = [];
  // The server's message is the heading, so the page does not say the same thing twice.
  if (err.code === 'not_configured') {
    title = err.message;
    texts.push('ผู้ดูแลระบบยังตั้งค่าการเข้าสู่ระบบหรือการเชื่อมต่อกับ GitHub ไม่ครบ เมื่อตั้งค่าเรียบร้อยแล้ว หน้านี้จะใช้งานได้ตามปกติ');
  } else if (err.code === 'not_editor') {
    title = err.message;
    texts.push('หากต้องการสิทธิ์แก้ไข กรุณาติดต่อผู้ดูแลระบบของชมรม หรือออกจากระบบแล้วเข้าด้วยอีเมลอื่น');
    actions.push(el('a', { class: 'btn btn-primary', href: '/cdn-cgi/access/logout' }, 'ออกจากระบบ'));
  } else if (err.code === 'session') {
    $('#session-banner').hidden = true; // this page says the same thing
    document.body.classList.remove('has-session-banner');
    title = 'กรุณาเข้าสู่ระบบใหม่';
    texts.push('หมดเวลาเข้าสู่ระบบแล้ว กดโหลดหน้าใหม่เพื่อเข้าสู่ระบบอีกครั้ง');
    actions.push(el('button', { type: 'button', class: 'btn btn-primary', on: { click: reloadPage } }, icon('refresh'), el('span', { text: 'โหลดหน้าใหม่' })));
  } else {
    title = 'เปิดระบบไม่สำเร็จ';
    texts.push(err.message);
    actions.push(el('button', { type: 'button', class: 'btn btn-primary', on: { click: reloadPage } }, icon('refresh'), el('span', { text: 'ลองอีกครั้ง' })));
  }
  $('#main').replaceChildren(el('section', { class: 'screen' },
    el('h1', { tabindex: '-1', text: title }),
    texts.map((text) => el('p', { class: 'lead', text })),
    actions.length ? el('div', { class: 'alert-actions' }, actions) : null));
  syncTitle();
  focusHeading();
}

/* ======================================================================== 7. the edit form */

/**
 * One add/edit form. `item` is the entry as the API returns it (TeacherView / AcademicView), or
 * null for a new entry. `previousOf` holds the fields the editor changed before "load latest"
 * (only those), and `previousBase` the values those fields had when the editor started (null for
 * a new entry); `staged` is a photo picked but not uploaded yet (a teacher), or a cover picked but
 * not saved yet (a club journal issue), carried over when the form is redrawn.
 */
class FormView {
  constructor(kind, item, { previousOf = null, previousBase = null, staged = null } = {}) {
    this.kind = kind;
    this.cfg = KINDS[kind];
    this.item = item || null;
    this.isCreate = !item;
    this.baseHash = item ? item.hash : null;
    this.controls = {}; // field key -> control
    this.rowRefs = {}; // list key -> the rows sent, in order (maps the server's "sources.2.url")
    this.errorTargets = new Set();
    this.previousOf = previousOf;
    this.previousBase = previousBase;
    this.previousOpen = false;
    this.discarded = false; // the editor chose to leave without saving
    this.disposed = false;
    this.resultUnknown = false; // the last save lost its answer: it may have gone through
    this.photo = kind === 'teachers' ? new PhotoPanel(this, staged) : null;
    this.cover = Object.hasOwn(IMAGE_FIELDS, kind) ? new CoverField(this, staged, IMAGE_FIELDS[kind]) : null;
  }

  /** A field's spec: a text spot's depends on its format (cfg.fieldsFor). */
  fieldSpecs() {
    return this.cfg.fieldsFor ? this.cfg.fieldsFor(this.item) : this.cfg.fields;
  }

  fieldSpec(key) {
    return this.fieldSpecs()[key];
  }

  // ---- building ----

  build() {
    const cfg = this.cfg;
    const single = cfg.single === true; // the kind's only screen: no list to go back to, nothing to delete
    const name = this.isCreate ? '' : cfg.nameOf(this.item);
    // A long article title gets a smaller heading of at most three lines (the field below has it all).
    const heading = el('h1', { id: 'screen-title', tabindex: '-1' },
      single ? cfg.title
        : this.isCreate ? cfg.newTitle
        : [el('span', { class: 'eyebrow', text: cfg.editEyebrow }),
          el('span', { class: 'visually-hidden', text: ': ' }), // a pause between the two lines when read aloud
          el('span', { class: name.length > 60 ? 'h1-main h1-long' : 'h1-main', text: name })]);
    const links = [];
    if (!this.isCreate) {
      const page = publicPageUrl(this.kind, this.item);
      if (page) links.push(externalLink(page, 'ดูหน้านี้บนเว็บไซต์', 'ext-link'));
      if (this.photo) {
        links.push(el('button', { type: 'button', class: 'linklike ext-link', on: { click: () => this.photo.focusSection() } },
          icon('image'), el('span', { text: 'ไปที่ส่วนรูปภาพ' })));
      }
    }
    const head = el('div', { class: 'form-head' },
      single ? null : el('a', { class: 'back-link', href: `#/${this.kind}` }, icon('back'), el('span', { text: cfg.backLabel })),
      heading,
      single && cfg.intro ? el('p', { class: 'lead', text: cfg.intro }) : null,
      links.length ? el('div', { class: 'head-links' }, links) : null,
      el('p', { class: 'notice' }, icon('info'), el('span', { text: PUBLISH_NOTE })));

    this.alerts = el('div', { class: 'form-alerts', tabindex: '-1' });
    const form = el('form', { class: 'form', novalidate: true, 'aria-labelledby': 'screen-title' });
    // Saving publishes, so it happens only from the save button, never from Enter in a field.
    form.addEventListener('submit', (event) => event.preventDefault());
    form.addEventListener('keydown', (event) => this.onKeydown(event));
    form.addEventListener('input', (event) => {
      if (event.target instanceof HTMLTextAreaElement) autoGrow(event.target);
    });
    for (const section of cfg.sections) form.append(this.buildSection(section));
    form.append(this.buildActions());
    this.form = form;

    const root = el('div', { class: 'screen-form' }, head, this.alerts);
    const previous = this.previousOf ? this.buildPrevious() : null;
    if (previous) root.append(previous);
    root.append(form);
    if (this.photo) root.append(this.photo.build());
    if (!this.isCreate && !single && !cfg.fixed) root.append(this.buildDelete());
    this.root = root;

    this.initialValues = this.collect();
    this.initial = this.snapshot();
    return root;
  }

  /** After the form is in the page: sizes that need layout. */
  mounted() {
    this.root.querySelectorAll('textarea').forEach(autoGrow);
  }

  dispose() {
    this.disposed = true;
    if (this.cover) this.cover.release();
  }

  /** Hands a picked photo or cover that is not saved yet to a redrawn form. */
  takeStaged() {
    if (this.photo) return this.photo.takeStaged();
    if (this.cover) return this.cover.takeStaged();
    return null;
  }

  buildSection(section) {
    const id = uid('sec');
    const box = el('section', { class: 'panel', 'aria-labelledby': id },
      el('h2', { class: 'section-title', id, text: section.title }));
    const note = section.note ? section.note[this.isCreate ? 'create' : 'edit'] : null;
    if (note) box.append(el('p', { class: 'hint section-note', text: note }));
    for (const entry of section.fields) {
      const node = Array.isArray(entry)
        ? el('div', { class: 'field-row' }, entry.map((key) => this.buildField(key)).filter(Boolean))
        : this.buildField(entry);
      if (node) box.append(node); // append() would write a null as the text 'null'
    }
    return box;
  }

  /** The field's element, or null for a field not shown for this entry (spec.onlyIf). */
  buildField(key) {
    const spec = this.fieldSpec(key);
    if (spec.onlyIf && !spec.onlyIf(this.item)) return null;
    if (spec.type === 'id' && !this.isCreate) return this.buildIdDisplay(spec);
    if (spec.fixed && !this.isCreate) return this.buildFixedDisplay(key, spec);
    if (spec.type === 'cover') return this.cover.build(key, spec);
    if (spec.type === 'radio') return this.buildRadio(key, spec);
    if (spec.type === 'list' || spec.type === 'pairs') return this.buildList(key, spec);
    return this.buildInputField(key, spec);
  }

  /** The value a field starts with: the stored one, or the default of a new entry. */
  startValue(key) {
    const spec = this.fieldSpec(key);
    if (!this.item) {
      if (spec.type === 'list') return [];
      if (spec.type === 'pairs') return spec.minItems ? [{}] : [];
      return spec.defaultNew || '';
    }
    const value = this.item[key];
    if (spec.type === 'list') return Array.isArray(value) ? value.map((x) => (x === null || x === undefined ? '' : String(x))) : [];
    if (spec.type === 'pairs') return Array.isArray(value) ? value.map((x) => (isObject(x) ? x : {})) : [];
    return value === null || value === undefined ? '' : String(value);
  }

  /** An input or textarea with the attributes its type needs. */
  makeInput(type, { id, value = '', lang = null, rows = 2 } = {}) {
    const base = { id, class: 'input', autocomplete: 'off' };
    let input;
    if (type === 'longline' || type === 'paragraphs' || type === 'article' || type === 'pagetext') {
      input = el('textarea', {
        ...base,
        class: `input ta-${rows}`,
        rows,
        'data-rows': rows,
        lang,
        enterkeyhint: type === 'longline' ? 'next' : null,
        'data-single': type === 'longline' ? true : null,
      });
    } else if (type === 'url') {
      input = el('input', { ...base, type: 'url', inputmode: 'url', autocapitalize: 'none', spellcheck: 'false', lang: 'en', placeholder: 'https://', enterkeyhint: 'next' });
    } else if (type === 'int') {
      input = el('input', { ...base, class: 'input input-short', type: 'text', inputmode: 'numeric', autocapitalize: 'none', spellcheck: 'false', enterkeyhint: 'next' });
    } else if (type === 'id') {
      input = el('input', { ...base, type: 'text', autocapitalize: 'none', spellcheck: 'false', lang: 'en', enterkeyhint: 'next' });
    } else if (type === 'youtube' || type === 'sitelink' || type === 'issuelink') {
      // Links and video ids are case-sensitive: a phone must not capitalize or "correct" them.
      input = el('input', { ...base, type: 'text', inputmode: 'url', autocapitalize: 'none', spellcheck: 'false', lang: 'en', enterkeyhint: 'next' });
    } else if (type === 'date') {
      // A stored date that is not YYYY-MM-DD is shown as text, so it is never silently emptied.
      const asDate = value === '' || isRealDate(value);
      input = el('input', asDate
        ? { ...base, type: 'date', min: '1900-01-01', max: '2100-12-31', enterkeyhint: 'next' }
        : { ...base, type: 'text', lang: 'en', enterkeyhint: 'next' });
    } else {
      input = el('input', { ...base, type: 'text', lang, enterkeyhint: 'next' });
    }
    input.value = value;
    return input;
  }

  /** A labelled field with hints, an error line, the control and (for long texts) a counter. */
  buildInputField(key, spec) {
    const id = `f-${key}`;
    const input = this.makeInput(spec.input || spec.type, { id, value: this.startValue(key), lang: spec.lang || null, rows: spec.rows || 2 });
    const describedBy = [];
    const required = Boolean(spec.requiredMsg || (spec.requiredIf && spec.requiredIf(this.item)));
    const parts = [el('label', { class: 'label', for: id }, spec.label, required ? el('span', { class: 'req', text: ' (จำเป็น)' }) : null)];
    for (const hint of [spec.hint, spec.hint2]) {
      if (!hint) continue;
      const hintId = uid('hint');
      describedBy.push(hintId);
      parts.push(el('p', { class: 'hint', id: hintId, text: hint }));
    }
    if (spec.markupKey && this.item && this.item[spec.markupKey] === true) {
      const noteId = uid('note');
      describedBy.push(noteId);
      parts.push(el('p', { class: 'note-markup', id: noteId }, icon('alert'), el('span', { text: MARKUP_NOTE })));
    }
    const errEl = el('p', { class: 'field-error', id: uid('err'), hidden: true });
    parts.push(errEl);

    if (spec.type === 'date') {
      const thai = el('p', { class: 'date-thai' });
      const clear = el('button', { type: 'button', class: 'btn btn-ghost btn-sm' }, 'ล้างวันที่');
      const sync = () => {
        const text = thaiDate(input.value, true);
        thai.textContent = text ? `ตรงกับวันที่ ${text}` : '';
        thai.hidden = !text;
        clear.hidden = !input.value;
      };
      clear.addEventListener('click', () => {
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true })); // clears an error, updates the preview
        input.focus();
      });
      input.addEventListener('input', sync);
      input.addEventListener('change', sync);
      sync();
      parts.push(el('div', { class: 'date-row' }, input, clear), thai);
    } else {
      parts.push(input);
    }

    let counter = null;
    if (spec.max && ['line', 'longline', 'paragraphs', 'article', 'pagetext'].includes(spec.type)) {
      counter = el('p', { class: 'counter', hidden: true });
      parts.push(counter);
    }
    if (describedBy.length) input.setAttribute('aria-describedby', describedBy.join(' '));

    const wrap = el('div', { class: 'field' }, parts);
    const target = { getLabel: () => spec.label, inputs: [input], errEl, wrap, describedBy, focusEl: input };
    input.addEventListener('input', () => {
      this.clearTargetError(target);
      if (counter) updateCounter(counter, input.value, spec);
    });
    if (counter) updateCounter(counter, input.value, spec);
    if (spec.type === 'id') {
      input.addEventListener('change', () => { input.value = input.value.trim().toLowerCase(); });
    }
    if (spec.type === 'int') {
      input.addEventListener('change', () => { input.value = arabicDigits(input.value.trim()); });
    }
    this.controls[key] = { key, spec, kind: 'single', input, target, get: () => input.value };
    return wrap;
  }

  /** The id of a saved entry: shown, never editable (DESIGN.md §7). */
  buildIdDisplay(spec) {
    return el('div', { class: 'field' },
      el('p', { class: 'label', text: spec.label }),
      el('p', { class: 'static-value', lang: 'en' }, el('code', { text: this.item.id })),
      el('p', { class: 'hint', text: ID_IN_LINK.has(this.kind) ? 'รหัสนี้ใช้ในลิงก์ของหน้าเว็บ จึงเปลี่ยนไม่ได้' : 'รหัสนี้ใช้อ้างอิงรายการในระบบ จึงเปลี่ยนไม่ได้' }));
  }

  /** A value typed once when the entry was added (spec.fixed): shown, never sent again. */
  buildFixedDisplay(key, spec) {
    const value = this.item[key];
    return el('div', { class: 'field' },
      el('p', { class: 'label', text: spec.label }),
      el('p', { class: 'static-value static-number', text: value === null || value === undefined ? '' : String(value) }));
  }

  buildRadio(key, spec) {
    // Read as the Worker reads it, so a stored "compiled " is the option "compiled".
    const value = cleanLine(this.startValue(key));
    const errEl = el('p', { class: 'field-error', id: uid('err'), hidden: true });
    const inputs = [];
    // A stored text that is not one of the options (a topic added to the site by hand, say) stays
    // selectable and selected where the Worker keeps it as it is (spec.keepStored: choiceField in
    // src/validate.js), so saving the entry keeps it. Anywhere else (a teacher's status, a value
    // that is not text) no option is selected, and the editor is asked to choose one.
    const known = spec.options.some((option) => option.value === value);
    const keep = Boolean(spec.keepStored && this.item && typeof this.item[key] === 'string' && value && !known);
    const choices = keep
      ? [...spec.options, { value, title: `${value}:`, desc: 'ค่าเดิมของรายการนี้ ซึ่งไม่อยู่ในตัวเลือกของระบบ', stored: true }]
      : spec.options;
    const hintEl = spec.hint ? el('p', { class: 'hint', id: uid('hint'), text: spec.hint }) : null;
    const options = choices.map((option) => {
      const id = option.stored ? `f-${key}-stored` : `f-${key}-${option.value}`;
      const input = el('input', { type: 'radio', name: key, id, value: option.value, checked: value === option.value });
      inputs.push(input);
      return el('label', { class: 'option', for: id }, input,
        el('span', null, el('span', { class: 'option-title', text: option.title }), ' ', el('span', { text: option.desc })));
    });
    const wrap = el('fieldset', { class: 'field fieldset', 'aria-describedby': hintEl ? hintEl.id : null },
      el('legend', { class: 'label' }, spec.label, el('span', { class: 'req', text: ' (จำเป็น)' })),
      hintEl,
      errEl,
      el('div', { class: 'options' }, options));
    const target = {
      getLabel: () => spec.label,
      inputs,
      errEl,
      wrap,
      describedBy: hintEl ? [hintEl.id] : [],
      get focusEl() { return inputs.find((x) => x.checked) || inputs[0]; },
    };
    for (const input of inputs) input.addEventListener('change', () => this.clearTargetError(target));
    this.controls[key] = { key, spec, kind: 'single', target, get: () => (inputs.find((x) => x.checked) || {}).value || '' };
    return wrap;
  }

  /** Repeatable rows (works, disciples, keywords, sources, authors) with add and remove buttons. */
  buildList(key, spec) {
    const errEl = el('p', { class: 'field-error', id: uid('err'), hidden: true });
    const describedBy = [];
    let hintEl = null;
    if (spec.hint) {
      const hintId = uid('hint');
      describedBy.push(hintId);
      hintEl = el('p', { class: 'hint', id: hintId, text: spec.hint });
    }
    const rowsBox = el('ol', { class: 'rows', role: 'list' });
    const emptyNote = el('p', { class: 'rows-empty', text: 'ยังไม่มีรายการ' });
    const addBtn = el('button', { type: 'button', class: 'btn btn-ghost btn-sm' }, icon('plus'), el('span', { text: spec.addLabel }));
    const maxNote = el('p', { class: 'rows-max', hidden: true, text: `ครบจำนวนสูงสุดแล้ว (${fmtNum(spec.maxItems)} รายการ)` });
    const wrap = el('fieldset', { class: 'field fieldset' },
      el('legend', { class: 'label' }, spec.label, spec.minItems ? el('span', { class: 'req', text: ' (จำเป็น)' }) : null),
      hintEl, errEl, rowsBox, emptyNote, addBtn, maxNote);
    if (describedBy.length) wrap.setAttribute('aria-describedby', describedBy.join(' '));
    const ctrl = { key, spec, kind: 'list', rows: [], rowsBox, emptyNote, addBtn, maxNote };
    // The list as a whole (for "at least one author" or "too many items").
    ctrl.target = {
      getLabel: () => spec.label,
      inputs: [],
      errEl,
      wrap,
      describedBy,
      get focusEl() { return ctrl.rows.length ? ctrl.rows[0].first : addBtn; },
    };
    addBtn.addEventListener('click', () => {
      const row = this.addRow(ctrl, null);
      if (row) row.first.focus();
      this.clearTargetError(ctrl.target);
    });
    for (const value of this.startValue(key)) this.addRow(ctrl, value);
    this.syncRows(ctrl);
    this.controls[key] = ctrl;
    return wrap;
  }

  addRow(ctrl, value) {
    const { spec } = ctrl;
    if (ctrl.rows.length >= spec.maxItems) return null;
    const row = { inputs: {}, targets: {}, n: 0 };
    row.removeBtn = el('button', { type: 'button', class: 'btn-remove' }, icon('trash'), el('span', { text: 'ลบ' }));
    row.removeBtn.addEventListener('click', () => this.removeRow(ctrl, row));

    if (spec.type === 'list') {
      const input = this.makeInput(spec.item, { id: uid('f'), value: typeof value === 'string' ? value : '', rows: 2 });
      const errEl = el('p', { class: 'field-error', id: uid('err'), hidden: true });
      row.numEl = el('span', { class: 'row-num', 'aria-hidden': 'true' });
      // Long items get the full width on phones; their remove button goes below (see .row-long).
      row.el = el('li', { class: spec.item === 'longline' ? 'row row-long' : 'row' },
        row.numEl, el('div', { class: 'row-main' }, errEl, input), row.removeBtn);
      row.inputs.value = input;
      row.targets.value = { getLabel: () => `${spec.itemName} ลำดับที่ ${row.n}`, inputs: [input], errEl, wrap: row.el, describedBy: [], focusEl: input };
      input.addEventListener('input', () => this.clearTargetError(row.targets.value));
      row.first = input;
    } else {
      row.titleEl = el('p', { class: 'row-card-title' });
      const subs = spec.sub.map((sub) => {
        const id = uid('f');
        const start = isObject(value) && value[sub.key] !== undefined && value[sub.key] !== null ? String(value[sub.key]) : '';
        const input = this.makeInput(sub.type, { id, value: start, rows: 2 });
        const errEl = el('p', { class: 'field-error', id: uid('err'), hidden: true });
        const wrap = el('div', { class: 'sub-field' },
          el('label', { class: 'sub-label', for: id }, sub.label, sub.requiredMsg ? el('span', { class: 'req', text: ' (จำเป็น)' }) : null),
          errEl, input);
        row.inputs[sub.key] = input;
        row.targets[sub.key] = { getLabel: () => `${spec.itemName} ลำดับที่ ${row.n} – ${sub.label}`, inputs: [input], errEl, wrap, describedBy: [], focusEl: input };
        input.addEventListener('input', () => this.clearTargetError(row.targets[sub.key]));
        return wrap;
      });
      row.el = el('li', { class: 'row-card' }, el('div', { class: 'row-card-head' }, row.titleEl, row.removeBtn), subs);
      row.first = row.inputs[spec.sub[0].key];
    }
    ctrl.rows.push(row);
    ctrl.rowsBox.append(row.el);
    this.syncRows(ctrl);
    if (this.root && this.root.isConnected) row.el.querySelectorAll('textarea').forEach(autoGrow);
    return row;
  }

  removeRow(ctrl, row) {
    const index = ctrl.rows.indexOf(row);
    if (index === -1) return;
    ctrl.rows.splice(index, 1);
    for (const target of Object.values(row.targets)) this.errorTargets.delete(target);
    row.el.remove();
    this.syncRows(ctrl);
    const next = ctrl.rows[index] || ctrl.rows[index - 1];
    (next ? next.first : ctrl.addBtn).focus();
    announce(`ลบ${ctrl.spec.itemName}แล้ว`);
  }

  /** Numbers, labels, the empty note and the add button after rows change. */
  syncRows(ctrl) {
    const { spec } = ctrl;
    ctrl.rows.forEach((row, i) => {
      row.n = i + 1;
      row.removeBtn.setAttribute('aria-label', `ลบ${spec.itemName} ลำดับที่ ${row.n}`);
      if (spec.type === 'list') {
        row.numEl.textContent = `${row.n}.`;
        row.inputs.value.setAttribute('aria-label', `${spec.itemName} ลำดับที่ ${row.n}`);
      } else {
        row.titleEl.textContent = `${spec.itemName} ${row.n}`;
      }
    });
    const full = ctrl.rows.length >= spec.maxItems;
    ctrl.emptyNote.hidden = ctrl.rows.length > 0;
    ctrl.addBtn.hidden = full;
    ctrl.maxNote.hidden = !full;
  }

  buildActions() {
    this.saveBtn = el('button', { type: 'button', class: 'btn btn-primary btn-save', 'data-write': true },
      icon('check'), el('span', { text: 'บันทึก' }));
    this.saveBtn.addEventListener('click', () => this.save());
    const cancel = el('button', { type: 'button', class: 'btn btn-ghost btn-cancel' }, el('span', { text: 'ยกเลิก' }));
    cancel.addEventListener('click', () => navigate(`#/${this.kind}`));
    return el('div', { class: 'form-actions' }, this.saveBtn, cancel);
  }

  buildDelete() {
    const id = uid('sec');
    // A fixed page of the site links to this entry: the Worker refuses to delete it (409 linked).
    const linked = linkedFrom(this.kind, this.item.id);
    if (linked) {
      return el('section', { class: 'panel panel-danger', 'aria-labelledby': id },
        el('h2', { class: 'section-title', id, text: 'ลบรายการนี้' }),
        el('p', { class: 'muted', text: `รายการนี้ลบจากระบบนี้ไม่ได้ เพราะ${linked}ลิงก์มาที่รายการนี้ ถ้าต้องการลบ กรุณาแจ้งผู้ดูแลระบบให้แก้ลิงก์นั้นก่อน` }));
    }
    this.deleteAlerts = el('div', { class: 'panel-alerts', tabindex: '-1' });
    const button = el('button', { type: 'button', class: 'btn btn-danger-outline', 'data-write': true },
      icon('trash'), el('span', { text: 'ลบรายการนี้' }));
    button.addEventListener('click', () => this.remove(button));
    return el('section', { class: 'panel panel-danger', 'aria-labelledby': id },
      el('h2', { class: 'section-title', id, text: 'ลบรายการนี้' }),
      el('p', { class: 'muted', text: this.cfg.deleteText }),
      this.deleteAlerts,
      button);
  }

  /**
   * After "load latest": the fields this editor changed (and only those) where they differ from
   * the latest data. A field the editor emptied says so; a field the other editor changed too
   * is marked, so it is compared before anything is copied over.
   */
  buildPrevious() {
    const rows = previousRows(this.fieldSpecs(), this.cfg.inputKeys,
      { previousOf: this.previousOf, previousBase: this.previousBase }, (key) => this.startValueForDisplay(key));
    if (!rows.length) return null;
    const titleId = uid('prev');
    // The box says itself that the latest data was loaded: no toast covers it (reloadLatest).
    const box = el('section', { class: 'alert alert-warn previous', 'aria-labelledby': titleId },
      el('h2', { class: 'alert-title', id: titleId }, icon('info'), el('span', { text: 'ช่องที่คุณแก้ไว้ (ยังไม่ได้บันทึก)' })),
      el('p', { text: `${LOADED_LATEST} ฟอร์มด้านล่างเป็นข้อมูลล่าสุด กล่องนี้แสดงเฉพาะช่องที่คุณแก้ไว้ คัดลอกส่วนที่ต้องการไปวางในฟอร์ม แล้วกดบันทึกอีกครั้ง` }));
    for (const { spec, text, emptied, alsoChanged } of rows) {
      const id = uid('prev');
      const both = alsoChanged
        ? el('p', { class: 'previous-both' }, icon('alert'), el('span', { text: 'ผู้แก้ไขอีกคนแก้ช่องนี้ด้วย ตรวจข้อความในฟอร์มก่อนคัดลอก' }))
        : null;
      // An article body keeps its lines (its lists and quotes), so it gets a taller box.
      const rows = spec.type === 'article' ? 8 : 2;
      const parts = emptied
        ? [el('p', { class: 'previous-label', text: spec.label }), both, el('p', { class: 'previous-emptied', text: 'คุณลบข้อความในช่องนี้ไว้' })]
        : [el('label', { class: 'previous-label', for: id, text: spec.label }), both,
          el('textarea', { id, class: `input ta-${rows}`, rows, 'data-rows': rows, readonly: true, value: text })];
      box.append(...parts.filter(Boolean)); // append() would write a null as the text 'null'
    }
    const hide = el('button', { type: 'button', class: 'btn btn-ghost btn-sm' }, 'ซ่อนกล่องนี้');
    hide.addEventListener('click', () => {
      this.previousOpen = false;
      box.remove();
      focusHeading({ scroll: false });
    });
    box.append(el('div', { class: 'alert-actions' }, hide));
    this.previousOpen = true;
    return box;
  }

  startValueForDisplay(key) {
    const spec = this.fieldSpec(key);
    const value = this.startValue(key);
    return spec.type === 'pairs' ? value.filter(isObject) : value;
  }

  // ---- reading the form ----

  /** The form's values; empty rows are left out, and this.rowRefs maps what is sent to the rows. */
  collect() {
    const values = {};
    this.rowRefs = {};
    for (const [key, ctrl] of Object.entries(this.controls)) {
      if (ctrl.kind !== 'list') {
        values[key] = ctrl.get();
        continue;
      }
      const items = [];
      const refs = [];
      for (const row of ctrl.rows) {
        if (ctrl.spec.type === 'list') {
          const text = row.inputs.value.value;
          if (!text.trim()) continue;
          items.push(text);
        } else {
          const entry = {};
          let any = false;
          for (const sub of ctrl.spec.sub) {
            const text = row.inputs[sub.key].value;
            if (text.trim()) any = true;
            if (text.trim() || sub.requiredMsg) entry[sub.key] = text; // an empty optional part is not sent
          }
          if (!any) continue;
          items.push(entry);
        }
        refs.push(row);
      }
      values[key] = items;
      this.rowRefs[key] = refs;
    }
    return values;
  }

  /** A comparable picture of the form, for the unsaved-change guard (whitespace at the ends ignored). */
  snapshot() {
    return JSON.stringify(this.collect(), (key, value) => (typeof value === 'string' ? value.trim() : value));
  }

  isDirty() {
    if (this.discarded || this.disposed) return false;
    if (this.photo && this.photo.hasStaged()) return true;
    if (this.cover && (this.cover.hasStaged() || this.cover.preparing)) return true;
    if (this.previousOpen) return true;
    return this.snapshot() !== this.initial;
  }

  /**
   * The `item` body of PUT (TeacherInput / AcademicInput / …). A field without a control on this
   * form (spec.onlyIf, or spec.fixed on an edit) is not sent. A new entry's id is the id field, or
   * comes from other fields (cfg.idOf: a club journal issue's numbers).
   */
  payload(values) {
    const item = {};
    for (const key of this.cfg.inputKeys) {
      if (values[key] === undefined) continue;
      const spec = this.fieldSpec(key);
      let value = values[key];
      if (spec.type === 'int') {
        const digits = arabicDigits(cleanLine(value));
        value = /^\d{1,6}$/.test(digits) ? Number(digits) : digits;
      }
      item[key] = value;
    }
    if (this.isCreate) item.id = this.cfg.idOf ? this.cfg.idOf(item) : values.id.trim().toLowerCase();
    return item;
  }

  /**
   * The same checks as the server, so most mistakes show without a round trip. Every text and
   * link the editor changed is also checked for secrets (public/rules.js), with the server's
   * message, which names the part to remove. Like the server, a value left exactly as it is
   * stored is not checked again: it is already published, and an entry must stay saveable.
   */
  validate(values) {
    const fields = {};
    const fail = (path, message) => { if (!(path in fields)) fields[path] = message; };
    const secret = (path, text, kept = false) => {
      const problem = kept ? null : secretProblem(text);
      if (problem) fail(path, problem);
    };
    // The stored value of a field (a new entry has none), and a stored list.
    const stored = (key) => (this.item && Object.hasOwn(this.item, key) ? this.item[key] : undefined);
    const storedList = (key) => (Array.isArray(stored(key)) ? stored(key) : []);
    for (const [key, ctrl] of Object.entries(this.controls)) {
      const spec = ctrl.spec;
      const value = values[key];
      switch (spec.type) {
        case 'id': {
          const id = value.trim().toLowerCase();
          if (id.length < 3 || id.length > spec.max || !ID_PATTERN.test(id)) fail(key, V.id(spec.max));
          else if (reservedIdProblem(id, this.kind)) fail(key, reservedIdProblem(id, this.kind));
          else if (findCached(this.kind, id)) fail(key, MESSAGES.exists);
          else secret(key, id);
          break;
        }
        case 'line':
        case 'longline': {
          const text = cleanLine(value);
          if (!text) { if (spec.requiredMsg) fail(key, spec.requiredMsg); }
          else if (spec.max && text.length > spec.max) fail(key, V.tooLong(spec.max));
          else secret(key, text, text === stored(key));
          break;
        }
        case 'paragraphs': {
          // Measured and checked as the server reads it (cleanText, public/rules.js).
          const text = cleanText(value);
          if (!text && spec.requiredMsg) { fail(key, spec.requiredMsg); break; }
          // Unchanged text keeps the stored HTML on the server, which then neither measures it nor
          // checks it for secrets again.
          if (this.item && sameParagraphs(value, stored(key))) break;
          if (text.length > spec.max) fail(key, V.tooLong(spec.max));
          else if (paragraphsOf(text).some((p) => p.length > spec.paraMax)) fail(key, V.paragraph(spec.paraMax));
          else {
            // As typed and as the HTML the Worker would store, with the Worker's own function.
            const problem = paragraphsSecretProblem(text);
            if (problem) fail(key, problem);
          }
          break;
        }
        case 'article': {
          // An article body, through the Worker's own check, step by step (articleBodyCheck, as
          // articleBodyField in src/validate.js calls it): unchanged text keeps the stored HTML, so
          // it is neither measured nor checked again.
          const storedText = this.item ? articleStoredText(stored(key), this.item[spec.markupKey] === true) : null;
          const result = articleBodyCheck(cleanText(value), storedText, { max: spec.max, partMax: spec.paraMax });
          if (result.code === 'required') fail(key, spec.requiredMsg);
          else if (result.code === 'tooLong') fail(key, V.tooLong(spec.max));
          else if (result.code === 'part') fail(key, V.paragraph(spec.paraMax));
          else if (result.code === 'secret') fail(key, result.message);
          break;
        }
        case 'pagetext': {
          // As the Worker reads and checks it (validateTextSlot, public/rules.js).
          const text = textSlotClean(spec.format, value);
          const problem = textSlotProblem(spec.format, text, { required: Boolean(spec.requiredMsg) });
          if (problem) fail(key, problem);
          else secret(key, text, text === stored(key));
          break;
        }
        case 'url': {
          const text = cleanLine(value);
          const problem = text ? urlProblem(text) : null;
          if (problem) fail(key, problem);
          else secret(key, text, text === stored(key));
          break;
        }
        case 'int': {
          // As the Worker reads it (readInt in src/validate.js): Thai digits count, anything else
          // that is not a whole number is no number. spec.problem words the message for a number.
          const digits = arabicDigits(cleanLine(value));
          if (!digits) { if (spec.requiredMsg) fail(key, spec.requiredMsg); break; }
          const n = /^\d{1,6}$/.test(digits) ? Number(digits) : NaN;
          const problem = spec.problem ? spec.problem(n) : (Number.isInteger(n) && n >= 1 && n <= spec.max ? null : spec.msg);
          if (problem) fail(key, problem);
          break;
        }
        case 'date': {
          const text = value.trim();
          if (!text) { if (spec.requiredMsg) fail(key, spec.requiredMsg); break; }
          const problem = dateProblem(text);
          if (problem) fail(key, problem);
          break;
        }
        case 'radio':
          if (!value) fail(key, spec.requiredMsg);
          break;
        case 'issuelink': {
          // A club journal issue's link (issueLinkField in src/validate.js): empty is fine, and a
          // link kept exactly as stored is not checked again.
          const text = cleanLine(value);
          if (!text || text === stored(key)) break;
          const problem = issueLinkProblem(text) || secretProblem(text);
          if (problem) fail(key, problem);
          break;
        }
        case 'cover':
          // The cover goes with the save: a new issue needs one, and one still being prepared waits.
          if (this.cover.preparing) fail(key, `กำลังเตรียม${this.cover.spec.noun} กรุณารอสักครู่แล้วกดบันทึกอีกครั้ง`);
          else if (this.isCreate && !this.cover.hasStaged()) fail(key, spec.requiredMsg);
          break;
        case 'youtube': {
          // The Worker stores the video id only (youtubeIdOf, public/rules.js). An item that plays
          // a file of the club's own needs no YouTube link.
          const text = cleanLine(value);
          if (!text) { if (!(this.item && this.item.src)) fail(key, 'กรุณาใส่ลิงก์ YouTube ของรายการนี้'); }
          else if (!youtubeIdOf(text)) fail(key, 'กรุณาใส่ลิงก์ YouTube หรือรหัสวิดีโอ 11 ตัวอักษร');
          break;
        }
        case 'list':
          // An item the stored list already has (in any place) is kept as it is.
          value.forEach((text, i) => {
            const item = cleanLine(text);
            if (item.length > spec.itemMax) fail(`${key}.${i}`, V.tooLong(spec.itemMax));
            else secret(`${key}.${i}`, item, storedList(key).includes(item));
          });
          if (value.length > spec.maxItems) fail(key, V.tooMany(spec.maxItems));
          break;
        case 'pairs':
          // A part that a stored row (in any place) has in the same field is kept as it is.
          value.forEach((entry, i) => {
            for (const sub of spec.sub) {
              const text = cleanLine(entry[sub.key]);
              const path = `${key}.${i}.${sub.key}`;
              const kept = storedList(key).some((row) => isObject(row) && row[sub.key] === text);
              if (!text) { if (sub.requiredMsg) fail(path, sub.requiredMsg); }
              else if (sub.type === 'url') { const problem = urlProblem(text); if (problem) fail(path, problem); else secret(path, text, kept); }
              else if (sub.type === 'sitelink') {
                // A site link kept as it is stored may name any page (sitePathProblem anyPage).
                const problem = /^https:/i.test(text) ? urlProblem(text) : sitePathProblem(text, { anyPage: kept });
                if (problem) fail(path, problem); else secret(path, text, kept);
              }
              else if (sub.max && text.length > sub.max) fail(path, V.tooLong(sub.max));
              else secret(path, text, kept);
            }
          });
          if (value.length > spec.maxItems) fail(key, V.tooMany(spec.maxItems));
          if (spec.minItems && value.length < spec.minItems) fail(key, spec.minMsg);
          break;
        default:
          break;
      }
    }
    // The site shows a profile page only for compiled entries with a bio.
    if (this.kind === 'teachers' && values.status === 'compiled' && !cleanText(values.bioText)) {
      fail('bioText', V.compiledNeedsBio);
    }
    if (this.kind === 'activities' && values.date && values.endDate && values.endDate.trim() < values.date.trim()) {
      fail('endDate', 'วันสิ้นสุดต้องไม่ก่อนวันที่จัด');
    }
    // A new entry whose id comes from other fields (a club journal issue's numbers) may be taken.
    if (this.isCreate && this.cfg.idOf && !Object.keys(fields).some((path) => this.cfg.fields[path] && this.cfg.fields[path].fixed)) {
      const item = this.payload(values);
      if (findCached(this.kind, item.id)) fail(this.cfg.idField, this.cfg.existsMessage(item));
    }
    return fields;
  }

  // ---- errors ----

  /** The control behind a field name such as "name", "sources.2.url" or "works.3". */
  findTarget(path) {
    // Field names come from the server: only own keys count (never "constructor" or "__proto__").
    const parts = String(path).replace(/\[(\d+)\]/g, '.$1').split('.');
    const aliases = { bio: 'bioText', teaching: 'teachingText' };
    const key = Object.hasOwn(aliases, parts[0]) ? aliases[parts[0]] : parts[0];
    if (!Object.hasOwn(this.controls, key)) return null;
    const ctrl = this.controls[key];
    if (ctrl.kind !== 'list' || parts.length === 1) return ctrl.target;
    const refs = Object.hasOwn(this.rowRefs, key) ? this.rowRefs[key] : [];
    const row = /^\d+$/.test(parts[1]) ? refs[Number(parts[1])] : null;
    if (!row) return ctrl.target;
    if (parts[2] && Object.hasOwn(row.targets, parts[2])) return row.targets[parts[2]];
    return row.targets.value || Object.values(row.targets)[0];
  }

  setTargetError(target, message) {
    target.errEl.replaceChildren(icon('alert'), el('span', { text: message }));
    target.errEl.hidden = false;
    const describedBy = [...target.describedBy, target.errEl.id].join(' ');
    if (target.inputs.length) {
      for (const input of target.inputs) {
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', describedBy);
      }
    } else {
      target.wrap.setAttribute('aria-describedby', describedBy);
    }
    target.wrap.classList.add('has-error');
    this.errorTargets.add(target);
  }

  clearTargetError(target) {
    if (!this.errorTargets.has(target)) return;
    this.errorTargets.delete(target);
    target.errEl.hidden = true;
    target.errEl.replaceChildren();
    const restore = (node) => {
      if (target.describedBy.length) node.setAttribute('aria-describedby', target.describedBy.join(' '));
      else node.removeAttribute('aria-describedby');
    };
    if (target.inputs.length) {
      for (const input of target.inputs) {
        input.removeAttribute('aria-invalid');
        restore(input);
      }
    } else {
      restore(target.wrap);
    }
    target.wrap.classList.remove('has-error');
  }

  clearErrors() {
    for (const target of [...this.errorTargets]) this.clearTargetError(target);
    this.alerts.replaceChildren();
  }

  /**
   * Field errors (from this page or the server's `fields`): each next to its field, a summary at the
   * top, and focus on the first invalid field.
   */
  showErrors(fields, title = MESSAGES.invalid) {
    this.clearErrors();
    const items = [];
    for (const [path, message] of Object.entries(fields || {})) {
      if (typeof message !== 'string' || !message) continue;
      const target = this.findTarget(path);
      if (target) this.setTargetError(target, message);
      items.push({ target, message });
    }
    // In form order, fields without a place on the form last.
    items.sort((a, b) => {
      if (!a.target || !b.target) return (a.target ? 0 : 1) - (b.target ? 0 : 1);
      return a.target.wrap.compareDocumentPosition(b.target.wrap) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });
    const list = items.length
      ? el('ul', null, items.map(({ target, message }) => el('li', null, target
        ? el('button', { type: 'button', class: 'linklike', on: { click: () => focusTarget(target) } }, `${target.getLabel()}: ${message}`)
        : message)))
      : null;
    this.alerts.replaceChildren(el('div', { class: 'alert alert-error' },
      el('h2', { class: 'alert-title' }, icon('alert'), el('span', { text: title })),
      el('p', { text: 'กรุณาแก้ไขช่องที่มีข้อความสีแดง แล้วกดบันทึกอีกครั้ง' }),
      list));
    const first = items.find((x) => x.target);
    if (first) focusTarget(first.target);
    else this.alerts.focus();
  }

  /** The panel for 409 (exists, gone, conflict, format): the typed text stays on screen. */
  conflictAlert(err, { level = 2, photo = false } = {}) {
    const reload = el('button', { type: 'button', class: 'btn btn-primary' }, icon('refresh'), el('span', { text: LOAD_LATEST }));
    reload.addEventListener('click', () => this.reloadLatest(err.code));
    const advice = photo && err.code === 'conflict'
      ? 'รูปที่คุณเลือกไว้ยังอยู่ กด “โหลดข้อมูลล่าสุด” แล้วติ๊กยืนยันสิทธิ์และกดอัปโหลดอีกครั้ง'
      : {
        // A new entry whose id is taken may be the editor's own, saved a moment ago.
        exists: this.cfg.existsAdvice || 'รายการรหัสนี้อาจเป็นรายการที่บันทึกไว้แล้ว กด “โหลดข้อมูลล่าสุด” เพื่อเปิดรายการนั้น ระบบจะแสดงช่องที่คุณพิมพ์ไว้ให้เทียบ ถ้าเป็นรายการใหม่อีกรายการ ให้เปลี่ยนรหัสแล้วกดบันทึกอีกครั้ง',
        conflict: 'ข้อความที่คุณพิมพ์ไว้ยังอยู่ในฟอร์ม เมื่อกด “โหลดข้อมูลล่าสุด” ระบบจะแสดงช่องที่คุณแก้ไว้ให้คัดลอกไปใส่ใหม่',
      }[err.code] || 'ข้อความที่คุณพิมพ์ไว้ยังอยู่ในฟอร์ม คัดลอกเก็บไว้ได้ก่อนกด “โหลดข้อมูลล่าสุด”';
    // A cover picked but not saved goes with "โหลดข้อมูลล่าสุด" to the redrawn form (takeStaged).
    const coverKept = this.cover && this.cover.hasStaged() && ['exists', 'conflict'].includes(err.code)
      ? `${this.cover.spec.noun}ที่เลือกไว้จะยังอยู่ ไม่ต้องเลือกใหม่`
      : '';
    return el('div', { class: 'alert alert-warn' },
      el(`h${level}`, { class: 'alert-title' }, icon('alert'), el('span', { text: err.message })),
      el('p', { text: coverKept ? `${advice} ${coverKept}` : advice }),
      el('div', { class: 'alert-actions' }, reload));
  }

  /**
   * Shows an API error in `container` (the form's, the delete section's or the photo section's).
   * `level` is the heading level there; `photo` marks an upload, whose picked photo is kept.
   */
  showApiError(err, container, { level = 2, photo = false } = {}) {
    err = asApiError(err);
    if (err.code === 'session') return; // the session banner says what to do
    if (err.code === 'network') {
      // The answer was lost and the result is still unknown (callers check first when they can).
      container.replaceChildren(el('div', { class: 'alert alert-warn' },
        el(`h${level}`, { class: 'alert-title' }, icon('alert'), el('span', { text: UNKNOWN_TITLE })),
        el('p', { text: UNKNOWN_TEXT })));
      container.focus();
      return;
    }
    if (err.status === 409) {
      container.replaceChildren(this.conflictAlert(err, { level, photo }));
      // The field of a taken id: the id itself, or the field cfg.idField names (cfg.idOf).
      const idCtrl = this.controls.id || (this.cfg.idField ? this.controls[this.cfg.idField] : null);
      if (err.code === 'exists' && idCtrl) {
        this.setTargetError(idCtrl.target, this.cfg.existsMessage ? this.cfg.existsMessage(this.payload(this.collect())) : err.message);
        focusTarget(idCtrl.target);
      } else {
        container.focus();
      }
      return;
    }
    container.replaceChildren(errorAlert(err, { level }));
    container.focus();
  }

  // ---- actions ----

  onKeydown(event) {
    if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    const t = event.target;
    const oneLine = (t instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset', 'file'].includes(t.type)) ||
      (t instanceof HTMLTextAreaElement && t.hasAttribute('data-single'));
    if (!oneLine) return;
    event.preventDefault(); // Enter moves on; it never saves (a save publishes)
    focusNextField(this.form, t);
  }

  async save() {
    if (blockedByWrite(this.saveBtn)) return;
    this.clearErrors();
    const values = this.collect();
    const fields = this.validate(values);
    if (Object.keys(fields).length) {
      this.showErrors(fields);
      return;
    }
    const item = this.payload(values);
    const id = this.isCreate ? item.id : this.item.id;
    const path = `/api/${this.kind}/${encodeURIComponent(id)}`;
    const body = { baseHash: this.isCreate ? null : this.baseHash, item };
    // A club journal issue's cover, or the home page banner's image, goes in the same save, so the
    // entry and its image change in one commit.
    const sentCover = this.cover ? this.cover.staged : null;
    let res = null;
    let retried = false;
    await runWrite(this.saveBtn, 'กำลังบันทึก…', async () => {
      try {
        if (sentCover) body[this.cover.spec.bodyKey] = await this.cover.spec.body(sentCover);
        try {
          res = await api('PUT', path, body);
        } catch (err) {
          if (!(err instanceof ApiError && err.code === 'network')) throw err;
          // The answer was lost, so the save may have gone through. Sending the very same save
          // again is safe: the server answers it with 200 and no second commit when it is
          // already stored, and with 409 only when someone else changed the entry meanwhile.
          await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE_MS));
          retried = true;
          res = await api('PUT', path, body);
        }
      } catch (err) {
        err = asApiError(err);
        if (err.code === 'network') this.resultUnknown = true;
        if (err.code === 'invalid' && err.fields && Object.keys(err.fields).length) this.showErrors(err.fields, err.message);
        else this.showApiError(err, this.alerts);
      }
    });
    // Outside runWrite: the write is over, so the page may move on. "No change" after a lost
    // answer, or for a new entry, means the earlier attempt stored it: that is a save.
    if (res && !this.disposed) this.afterSave(res, { retried: retried || this.resultUnknown || this.isCreate, sentCover });
  }

  /**
   * `retried`: the save may have been stored by an earlier attempt; "no change" is then a save.
   * `sentCover`: the cover sent with it, which is now the issue's cover.
   */
  afterSave(res, { retried = false, sentCover = null } = {}) {
    const item = isObject(res.item) && typeof res.item.id === 'string' ? res.item : null;
    if (sentCover && this.cover.staged === sentCover) this.cover.staged = null;
    if (!item) {
      // Saved, but the answer has no entry: show the list, fetched again.
      if (sentCover) revokeCover(sentCover);
      state.data[this.kind] = null;
      this.discarded = true;
      navigate(`#/${this.kind}`, { skipGuard: true });
      toast(SAVED_MESSAGE);
      return;
    }
    upsertCached(this.kind, item);
    const unchanged = res.commitUrl === null && !retried;
    // The saved cover shows from memory in this visit: the site has it only after it redeploys.
    // A save that changed nothing sent the files stored already: they show too (the site may still
    // be redeploying an earlier save), with the note that the site is about to change only when a
    // copy from an earlier save in this visit had it. Only a version (the banner's v) shows that
    // such a copy is the image stored now: that copy then simply stays.
    if (sentCover) {
      const kept = state.localCovers.get(localImageKey(this.kind, item.id));
      const versioned = typeof item.v === 'string';
      if (unchanged && kept && versioned && kept.v === item.v) {
        revokeCover(sentCover);
      } else {
        sentCover.pending = !unchanged || Boolean(kept && kept.pending && !versioned);
        keepLocalCover(this.kind, item.id, sentCover, item.v);
      }
    }
    const staged = this.takeStaged();
    showForm(new FormView(this.kind, item, { staged }), formHash(this.kind, item.id));
    if (unchanged) toast(UNCHANGED_MESSAGE, { kind: 'info' });
    else toast(SAVED_MESSAGE, { href: publicPageUrl(this.kind, item) });
  }

  async remove(button) {
    if (blockedByWrite(button)) return;
    const name = this.cfg.nameOf(this.item);
    const ok = await confirmDialog({
      title: `ต้องการลบ “${name}” หรือไม่`,
      message: this.cfg.deleteConfirm,
      okLabel: 'ลบรายการนี้',
      danger: true,
    });
    if (!ok) return;
    this.deleteAlerts.replaceChildren();
    const { kind } = this;
    const { id } = this.item;
    let deleted = false;
    await runWrite(button, 'กำลังลบ…', async () => {
      try {
        await api('DELETE', `/api/${kind}/${encodeURIComponent(id)}`, { baseHash: this.baseHash });
        deleted = true;
      } catch (err) {
        // The answer was lost: the entry may be gone already. The list says.
        if (err instanceof ApiError && err.code === 'network') {
          const items = await loadList(kind, { force: true }).catch(() => null);
          if (items && !items.some((x) => x.id === id)) deleted = true;
        }
        if (!deleted) this.showApiError(err, this.deleteAlerts, { level: 3 });
      }
      if (deleted) {
        removeCached(kind, id);
        state.localPhotos.delete(id);
        dropLocalCover(kind, id);
      }
    });
    if (!deleted) return;
    this.discarded = true;
    if (state.form === this) await navigate(`#/${kind}`, { skipGuard: true });
    toast(DELETED_MESSAGE, { href: publicListUrl(kind) });
  }

  /**
   * "โหลดข้อมูลล่าสุด" after a 409: fetch again and redraw. The fields this editor changed (and
   * only those: never the other editor's values) stay visible in a box to copy from. For a new
   * entry whose id is taken (409 exists), the existing entry with that id opens instead: it may
   * be the editor's own, saved a moment ago with its answer lost.
   */
  async reloadLatest(code) {
    if (blockedByWrite()) return;
    const changed = editorChanges(this.fieldSpecs(), this.cfg.inputKeys, this.initialValues, this.collect());
    const typed = mergeTyped({ previousOf: this.previousOf, previousBase: this.previousBase }, changed, this.initialValues,
      { isCreate: this.isCreate });
    const wantedId = !this.isCreate ? null
      : this.cfg.idOf ? this.payload(this.collect()).id
        : this.controls.id ? this.controls.id.get().trim().toLowerCase() : null;
    let items;
    try {
      items = await loadList(this.kind, { force: true });
    } catch (err) {
      this.showApiError(err, this.alerts);
      return;
    }
    if (this.disposed) return;
    const id = this.item ? this.item.id : wantedId;
    const fresh = id ? items.find((x) => x.id === id) : null;
    if (!fresh) {
      // Deleted meanwhile: the list shows what is there now.
      const moved = await navigate(`#/${this.kind}`);
      if (moved && code === 'gone') toast(MESSAGES.gone, { kind: 'info' });
      return;
    }
    const staged = this.takeStaged();
    const view = new FormView(this.kind, fresh, { ...(typed || {}), staged });
    showForm(view, formHash(this.kind, fresh.id));
    if (view.previousOpen) {
      // The box "ช่องที่คุณแก้ไว้" says it itself. A toast would cover its lower part on a phone
      // for seconds, so there is none (and an older one goes); screen readers hear it instead.
      clearToasts();
      announce(`${LOADED_LATEST} ช่องที่คุณแก้ไว้อยู่ในกล่องเหนือฟอร์ม`);
    } else {
      toast(LOADED_LATEST, { kind: 'info' });
    }
  }

  /** A photo was uploaded or deleted: the entry changed, the typed text stays as it is. */
  photoChanged(res, localUrl = null) {
    const item = isObject(res.item) && this.item && res.item.id === this.item.id ? res.item : null;
    if (!item) {
      state.data.teachers = null;
      return null;
    }
    this.item = item;
    this.baseHash = item.hash;
    upsertCached('teachers', item);
    if (item.image && localUrl) state.localPhotos.set(item.id, { path: item.image, url: localUrl });
    if (!item.image) state.localPhotos.delete(item.id);
    return item;
  }
}

function updateCounter(counter, value, spec) {
  // An article body counts as the Worker measures it: as the text reads back (articleTextLength).
  const length = spec.type === 'article'
    ? articleTextLength(cleanText(value))
    : spec.type === 'pagetext' ? textSlotClean(spec.format, value).length
    : (spec.type === 'paragraphs' ? cleanText(value) : cleanLine(value)).length;
  if (length < spec.max * 0.8) {
    counter.hidden = true;
    return;
  }
  counter.hidden = false;
  const over = length > spec.max;
  counter.classList.toggle('is-over', over);
  counter.textContent = over
    ? `เกินกำหนด ${fmtNum(length - spec.max)} ตัวอักษร (ใส่ได้ไม่เกิน ${fmtNum(spec.max)})`
    : `${fmtNum(length)} / ${fmtNum(spec.max)} ตัวอักษร`;
}

/** Focuses a field and scrolls its label and error into view (above the sticky save bar). */
function focusTarget(target) {
  const node = target.focusEl;
  if (!node) return;
  node.focus({ preventScroll: true });
  (target.wrap || node).scrollIntoView({ block: 'nearest' });
}

/** Enter in a one-line field: the next field (or the save button after the last one). */
function focusNextField(form, current) {
  const fields = [];
  for (const node of form.querySelectorAll('input, textarea, select')) {
    if (node.disabled || node.type === 'hidden' || node.type === 'file' || node.closest('[hidden]')) continue;
    if (node.type === 'radio') {
      const group = [...form.querySelectorAll('input[type="radio"]')].filter((x) => x.name === node.name);
      if ((group.find((x) => x.checked) || group[0]) !== node) continue;
    }
    fields.push(node);
  }
  const next = fields[fields.indexOf(current) + 1];
  if (next) next.focus();
  else form.querySelector('.btn-save')?.focus();
}

/* ======================================================================== 8. photos */

class PhotoError extends Error {}

/**
 * Prepares a photo in the browser (DESIGN.md §11): draws it on a white canvas at most 800 px on the
 * long side and exports JPEG at quality 0.85, then 0.75, 0.65, 0.55 until it is at most 500 KB.
 * Resolves to { blob, url, width, height, size }; `url` is a blob: URL for the preview.
 */
async function preparePhoto(file) {
  const typeOk = PHOTO_TYPES.includes(file.type) || (!file.type && /\.(jpe?g|png|webp)$/i.test(file.name || ''));
  if (!typeOk) throw new PhotoError('รองรับเฉพาะไฟล์ JPG, PNG หรือ WebP กรุณาเลือกรูปใหม่');
  if (file.size > PHOTO_MAX_INPUT_BYTES) throw new PhotoError('ไฟล์ใหญ่เกินไป กรุณาเลือกรูปที่เล็กกว่า 40 MB');
  const source = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.addEventListener('load', resolve, { once: true });
      img.addEventListener('error', reject, { once: true });
      img.src = source;
    }).catch(() => { throw new PhotoError('เปิดรูปนี้ไม่ได้ กรุณาลองรูปอื่น'); });
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) throw new PhotoError('เปิดรูปนี้ไม่ได้ กรุณาลองรูปอื่น');
    const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(w, h));
    const width = Math.max(1, Math.round(w * scale));
    const height = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new PhotoError('เบราว์เซอร์นี้ย่อรูปไม่ได้ กรุณาลองเบราว์เซอร์อื่น');
    ctx.fillStyle = '#ffffff'; // transparent parts of PNG and WebP become white, not black
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);
    for (const quality of PHOTO_QUALITIES) {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= PHOTO_MAX_BYTES) {
        return { blob, url: URL.createObjectURL(blob), width, height, size: blob.size };
      }
    }
    throw new PhotoError('รูปนี้ยังใหญ่เกิน 500 KB แม้ย่อแล้ว กรุณาเลือกรูปอื่น');
  } finally {
    URL.revokeObjectURL(source);
  }
}

/** Standard base64 of a blob, without the data: prefix (the server decodes it strictly). */
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      const text = String(reader.result);
      resolve(text.slice(text.indexOf(',') + 1));
    });
    reader.addEventListener('error', () => reject(reader.error));
    reader.readAsDataURL(blob);
  });
}

const kilobytes = (bytes) => fmtNum(Math.max(1, Math.round(bytes / 1024)));

/**
 * The photo section of a teacher form: the current photo, a picker, a preview of the resized
 * photo, the required rights tick and an optional note on the source, upload and delete.
 * Uploading and deleting are their own commits; they keep the text the editor is typing.
 */
class PhotoPanel {
  constructor(view, staged) {
    this.view = view;
    this.staged = staged || null; // the resized photo waiting for upload
    this.rights = false;
    this.note = '';
    this.preparing = false;
    this.errorTargets = {};
    this.section = el('section', { class: 'panel', id: 'photo-section', 'aria-labelledby': 'photo-title' });
  }

  hasStaged() { return Boolean(this.staged); }

  /** Hands the waiting photo to a redrawn form. */
  takeStaged() {
    const staged = this.staged;
    this.staged = null;
    return staged;
  }

  build() {
    this.render();
    return this.section;
  }

  focusSection() {
    const heading = $('#photo-title', this.section);
    if (!heading) return;
    heading.scrollIntoView({ block: 'start' });
    heading.focus({ preventScroll: true });
  }

  render() {
    const item = this.view.item;
    this.rightsErr = null; // set again by buildStep() when a photo waits for upload
    this.rightsInput = null;
    this.noteErr = null;
    this.noteInput = null;
    const title = el('h2', { class: 'section-title', id: 'photo-title', tabindex: '-1', text: 'รูปภาพ' });
    if (!item) {
      this.section.replaceChildren(title, el('p', { class: 'muted', text: 'บันทึกข้อมูลครั้งแรกก่อน แล้วจึงเพิ่มรูปได้' }));
      return;
    }
    const name = KINDS.teachers.nameOf(item);
    this.alerts = el('div', { class: 'panel-alerts', tabindex: '-1' });

    // The current photo. One uploaded in this visit shows from memory: the site needs about 2 minutes.
    const local = item.image ? state.localPhotos.get(item.id) : null;
    const justUploaded = Boolean(local && local.path === item.image);
    const frame = el('div', { class: 'photo-frame' });
    const caption = el('p', { class: 'photo-caption', text: item.image ? 'รูปปัจจุบัน' : 'ยังไม่มีรูป' });
    const src = teacherPhotoSrc(item);
    if (src) {
      const img = el('img', { src, alt: `รูปปัจจุบันของ${name}` });
      img.addEventListener('error', () => {
        img.replaceWith(lotus());
        caption.textContent = 'ยังแสดงรูปจากเว็บไซต์ไม่ได้ในขณะนี้';
      }, { once: true });
      frame.append(img);
    } else {
      frame.append(lotus());
    }
    if (justUploaded) caption.textContent = 'รูปปัจจุบัน (บนเว็บไซต์จะเปลี่ยนภายในราว 2–10 นาที)';

    // Picking a file.
    const hintId = uid('hint');
    this.fileErr = el('p', { class: 'field-error', id: uid('err'), hidden: true });
    this.fileInput = el('input', { type: 'file', id: 'photo-file', class: 'file-input', accept: PHOTO_TYPES.join(','), 'aria-describedby': hintId });
    this.fileInput.addEventListener('change', () => this.onPick());
    const pickLabel = el('label', { for: 'photo-file', class: 'btn btn-secondary file-label' },
      this.preparing
        ? [el('span', { class: 'spinner', 'aria-hidden': 'true' }), el('span', { text: 'กำลังเตรียมรูป…' })]
        : [icon('image'), el('span', { text: item.image ? 'เลือกรูปใหม่' : 'เลือกรูป' })]);
    let deleteBtn = null;
    if (item.image) {
      deleteBtn = el('button', { type: 'button', class: 'btn btn-danger-outline', 'data-write': true }, icon('trash'), el('span', { text: 'ลบรูป' }));
      deleteBtn.addEventListener('click', () => this.removePhoto(deleteBtn));
    }

    const parts = [title, this.alerts,
      el('div', { class: 'photo-layout' },
        el('div', null, frame, caption),
        el('div', null,
          el('p', { class: 'hint', id: hintId, text: 'ใช้ไฟล์ JPG, PNG หรือ WebP ระบบจะย่อรูปให้ด้านยาวไม่เกิน 800 พิกเซล และไม่เกิน 500 KB ก่อนอัปโหลด' }),
          this.fileErr,
          el('div', { class: 'photo-actions' }, this.fileInput, pickLabel, deleteBtn)))];
    if (this.staged) parts.push(this.buildStep());
    this.section.replaceChildren(...parts);
    this.errorTargets = {
      file: { el: this.fileErr, input: this.fileInput },
      rights: this.rightsErr ? { el: this.rightsErr, input: this.rightsInput } : null,
      note: this.noteErr ? { el: this.noteErr, input: this.noteInput } : null,
    };
  }

  /** The resized photo, the rights tick, the source note and the upload button. */
  buildStep() {
    const staged = this.staged;
    const rightsHint = uid('hint');
    const noteHint = uid('hint');
    this.rightsErr = el('p', { class: 'field-error', id: uid('err'), hidden: true });
    this.rightsInput = el('input', { type: 'checkbox', id: 'photo-rights', checked: this.rights, 'aria-describedby': rightsHint });
    this.rightsInput.addEventListener('change', () => {
      this.rights = this.rightsInput.checked;
      if (this.rights) this.clearError('rights');
    });
    this.noteErr = el('p', { class: 'field-error', id: uid('err'), hidden: true });
    this.noteInput = el('input', {
      type: 'text', id: 'photo-note', class: 'input', maxlength: PHOTO_NOTE_MAX, autocomplete: 'off',
      enterkeyhint: 'done', value: this.note, 'aria-describedby': noteHint,
    });
    this.noteInput.addEventListener('input', () => {
      this.note = this.noteInput.value;
      this.clearError('note');
    });
    this.noteInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) event.preventDefault(); // uploading is a button press only
    });
    const upload = el('button', { type: 'button', class: 'btn btn-primary', 'data-write': true }, icon('upload'), el('span', { text: 'อัปโหลดรูป' }));
    upload.addEventListener('click', () => this.upload(upload));
    const discard = el('button', { type: 'button', class: 'btn btn-ghost' }, 'ไม่ใช้รูปนี้');
    discard.addEventListener('click', () => this.discard());
    return el('div', { class: 'photo-step' },
      el('h3', { class: 'photo-step-title', id: 'photo-step-title', tabindex: '-1', text: 'ตรวจรูปก่อนอัปโหลด' }),
      el('div', { class: 'photo-frame is-preview' },
        el('img', { src: staged.url, alt: 'รูปที่จะอัปโหลด', width: staged.width, height: staged.height })),
      el('p', { class: 'photo-caption', text: `${fmtNum(staged.width)} × ${fmtNum(staged.height)} พิกเซล · ประมาณ ${kilobytes(staged.size)} KB` }),
      el('div', { class: 'field sub-field' },
        this.rightsErr,
        el('label', { class: 'check', for: 'photo-rights' }, this.rightsInput,
          el('span', null, el('span', { class: 'option-title', text: 'ชมรมมีสิทธิ์ใช้รูปนี้' }), el('span', { class: 'req', text: ' (จำเป็น)' }))),
        el('p', { class: 'hint', id: rightsHint, text: 'ติ๊กเพื่อยืนยันว่าชมรมถ่ายรูปนี้เอง หรือได้รับอนุญาตจากเจ้าของรูปแล้ว' })),
      el('div', { class: 'field' },
        el('label', { class: 'label', for: 'photo-note', text: 'ที่มาของรูป (ไม่บังคับ)' }),
        el('p', { class: 'hint', id: noteHint, text: 'เช่น ได้รับอนุญาตจากวัด… ข้อความนี้เก็บไว้ในบันทึกของระบบ ไม่แสดงบนเว็บไซต์' }),
        this.noteErr,
        this.noteInput),
      el('div', { class: 'photo-actions' }, upload, discard));
  }

  showError(which, message) {
    const target = this.errorTargets[which];
    if (!target) return;
    target.el.replaceChildren(icon('alert'), el('span', { text: message }));
    target.el.hidden = false;
    target.input.setAttribute('aria-invalid', 'true');
    const describedBy = new Set((target.input.getAttribute('aria-describedby') || '').split(' ').filter(Boolean));
    describedBy.add(target.el.id);
    target.input.setAttribute('aria-describedby', [...describedBy].join(' '));
    if (which === 'rights') target.input.closest('.check')?.classList.add('has-error');
  }

  clearError(which) {
    const target = this.errorTargets[which];
    if (!target || target.el.hidden) return;
    target.el.hidden = true;
    target.el.replaceChildren();
    target.input.removeAttribute('aria-invalid');
    const describedBy = (target.input.getAttribute('aria-describedby') || '').split(' ').filter((x) => x && x !== target.el.id);
    if (describedBy.length) target.input.setAttribute('aria-describedby', describedBy.join(' '));
    else target.input.removeAttribute('aria-describedby');
    if (which === 'rights') target.input.closest('.check')?.classList.remove('has-error');
  }

  clearErrors() {
    for (const which of ['file', 'rights', 'note']) this.clearError(which);
    if (this.alerts) this.alerts.replaceChildren();
  }

  async onPick() {
    const file = this.fileInput.files && this.fileInput.files[0];
    if (!file || this.preparing) return;
    this.preparing = true;
    this.render();
    let result = null;
    let problem = null;
    try {
      result = await preparePhoto(file);
    } catch (err) {
      problem = err instanceof PhotoError ? err.message : 'เปิดรูปนี้ไม่ได้ กรุณาลองรูปอื่น';
      if (!(err instanceof PhotoError)) console.error(err);
    }
    this.preparing = false;
    if (this.view.disposed) {
      if (result) URL.revokeObjectURL(result.url);
      return;
    }
    if (result) {
      if (this.staged) URL.revokeObjectURL(this.staged.url);
      this.staged = result;
      this.rights = false; // a new photo needs its own confirmation
      this.note = '';
    }
    this.render();
    if (problem) {
      this.showError('file', problem);
      this.fileInput.focus();
      announce(problem, true);
    } else {
      $('#photo-step-title', this.section)?.focus();
      announce('เตรียมรูปเรียบร้อย กรุณาตรวจดูรูปก่อนอัปโหลด');
    }
  }

  discard() {
    if (this.staged) URL.revokeObjectURL(this.staged.url);
    this.staged = null;
    this.rights = false;
    this.note = '';
    this.render();
    this.fileInput.focus();
    announce('ยกเลิกรูปที่เลือกแล้ว');
  }

  async upload(button) {
    if (blockedByWrite(button)) return;
    this.clearErrors();
    if (!this.staged) {
      this.showError('file', V.noPhoto);
      this.fileInput.focus();
      return;
    }
    if (!this.rightsInput.checked) {
      this.showError('rights', V.rights);
      this.rightsInput.focus();
      return;
    }
    const note = cleanLine(this.noteInput.value);
    if (note.length > PHOTO_NOTE_MAX) {
      this.showError('note', V.tooLong(PHOTO_NOTE_MAX));
      this.noteInput.focus();
      return;
    }
    const staged = this.staged;
    const { view } = this;
    const id = view.item.id;
    const imageBefore = view.item.image || null;
    await runWrite(button, 'กำลังอัปโหลด…', async () => {
      try {
        const imageBase64 = await blobToBase64(staged.blob);
        let res;
        try {
          res = await api('POST', `/api/teachers/${encodeURIComponent(id)}/photo`, {
            baseHash: view.baseHash,
            imageBase64,
            rightsConfirmed: true,
            rightsNote: note,
          });
        } catch (err) {
          // The answer was lost: if the entry now has a new photo file, the upload went through.
          const fresh = err instanceof ApiError && err.code === 'network' ? await freshEntry('teachers', id) : null;
          if (!fresh || !fresh.image || fresh.image === imageBefore) throw err;
          res = { item: fresh, commitUrl: '' };
        }
        if (this.staged === staged) this.staged = null;
        this.rights = false;
        this.note = '';
        const item = view.photoChanged(res, staged.url);
        if (!view.disposed) {
          this.render();
          this.focusSection();
        }
        toast(res.commitUrl === null ? UNCHANGED_MESSAGE : SAVED_MESSAGE, {
          kind: res.commitUrl === null ? 'info' : 'success',
          href: item ? publicPageUrl('teachers', item) : null,
        });
      } catch (err) {
        if (!view.disposed) this.showUploadError(err);
      }
    });
  }

  showUploadError(err) {
    err = asApiError(err);
    if (err.code === 'session') return;
    if (err.code === 'invalid' && err.fields && Object.keys(err.fields).length) {
      const fields = err.fields;
      const known = { image: 'file', rightsConfirmed: 'rights', rightsNote: 'note' };
      let focusOn = null;
      for (const [key, which] of Object.entries(known)) {
        if (typeof fields[key] === 'string' && this.errorTargets[which]) {
          this.showError(which, fields[key]);
          focusOn = focusOn || this.errorTargets[which].input;
        }
      }
      const others = Object.entries(fields).filter(([key, msg]) => !(key in known) && typeof msg === 'string').map(([, msg]) => msg);
      this.alerts.replaceChildren(el('div', { class: 'alert alert-error' },
        el('h3', { class: 'alert-title' }, icon('alert'), el('span', { text: err.message })),
        others.length ? el('ul', null, others.map((msg) => el('li', { text: msg }))) : null));
      if (focusOn) focusOn.focus();
      else this.alerts.focus();
      return;
    }
    this.view.showApiError(err, this.alerts, { level: 3, photo: true });
  }

  async removePhoto(button) {
    if (blockedByWrite(button)) return;
    const { view } = this;
    const name = KINDS.teachers.nameOf(view.item);
    const ok = await confirmDialog({
      title: `ต้องการลบรูปของ “${name}” หรือไม่`,
      message: 'รูปนี้จะหายจากเว็บไซต์ภายในราว 2–10 นาที',
      okLabel: 'ลบรูป',
      danger: true,
    });
    if (!ok) return;
    this.clearErrors();
    const id = view.item.id;
    await runWrite(button, 'กำลังลบรูป…', async () => {
      try {
        let res;
        try {
          res = await api('DELETE', `/api/teachers/${encodeURIComponent(id)}/photo`, { baseHash: view.baseHash });
        } catch (err) {
          // The answer was lost: if the entry has no photo now, the delete went through.
          const fresh = err instanceof ApiError && err.code === 'network' ? await freshEntry('teachers', id) : null;
          if (!fresh || fresh.image) throw err;
          res = { item: fresh, commitUrl: '' };
        }
        const item = view.photoChanged(res);
        if (!view.disposed) {
          this.render();
          this.focusSection();
        }
        toast(res.commitUrl === null ? 'รูปนี้ถูกลบไปแล้ว' : DELETED_MESSAGE, {
          kind: res.commitUrl === null ? 'info' : 'success',
          href: item ? publicPageUrl('teachers', item) : null,
        });
      } catch (err) {
        if (!view.disposed) this.view.showApiError(err, this.alerts, { level: 3 });
      }
    });
  }
}

/* ---- the club journal's covers ---- */

/**
 * Makes the two cover files of a club journal issue from a picked image, in the browser
 * (DESIGN.md §11.1). The middle of the image is cropped to the cover's shape (906:1280), drawn
 * on white at 906 × 1280 and, from that, at 453 × 640; each is exported as JPEG at quality 0.9,
 * then 0.85, … 0.55 until it is at most 300 KB. Resolves to { big, small, notes }: big and small
 * are { blob, url, width, height, size } (`url` a blob: URL for the preview), and notes say what
 * to check (a picture smaller than the large cover, a crop of more than 3% of it).
 */
async function prepareCover(file) {
  return withPicked(file, 'ภาพปก', async (img, w, h) => {
    const [large, small] = COVER_SIZES;
    // The largest part of the picture with the cover's shape, around its middle.
    const wide = w * large.height > h * large.width;
    const cropW = wide ? Math.round((h * large.width) / large.height) : w;
    const cropH = wide ? h : Math.round((w * large.height) / large.width);
    if (cropW < small.width || cropH < small.height) {
      throw new PhotoError(`ภาพนี้เล็กเกินไปสำหรับภาพปก (${w} × ${h} พิกเซล) ภาพปกต้องกว้างอย่างน้อย ${small.width} และสูงอย่างน้อย ${small.height} พิกเซล กรุณาเลือกไฟล์ที่ละเอียดกว่านี้`);
    }
    const notes = [];
    if (cropW < large.width) {
      notes.push(`ภาพที่เลือกมีความละเอียดต่ำกว่าภาพปกขนาดใหญ่ (${large.width} × ${large.height} พิกเซล) ภาพปกบนเว็บอาจไม่คมชัด ถ้ามีไฟล์ที่ละเอียดกว่านี้ ควรใช้ไฟล์นั้น`);
    }
    const cut = 1 - (cropW * cropH) / (w * h);
    if (cut > COVER_CROP_NOTE) {
      notes.push(`ระบบตัดขอบ${wide ? 'ซ้ายและขวา' : 'บนและล่าง'}ของภาพออกราว ${Math.round(cut * 100)}% ให้ได้สัดส่วนของปก กรุณาตรวจว่าชื่อวารสารและข้อความบนปกยังครบ`);
    }
    const bigCanvas = drawScaled(img, Math.floor((w - cropW) / 2), Math.floor((h - cropH) / 2), cropW, cropH, large.width, large.height);
    const smallCanvas = drawScaled(bigCanvas, 0, 0, large.width, large.height, small.width, small.height);
    return jpegPair(bigCanvas, COVER_MAX_BYTES, smallCanvas, COVER_MAX_BYTES, 'ภาพปก', notes);
  });
}

/**
 * Makes the two files of the home page banner from a picked image, in the browser (DESIGN.md
 * §11.2). An image 1.5 to 4 times as wide as high keeps its shape; a wider or higher one is cut
 * around its middle to the nearest of the two (a cut of more than BANNER_CROP_NOTE is pointed out).
 * It is drawn on white at 2000 px wide and, from that, at 1000 px wide and half as high; each is
 * exported as JPEG at quality 0.9, then 0.85, … 0.55 until it fits its size in HOME_BANNER.files.
 * Resolves to { big, small, notes } like prepareCover; the last note always asks to check the alt text.
 */
async function prepareBanner(file) {
  return withPicked(file, 'ภาพแบนเนอร์', async (img, w, h) => {
    const [large, small] = HOME_BANNER.files;
    const { minHeight, maxHeight } = HOME_BANNER;
    // Wider than 4:1 loses some of its sides, higher than 1.5:1 some of its top and bottom.
    const wide = w * minHeight > h * large.width;
    const high = w * maxHeight < h * large.width;
    const cropW = wide ? Math.round((h * large.width) / minHeight) : w;
    const cropH = high ? Math.round((w * maxHeight) / large.width) : h;
    // The least size: the small file's width, and the height that keeps it within 4:1 (250 px).
    const lowest = Math.ceil((small.width * minHeight) / large.width);
    if (cropW < small.width && wide && w >= small.width) {
      // Wide enough, but too low: cut to 4:1 it is narrower than the small file.
      throw new PhotoError(`ภาพนี้กว้างเกิน 4 เท่าของความสูง (${w} × ${h} พิกเซล) เมื่อตัดขอบให้ได้สัดส่วนของแบนเนอร์จะเหลือกว้างเพียง ${fmtNum(cropW)} พิกเซล ภาพแบนเนอร์ต้องสูงอย่างน้อย ${fmtNum(lowest)} พิกเซล กรุณาเลือกภาพที่สูงกว่านี้`);
    }
    if (cropW < small.width) {
      throw new PhotoError(`ภาพนี้เล็กเกินไปสำหรับแบนเนอร์ (${w} × ${h} พิกเซล) ภาพแบนเนอร์ต้องกว้างอย่างน้อย ${fmtNum(small.width)} และสูงอย่างน้อย ${fmtNum(lowest)} พิกเซล กรุณาเลือกไฟล์ที่ละเอียดกว่านี้`);
    }
    const height = Math.min(maxHeight, Math.max(minHeight, Math.round((large.width * cropH) / cropW)));
    const notes = [];
    if (cropW < large.width) {
      // A picture wider than 4:1 is narrower once cut: its height is what falls short.
      notes.push(wide
        ? `เมื่อตัดขอบซ้ายและขวาให้ได้สัดส่วนของแบนเนอร์แล้ว ภาพเหลือกว้าง ${fmtNum(cropW)} พิกเซล น้อยกว่าภาพแบนเนอร์ขนาดใหญ่ (${fmtNum(large.width)} พิกเซล) บนจอใหญ่ภาพอาจไม่คมชัด ถ้ามีภาพที่สูงกว่านี้หรือละเอียดกว่านี้ ควรใช้ภาพนั้น`
        : `ภาพที่เลือกกว้าง ${fmtNum(w)} พิกเซล น้อยกว่าภาพแบนเนอร์ขนาดใหญ่ (${fmtNum(large.width)} พิกเซล) บนจอใหญ่ภาพอาจไม่คมชัด ถ้ามีไฟล์ที่ละเอียดกว่านี้ ควรใช้ไฟล์นั้น`);
    }
    const cut = 1 - (cropW * cropH) / (w * h);
    if (cut > BANNER_CROP_NOTE) {
      notes.push(`ภาพนี้${wide ? 'กว้าง' : 'สูง'}เกินสัดส่วนของแบนเนอร์ (กว้าง 1.5 ถึง 4 เท่าของความสูง) ระบบจึงตัดขอบ${wide ? 'ซ้ายและขวา' : 'บนและล่าง'}ออกราว ${Math.max(1, Math.round(cut * 100))}% กรุณาตรวจว่าข้อความบนภาพยังครบ`);
    }
    // The alt text is the image for those who cannot see it: a new image needs its own.
    notes.push('ตรวจคำอธิบายภาพด้านล่างให้ตรงกับภาพนี้ ทั้งข้อความที่พิมพ์อยู่บนภาพและสิ่งที่อยู่ในภาพ');
    const bigCanvas = drawScaled(img, Math.floor((w - cropW) / 2), Math.floor((h - cropH) / 2), cropW, cropH, large.width, height);
    const smallCanvas = drawScaled(bigCanvas, 0, 0, large.width, height, small.width, bannerSmallHeight(height));
    return jpegPair(bigCanvas, large.maxBytes, smallCanvas, small.maxBytes, 'ภาพแบนเนอร์', notes);
  });
}

/**
 * Opens a picked JPG, PNG or WebP file as an image and resolves to `work(img, width, height)`; the
 * file's URL is freed afterwards. `noun` names the image in the messages (ภาพปก, ภาพแบนเนอร์).
 */
async function withPicked(file, noun, work) {
  const typeOk = PHOTO_TYPES.includes(file.type) || (!file.type && /\.(jpe?g|png|webp)$/i.test(file.name || ''));
  if (!typeOk) throw new PhotoError(`รองรับเฉพาะไฟล์ JPG, PNG หรือ WebP กรุณาเลือก${noun}ใหม่`);
  if (file.size > PHOTO_MAX_INPUT_BYTES) throw new PhotoError('ไฟล์ใหญ่เกินไป กรุณาเลือกไฟล์ที่เล็กกว่า 40 MB');
  const source = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.addEventListener('load', resolve, { once: true });
      img.addEventListener('error', reject, { once: true });
      img.src = source;
    }).catch(() => { throw new PhotoError('เปิดภาพนี้ไม่ได้ กรุณาลองไฟล์อื่น'); });
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) throw new PhotoError('เปิดภาพนี้ไม่ได้ กรุณาลองไฟล์อื่น');
    return await work(img, w, h);
  } finally {
    URL.revokeObjectURL(source);
  }
}

/** { big, small, notes }: both canvases as JPEGs within their sizes (the big one's URL is freed if the small one fails). */
async function jpegPair(bigCanvas, bigMax, smallCanvas, smallMax, noun, notes) {
  const big = await jpegUnder(bigCanvas, bigMax, noun);
  try {
    return { big, small: await jpegUnder(smallCanvas, smallMax, noun), notes };
  } catch (err) {
    URL.revokeObjectURL(big.url);
    throw err;
  }
}

/** A canvas of width × height filled white (a transparent PNG or WebP turns white, not black). */
function whiteCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new PhotoError('เบราว์เซอร์นี้ย่อภาพไม่ได้ กรุณาลองเบราว์เซอร์อื่น');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return canvas;
}

/**
 * Part (sx, sy, sw, sh) of an image or canvas drawn at width × height. A picture more than twice
 * that size is halved step by step first: one large step loses detail in some browsers.
 */
function drawScaled(source, sx, sy, sw, sh, width, height) {
  let from = source;
  let rect = [sx, sy, sw, sh];
  while (rect[2] > width * 2 && rect[3] > height * 2) {
    const step = whiteCanvas(Math.round(rect[2] / 2), Math.round(rect[3] / 2));
    step.getContext('2d').drawImage(from, ...rect, 0, 0, step.width, step.height);
    from = step;
    rect = [0, 0, step.width, step.height];
  }
  const canvas = whiteCanvas(width, height);
  canvas.getContext('2d').drawImage(from, ...rect, 0, 0, width, height);
  return canvas;
}

/** The canvas as a JPEG of at most maxBytes, at the best quality of COVER_QUALITIES that fits; `noun` names it. */
async function jpegUnder(canvas, maxBytes, noun) {
  for (const quality of COVER_QUALITIES) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob) throw new PhotoError('เบราว์เซอร์นี้สร้างไฟล์ภาพไม่ได้ กรุณาลองเบราว์เซอร์อื่น');
    if (blob.size <= maxBytes) {
      return { blob, url: URL.createObjectURL(blob), width: canvas.width, height: canvas.height, size: blob.size };
    }
  }
  throw new PhotoError(`${noun}นี้ยังใหญ่เกิน ${fmtNum(maxBytes / 1024)} KB แม้ลดความละเอียดแล้ว กรุณาเลือกภาพอื่น`);
}

/** Frees the preview URLs of a prepared cover. */
function revokeCover(cover) {
  URL.revokeObjectURL(cover.big.url);
  URL.revokeObjectURL(cover.small.url);
}

/** The key of an entry's image files in state.localCovers. */
const localImageKey = (kind, id) => `${kind}/${id}`;

/**
 * A cover or banner saved in this visit shows from memory: the site has it only after it redeploys.
 * `v` is the version the save gave the entry (a banner's; a club journal issue has none); the
 * cover's `pending` says whether that save changed the files (the form then says the site will).
 */
function keepLocalCover(kind, id, cover, v) {
  const key = localImageKey(kind, id);
  const old = state.localCovers.get(key);
  if (old && old !== cover) revokeCover(old);
  cover.v = v;
  state.localCovers.set(key, cover);
}

/**
 * The image saved in this visit for an entry, while the entry still has it: once the entry's
 * version is another one (an image saved since, in another tab or by someone else), the copy in
 * memory is old, so it is dropped and the site's image shows.
 */
function localCoverOf(kind, item) {
  const kept = state.localCovers.get(localImageKey(kind, item.id));
  if (!kept) return null;
  if (kept.v === item.v) return kept;
  dropLocalCover(kind, item.id);
  return null;
}

function dropLocalCover(kind, id) {
  const key = localImageKey(kind, id);
  const old = state.localCovers.get(key);
  if (old) revokeCover(old);
  state.localCovers.delete(key);
}

/** The `cover` of a club journal save: both files in standard base64 (readCovers in src/app.js). */
async function coverBody(cover) {
  const [big, small] = await Promise.all([blobToBase64(cover.big.blob), blobToBase64(cover.small.blob)]);
  return { [COVER_SIZES[0].key]: big, [COVER_SIZES[1].key]: small };
}

/** The `banner` of a home page banner save: both files in standard base64 (readBanner in src/app.js). */
async function bannerBody(files) {
  const [big, small] = await Promise.all([blobToBase64(files.big.blob), blobToBase64(files.small.blob)]);
  return { [HOME_BANNER.files[0].key]: big, [HOME_BANNER.files[1].key]: small };
}

/**
 * The image of an entry in its form, sent with its save (IMAGE_FIELDS): a club journal issue's
 * cover (DESIGN.md §11.1) or the home page banner (§11.2). It shows the image the entry has, a
 * picker, and the two files made from the picked image (spec.prepare) with what to check in them.
 * They are sent with the save (FormView.save), so the entry and its image change in one commit.
 * A new entry needs one; an edit keeps its image unless another is picked.
 */
class CoverField {
  constructor(view, staged, spec) {
    this.view = view;
    this.spec = spec;
    this.staged = staged || null; // the prepared files waiting for the save
    this.preparing = false;
  }

  hasStaged() { return Boolean(this.staged); }

  /** Hands the waiting cover to a redrawn form. */
  takeStaged() {
    const staged = this.staged;
    this.staged = null;
    return staged;
  }

  /** The form is gone: a cover it neither saved nor handed on is not needed any more. */
  release() {
    if (this.staged) revokeCover(this.staged);
    this.staged = null;
  }

  /** The field, registered as the form's control `key` (its errors show here). */
  build(key, spec) {
    const isCreate = this.view.isCreate;
    const { noun, hint } = this.spec;
    const labelId = uid('cover');
    const hintId = uid('hint');
    this.inputId = `${this.spec.bodyKey}-file`;
    this.errEl = el('p', { class: 'field-error', id: uid('err'), hidden: true });
    this.fileInput = el('input', { type: 'file', id: this.inputId, class: 'file-input', accept: PHOTO_TYPES.join(','), 'aria-describedby': hintId });
    this.fileInput.addEventListener('change', () => this.onPick());
    this.body = el('div', { class: 'cover-body' });
    this.wrap = el('div', { class: `field ${this.spec.wrapClass}`, role: 'group', 'aria-labelledby': labelId },
      el('p', { class: 'label', id: labelId }, spec.label, isCreate ? el('span', { class: 'req', text: ' (จำเป็น)' }) : null),
      el('p', { class: 'hint', id: hintId, text: isCreate ? hint : `${hint} ถ้าไม่เลือกภาพใหม่ ${noun}เดิมจะยังอยู่` }),
      this.errEl,
      this.body);
    this.target = { getLabel: () => spec.label, inputs: [this.fileInput], errEl: this.errEl, wrap: this.wrap, describedBy: [hintId], focusEl: this.fileInput };
    this.view.controls[key] = { key, spec, kind: 'cover', target: this.target, get: () => (this.staged ? 'new' : '') };
    this.render();
    return this.wrap;
  }

  render() {
    const item = this.view.item;
    const { noun } = this.spec;
    const figures = [];
    if (item) {
      // The image it has. One saved in this visit shows from memory: the site needs a few minutes.
      const local = localCoverOf(this.view.kind, item);
      const current = this.spec.current(item);
      const src = local ? local.small.url : current.url;
      const caption = el('figcaption', { class: 'photo-caption', text: local && local.pending ? `${noun}ปัจจุบัน (บนเว็บไซต์จะเปลี่ยนภายในราว 2–10 นาที)` : `${noun}ปัจจุบัน` });
      const frame = el('div', { class: 'cover-frame' });
      if (src) {
        const size = local ? local.small : current;
        const img = el('img', { src, alt: current.alt, width: size.width, height: size.height });
        img.addEventListener('error', () => {
          img.replaceWith(lotus());
          frame.classList.add('is-empty');
          caption.textContent = `${noun}ปัจจุบัน (ยังแสดงจากเว็บไซต์ไม่ได้ในขณะนี้)`;
        }, { once: true });
        frame.append(img);
      } else {
        frame.classList.add('is-empty');
        frame.append(lotus());
      }
      figures.push(el('figure', { class: 'cover-figure' }, frame, caption));
    }
    if (this.staged) {
      const { small } = this.staged;
      figures.push(el('figure', { class: 'cover-figure is-new' },
        el('div', { class: 'cover-frame' }, el('img', { src: small.url, alt: `${noun}ที่เลือกไว้`, width: small.width, height: small.height })),
        el('figcaption', { class: 'photo-caption cover-new', text: item ? `${noun}ใหม่ (ยังไม่ได้บันทึก)` : `${noun}ที่เลือกไว้ (ยังไม่ได้บันทึก)` })));
    } else if (!item) {
      figures.push(el('figure', { class: 'cover-figure' },
        el('div', { class: 'cover-frame is-empty' }, lotus()),
        el('figcaption', { class: 'photo-caption', text: `ยังไม่ได้เลือก${noun}` })));
    }
    const parts = [el('div', { class: 'cover-layout' }, figures)];
    if (this.staged) {
      const { big, small, notes } = this.staged;
      parts.push(el('p', { class: 'cover-files', text: `ไฟล์ที่จะบันทึก: ${big.width} × ${big.height} พิกเซล (ประมาณ ${kilobytes(big.size)} KB) และ ${small.width} × ${small.height} พิกเซล (ประมาณ ${kilobytes(small.size)} KB)` }));
      if (notes.length) {
        parts.push(el('ul', { class: 'cover-notes', role: 'list' },
          notes.map((note) => el('li', { class: 'cover-note' }, icon('alert'), el('span', { text: note })))));
      }
    }
    const pickLabel = el('label', { for: this.inputId, class: 'btn btn-secondary file-label' },
      this.preparing
        ? [el('span', { class: 'spinner', 'aria-hidden': 'true' }), el('span', { text: `กำลังเตรียม${noun}…` })]
        : [icon('image'), el('span', { text: item || this.staged ? `เลือก${noun}ใหม่` : `เลือก${noun}` })]);
    let discard = null;
    if (this.staged && !this.preparing) {
      discard = el('button', { type: 'button', class: 'btn btn-ghost' }, 'ไม่ใช้ภาพนี้');
      discard.addEventListener('click', () => this.discard());
    }
    parts.push(el('div', { class: 'photo-actions' }, this.fileInput, pickLabel, discard));
    this.body.replaceChildren(...parts);
  }

  async onPick() {
    const file = this.fileInput.files && this.fileInput.files[0];
    if (!file || this.preparing) return;
    if (state.writing) {
      // The save on its way sends the cover it started with.
      this.fileInput.value = '';
      toast(BUSY_MESSAGE, { kind: 'info' });
      return;
    }
    this.preparing = true;
    this.view.clearTargetError(this.target);
    this.render();
    this.fileInput.focus({ preventScroll: true });
    const { noun } = this.spec;
    announce(`กำลังเตรียม${noun}`);
    let result = null;
    let problem = null;
    try {
      result = await this.spec.prepare(file);
    } catch (err) {
      problem = err instanceof PhotoError ? err.message : 'เปิดภาพนี้ไม่ได้ กรุณาลองไฟล์อื่น';
      if (!(err instanceof PhotoError)) console.error(err);
    }
    this.preparing = false;
    this.fileInput.value = ''; // so picking the same file again prepares it again
    if (this.view.disposed) {
      if (result) revokeCover(result);
      return;
    }
    if (result) {
      if (this.staged) revokeCover(this.staged);
      this.staged = result;
    }
    this.render();
    this.fileInput.focus({ preventScroll: true });
    if (problem) {
      this.view.setTargetError(this.target, problem);
      this.wrap.scrollIntoView({ block: 'nearest' });
      announce(problem, true);
    } else {
      this.wrap.scrollIntoView({ block: 'nearest' });
      announce(result.notes.length
        ? `เตรียม${noun}เรียบร้อย มีข้อควรตรวจ ${result.notes.length} ข้อ กรุณาตรวจดูภาพก่อนกดบันทึก`
        : `เตรียม${noun}เรียบร้อย กรุณาตรวจดูภาพก่อนกดบันทึก`);
    }
  }

  discard() {
    if (state.writing) {
      // The save on its way sends the image it started with.
      toast(BUSY_MESSAGE, { kind: 'info' });
      return;
    }
    if (this.staged) revokeCover(this.staged);
    this.staged = null;
    this.render();
    this.fileInput.focus();
    announce(`ยกเลิก${this.spec.noun}ที่เลือกแล้ว`);
  }
}

/* ======================================================================== 9. start-up */

function cleanSiteUrl(value) {
  const url = safeHttpUrl(value);
  return url ? url.replace(/\/+$/, '') : '';
}

async function start() {
  let session;
  try {
    session = await api('GET', '/api/session');
  } catch (err) {
    showFatal(asApiError(err));
    return;
  }
  state.email = typeof session.email === 'string' ? session.email : '';
  state.siteUrl = cleanSiteUrl(session.siteUrl);
  if (state.email) {
    $('#who-email').textContent = state.email;
    $('#who').hidden = false;
  }
  if (state.siteUrl) {
    const site = $('#site-link');
    site.href = `${state.siteUrl}/`;
    site.hidden = false;
  }
  $('#tabs').hidden = false;
  await render(window.location.hash, { initial: true });
}

function boot() {
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  const dialog = $('#dialog');
  $('#dialog-ok').addEventListener('click', () => settleDialog(true));
  $('#dialog-cancel').addEventListener('click', () => settleDialog(false));
  // Escape closes the dialog natively. The close event is queued, so it is ignored when a newer
  // question has already reopened the dialog.
  dialog.addEventListener('close', () => {
    if (!dialog.open && dialogState.resolve) settleDialog(false);
  });
  $('#session-reload').addEventListener('click', reloadPage);
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('focusin', dismissToastOnFieldFocus);
  window.addEventListener('hashchange', onHashChange);
  window.addEventListener('beforeunload', onBeforeUnload);
  start();
}

boot();
