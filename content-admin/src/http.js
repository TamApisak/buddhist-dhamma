// HTTP helpers for the content admin Worker (DESIGN.md §5 and §6).
//
// - ERRORS: every API error code with its status and Thai message.
// - ApiError: an error that carries one of those codes (and `fields` for `invalid`).
// - The exact API and UI header sets of §5.
// - JSON and error responses, and a small styled Thai HTML page for errors on UI paths.
// - A request body reader with a hard byte limit that does not trust Content-Length.
//
// No dependencies. Works in the Workers runtime and in Node 20+.

/** Error codes, statuses and the Thai messages the server sends (DESIGN.md §6). */
export const ERRORS = Object.freeze({
  not_configured: { status: 503, message: 'ระบบยังตั้งค่าไม่ครบ กรุณาแจ้งผู้ดูแลระบบ' },
  unauthenticated: { status: 401, message: 'กรุณาเข้าสู่ระบบใหม่' },
  not_editor: { status: 403, message: 'บัญชีอีเมลนี้ยังไม่มีสิทธิ์แก้ไขเนื้อหา' },
  csrf: { status: 403, message: 'คำขอไม่ถูกต้อง กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง' },
  too_large: { status: 413, message: 'ข้อมูลใหญ่เกินกำหนด' },
  rate_limited: { status: 429, message: 'บันทึกครบ 60 ครั้งในหนึ่งชั่วโมงแล้ว กรุณารอไม่เกิน 1 ชั่วโมงแล้วลองใหม่' },
  invalid: { status: 400, message: 'ข้อมูลบางช่องไม่ถูกต้อง' },
  exists: { status: 409, message: 'มีรายการรหัสนี้อยู่แล้ว' },
  gone: { status: 409, message: 'รายการนี้ถูกลบไปแล้ว' },
  conflict: { status: 409, message: 'มีผู้แก้ไขรายการนี้ก่อนคุณ กรุณาโหลดข้อมูลล่าสุด' },
  format: { status: 409, message: 'ไฟล์เนื้อหาถูกแก้ด้วยมือในรูปแบบที่ระบบอ่านไม่ได้ กรุณาแจ้งผู้ดูแลระบบ' },
  linked: { status: 409, message: 'หน้าอื่นของเว็บไซต์มีลิงก์มาที่รายการนี้ จึงลบจากระบบนี้ไม่ได้ ถ้าต้องการลบ กรุณาแจ้งผู้ดูแลระบบ' },
  github_auth: { status: 502, message: 'ระบบบันทึกไม่ได้ เพราะสิทธิ์เข้าถึง GitHub ไม่ถูกต้องหรือหมดอายุ กรุณาแจ้งผู้ดูแลระบบ' },
  github_unavailable: { status: 502, message: 'GitHub ไม่ตอบสนอง กรุณาลองใหม่อีกครั้ง' },
  busy: { status: 503, message: 'มีการบันทึกพร้อมกันหลายรายการ ยังไม่ได้บันทึก กรุณากดบันทึกอีกครั้ง' },
  not_found: { status: 404, message: 'ไม่พบสิ่งที่ขอ' },
  internal: { status: 500, message: 'เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง' },
});

/** True when `code` is one of the API error codes above. */
export function isErrorCode(code) {
  return typeof code === 'string' && Object.hasOwn(ERRORS, code);
}

/** An error that maps to one API error response. Unknown codes become `internal`. */
export class ApiError extends Error {
  constructor(code, { fields } = {}) {
    const known = isErrorCode(code) ? code : 'internal';
    super(known);
    this.name = 'ApiError';
    this.code = known;
    this.status = ERRORS[known].status;
    if (fields) this.fields = fields;
  }
}

/** Shorthand for a 400 `invalid` error with Thai messages per field. */
export function invalid(fields) {
  return new ApiError('invalid', { fields });
}

/** Headers on every API response (DESIGN.md §5). */
export const API_HEADERS = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'X-Robots-Tag': 'noindex, nofollow',
});

/**
 * The origin of the public site, for the UI's img-src. Returns '' when the URL is
 * missing or not http(s), so nothing unexpected can reach the CSP.
 */
export function siteOrigin(siteUrl) {
  try {
    const url = new URL(siteUrl);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : '';
  } catch {
    return '';
  }
}

/** The UI Content-Security-Policy, with the public site's origin allowed for images. */
export function uiCsp(siteUrl) {
  const origin = siteOrigin(siteUrl);
  const img = "img-src 'self' data: blob:" + (origin ? ' ' + origin : '');
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    img,
    "connect-src 'self'",
    "font-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** Headers added to every UI (static asset) response. HSTS only on https requests. */
export function uiHeaders({ siteUrl, https } = {}) {
  const headers = {
    'Content-Security-Policy': uiCsp(siteUrl),
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
  };
  if (https) headers['Strict-Transport-Security'] = 'max-age=31536000';
  return headers;
}

/** A JSON API response with the API headers. */
export function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: API_HEADERS });
}

/** The JSON body of an API error: `{ error, message }`, plus `fields` for `invalid`. */
export function errorBody(code, fields) {
  const known = isErrorCode(code) ? code : 'internal';
  const body = { error: known, message: ERRORS[known].message };
  if (known === 'invalid') body.fields = fields && typeof fields === 'object' ? fields : {};
  return body;
}

/** A JSON API error response. */
export function errorResponse(code, fields) {
  const body = errorBody(code, fields);
  return jsonResponse(body, ERRORS[body.error].status);
}

/** Copies a response (for example from env.ASSETS) and sets the UI headers on it. */
export function withUiHeaders(response, options) {
  const copy = new Response(response.body, response);
  for (const [name, value] of Object.entries(uiHeaders(options))) copy.headers.set(name, value);
  return copy;
}

/** Escapes text for HTML. Only used for the fixed Thai texts of the error page. */
function escapeText(value) {
  return String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * The error page's only style: one <style> element that its own CSP allows by SHA-256 hash, so
 * no 'unsafe-inline' is needed. (/app.css cannot be used: the same check that refused the page
 * would refuse the stylesheet.) Colours and type follow public/app.css.
 */
export const ERROR_PAGE_STYLE = [
  'body{margin:0;background:#F7F3EA;color:#2B2A26;font:1.125rem/1.7 "Sarabun","Noto Sans Thai","Sukhumvit Set","Thonburi","Leelawadee UI",system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif}',
  '.top{background:#15291D;color:#FFFDF8;padding:.85rem 1rem}',
  '.top p{margin:0;font-weight:700}',
  '.top .sub{font-weight:400;font-size:.85rem;color:#D9C28F}',
  'main{box-sizing:border-box;width:min(100% - 2rem,36rem);margin:1.5rem auto;padding:1.25rem 1.1rem;background:#FFFDF8;border:1px solid #E3DBCB;border-radius:16px}',
  'h1{margin:0 0 .6rem;color:#15291D;font-size:1.3rem;line-height:1.45}',
  'p{margin:0 0 .8rem}',
  '.hint{color:#4A463F}',
  'a{display:inline-flex;align-items:center;min-height:44px;padding:.3rem 1.2rem;border-radius:999px;background:#1F3D2B;color:#FFFDF8;font-weight:700;text-decoration:none}',
  'a:focus-visible{outline:3px solid #8A6D3B;outline-offset:2px}',
].join('\n');

let errorPageStyleHash = null; // a Promise of the base64 SHA-256 of ERROR_PAGE_STYLE

/** 'sha256-…' for ERROR_PAGE_STYLE, computed once per isolate; null if it cannot be computed. */
export async function errorPageStyleSource() {
  errorPageStyleHash ??= crypto.subtle
    .digest('SHA-256', new TextEncoder().encode(ERROR_PAGE_STYLE))
    .then((digest) => `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`);
  try {
    return await errorPageStyleHash;
  } catch {
    errorPageStyleHash = null;
    return null;
  }
}

/** The error page's CSP: no scripts, and only the style block with this hash. */
export function errorPageCsp(styleSource) {
  return [
    "default-src 'none'",
    `style-src ${styleSource}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

// Extra guidance on the HTML error page, shown under the server message.
const PAGE_HINTS = {
  not_configured: {
    text: 'ผู้ดูแลระบบยังตั้งค่าการเข้าสู่ระบบหรือการเชื่อมต่อกับ GitHub ไม่ครบ เมื่อตั้งค่าเรียบร้อยแล้ว หน้านี้จะใช้งานได้ตามปกติ',
  },
  unauthenticated: {
    text: 'การเข้าสู่ระบบอาจหมดอายุแล้ว',
    link: { href: '/', label: 'เข้าสู่ระบบอีกครั้ง' },
  },
  not_editor: {
    text: 'หากต้องการสิทธิ์แก้ไขเนื้อหา กรุณาติดต่อผู้ดูแลระบบของชมรม หรือออกจากระบบแล้วเข้าด้วยอีเมลอื่น',
    link: { href: '/cdn-cgi/access/logout', label: 'ออกจากระบบ' },
  },
  csrf: { link: { href: '/', label: 'โหลดหน้าใหม่' } },
};

/**
 * A small Thai HTML page for an error on a UI path (for example 503 not_configured on "/"),
 * readable on a phone. It has the UI headers, except that its CSP allows no script and only its
 * own style block, by hash. Resolves to the Response.
 */
export async function uiErrorResponse(code, options) {
  const known = isErrorCode(code) ? code : 'internal';
  const hint = PAGE_HINTS[known] || {};
  const styleSource = await errorPageStyleSource();
  const parts = [
    '<!doctype html>',
    '<html lang="th">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow">',
    '<title>ระบบผู้ดูแลเนื้อหา</title>',
  ];
  if (styleSource) parts.push(`<style>${ERROR_PAGE_STYLE}</style>`);
  parts.push(
    '</head>',
    '<body>',
    '<header class="top"><p>ระบบผู้ดูแลเนื้อหา</p><p class="sub">ชมรมญาติธรรม พุทธธรรมกรรมฐาน</p></header>',
    '<main>',
    `<h1>${escapeText(ERRORS[known].message)}</h1>`,
  );
  if (hint.text) parts.push(`<p class="hint">${escapeText(hint.text)}</p>`);
  if (hint.link) parts.push(`<p><a href="${escapeText(hint.link.href)}">${escapeText(hint.link.label)}</a></p>`);
  parts.push('</main>', '</body>', '</html>', '');
  const headers = { ...uiHeaders(options), 'Content-Type': 'text/html; charset=utf-8' };
  if (styleSource) headers['Content-Security-Policy'] = errorPageCsp(styleSource);
  return new Response(parts.join('\n'), { status: ERRORS[known].status, headers });
}

/**
 * Reads a request body into a Uint8Array, stopping as soon as it passes `limit`
 * bytes (413 `too_large`). A declared Content-Length above the limit is refused
 * without reading, but a small or missing Content-Length is never trusted.
 */
export async function readBodyLimited(request, limit) {
  const declared = request.headers.get('content-length');
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > limit) {
    throw new ApiError('too_large');
  }
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
    total += chunk.byteLength;
    if (total > limit) {
      try {
        await reader.cancel();
      } catch {
        // The stream is abandoned either way.
      }
      throw new ApiError('too_large');
    }
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** Parses a body as a JSON object. Bad UTF-8, bad JSON or a non-object is 400 `invalid`. */
export function parseJsonObject(bytes) {
  let value;
  try {
    value = JSON.parse(utf8.decode(bytes));
  } catch {
    throw invalid({});
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalid({});
  return value;
}
