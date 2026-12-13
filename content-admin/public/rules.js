/*
 * Rules shared by the Worker (src/validate.js) and the editor UI (public/app.js and
 * public/form-diff.js), so both read, refuse and keep the same input, with the same Thai message
 * (DESIGN.md §7):
 *   - cleanLine(raw), cleanText(raw)  the Worker's string normalization, for a single-line field
 *                                  and for a multi-paragraph field (bioText, teachingText): the UI
 *                                  measures, compares and checks the text the Worker would store;
 *   - urlProblem(text)             an https link that the public site can use exactly as typed;
 *   - secretProblem(text)          text that looks like a password, key or token (also an Azure
 *                                  SAS link or token, or an Azure connection-string key), with a
 *                                  message that names the part to remove. Everything an editor
 *                                  saves is published in a public repository, whose secret scan
 *                                  (backend/tools/check-all.mjs SECRET_PATTERNS) must stay clean;
 *   - textToParagraphs(text), paragraphsSecretProblem(text)
 *                                  the HTML the Worker stores for a bio or teaching (src/text.js
 *                                  re-exports it), and the secret check of a changed bio or
 *                                  teaching, as typed and as that HTML;
 *   - articleTextToHtml(text), articleSecretProblem(text), articleBodyKey(text),
 *     articleLongestPart(text)     the HTML the Worker stores for an article body (src/text.js
 *                                  re-exports it), its secret check, the form two bodies are
 *                                  compared in, and the length of its longest part;
 *   - reservedIdProblem(id, kind)  an entry id that academic.html or journals.html already uses
 *                                  for an element;
 *   - linkedFrom(kind, id)         where a fixed page of the site links to an entry, which
 *                                  therefore cannot be deleted from the admin (LINKED_ENTRIES);
 *   - sitePathProblem(text)        a link to a page of this site ("academic.html#jmcr-9-3-836");
 *   - youtubeIdOf(text)            the video id in a YouTube link (or a bare id);
 *   - ARTICLE_TOPICS               the topics of content/articles.js (content/site.js `topics`);
 *   - the club's own journal (content/club-journal.js): CLUB_JOURNAL_MONTHS and
 *     CLUB_JOURNAL_LIMITS, clubJournalId(volume, number) (the id, which names the cover files),
 *     buddhistYearProblem(year), assetPathProblem(text) (a file of this site under assets/) and
 *     issueLinkProblem(text) (an issue's link: https, or such a file);
 *   - the home page banner (content/home-banner.js): HOME_BANNER (its id, the longest alt text,
 *     its two image files and the heights the large one may have) and bannerSmallHeight(height).
 * Plain ES2022 with no DOM, Node or Workers APIs: the UI loads this file as /rules.js and the
 * Worker bundles it. No lookbehind assertions: Safari before 16.4 cannot parse them, and the UI
 * must still load there. Never write a real or realistic secret into this file or its tests:
 * test values are built at run time from pieces.
 * Invisible characters are always written as \u{…} escapes, never raw, in this file.
 */

export const URL_MAX = 2000;

export const RULE_MESSAGES = Object.freeze({
  url: 'กรุณาใส่ลิงก์เต็มที่ขึ้นต้นด้วย https://',
  urlSlashes: 'หลัง https: ต้องมีเครื่องหมาย / สองตัวพอดี กรุณาลบ / ที่เกินมาออก',
  urlChars: 'ลิงก์มีช่องว่างหรือเครื่องหมายที่ใช้ในลิงก์ไม่ได้',
  urlCredentials: 'ลิงก์ต้องไม่มีชื่อผู้ใช้หรือรหัสผ่าน',
  urlTooLong: 'ลิงก์ยาวเกิน 2,000 ตัวอักษร',
  idReserved: 'รหัสนี้ตรงกับชื่อที่หน้าเว็บใช้อยู่แล้ว กรุณาตั้งรหัสอื่น',
  sitePath: 'ใส่ลิงก์เต็มที่ขึ้นต้นด้วย https:// หรือชื่อหน้าในเว็บไซต์ชมรม เช่น academic.html#jmcr-9-3-836',
  sitePage: 'ไม่พบหน้านี้ในเว็บไซต์ชมรม กรุณาตรวจชื่อหน้า เช่น academic.html#jmcr-9-3-836',
  assetPath: 'ใส่ลิงก์เต็มที่ขึ้นต้นด้วย https:// หรือที่อยู่ไฟล์ในเว็บไซต์ที่ขึ้นต้นด้วย assets/ เช่น assets/journals/y2-n2.pdf (ชื่อไฟล์ใช้ได้เฉพาะ a–z ตัวเลข จุด ขีดกลาง และขีดล่าง)',
  year: 'กรุณาใส่ปี พ.ศ. ที่พิมพ์บนปก เป็นตัวเลข 4 หลัก เช่น 2570',
  yearCE: 'ปีนี้น่าจะเป็นปี ค.ศ. กรุณาใส่ปี พ.ศ. ที่พิมพ์บนปก (บวก 543) เช่น ค.ศ. 2027 คือ พ.ศ. 2570',
});

/**
 * The topics an article of content/articles.js can have: the filter chips of dhamma.html come
 * from content/site.js `topics`, so this list must stay the same as that one.
 */
export const ARTICLE_TOPICS = Object.freeze(['ศีล', 'สมาธิ', 'ปัญญา', 'การเจริญสติ', 'ธรรมะในชีวิตประจำวัน']);

/** The pages of the public site (files in the repository root) that a site link may name. */
export const SITE_PAGES = Object.freeze([
  'index.html', 'about.html', 'kammathan.html', 'teachers.html', 'teacher.html', 'dhamma.html', 'article.html',
  'academic.html', 'journals.html', 'journal-read.html', 'media.html', 'activities.html', 'contact.html',
]);

const SITE_PATH = /^([a-z0-9][a-z0-9-]{0,60}\.html)(?:[?#][A-Za-z0-9._~=&%-]{1,200})?$/;

/**
 * A link to a page of this site, written as the site writes them: a page of SITE_PAGES, then
 * optionally "#anchor" or "?query" (journals' related articles, { title, href }). Null when it is
 * one, else the Thai message. `anyPage` accepts any page name (a link kept as it is stored: it
 * is already published, and an entry must stay saveable).
 */
export function sitePathProblem(text, { anyPage = false } = {}) {
  const m = SITE_PATH.exec(String(text ?? ''));
  if (!m) return RULE_MESSAGES.sitePath;
  return anyPage || SITE_PAGES.includes(m[1]) ? null : RULE_MESSAGES.sitePage;
}

// A file of this site: folders and a name of letters, digits, ".", "_" and "-" under assets/ (the
// site's deploy publishes that folder), ending in an extension. No part starts with a dot, so ".."
// is impossible.
const ASSET_PATH = /^assets\/(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)*[A-Za-z0-9][A-Za-z0-9._-]*\.[A-Za-z0-9]{1,8}$/;
const ASSET_PATH_MAX = 300;

/**
 * A link to a file of this site, as content/club-journal.js `link` may hold one
 * ("assets/journals/y2-n2.pdf"). Null when it is one, else the Thai message. Whether the file is
 * there is the Worker's check (it looks at the repository).
 */
export function assetPathProblem(text) {
  const s = String(text ?? '');
  return s.length <= ASSET_PATH_MAX && ASSET_PATH.test(s) ? null : RULE_MESSAGES.assetPath;
}

/**
 * `link` of an issue of the club's journal: an https link (urlProblem), or a file of this site
 * under assets/ (assetPathProblem). Null when it is one, else the Thai message.
 */
export function issueLinkProblem(text) {
  const s = String(text ?? '');
  return /^[a-z][a-z0-9+.-]*:/i.test(s) ? urlProblem(s) : assetPathProblem(s);
}

/*
 * The club's own journal (content/club-journal.js, shown on journals.html): a quarterly, four
 * issues a year. An issue's id is made from its volume (ปีที่) and number (ฉบับที่), and names
 * its two cover files, assets/images/journals/<id>-906.jpg and <id>-453.jpg.
 */

/** The periods an issue covers, as the covers print them (the site shows any dash as "–"). */
export const CLUB_JOURNAL_MONTHS = Object.freeze(['มกราคม–มีนาคม', 'เมษายน–มิถุนายน', 'กรกฎาคม–กันยายน', 'ตุลาคม–ธันวาคม']);

/** volume 1–999, number 1–4, and a Buddhist-era year from 2500 to 2700. */
export const CLUB_JOURNAL_LIMITS = Object.freeze({ volumeMax: 999, numberMax: 4, yearMin: 2500, yearMax: 2700 });

/** The id of the issue of `volume` (ปีที่) and `number` (ฉบับที่), for example "y2-n1". */
export function clubJournalId(volume, number) {
  return `y${volume}-n${number}`;
}

/**
 * The Thai message for a year that is not a Buddhist-era year from 2500 to 2700 (one that looks
 * like a Christian-era year gets its own), or null. `year` is a number.
 */
export function buddhistYearProblem(year) {
  const { yearMin, yearMax } = CLUB_JOURNAL_LIMITS;
  if (Number.isInteger(year) && year >= yearMin && year <= yearMax) return null;
  if (Number.isInteger(year) && year >= 1900 && year <= 2200) return RULE_MESSAGES.yearCE;
  return RULE_MESSAGES.year;
}

/*
 * The banner on top of the home page (content/home-banner.js, shown by js/home.js): one entry,
 * always "banner", with two JPEG files of the same shape, assets/images/home/banner-2000.jpg and
 * banner-1000.jpg, 1.5 to 4 times as wide as high. The editor UI makes both from a picked image,
 * resized to 2000 px wide and never cropped when its shape is within those bounds; the Worker
 * checks both (src/app.js readBanner) and stores the large file's size and version with the entry.
 */
export const HOME_BANNER = Object.freeze({
  id: 'banner',
  altMax: 600,
  // The large file first: its height is the entry's `height`, and its git blob id gives `v`.
  files: Object.freeze([
    Object.freeze({ key: 'image2000', width: 2000, maxBytes: 460800 }),
    Object.freeze({ key: 'image1000', width: 1000, maxBytes: 184320 }),
  ]),
  // The large file's height: 500 px is 4 times narrower than its width, 1333 px 1.5 times.
  minHeight: 500,
  maxHeight: 1333,
});

/** The small banner file's height for a large file `height` px high (half of it, rounded). */
export function bannerSmallHeight(height) {
  return Math.round(height / 2);
}

/**
 * Entries that a fixed page of the site links to by id, with where that link is (Thai): deleting
 * one would break the link, so the admin refuses (409 `linked`). test/kinds.test.mjs checks this
 * list against the links in the site's pages.
 */
export const LINKED_ENTRIES = Object.freeze({
  articles: Object.freeze({ 'buddho-meditation': 'ปุ่ม “อ่านคำแนะนำฉบับเต็ม” ในหน้าแรก' }),
  academic: Object.freeze({ 'jmcr-9-3-836': 'หน้าชมรมพุทธธรรมกรรมฐาน' }),
});

/** Where a fixed page of the site links to this entry (Thai), or null. */
export function linkedFrom(kind, id) {
  const links = Object.hasOwn(LINKED_ENTRIES, kind) ? LINKED_ENTRIES[kind] : null;
  return links && typeof id === 'string' && Object.hasOwn(links, id) ? links[id] : null;
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtube-nocookie.com', 'youtube-nocookie.com']);

/**
 * The 11-character video id of a YouTube link (watch?v=, youtu.be/, /shorts/, /embed/, /live/),
 * or of a bare id; null when there is none. The site only stores the id (content/media.js).
 */
export function youtubeIdOf(text) {
  const s = String(text ?? '').trim();
  if (YOUTUBE_ID.test(s)) return s;
  if (urlProblem(s)) return null;
  const url = new URL(s);
  if (!YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) return null;
  let id = null;
  if (url.hostname.toLowerCase() === 'youtu.be') id = url.pathname.split('/')[1];
  else if (url.pathname === '/watch') id = url.searchParams.get('v');
  else {
    const m = /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(url.pathname);
    if (m) id = m[1];
  }
  return id && YOUTUBE_ID.test(id) ? id : null;
}

/**
 * The Thai message for a value with a secret-looking part, naming that part, for example
 * 'ลิงก์นี้มีส่วนที่ดูเหมือนรหัสลับ (key=) กรุณาลบส่วนนั้นออกก่อนบันทึก'. `isLink` says
 * whether the whole value is one link ("ลิงก์นี้") or a text ("ข้อความนี้").
 */
export function secretMessage(part, isLink = false) {
  return `${isLink ? 'ลิงก์นี้' : 'ข้อความนี้'}มีส่วนที่ดูเหมือนรหัสลับ (${part}) กรุณาลบส่วนนั้นออกก่อนบันทึก`;
}

// ---------------------------------------------------------------- normalization

const REPLACEMENT = '\u{FFFD}';
// With the u flag a valid surrogate pair is one code point, so only an unpaired half matches.
const LONE_SURROGATE = /[\u{D800}-\u{DFFF}]/gu;
// U+202A-U+202E (embeddings and overrides) and U+2066-U+2069 (isolates).
const BIDI_CONTROLS = /[\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;
// C0 controls, DEL, C1 controls, and U+FEFF (a byte-order mark pasted into the middle of text).
const LINE_CONTROLS = /[\u{0}-\u{1F}\u{7F}-\u{9F}\u{FEFF}]/gu;
const TEXT_CONTROLS = /[\u{0}-\u{9}\u{B}-\u{1F}\u{7F}-\u{9F}\u{FEFF}]/gu; // the same, keeping \n
// Line breaks and tabs: tab, LF, VT, FF, CR, NEL (U+0085), U+2028, U+2029.
const BREAKS_AND_TABS = /[\t\n\v\f\r\u{85}\u{2028}\u{2029}]/gu;
// In a multi-paragraph field CRLF, CR, NEL and U+2028 end a line, and U+2029 ends a paragraph.
const LINE_ENDS = /\r\n?|\u{85}|\u{2028}/gu;
const PARAGRAPH_ENDS = /\u{2029}/gu;

/**
 * A single-line field, as the Worker stores it. Line breaks and tabs count as spaces (so pasted
 * words never run together), the other controls and the bidi controls are removed, unpaired
 * surrogates become U+FFFD, the result is NFC, and whitespace runs collapse to one space.
 * Any value is read as String(value); null and undefined as "".
 */
export function cleanLine(raw) {
  return String(raw ?? '')
    .replace(LONE_SURROGATE, REPLACEMENT)
    .replace(BREAKS_AND_TABS, ' ')
    .replace(LINE_CONTROLS, '')
    .replace(BIDI_CONTROLS, '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * A multi-paragraph field (bioText, teachingText), as the Worker reads it: the same, but line
 * breaks are kept as \n (U+2029 as a blank line) and whitespace runs are kept.
 */
export function cleanText(raw) {
  return String(raw ?? '')
    .replace(LONE_SURROGATE, REPLACEMENT)
    .replace(LINE_ENDS, '\n')
    .replace(PARAGRAPH_ENDS, '\n\n')
    .replace(/[\t\v\f]/g, ' ')
    .replace(TEXT_CONTROLS, '')
    .replace(BIDI_CONTROLS, '')
    .normalize('NFC')
    .trim();
}

// ---------------------------------------------------------------- links

/**
 * A Thai message for a link the site cannot use, or null when it is fine. The link must start
 * with "https://" exactly as typed: new URL() would quietly read "https:/host" or "https:host"
 * as "https://host", but the browser resolves such an href against the page instead, so it
 * would point into kammathanclub.com. Exactly two slashes follow "https:" ("https:///host"
 * reaches the host, but it is a typing slip, with its own message), no backslash anywhere, no
 * user name or password, at most 2,000 characters.
 */
export function urlProblem(text) {
  const s = String(text ?? '');
  if (s.length > URL_MAX) return RULE_MESSAGES.urlTooLong;
  if (/[\s"<>`\\]/.test(s)) return RULE_MESSAGES.urlChars;
  if (!/^https:\/\//i.test(s)) return RULE_MESSAGES.url;
  if (/^https:\/{3}/i.test(s)) return RULE_MESSAGES.urlSlashes;
  let url;
  try {
    url = new URL(s);
  } catch {
    return RULE_MESSAGES.url;
  }
  if (url.protocol !== 'https:' || !url.hostname) return RULE_MESSAGES.url;
  if (url.username || url.password) return RULE_MESSAGES.urlCredentials;
  return null;
}

// ---------------------------------------------------------------- secrets

/*
 * The board's signed-JWT pattern, run so that the time stays linear in the text. Tried at every
 * "eyJ" where a match can start, it read from each one to the end of its run of [A-Za-z0-9_-] and
 * back, so a run like "eyJ-eyJ-…" took time in the square of its length (a 20,000-character body
 * of such runs, every part under 4,000, about 0.1 s). From a later "eyJ" of the same run,
 * [A-Za-z0-9_-]{10,} must end where it ends from the first one, with fewer characters, so the
 * pattern can match there only if it matches at the first: only the first "eyJ" of each run is
 * tried, and the match is the pattern's own.
 */
const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}/y;
const JWT_RUN = /\beyJ[A-Za-z0-9_-]*/g;
const JWT_PATTERN = Object.freeze({
  exec(text) {
    JWT_RUN.lastIndex = 0;
    for (let run = JWT_RUN.exec(text); run !== null; run = JWT_RUN.exec(text)) {
      JWT.lastIndex = run.index;
      const match = JWT.exec(text);
      if (match !== null) return match;
    }
    return null;
  },
});

/*
 * The board's secret scan (backend/tools/check-all.mjs, SECRET_PATTERNS), pattern for pattern
 * (the signed JWT through JWT_PATTERN, above), plus two stricter forms: a private-key header on
 * its own, and the service-account markers.
 * A value is checked as typed, URL-decoded, and as JSON text (the content files are JSON, so a
 * line break becomes the two characters \n there, which the board's private-key pattern reads).
 */
const SECRET_PATTERNS = Object.freeze([
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----(?:\\[rn]|[\r\n\t ])+[A-Za-z0-9+/=]{40,}/,
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/,
  /"private_key_id"\s*:\s*"[0-9a-f]{40}"/,
  /"type"\s*:\s*"service_account"/,
  /"private_key"\s*:/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/,
  /\bya29\.[0-9A-Za-z_-]{30,}/,
  /\b1\/\/0[0-9A-Za-z_-]{30,}/,
  /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bxox[abposr]-[0-9A-Za-z-]{10,}/,
  /\b[rs]k_live_[0-9A-Za-z]{20,}/,
  JWT_PATTERN,
  /\b(?:LINE_CHANNEL_SECRET|LOG_HMAC_KEYS?_OLD|LOG_HMAC_KEY|APP_SECRET|SVC_PASSWORD|CLOUDFLARE_API_TOKEN)\s*[=:]\s*["']?[A-Za-z0-9_+/=-]{20,}/,
]);

/** A query or fragment parameter "name=" inside a link (also inside a longer text). */
const PARAM = /[?&#;]\s*([^\s=?&#;]{1,200})\s*=/g;

/**
 * Parameter names (lower case) that carry a credential: key, apikey, api_key, x-api-key, token,
 * access_token, auth, signature, x-amz-signature, x-goog-signature, x-amz-credential, password,
 * secret, client_secret and the like, and a name that ends in "sig" after "-", "_" or "."
 * (api_sig). The bare name "sig" is fine: ordinary Google Books links carry one
 * (books?id=…&ots=…&sig=…&hl=th), unless it signs an Azure SAS link (below). Names that merely
 * contain such a word (keywords, authuser, resourcekey) are fine too.
 */
const SECRET_PARAM_NAME =
  /^(?:(?:[a-z0-9]+[-_.])*(?:key|apikey|token|secret|password|passwd|pwd|auth|signature|credential|credentials)|(?:[a-z0-9]+[-_.])+sig)$/;

/*
 * The key of an Azure connection string, in any case: "AccountKey=" (Storage:
 * "…;AccountName=…;AccountKey=…;EndpointSuffix=…") and "SharedAccessKey=" (Service Bus and Event
 * Hubs: "…;SharedAccessKeyName=…;SharedAccessKey=…"). It follows ";" (or "?", "&", "#"),
 * whitespace, or the start of the text, where a copied connection string or a part of it begins.
 * The names beside them (AccountName, SharedAccessKeyName) are fine.
 */
// No \s* after the boundary: whitespace before the name is itself a boundary character, and a \s*
// there made the scan quadratic in the length of a whitespace run.
const CONNECTION_KEY = /(?:^|[?&#;\s])(accountkey|sharedaccesskey)\s*=/i;

/*
 * A bare "sig" is also the signature of an Azure shared access signature (SAS), and a SAS link
 * grants access to the storage account. It counts as one in a link to an Azure Storage host, or
 * next to another SAS parameter: sv, ss, srt, sp, se, st, spr, sip, sr, si, or the skn of a
 * Service Bus or Event Hubs SAS. Google Books links carry none of these.
 */
const SAS_PARAMS = new Set(['sv', 'ss', 'srt', 'sp', 'se', 'st', 'spr', 'sip', 'sr', 'si', 'skn']);
/*
 * A Service Bus or Event Hubs SAS token reads "SharedAccessSignature sig=…&se=…&skn=…&sr=…" (its
 * parameters in any order), and a storage connection string holds its SAS as
 * "SharedAccessSignature=sv=…&sig=…". There the first parameter has no "?", "&", "#" or ";"
 * before it, so for the SAS rule a parameter name also begins at the start of a
 * whitespace-separated piece (after any opening quotes or brackets) and right after the word
 * SharedAccessSignature (which SAS_WORD turns into "&").
 */
const SAS_WORD = /sharedaccesssignature[=:+]?/gi;
const SAS_PIECE_PARAM = /(?:^["'(<[{]*|[?&#;])([^\s=?&#;]{1,200})=/g;
// Azure Storage hosts: the global cloud (with its DNS zone endpoints), China, US Government, Germany.
const AZURE_STORAGE_HOST =
  /(?:^|\.)(?:core\.windows\.net|storage\.azure\.net|core\.chinacloudapi\.cn|core\.usgovcloudapi\.net|core\.cloudapi\.de)$/;
// The start of a link and its authority (user, host and port), which ends at / \ ? or #. Like the
// URL parser, any number of slashes or backslashes may come between the scheme and the host:
// new URL() and a browser read "https:///host/…" and "https:\\host/…" as a link to "host".
const LINK_AUTHORITY = /https?:[\/\\]*([^\/\\?#]*)/gi;

/** The longest piece of a match a message quotes; a parameter name keeps its end (…-api-key). */
const PART_MAX = 16;
const NAME_MAX = 40;

/** URL-decodes as much as possible; never throws. */
function decodeLoosely(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text.replace(/%([0-7][0-9A-Fa-f])/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  }
}

/** A parameter name as written, in the form it is compared in: decoded, lower case, no "[]". */
function paramKey(name) {
  return decodeLoosely(name).trim().toLowerCase().replace(/\[\]$/, '');
}

/**
 * The first credential parameter name in `text`, as written there, or null: a link parameter
 * (SECRET_PARAM_NAME), else the key of an Azure connection string (CONNECTION_KEY).
 */
function secretParam(text) {
  for (const match of text.matchAll(PARAM)) {
    const name = match[1].trim();
    if (SECRET_PARAM_NAME.test(paramKey(name))) return name;
  }
  const key = CONNECTION_KEY.exec(text);
  return key ? key[1] : null;
}

/**
 * The host names of the links in `piece`, as a browser reads them: lower case, percent escapes
 * and full-width dots resolved, without a trailing dot.
 */
function linkHosts(piece) {
  const hosts = [];
  for (const match of piece.matchAll(LINK_AUTHORITY)) {
    try {
      hosts.push(new URL(`https://${match[1]}/`).hostname.replace(/\.+$/, ''));
    } catch {
      // Not a host name: no link to an Azure Storage host here.
    }
  }
  return hosts;
}

/**
 * The "sig" parameter name of an Azure SAS link or token in `text`, as written there, or null. A
 * link holds no whitespace, so each whitespace-separated piece is looked at on its own: a Google
 * Books link stays fine next to another link that has an "sp" of its own.
 */
function sasSignature(text) {
  if (!/sig|%/i.test(text)) return null; // no parameter here can read "sig"
  for (const piece of text.split(/\s+/)) {
    let sig = null;
    let sasParam = false;
    for (const match of piece.replace(SAS_WORD, '&').matchAll(SAS_PIECE_PARAM)) {
      const name = match[1];
      const key = paramKey(name);
      if (key === 'sig') sig ??= name;
      else if (SAS_PARAMS.has(key)) sasParam = true;
    }
    if (sig !== null && (sasParam || linkHosts(piece).some((host) => AZURE_STORAGE_HOST.test(host)))) return sig;
  }
  return null;
}

/**
 * The part of `text` that looks like a secret, as the editor can find it there: the start of a
 * key, token or key block ("ghp_Ab1Cd2…"), a link parameter ("key=", or the "sig=" of an Azure
 * SAS link or token), or the key of an Azure connection string ("AccountKey="). null when there
 * is none.
 */
export function findSecret(text) {
  if (typeof text !== 'string' || text === '') return null;
  const decoded = decodeLoosely(text);
  const forms = new Set([text, decoded, JSON.stringify(text), JSON.stringify(decoded)]);
  for (const form of forms) {
    for (const pattern of SECRET_PATTERNS) {
      const match = pattern.exec(form);
      if (!match) continue;
      const part = match[0].replace(/\s+/g, ' ');
      return part.length > PART_MAX ? `${part.slice(0, PART_MAX)}…` : part;
    }
  }
  const name = secretParam(text) ?? (decoded !== text ? secretParam(decoded) : null) ??
    sasSignature(text) ?? (decoded !== text ? sasSignature(decoded) : null);
  if (name === null) return null;
  return `${name.length > NAME_MAX ? `…${name.slice(1 - NAME_MAX)}` : name}=`;
}

/** True when `text` holds something shaped like a secret (see above). */
export function hasSecret(text) {
  return findSecret(text) !== null;
}

/** The Thai field message for text that looks like a secret, naming the part to remove, or null. */
export function secretProblem(text) {
  const part = findSecret(text);
  if (part === null) return null;
  return secretMessage(part, /^https?:\/\/\S+$/i.test(text.trim()));
}

// ---------------------------------------------------------------- paragraphs (bio, teaching)

const HTML_ESCAPES = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });

/** Escapes & < > " ' exactly like the site's own esc() in js/main.js. */
export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

/** A blank line: a newline, then one or more lines holding only spaces or tabs. */
const BLANK_LINES = /\n(?:[^\S\n]*\n)+/;

/**
 * Text with blank lines between paragraphs -> "<p>…</p>\n<p>…</p>": the HTML the Worker stores in
 * bio and teaching (DESIGN.md §9; src/text.js re-exports this function). CRLF, CR and U+2028
 * (line separator) become \n and U+2029 (paragraph separator) a blank line; inner single newlines
 * become spaces, every paragraph is escaped, and empty text gives "".
 */
export function textToParagraphs(text) {
  if (text == null) return '';
  if (typeof text !== 'string') throw new TypeError('textToParagraphs expects a string');
  return text
    .replace(/\r\n?|\u{2028}/gu, '\n')
    .replace(/\u{2029}/gu, '\n\n')
    .split(BLANK_LINES)
    .map((block) => block.split('\n').map((line) => line.trim()).filter(Boolean).join(' '))
    .filter(Boolean)
    .map((paragraph) => '<p>' + escapeHtml(paragraph) + '</p>')
    .join('\n');
}

/**
 * The secret message for a changed bio or teaching (the text as cleanText reads it), or null. It
 * is checked as typed and as the HTML that would be stored (textToParagraphs). In that HTML
 * ' " < > and & become entities that end in ";", so a name right after one of them reads as a
 * parameter there: "ท่านว่า 'token=…'" is stored as "ท่านว่า &#39;token=…". The Worker
 * (src/validate.js) and the editor UI both call this, so they refuse the same text with the same
 * message.
 */
export function paragraphsSecretProblem(text) {
  const value = String(text ?? '');
  return secretProblem(value) || secretProblem(textToParagraphs(value));
}

// ---------------------------------------------------------------- article bodies (articles.js `body`)

/*
 * content/articles.js `body` is HTML that js/article.js inserts as it is. The editor never sends
 * HTML: it edits plain text with a few marks at the start of a line, and the Worker builds the
 * HTML from escaped text (articleTextToHtml; src/text.js reads stored HTML back as text):
 *
 *   ## หัวข้อ     <h2>            ### หัวข้อย่อย   <h3>           (a heading is one line)
 *   - ข้อ         a <ul> item     1. ข้อ          an <ol> item   (numbered on from the first number)
 *   > ข้อความ     a line of a <blockquote>: "> บาลี: …" is <p class="pali">, "> — …" (or "> - …")
 *                 is <cite>, any other line <p>
 *   **คำ**        <strong>, anywhere in a line
 *   other lines   <p>; lines next to each other are joined with a space
 * A blank line ends a paragraph, a list or a quote. A line of another kind ends it too, so a
 * heading, a list item or a quote line works with or without a blank line before it. A line that
 * is a mark and nothing else ("-", "1.", "##") is no mark: it is a paragraph of its own.
 *
 * The text the editor gets back when the entry is opened again is the HTML read back
 * (articleHtmlToText in src/text.js), which articleCanonicalText gives without the HTML: blocks
 * one blank line apart, whitespace runs as one space, a numbered list counting on from its first
 * number. Its HTML is the same, and the limits are measured on it (articleTextLength,
 * articleLongestPart), so a body measures the same as typed and as opened again.
 */

const ARTICLE_HEADING = /^(#{2,3})\s+(.+)$/;
const UL_ITEM = /^[-•*]\s+/;
const OL_ITEM = /^(\d{1,3})[.)]\s+/;
// A later item of an open numbered list. Its number is not used (the list counts on from its
// first number), so it may have more digits: the text read back from a list that counts past 999.
const OL_NEXT = /^\d+[.)]\s+/;
// A mark with nothing after it on its line. As part of a paragraph it would start the <p>, and the
// text read back ("1. …") would then be a list item.
const BARE_MARK = /^(?:#{2,3}|[-•*]|\d{1,3}[.)])$/;
const QUOTE_MARK = /^>\s?/;
// An em dash or "--", or a hyphen or an en dash with a space after it (both easier to type on a
// phone) or alone on the line (a source still to be written, dropped like an empty "> —").
const CITE_MARK = /^(?:—|--|[-–](?=\s|$))\s*/;
const PALI_MARK = 'บาลี:';
const BOLD = /\*\*(?=\S)([\s\S]*?\S)\*\*/g;
// How the text read back writes the start of each kind of quote line.
const QUOTE_PREFIX = Object.freeze({ cite: '> — ', pali: `> ${PALI_MARK} `, p: '> ' });

/** Whitespace runs as one space, trimmed: a line of the text read back. */
function collapse(text) {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * The end of the last "**" that can close a bold run (one right after a non-space character), or
 * 0. BOLD runs only up to there: every opener before it finds a closer, so the pattern stays
 * linear. On the whole text, each opener with no closer after it would scan to the end again,
 * which is quadratic on text such as "**a **a **a …".
 */
function boldEnd(s) {
  for (let i = s.length - 2; i >= 1; i--) {
    if (s[i] === '*' && s[i + 1] === '*' && /\S/.test(s[i - 1])) return i + 2;
  }
  return 0;
}

/** Escaped text with **…** turned into <strong>. An unpaired ** stays as it is. */
function inlineHtml(text) {
  const s = escapeHtml(text);
  const end = boldEnd(s);
  return s.slice(0, end).replace(BOLD, '<strong>$1</strong>') + s.slice(end);
}

/**
 * One quote line (its ">" removed) -> { kind: 'cite' | 'pali' | 'p', text }, or null when nothing
 * is left of it (an empty line, or a source or pali mark with nothing after it).
 */
function quoteLine(line) {
  if (CITE_MARK.test(line)) {
    const text = line.replace(CITE_MARK, '');
    return text ? { kind: 'cite', text } : null;
  }
  if (line.startsWith(PALI_MARK)) {
    const text = line.slice(PALI_MARK.length).trim();
    return text ? { kind: 'pali', text } : null;
  }
  return line ? { kind: 'p', text: line } : null;
}

/**
 * The blocks of an article text: { type: 'h2' | 'h3' | 'p' | 'ul' | 'ol' | 'quote', lines, start }.
 * `lines` are trimmed and without their marks (a quote's lines: quoteLine results, empty ones
 * dropped); `start` is the first number of an ol.
 */
function articleBlocks(text) {
  const blocks = [];
  let open = null;
  const add = (type, line, start = 1) => {
    if (!open || open.type !== type) {
      open = { type, lines: [], start };
      blocks.push(open);
    }
    open.lines.push(line);
  };
  const alone = (type, line) => {
    blocks.push({ type, lines: [line], start: 1 });
    open = null;
  };
  const lines = String(text).replace(/\r\n?|\u{2028}/gu, '\n').replace(/\u{2029}/gu, '\n\n').split('\n');
  for (const raw of lines) {
    const line = raw.trim();
    const heading = ARTICLE_HEADING.exec(line);
    const ol = OL_ITEM.exec(line);
    if (!line) open = null;
    else if (heading) alone(heading[1].length === 2 ? 'h2' : 'h3', heading[2]);
    else if (QUOTE_MARK.test(line)) add('quote', line.replace(QUOTE_MARK, '').trim());
    else if (UL_ITEM.test(line)) add('ul', line.replace(UL_ITEM, ''));
    else if (open && open.type === 'ol' && OL_NEXT.test(line)) add('ol', line.replace(OL_NEXT, ''));
    else if (ol) add('ol', line.replace(OL_ITEM, ''), Number(ol[1]));
    else if (BARE_MARK.test(line)) alone('p', line);
    else add('p', line);
  }
  for (const block of blocks) {
    if (block.type === 'quote') block.lines = block.lines.map(quoteLine).filter(Boolean);
  }
  return blocks.filter((block) => block.lines.length);
}

/**
 * Article text (as cleanText reads it) -> the HTML the Worker stores in `body`. Every text is
 * escaped; the only tags are the ones listed above. src/text.js re-exports it, and the editor UI
 * uses it to compare and check a body the way the Worker does.
 */
export function articleTextToHtml(text) {
  if (text == null) return '';
  const items = (lines) => lines.map((line) => `<li>${inlineHtml(line)}</li>`).join('\n');
  const quote = ({ kind, text: part }) =>
    kind === 'cite' ? `<cite>${inlineHtml(part)}</cite>` : `<p${kind === 'pali' ? ' class="pali"' : ''}>${inlineHtml(part)}</p>`;
  const out = [];
  for (const { type, lines, start } of articleBlocks(text)) {
    if (type === 'h2' || type === 'h3') out.push(`<${type}>${inlineHtml(lines[0])}</${type}>`);
    else if (type === 'p') out.push(`<p>${inlineHtml(lines.join(' '))}</p>`);
    else if (type === 'ul') out.push(`<ul>\n${items(lines)}\n</ul>`);
    else if (type === 'ol') out.push(`<ol${start === 1 ? '' : ` start="${start}"`}>\n${items(lines)}\n</ol>`);
    else out.push(`<blockquote>${lines.map(quote).join('')}</blockquote>`);
  }
  return out.join('\n');
}

/**
 * The text the editor gets back for an article text (as cleanText reads it) when the entry is
 * opened again: articleHtmlToText of its HTML (src/text.js), which a test compares with this.
 */
export function articleCanonicalText(text) {
  const out = [];
  for (const { type, lines, start } of articleBlocks(String(text ?? ''))) {
    if (type === 'h2' || type === 'h3') out.push(`${type === 'h2' ? '##' : '###'} ${collapse(lines[0])}`);
    else if (type === 'p') out.push(collapse(lines.join(' ')));
    else if (type === 'ul') out.push(lines.map((line) => `- ${collapse(line)}`).join('\n'));
    else if (type === 'ol') out.push(lines.map((line, i) => `${start + i}. ${collapse(line)}`).join('\n'));
    else out.push(lines.map(({ kind, text: part }) => QUOTE_PREFIX[kind] + collapse(part)).join('\n'));
  }
  return out.join('\n\n');
}

/**
 * The length of an article text for the 20,000-character rule: the length of the text read back
 * (articleCanonicalText), so a body measures the same as typed and as opened again.
 */
export function articleTextLength(text) {
  return articleCanonicalText(text).length;
}

/**
 * The length of the longest part of an article text, for the 4,000-character rule: a paragraph
 * (its lines joined), a heading, a list item or the text of a quote line, each as it is read back
 * (whitespace runs as one space, a quote line without its marks).
 */
export function articleLongestPart(text) {
  let longest = 0;
  for (const { type, lines } of articleBlocks(String(text ?? ''))) {
    const parts = type === 'p' ? [lines.join(' ')] : type === 'quote' ? lines.map((line) => line.text) : lines;
    for (const part of parts) longest = Math.max(longest, collapse(part).length);
  }
  return longest;
}

/** An article body as the Worker compares two of them: the HTML it becomes, whitespace runs as one space. */
export function articleBodyKey(text) {
  return articleTextToHtml(cleanText(text)).replace(/\s+/g, ' ');
}

/**
 * The secret message for a changed article body (the text as cleanText reads it), or null,
 * checked as typed and as the HTML that would be stored, like paragraphsSecretProblem. The Worker
 * and the editor UI both call this.
 */
export function articleSecretProblem(text) {
  const value = String(text ?? '');
  return secretProblem(value) || secretProblem(articleTextToHtml(value));
}

/**
 * A stored article body as articleBodyCheck takes it: `text` and `hasMarkup` are what
 * articleHtmlToText (src/text.js) reads from the stored HTML (the editor UI gets both in the view,
 * as bodyText and bodyHasMarkup). Returns the text (cleanText), or null when the entry has no body:
 * none at all, or HTML with no text and nothing the text form cannot hold ("", empty paragraphs).
 * A body with markup but no text reads back as "" with hasMarkup, and is a body: an unchanged save
 * keeps it. That is an image or an embed alone, and also markup written by hand that shows nothing
 * (<p><br></p>, a comment): the editor sees the note, and the reader does not judge what a tag shows.
 */
export function articleStoredText(text, hasMarkup) {
  const value = cleanText(typeof text === 'string' ? text : '');
  return value || hasMarkup === true ? value : null;
}

/**
 * The check of an article body that the Worker (articleBodyField in src/validate.js) and the editor
 * UI share, step by step, so the two never disagree. `text` is the body as cleanText reads it;
 * `storedText` the stored body (articleStoredText), or null for a new entry or one with no body.
 * `limits` is { max, partMax } (20,000 and 4,000). Returns { code } with code:
 * - 'tooLong' before anything is converted, for a text over twice the larger of `max` and the
 *   stored text (an unchanged save sends the stored text back, with its line breaks as typed),
 *   with each run of spaces (any but a line break) counted as one character, as the counter
 *   counts one inside a line (a run at a line's start or end, or on a blank line, the counter
 *   does not count at all), and every line break counted (each one costs the steps below far
 *   more than a space does); and,
 *   as a cap on the work and on the HTML stored (spaces inside a line are stored as typed), a
 *   text over four times that as typed, which only a text of mostly spaces reaches: 80,000
 *   spaces of 3 bytes (U+3000) with every other field full is about 285 KB, well under the
 *   journal's 452 KB (WRITE_BODY_LIMIT in src/app.js);
 * - 'keep' for a text that says the same as the stored body (articleBodyKey): the stored HTML
 *   stays and is not checked again, so a body written by hand stays saveable while it is
 *   unchanged (an image alone too: its text "" is sent back as "");
 * - 'required' for a text with nothing to show (empty, or only empty quote lines);
 * - 'tooLong' or 'part' for a text longer than `max`, or with a part longer than `partMax`,
 *   measured as the text is read back (articleTextLength, articleLongestPart);
 * - 'secret' (with `message`) for a text that looks like it holds a secret;
 * - 'ok': the Worker stores articleTextToHtml(text).
 */
export function articleBodyCheck(text, storedText, limits) {
  const hasBody = typeof storedText === 'string';
  const room = Math.max(limits.max, hasBody ? storedText.length : 0);
  if (text.length > 4 * room || text.replace(/[^\S\n]+/g, ' ').length > 2 * room) return { code: 'tooLong' };
  if (hasBody && articleBodyKey(text) === articleBodyKey(storedText)) return { code: 'keep' };
  if (!articleTextToHtml(text)) return { code: 'required' };
  if (articleTextLength(text) > limits.max) return { code: 'tooLong' };
  if (articleLongestPart(text) > limits.partMax) return { code: 'part' };
  const message = articleSecretProblem(text);
  return message ? { code: 'secret', message } : { code: 'ok' };
}

// ---------------------------------------------------------------- ids

/**
 * Element ids of academic.html and journals.html: an article or a journal is rendered as
 * <article id="<its id>">, so its id must not repeat one of these (main.js finds its toast by id,
 * the skip link jumps to #main, and each card's heading is "paper-<n>-title" or
 * "journal-<n>-title"). journals.html also shows the club's own journal (js/journals.js): its parts
 * are latest, all-issues, academic-journals and ids that start with "cj-", and the page gives no
 * id to a journal's card whose id is one of these, so journals.html#<id> would not find the card.
 * test/kinds.test.mjs checks every fixed id of these pages and their scripts against this list.
 */
const PAGE_IDS = Object.freeze({
  academic: new Set(['main', 'site-header', 'site-footer', 'site-nav', 'site-toast', 'academic-list']),
  journals: new Set(['main', 'site-header', 'site-footer', 'site-nav', 'site-toast', 'journal-list',
    'latest', 'all-issues', 'academic-journals']),
});
const GENERATED_IDS = Object.freeze({ academic: /^paper-\d+-title$/, journals: /^(?:journal-\d+-title$|cj-)/ });

/** The Thai message when a new entry's id is one the public page uses itself, or null. */
export function reservedIdProblem(id, kind) {
  if (!Object.hasOwn(PAGE_IDS, kind) || typeof id !== 'string') return null;
  return PAGE_IDS[kind].has(id) || GENERATED_IDS[kind].test(id) ? RULE_MESSAGES.idReserved : null;
}

/*
 * Text spots of the site's pages (DESIGN.md §11.3): content/site-text.js (window.SITE_TEXT, the
 * site-wide settings js/text-slots.js puts into window.SITE), content/page-text.js (PAGE_TEXT: the
 * home, about, kammathan and contact pages) and content/journal-text.js (JOURNAL_TEXT: journals.html).
 * Each entry is one spot: { id, page, label, format, text }. Only `text` is an input; the rest is
 * set by hand with the page's HTML (data-text="<id>") and never changes in the admin, which also
 * never adds or deletes a spot. `format` says how js/text-slots.js reads the text (TEXT_FORMATS).
 */
export const TEXT_KINDS = Object.freeze(['site-text', 'page-text', 'journal-text']);

/** Longest text per format, and for line, list and pairs the most lines or items. */
export const TEXT_FORMATS = Object.freeze({
  line: Object.freeze({ max: 400, lines: 3 }),
  para: Object.freeze({ max: 3000 }),
  paras: Object.freeze({ max: 12000 }),
  list: Object.freeze({ max: 12000, items: 100 }),
  pairs: Object.freeze({ max: 12000, items: 50 }),
  doc: Object.freeze({ max: 40000 }),
  url: Object.freeze({ max: URL_MAX }),
});

/** Spots that may not be empty (a url is never empty either): the footer always has a description. */
export const TEXT_REQUIRED = Object.freeze(['site-description']);

/** The pages the spots are on, in the order the admin lists them, with the page each one opens. */
export const TEXT_PAGES = Object.freeze({
  site: Object.freeze({ title: 'ทุกหน้า', href: 'index.html' }),
  home: Object.freeze({ title: 'หน้าแรก', href: 'index.html' }),
  about: Object.freeze({ title: 'ชมรมญาติธรรมฯ', href: 'about.html' }),
  kammathan: Object.freeze({ title: 'ชมรมพุทธธรรมกรรมฐาน', href: 'kammathan.html' }),
  contact: Object.freeze({ title: 'ติดต่อเรา', href: 'contact.html' }),
  journals: Object.freeze({ title: 'วารสาร', href: 'journals.html' }),
});

const TEXT_MESSAGES = Object.freeze({
  required: 'กรุณาใส่ข้อความ',
  tooLong: (n) => `ยาวเกินไป ใส่ได้ไม่เกิน ${n.toLocaleString('en-US')} ตัวอักษร`,
  lines: (n) => `ขึ้นบรรทัดใหม่ได้ไม่เกิน ${n} บรรทัด`,
  items: (n) => `ใส่ได้ไม่เกิน ${n} ข้อ`,
  link: (label) => `ลิงก์ “${label}” ใช้ไม่ได้: ใส่ลิงก์เต็มที่ขึ้นต้นด้วย https:// ชื่อหน้าในเว็บไซต์ชมรม เช่น contact.html อีเมลแบบ mailto:ชื่อ@โดเมน หรือคำว่า facebook`,
});

// [text](target: the target runs to the first ) or space, so a target with "(" in it, which
// js/text-slots.js leaves as plain text, is named too ("javascript:alert(1)" is checked as "javascript:alert(1").
const TEXT_LINK = /\[([^[\]\n]+)\]\(([^)\s]*)/g;
const MAILTO = /^mailto:[^\s"'<>\\:/]+@[^\s"'<>\\:/]+$/;

/** The text of a spot as the Worker stores it: one line for url, else line breaks kept (cleanText). */
export function textSlotClean(format, raw) {
  if (format === 'url') return cleanLine(raw);
  const text = cleanText(raw);
  // A heading's line breaks are its only breaks: each line is trimmed and blank lines dropped.
  if (format === 'line') return text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
  return text;
}

/** The Thai message for a link target in [text](target) that js/text-slots.js cannot use, or null. */
export function textLinkProblem(target) {
  if (target === 'facebook' || MAILTO.test(target)) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return urlProblem(target);
  return sitePathProblem(target);
}

/**
 * The Thai message for a spot's cleaned text (textSlotClean) in `format`, or null when it can be
 * stored. `required` says it may not be empty. Secrets are checked by the caller.
 */
export function textSlotProblem(format, text, { required = false } = {}) {
  const spec = Object.hasOwn(TEXT_FORMATS, format) ? TEXT_FORMATS[format] : null;
  if (!spec) return 'รูปแบบข้อมูลไม่ถูกต้อง';
  if (!text) return required || format === 'url' ? TEXT_MESSAGES.required : null;
  if (text.length > spec.max) return TEXT_MESSAGES.tooLong(spec.max);
  if (format === 'url') return urlProblem(text);
  if (format === 'line') return text.split('\n').length > spec.lines ? TEXT_MESSAGES.lines(spec.lines) : null;
  if (format === 'list' && text.split('\n').filter((l) => l.trim()).length > spec.items) return TEXT_MESSAGES.items(spec.items);
  if (format === 'pairs' && text.split(/\n\s*\n/).filter((b) => b.trim()).length > spec.items) return TEXT_MESSAGES.items(spec.items);
  for (const m of text.matchAll(TEXT_LINK)) {
    if (textLinkProblem(m[2])) return TEXT_MESSAGES.link(m[1].length > 40 ? `${m[1].slice(0, 40)}…` : m[1]);
  }
  return null;
}
