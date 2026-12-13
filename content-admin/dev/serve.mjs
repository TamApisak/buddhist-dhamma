#!/usr/bin/env node
/*
 * Local development server for the content admin (docs/DESIGN.md §14).
 *
 *   node content-admin/dev/serve.mjs                          http://localhost:8797
 *   DEV_EMAIL=other@example.com node content-admin/dev/serve.mjs
 *                                       signed in, but not an editor: the API answers 403 not_editor
 *   DEV_EMAIL=none node content-admin/dev/serve.mjs
 *                                       no Access token at all: the API answers 401 unauthenticated
 *   PORT=0 node content-admin/dev/serve.mjs                   any free port (the address is printed)
 *   SITE_URL=http://localhost:8775 node content-admin/dev/serve.mjs
 *                                       photos, covers and the banner load from another local preview
 *                                       of the site (for example one of a git worktree)
 *
 * It runs the real app (src/app.js) with the real Access verifier (src/auth.js) and the real
 * GitHub client (src/github.js). Only what lives outside the Worker is replaced:
 *   - Cloudflare Access: dev/dev-access.mjs signs a fresh token for DEV_EMAIL on every request and
 *     puts it in Cf-Access-Jwt-Assertion, as Access does. Every Cf-Access-* header the browser
 *     sends is dropped first, so a page cannot choose its own identity.
 *   - GitHub: dev/fake-github.mjs, seeded from this working tree's content files (SEED_PATHS)
 *     (and any images in assets/images/teachers/, the club journal's covers in
 *     assets/images/journals/ and the home page banner in assets/images/home/). Saves change only
 *     that in-memory copy. This server never writes a
 *     file and never calls the real GitHub: every other outbound fetch is refused.
 *   - the audit log: dev/fake-audit.mjs, in memory.
 *   - Workers Static Assets (env.ASSETS): a small file server for public/ on an internal port.
 *     ASSETS.fetch() makes a real subrequest to it, so the response has immutable headers, as in
 *     Workers: code that edits them in place fails here too, not only in production.
 * EDITOR_EMAILS is editor@example.com. SITE_URL is http://localhost:8765 unless set, the site's own
 * preview (`node tools/serve.js`), so existing photos, covers and the banner load from there;
 * images saved here exist only in the fake GitHub (the editor shows a cover or banner saved in
 * this visit from memory).
 *
 * Ctrl+C (SIGINT) or SIGTERM stops both servers; the in-memory saves are discarded.
 */

import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

import { createApp } from '../src/app.js';
import { createAccessVerifier, parseEditorEmails } from '../src/auth.js';
import { createRepoClient } from '../src/github.js';
import { createDevAccess } from './dev-access.mjs';
import { createFakeAudit } from './fake-audit.mjs';
import { createFakeGitHub } from './fake-github.mjs';

// ---- settings ----------------------------------------------------------------

const ADMIN_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_DIR = resolve(ADMIN_DIR, '..');
const PUBLIC_DIR = join(ADMIN_DIR, 'public');

const LISTEN_HOST = '127.0.0.1'; // never reachable from other machines
const PORT = parsePort(process.env.PORT, 8797);
const DEV_EMAIL = (process.env.DEV_EMAIL || '').trim() || 'editor@example.com';
const NO_TOKEN = DEV_EMAIL.toLowerCase() === 'none';
const EDITOR_EMAILS = 'editor@example.com';
const TEAM_DOMAIN = 'dev.cloudflareaccess.com';
const AUDIENCE = 'dev-aud';
const SITE_URL = parseSiteUrl(process.env.SITE_URL, 'http://localhost:8765');
const GITHUB = { owner: 'TamApisak', repo: 'buddhist-dhamma', branch: 'main' };
const SEED_PATHS = ['content/teachers.js', 'content/academic.js', 'content/club-journal.js', 'content/journals.js',
  'content/media.js', 'content/activities.js', 'content/articles.js', 'content/teachings.js', 'content/home-banner.js',
  'content/site-text.js', 'content/page-text.js', 'content/journal-text.js'];
// Images the content files name: teacher photos, the club journal's covers and the home page
// banner (the Worker checks whether a cover or banner file is already stored, and deletes an
// issue's covers with it).
const IMAGE_DIRS = ['assets/images/teachers', 'assets/images/journals', 'assets/images/home'];

// Headers that belong to one HTTP connection, not to the request itself.
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade']);

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

/** A local preview of the site (http://localhost:<port> or http://127.0.0.1:<port>), never another address. */
function parseSiteUrl(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const match = /^http:\/\/(?:localhost|127\.0\.0\.1):(\d{1,5})$/.exec(value);
  const port = match ? Number(match[1]) : 0;
  if (port < 1 || port > 65535) {
    throw new Error(`SITE_URL must be a local preview such as http://localhost:8775 (port 1 to 65535), not "${value}"`);
  }
  return value;
}

function parsePort(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`PORT must be a number from 0 to 65535, not "${value}"`);
  return port;
}

// ---- fakes for everything outside the Worker -----------------------------------

/** The content files, plus the existing teacher photos and journal covers, read from the working tree. */
async function readSeedFiles() {
  const files = {};
  for (const path of SEED_PATHS) files[path] = await readFile(join(REPO_DIR, path), 'utf8');
  for (const dir of IMAGE_DIRS) {
    const imageDir = join(REPO_DIR, dir);
    if (!existsSync(imageDir)) continue;
    for (const name of (await readdir(imageDir)).sort()) {
      const full = join(imageDir, name);
      if (/\.(jpe?g|png|webp)$/i.test(name) && (await stat(full)).isFile()) {
        files[`${dir}/${name}`] = new Uint8Array(await readFile(full));
      }
    }
  }
  return files;
}

const seed = await readSeedFiles();
const devToken = 'dev-' + randomUUID(); // made up at start; only the fake GitHub accepts it
const github = createFakeGitHub({ ...GITHUB, files: seed, token: devToken });
for (const path of SEED_PATHS) {
  if (github.readText(path) !== seed[path]) throw new Error(`dev/fake-github.mjs did not keep the seed file ${path}`);
}
const commitsAtStart = github.commits().length;

const devAccess = createDevAccess({ teamDomain: TEAM_DOMAIN, audience: AUDIENCE });

/** Outbound fetch for the app: dev Access certs and the fake GitHub only. */
async function devFetch(input, init) {
  const url = new URL(typeof input === 'object' && input !== null && 'url' in input ? input.url : String(input));
  if (url.hostname === TEAM_DOMAIN) return devAccess.jwksFetch(input, init);
  if (url.hostname === 'api.github.com') return github.fetch(input, init);
  throw new TypeError(`dev server: outbound request to ${url.host} refused`);
}

/** A token for DEV_EMAIL; dev-access fills in iss, aud, sub, iat, nbf, exp and type "app". */
function signDevToken() {
  return devAccess.sign({ email: DEV_EMAIL });
}

// ---- Workers Static Assets stand-in ---------------------------------------------

let publicRealDir = null;

/** The file under public/ for a URL path, or null. No dotfiles, no way out of public/. */
async function findAssetFile(pathname) {
  if (pathname.includes('\0') || pathname.includes('\\')) return null;
  const rel = pathname.endsWith('/') ? pathname + 'index.html' : pathname;
  if (rel.split('/').some((part) => part.startsWith('.'))) return null;
  try {
    publicRealDir ??= await realpath(PUBLIC_DIR);
    const real = await realpath(resolve(publicRealDir, '.' + rel));
    if (!real.startsWith(publicRealDir + sep)) return null;
    return (await stat(real)).isFile() ? real : null;
  } catch {
    return null; // missing file, or public/ does not exist yet
  }
}

function sendPlain(res, status, headers = {}, text = '') {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  res.end(text);
}

/**
 * Serves public/ roughly like Workers Static Assets with the defaults
 * (html_handling "auto-trailing-slash", not_found_handling "none"): GET and HEAD only,
 * "/" is index.html, "/index.html" redirects to "/", anything missing is a plain 404.
 */
async function serveAsset(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendPlain(res, 405, { Allow: 'GET, HEAD' });
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://assets.invalid').pathname);
  } catch {
    return sendPlain(res, 400);
  }
  if (pathname.endsWith('/index.html')) return sendPlain(res, 307, { Location: pathname.slice(0, -'index.html'.length) });
  const file = await findAssetFile(pathname);
  if (!file) return sendPlain(res, 404, {}, 'Not Found');
  const body = await readFile(file); // read on every request, so edits to public/ show on reload
  res.writeHead(200, {
    'Content-Type': CONTENT_TYPES[extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': 'public, max-age=0, must-revalidate',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

const assetServer = http.createServer((req, res) => {
  serveAsset(req, res).catch((err) => {
    console.error('[dev] asset server error:', err);
    if (!res.headersSent) sendPlain(res, 500);
    else res.destroy();
  });
});

let assetOrigin = '';

/** env.ASSETS: a real subrequest to the asset server. Only the path and query are used. */
const ASSETS = {
  async fetch(input, init = {}) {
    const isRequest = typeof input === 'object' && input !== null && 'url' in input;
    const url = new URL(isRequest ? input.url : String(input), 'http://assets.invalid');
    const method = String(init.method || (isRequest ? input.method : 'GET')).toUpperCase();
    return fetch(assetOrigin + url.pathname + url.search, { method, redirect: 'manual' });
  },
};

// ---- the app ----------------------------------------------------------------------

const env = {
  GITHUB_OWNER: GITHUB.owner,
  GITHUB_REPO: GITHUB.repo,
  GITHUB_BRANCH: GITHUB.branch,
  SITE_URL,
  ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
  ACCESS_AUD: AUDIENCE,
  REPO_TOKEN: devToken,
  EDITOR_EMAILS,
  ASSETS,
};

const app = createApp({
  env,
  fetchImpl: devFetch,
  verifier: createAccessVerifier({ teamDomain: TEAM_DOMAIN, audience: AUDIENCE, fetchImpl: devFetch }),
  repo: createRepoClient({ token: devToken, ...GITHUB, fetchImpl: devFetch }),
  audit: createFakeAudit(),
});

// ---- Node request <-> Web Request/Response ------------------------------------------

/**
 * The upload as a web stream, read only as fast as the app reads it (as in Workers, the app must
 * enforce its own size limits while reading). Cancelling it, or discard() once the response is
 * sent, drops the rest of the upload but keeps the connection, so a 413 still reaches the client.
 */
function requestBody(req) {
  let open = true;
  const discard = () => {
    open = false;
    req.resume();
  };
  const stream = new ReadableStream({
    start(controller) {
      req.pause();
      req.on('data', (chunk) => {
        if (!open) return;
        controller.enqueue(new Uint8Array(chunk));
        if (controller.desiredSize <= 0) req.pause();
      });
      req.on('end', () => {
        if (open) controller.close();
        open = false;
      });
      req.on('error', (err) => {
        if (open) controller.error(err);
        open = false;
      });
    },
    pull() {
      if (open) req.resume();
    },
    cancel: discard,
  });
  return { stream, discard };
}

/** The Request the Worker would see: the browser's headers, minus Cf-Access-*, plus a dev token. */
async function toWebRequest(req, url, body) {
  const headers = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const name = req.rawHeaders[i].toLowerCase();
    if (HOP_BY_HOP.has(name) || name.startsWith('cf-access-')) continue;
    headers.append(name, req.rawHeaders[i + 1]);
  }
  if (!NO_TOKEN) headers.set('cf-access-jwt-assertion', await signDevToken());
  const init = { method: req.method, headers };
  if (body) {
    init.body = body.stream;
    init.duplex = 'half';
  }
  return new Request(url, init);
}

async function sendWebResponse(res, response, isHead) {
  const headers = {};
  response.headers.forEach((value, name) => {
    // Connection headers (for example from the ASSETS subrequest) are not passed on.
    if (name !== 'set-cookie' && !HOP_BY_HOP.has(name)) headers[name] = value;
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) headers['set-cookie'] = cookies;
  res.writeHead(response.status, headers);
  if (isHead || !response.body || [204, 205, 304].includes(response.status)) {
    if (response.body) await response.body.cancel().catch(() => {});
    res.end();
    return;
  }
  await pipeline(Readable.fromWeb(response.body), res);
}

function sendLogoutPage(res, isHead) {
  // In production, Cloudflare Access answers /cdn-cgi/access/logout before the Worker runs.
  const html =
    '<!doctype html><html lang="th"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><title>ออกจากระบบ (โหมดทดลอง)</title></head>' +
    '<body><h1>ออกจากระบบแล้ว (จำลอง)</h1>' +
    '<p>เซิร์ฟเวอร์ทดลองนี้เข้าสู่ระบบให้อัตโนมัติทุกคำขอ บนเว็บจริง Cloudflare Access จะออกจากระบบให้</p>' +
    '<p><a href="/">กลับไปหน้าระบบผู้ดูแลเนื้อหา</a></p></body></html>';
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  });
  res.end(isHead ? undefined : html);
}

let allowedHosts = new Set();

async function handle(req, res) {
  const started = performance.now();
  const path = String(req.url || '').split('?')[0].slice(0, 200);
  const body = req.method === 'GET' || req.method === 'HEAD' ? null : requestBody(req);
  let status = 500;
  try {
    // Only localhost names: a page on another site cannot reach this server by DNS rebinding.
    const host = String(req.headers.host || '').toLowerCase();
    if (!allowedHosts.has(host)) {
      status = 421;
      return sendPlain(res, status, {}, 'This dev server answers on localhost only.');
    }
    if (!String(req.url || '').startsWith('/')) {
      status = 400;
      return sendPlain(res, status);
    }
    const url = new URL(req.url, `http://${host}`);
    if (url.pathname === '/cdn-cgi/access/logout') {
      status = 200;
      return sendLogoutPage(res, req.method === 'HEAD');
    }
    // Node never cancels the app's work when a client goes away, so waitUntil has nothing to keep alive.
    const ctx = { waitUntil: (promise) => void Promise.resolve(promise).catch(() => {}) };
    const response = await app.fetch(await toWebRequest(req, url, body), ctx);
    status = response.status;
    await sendWebResponse(res, response, req.method === 'HEAD');
  } catch (err) {
    status = 500;
    console.error('[dev] request failed:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: 'internal', message: 'เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง' }));
    } else {
      res.destroy();
    }
  } finally {
    if (body) body.discard(); // whatever the app did not read
    // Method, path and status only: no query, headers, bodies or emails.
    const ms = Math.round(performance.now() - started);
    console.log(`${new Date().toTimeString().slice(0, 8)} ${req.method} ${path} ${status} ${ms}ms`);
  }
}

// ---- start and stop ---------------------------------------------------------------

function listen(server, port, host) {
  return new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolveListen(server.address().port);
    });
  });
}

function closeServer(server) {
  return new Promise((done) => {
    if (!server.listening) return done();
    server.close(() => done());
    server.closeAllConnections();
  });
}

const server = http.createServer((req, res) => {
  handle(req, res);
});
server.on('clientError', (_err, socket) => socket.destroy());

assetOrigin = `http://${LISTEN_HOST}:${await listen(assetServer, 0, LISTEN_HOST)}`;
let port;
try {
  port = await listen(server, PORT, LISTEN_HOST);
} catch (err) {
  await closeServer(assetServer);
  if (err.code === 'EADDRINUSE') {
    console.error(`พอร์ต ${PORT} มีโปรแกรมอื่นใช้อยู่ ปิดโปรแกรมนั้นก่อน หรือเลือกพอร์ตอื่น เช่น PORT=8798 (port ${PORT} is in use)`);
    process.exit(1);
  }
  throw err;
}
allowedHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]);

const isEditor = !NO_TOKEN && parseEditorEmails(EDITOR_EMAILS).has(DEV_EMAIL.toLowerCase());
const who = NO_TOKEN ? 'ไม่มี (จำลองว่ายังไม่ได้เข้าสู่ระบบ)' : `${DEV_EMAIL} ${isEditor ? '(ผู้แก้ไข)' : '(ไม่มีสิทธิ์แก้ไข)'}`;
console.log(
  [
    'ระบบผู้ดูแลเนื้อหา: เซิร์ฟเวอร์ทดลองในเครื่อง (content admin dev server)',
    `  เปิดที่:      http://localhost:${port}`,
    `  ผู้ใช้จำลอง:  ${who}`,
    `  ข้อมูลตั้งต้น: ${SEED_PATHS.join(', ')} จากโฟลเดอร์นี้`,
    '  การบันทึก:   อยู่ในหน่วยความจำเท่านั้น ไม่แก้ไฟล์ และหายเมื่อหยุดเซิร์ฟเวอร์',
    `  รูปและปก:    ${SITE_URL} (เปิดด้วย node tools/serve.js)`,
    existsSync(PUBLIC_DIR) ? null : '  หมายเหตุ:    ยังไม่มีโฟลเดอร์ public/ หน้าระบบจะได้ 404',
    '  หยุด:        กด Ctrl+C',
  ]
    .filter(Boolean)
    .join('\n'),
);

let stopping = false;
function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  const saves = github.commits().length - commitsAtStart;
  console.log(`\n${signal}: หยุดเซิร์ฟเวอร์ ทิ้งการบันทึกในหน่วยความจำ ${saves} ครั้ง (ไม่มีไฟล์ใดถูกแก้)`);
  setTimeout(() => process.exit(0), 3000).unref(); // a stuck connection cannot keep it alive
  Promise.allSettled([closeServer(server), closeServer(assetServer)]).then(() => process.exit(0));
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
