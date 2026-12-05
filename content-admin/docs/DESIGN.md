# Content admin: design contract

This is the build contract for the content admin of kammathanclub.com. It is also the maintainer reference.
The user-facing setup guide (Thai) is `content-admin/SETUP-TH.md`.

Status: under construction, 30 Nov 2026. Nothing is committed or deployed yet. Revised the same day after a security
and usability review (deploy approval and pinned deploy input, secret refusal, lost-answer handling, idempotent saves),
and after its final check (lost answers under several commits, secret messages that name the part and skip kept
values, the bare `sig` parameter, the write body limit, `_headers`/`_redirects`, the "load latest" toast, unreadable
success answers). Revised again on 1 Dec 2026: Azure Storage SAS links, one text normalization for the UI and the
Worker, and the note on formatted bio text; then Service Bus SAS tokens whose `sig` comes first, Azure
connection-string keys, links with extra slashes, one bio secret check (with its HTML) for the UI and the Worker,
spacing in the box after "load latest", the photo note's normalization, and a `<p>` with attributes as formatting.
Revised on 5 Dec 2026: five more content kinds (journals, media, activities, Dhamma articles, teachings; §1, §6–§9).

## 1. Goal

Club editors keep the site's content lists up to date without a developer:
- teacher biographies, in `content/teachers.js` (`window.TEACHERS`), with photos under `assets/images/teachers/`;
- academic articles, in `content/academic.js` (`window.ACADEMIC`);
- academic journals, in `content/journals.js` (`window.JOURNALS`, page journals.html);
- Dhamma media (YouTube talks), in `content/media.js` (`window.MEDIA`, media.html);
- activities, in `content/activities.js` (`window.ACTIVITIES`, activities.html);
- Dhamma articles, in `content/articles.js` (`window.ARTICLES`, dhamma.html and article.html);
- the Buddha's words on the home page, in `content/teachings.js` (`window.TEACHINGS`).

Pages whose text lives in their HTML (about.html, kammathan.html, contact.html) and the site settings in
`content/site.js` are not edited here (§16).

These are the user's requirements and decisions:
- Editors log in with their email address and receive a one-time code by email. There is no password.
- A save publishes directly ("ขึ้นเว็บทันที", decided 30 Nov 2026). The Worker commits to `main`, and the
  existing GitHub Pages workflow redeploys the static site in about 1-2 minutes. There is no review step.
- It is independent of the discussion board (`backend/`, `board*.html`). It shares no code, login or data with it.

## 2. Architecture

```
editor's browser --HTTPS--> admin.kammathanclub.com
                             |  Cloudflare Access (email one-time PIN, policy: listed emails only)
                             v
                            Worker "kammathan-content-admin" (this folder)
                             |- verifies the Access JWT again (fail closed) + EDITOR_EMAILS allowlist
                             |- serves the editor UI (static assets, public/) with strict headers
                             |- /api/*: reads and validates content, writes ONE commit per action
                             |          through the GitHub Git Data API (fine-grained token, this repo only)
                             '- Durable Object AuditLog: who did what (private), plus a write rate limit
GitHub TamApisak/buddhist-dhamma (main) --push--> existing Pages workflow --> https://kammathanclub.com
```

- The public site stays static. The renderers (`js/teachers.js`, `js/teacher.js`, `js/academic.js` and the other pages'
  scripts) do not change: the admin writes the same data shapes they already read.
- The repository is public, so commit messages carry no personal data. The audit log holds the editor's email.

## 3. Layout and build ownership

Everything lives in `content-admin/`. The exceptions are the seven converted content files and one workflow file.

| Path | Owner |
|---|---|
| `src/codec.js`, `src/text.js`, `src/validate.js`, `src/github.js` | core-data |
| `dev/fake-github.mjs` | core-data |
| `tools/content-format.mjs` and the conversion of the content files (§8 `KINDS`) | core-data |
| `test/codec.test.mjs`, `test/text.test.mjs`, `test/validate.test.mjs`, `test/github.test.mjs`, `test/content-files.test.mjs`, `test/kinds.test.mjs` | core-data |
| `src/index.js`, `src/app.js`, `src/auth.js`, `src/http.js`, `src/image.js`, `src/audit.js`, `src/audit-do.js` | core-app |
| `dev/dev-access.mjs`, `dev/fake-audit.mjs` | core-app |
| `test/auth.test.mjs`, `test/image.test.mjs`, `test/audit.test.mjs`, `test/api.test.mjs` | core-app |
| `public/index.html`, `public/app.js`, `public/app.css`, `public/form-diff.js` | ui |
| `public/rules.js` (shared by `src/validate.js`, `src/text.js`, `src/app.js` and the UI) | core-data |
| `test/rules.test.mjs`, `test/form-diff.test.mjs`, `test/deploy-workflow.test.mjs`, `test/config.test.mjs`, `test/fixtures/` | review fixes |
| `wrangler.toml`, `package.json`, `tools/run-tests.mjs`, `dev/serve.mjs` | ops-docs |
| `.github/workflows/deploy-content-admin.yml` | ops-docs |
| `SETUP-TH.md`, `README.md` | ops-docs |

Rules for every builder:
- Touch only your own files. Never edit board files (`backend/`, `board*.html`, `js/board-*.js`, `css/board*.css`,
  `content/board*.js`). Never edit the site's renderers or styles, `README.md`, `.gitignore` or `.claude/`.
- Run no git command that changes state: no add, commit, stash, checkout, reset or branch. Read-only git is fine.
- Install and download nothing: no npm install and no npx. Node is at `~/.nvm/versions/node/v22.23.3/bin/node`
  (Node 20.20.2 also exists, for a compatibility run). The code has no dependencies.
- The board's `check-all` scans every git-visible file in the repo for secrets. Never write any of these into a file:
  - a PEM private-key block;
  - a GitHub token (`ghp_…`, `github_pat_…`);
  - a signed JWT literal (`eyJ….eyJ….…`);
  - `CLOUDFLARE_API_TOKEN=<20+ chars>`.
  Never create files named `*.pem`, `*.key`, `.dev.vars` or `.env*`. Tests generate keys and tokens at runtime.
- Ports: the dev server uses 8797, and tests use ephemeral ports. Never stop processes you did not start. Never touch
  ports 4101 or 8082, or the board's emulator ports.
- Modern JavaScript ES modules (ES2022). The Worker runtime and Node 20+ share these web APIs: `fetch`, `Request`,
  `Response`, `URL`, `crypto.subtle`, `TextEncoder`/`TextDecoder`, `atob`/`btoa`, `structuredClone`.
  - Only `src/index.js` and `src/audit-do.js` may import `cloudflare:workers`.
  - Tests never import those two files.

## 4. Configuration

`wrangler.toml` `[vars]` holds public values only:
- `GITHUB_OWNER` = `TamApisak`, `GITHUB_REPO` = `buddhist-dhamma`, `GITHUB_BRANCH` = `main`;
- `SITE_URL` = `https://kammathanclub.com`;
- `ACCESS_TEAM_DOMAIN`: `<team>.cloudflareaccess.com`, empty until the user sets up Zero Trust;
- `ACCESS_AUD`: the Access application's audience tag, also empty until then.

Secrets are set by the user in the Cloudflare dashboard, never in the repo:
- `REPO_TOKEN`: a GitHub fine-grained token (this repository only, Contents read and write);
- `EDITOR_EMAILS`: the allowed emails, the same list as the Access policy. `parseEditorEmails` takes the addresses out of
  whatever is pasted: separators `, ; space newline`, display names (`Name <a@b.com>`), `mailto:`, quotes, full-width
  punctuation (NFKC) and invisible characters (U+200B–U+200D, U+2060, U+FEFF) are all handled; anything without a
  `local@domain.tld` shape is dropped.

Bindings:
- `ASSETS`: static assets from `public/`, with `run_worker_first = true`;
- `AUDIT`: a Durable Object class `AuditLog`, SQLite-backed (`new_sqlite_classes`), which the Free plan allows.

Fail closed: if any of `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `REPO_TOKEN` or `EDITOR_EMAILS` is empty, every request
gets 503 `not_configured`. The UI page shows a Thai explanation.

## 5. Request pipeline (`src/app.js`)

1. Configuration check. On failure, return 503 `not_configured`.
2. Authentication:
   - read the header `Cf-Access-Jwt-Assertion`; never the cookie, and never anything the client sends in its place;
   - verify it with `src/auth.js`;
   - a missing or invalid token gets 401 `unauthenticated`;
   - an email outside `EDITOR_EMAILS` (case-insensitive) gets 403 `not_editor`.
3. CSRF, for POST, PUT and DELETE only:
   - require the header `X-Content-Admin: 1`;
   - require `Content-Type: application/json` (charset allowed);
   - if `Origin` is present, it must equal `https://<request host>`; in dev, the request's own origin;
   - if `Sec-Fetch-Site` is present, it must be `same-origin`;
   - any other request gets 403 `csrf`.
4. Body limit: 1,000,000 bytes for `POST …/photo` and 450,000 bytes for other writes, else 413 `too_large`. Read the
   body with a limit, and do not trust `Content-Length` alone.
   - Every teacher field at its maximum in Thai (3 bytes a character in UTF-8) is about 281 KB of JSON with plain
     links. The largest valid teacher save has all 30 source links 2,000 characters of Thai as well: 400,872 bytes
     for a new entry with a 60-character id and Thai host names, 400,114 bytes for an update whose links are Thai
     paths on `example.org`. The limit leaves room above that. A 512,000-byte photo is 682,668 characters of
     base64, about 684 KB with the rest of its body.
5. Rate limit: at most 60 writes per email in a rolling hour, counted by the audit log. Beyond that, 429
   `rate_limited`.
6. Route:
   - `/api/*` goes to the handlers;
   - anything else goes to `env.ASSETS.fetch(request)` with the UI headers added;
   - an unknown `/api/` path gets 404 `not_found`.
   - A write handler (commit, then audit entry) is registered with `ctx.waitUntil`, so it runs to its end, for up to
     30 seconds, even when the client disconnects first (a phone losing signal mid-save). `src/index.js` passes `ctx`.
7. Errors: every API error body is `{ "error": "<code>", "message": "<Thai sentence>" }`, plus `fields` for
   `invalid`. Unexpected exceptions get 500 `internal`, logged without request bodies or emails.
   - On a UI path the error is a small Thai HTML page (`uiErrorResponse` in `src/http.js`) with a header strip, a card
     and a button-styled link. Its only style is one `<style>` element; the page's CSP replaces the UI CSP with
     `default-src 'none'; style-src 'sha256-<hash of that style>'; base-uri 'none'; form-action 'none';
     frame-ancestors 'none'` (no script, no `'unsafe-inline'`). The other UI headers stay.

Response headers:
- API: `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`,
  `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `X-Robots-Tag: noindex, nofollow`.
- UI (assets):
  - `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob: <SITE_URL origin>; connect-src 'self'; font-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
  - `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`;
  - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`, `Cross-Origin-Opener-Policy: same-origin`;
  - `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`;
  - `Strict-Transport-Security: max-age=31536000`, only when the request is https.

## 6. API

All bodies are JSON. `hash` is the entry hash from §8. Every write that changes the repo returns `commitUrl`.

| Method and path | Body | Success | Notes |
|---|---|---|---|
| `GET /api/session` | | `{ email, siteUrl }` | |
| `GET /api/teachers` | | `{ items: [TeacherView] }` | in file order |
| `PUT /api/teachers/:id` | `{ baseHash, item: TeacherInput }` | `{ item: TeacherView, commitUrl, created }` | `baseHash: null` means create |
| `DELETE /api/teachers/:id` | `{ baseHash }` | `{ commitUrl }` | also deletes the photo file in the same commit |
| `POST /api/teachers/:id/photo` | `{ baseHash, imageBase64, rightsConfirmed: true, rightsNote }` | `{ item, commitUrl }` | |
| `DELETE /api/teachers/:id/photo` | `{ baseHash }` | `{ item, commitUrl }` | |
| `GET /api/academic` | | `{ items: [AcademicView] }` | |
| `PUT /api/academic/:id` | `{ baseHash, item: AcademicInput }` | `{ item: AcademicView, commitUrl, created }` | a new article goes first |
| `DELETE /api/academic/:id` | `{ baseHash }` | `{ commitUrl }` | |
| `GET /api/<kind>` | | `{ items: [View] }` | `<kind>`: journals, media, activities, articles, teachings |
| `PUT /api/<kind>/:id` | `{ baseHash, item: Input }` | `{ item: View, commitUrl, created }` | new media, activities, articles and teachings go first; a new journal goes last |
| `DELETE /api/<kind>/:id` | `{ baseHash }` | `{ commitUrl }` | |
| `GET /api/history?limit=50` | | `{ items: [{ at, email, kind, id, action, commitUrl }] }` | newest first, limit at most 100 |

- `:id` must pass the id rule (§7), or the request gets 400 `invalid`.
- Concurrency is per entry. The server reads the file at the current head and finds the entry by id. Then:
  - create (`baseHash: null`) when the id already exists: 409 `exists`;
  - update or delete when the id is gone: 409 `gone`;
  - when the current entry's hash differs from `baseHash`: 409 `conflict`.
  Edits to other entries never conflict. The commit loop (§10) re-applies the change on a moved head.
- A repeated save is safe. Before answering `exists` or `conflict`, a PUT works out its result anyway (a repeated
  create as a create); when that result is exactly the stored entry, the answer is 200 with `commitUrl: null`
  (`created: false`) and nothing is committed. So the same save sent again after its answer was lost, by the UI's
  automatic retry or by the editor, never makes a duplicate or a false conflict. A different change still gets 409.
  `DELETE …/photo` on an entry that has no photo is likewise 200 with `commitUrl: null`, whatever the `baseHash`.
- TeacherView:
  - every stored field except `bio` and `teaching`;
  - plus `hash`;
  - plus `bioText`, `bioHasMarkup`, `teachingText`, `teachingHasMarkup` (from §9);
  - plus `imageUrl` (`SITE_URL + '/' + image`, or null).
- AcademicView: every stored field, plus `hash`.
- TeacherInput: `id` (create only), `name`, `fullName`, `role`, `born`, `bornPlace`, `ordained`, `died`, `age`, `temple`,
  `summary`, `status`, `bioText`, `teachingText`, `works[]`, `disciples[]`, `sources[{title,url}]`.
  - `image` and `featured` are not inputs, so the server keeps their stored values.
  - A new entry gets `featured: false` and `image: null`.
- AcademicInput: `id` (create only), `type`, `title`, `titleEn`, `authors[{name,affiliation}]`, `journal`, `volume`,
  `issue`, `issueMonths`, `pages`, `published`, `issn`, `keywords[]`, `summary`, `url`, `pdf`, `rights`.
- The other kinds' views are every stored field plus `hash`, except:
  - JournalView: each `related` item is `{ title, link }`, where `link` is its stored `href` or `url`;
  - ActivityView: a stored `status: null` (worked out from the dates) is shown as `"auto"`;
  - ArticleView: `body` is replaced by `bodyText` and `bodyHasMarkup` (§9).
- JournalInput: `id`, `name`, `nameEn`, `office`, `issn`, `frequency`, `field`, `tci`, `language`, `scope`,
  `related[{title,link}]`, `links[{label,url}]`, `url`, `currentUrl`, `archiveUrl`, `checked`.
- MediaInput: `id`, `type`, `title`, `speaker`, `duration`, `recorded`, `source`, `description`, `youtubeId` (a YouTube
  link or the id). `src`, `poster` and `sample` are not inputs; a new item gets `src: null`, `poster: null`,
  `sample: false`.
- ActivityInput: `id`, `title`, `date`, `endDate`, `time`, `location`, `description`, `status` (`auto`, `upcoming`,
  `past`), `link`. `image` and `sample` are not inputs (new: `null`, `false`).
- ArticleInput: `id`, `title`, `topic`, `tags[]`, `author`, `teacher`, `source`, `sources[]`, `date`, `excerpt`,
  `bodyText`. `image`, `featured` and `sample` are not inputs (new: `null`, `false`, `false`).
- TeachingInput: `id`, `pali`, `thai`, `source`, `topic`.

Error codes and their Thai messages (the server sends these):

| Code | Status | Message |
|---|---|---|
| `not_configured` | 503 | ระบบยังตั้งค่าไม่ครบ กรุณาแจ้งผู้ดูแลระบบ |
| `unauthenticated` | 401 | กรุณาเข้าสู่ระบบใหม่ |
| `not_editor` | 403 | บัญชีอีเมลนี้ยังไม่มีสิทธิ์แก้ไขเนื้อหา |
| `csrf` | 403 | คำขอไม่ถูกต้อง กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง |
| `too_large` | 413 | ข้อมูลใหญ่เกินกำหนด |
| `rate_limited` | 429 | บันทึกครบ 60 ครั้งในหนึ่งชั่วโมงแล้ว กรุณารอไม่เกิน 1 ชั่วโมงแล้วลองใหม่ |
| `invalid` | 400 | ข้อมูลบางช่องไม่ถูกต้อง |
| `exists` | 409 | มีรายการรหัสนี้อยู่แล้ว |
| `gone` | 409 | รายการนี้ถูกลบไปแล้ว |
| `conflict` | 409 | มีผู้แก้ไขรายการนี้ก่อนคุณ กรุณาโหลดข้อมูลล่าสุด |
| `format` | 409 | ไฟล์เนื้อหาถูกแก้ด้วยมือในรูปแบบที่ระบบอ่านไม่ได้ กรุณาแจ้งผู้ดูแลระบบ |
| `github_auth` | 502 | ระบบบันทึกไม่ได้ เพราะสิทธิ์เข้าถึง GitHub ไม่ถูกต้องหรือหมดอายุ กรุณาแจ้งผู้ดูแลระบบ |
| `github_unavailable` | 502 | GitHub ไม่ตอบสนอง กรุณาลองใหม่อีกครั้ง |
| `busy` | 503 | มีการบันทึกพร้อมกันหลายรายการ ยังไม่ได้บันทึก กรุณากดบันทึกอีกครั้ง |
| `not_found` | 404 | ไม่พบสิ่งที่ขอ |
| `internal` | 500 | เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง |

`fields` for `invalid` maps each field name to its Thai message, such as `{ "name": "กรุณากรอกชื่อ" }`. A list item is
named `sources.2.url`.

## 7. Data rules (`src/validate.js`)

Strings are normalized first, by `cleanLine` (single-line fields) and `cleanText` (bioText, teachingText) in
`public/rules.js`. The UI reads text with the same two functions, so both sides measure, compare and check the same
text:
- `String(v)`, then `.normalize('NFC')`;
- in single-line fields, line breaks (CR, LF, NEL U+0085, U+2028, U+2029), tabs, VT and FF become spaces;
- in multi-paragraph fields, CRLF, CR, NEL and U+2028 become `\n`, U+2029 a blank line, and tabs, VT and FF spaces;
- remove the other C0 and C1 controls, DEL and U+FEFF;
- remove bidi controls U+202A–U+202E and U+2066–U+2069;
- replace unpaired surrogates with U+FFFD;
- trim; and in single-line fields, collapse whitespace runs to one space.

Other rules (the link, secret and reserved-id rules live in `public/rules.js`, which the Worker imports and the UI
loads as `/rules.js`, so both refuse the same input with the same message):
- URLs must start with `https://` exactly as typed, parse with `new URL()`, and carry no username or password. At most
  2000 characters. They are stored as typed. (`new URL()` alone would accept `https:/host` or `https:host`, which a
  browser resolves against the page, so the published link would point into kammathanclub.com.) Exactly two slashes
  follow `https:`: `https:///host` reaches the host, but it is a typing slip and gets "หลัง https:
  ต้องมีเครื่องหมาย / สองตัวพอดี กรุณาลบ / ที่เกินมาออก". A backslash is refused anywhere in a link.
- Secrets: every text and link the editor changes is refused when it looks like a credential. The message names
  the part to remove: `fields.<name>` = "ลิงก์นี้มีส่วนที่ดูเหมือนรหัสลับ (key=) กรุณาลบส่วนนั้นออกก่อนบันทึก" for a value
  that is one link, "ข้อความนี้มีส่วนที่ดูเหมือนรหัสลับ (…) กรุณาลบส่วนนั้นออกก่อนบันทึก" for a text; the part is the parameter
  name as written plus `=`, or the first 16 characters of a matched key or token followed by "…". That covers,
  pattern for pattern, the board's repository secret scan (`backend/tools/check-all.mjs` `SECRET_PATTERNS`:
  private-key blocks, `private_key_id`, GitHub `gh[pousr]_` and `github_pat_` tokens, Google `ya29.` and `1//0`
  tokens and `AIza` keys, AWS `AKIA`/`ASIA` keys, Slack `xox?-` tokens, Stripe `sk_live`/`rk_live` keys, signed JWTs,
  and the board's Worker secret names followed by a value), plus a private-key header alone and service-account JSON
  markers; and link parameters (query or fragment, any case, also inside a longer text, also URL-encoded) named
  `key`, `apikey`, `token`, `secret`, `password`, `passwd`, `pwd`, `auth`, `signature`, `credential(s)`, or ending in
  one of them or in `sig` after `-`, `_` or `.` (`api_key`, `x-api-key`, `access_token`, `client_secret`,
  `x-amz-signature`, `x-goog-signature`, `x-amz-credential`, `api_sig` …); and the key of an Azure connection string,
  `AccountKey=` (Storage) or `SharedAccessKey=` (Service Bus, Event Hubs), in any case, after `;` (or `?`, `&`, `#`),
  whitespace or at the start of the text (`AccountName` and `SharedAccessKeyName` are fine). The bare name `sig` is
  allowed: ordinary Google Books links carry one (`books?id=…&ots=…&sig=…&hl=th`). It is refused, as `sig=`, where it
  signs an Azure shared access signature (SAS), whose link grants access to a storage account: in a link to an Azure
  Storage host (a host ending in `.core.windows.net` or `.storage.azure.net`, or in the other Azure clouds'
  `.core.chinacloudapi.cn`, `.core.usgovcloudapi.net` and `.core.cloudapi.de`, read as a browser reads the host, with
  any number of slashes or backslashes after the scheme), and in any link that also carries another SAS parameter
  (`sv`, `ss`, `srt`, `sp`, `se`, `st`, `spr`, `sip`, `sr`, `si`, or the `skn` of a Service Bus SAS). A link is a run
  of text without whitespace, so a Google Books link stays allowed next to another link that has an `sp` of its own.
  A Service Bus or Event Hubs SAS token (`SharedAccessSignature sig=…&se=…&skn=…&sr=…`, its parameters in any order)
  and a connection string's `SharedAccessSignature=sv=…&sig=…` have no `?`, `&`, `#` or `;` before their first
  parameter, so for this rule a parameter name also begins at the start of a whitespace-separated piece (after any
  opening quotes or brackets) and right after the word `SharedAccessSignature`. A value is checked as typed,
  URL-decoded and as JSON text; a changed bio or teaching is also checked as the HTML that would be stored, where `'`
  and `"` become `&#39;` and `&quot;` (so `ท่านว่า 'token=…'` is refused): `paragraphsSecretProblem` in
  `public/rules.js` does both, and the UI runs it too, so the two never disagree. A new entry's id is checked too.
  - A value kept exactly as it is stored is not checked again: it is no new publication, and refusing it would block
    every save of the entry for a cause the editor did not add and may not see (a key inside an attribute of
    hand-written HTML, which the bio field shows as plain text). Kept means: the same text in a single-line or link
    field; a bio or teaching whose text says the same as the stored HTML (§9, the HTML is kept); a list item the
    stored list has in any place; a source or author part that a stored row has in the same field. The UI applies the
    same rule to the same normalized text, so the two never disagree about a value that differs from the stored one
    only in a U+2029, a NEL, a bidi control or another control character.
- Ids (`validateId`): `/^[a-z0-9]+(?:-[a-z0-9]+)*$/`, 3–60 characters for teachers and 3–80 for articles. An id
  cannot change after creation. A new article cannot take an element id of academic.html, where it becomes
  `<article id>`: `main`, `site-header`, `site-footer`, `site-nav`, `site-toast`, `academic-list` or `paper-<n>-title`
  ("รหัสนี้ตรงกับชื่อที่หน้าเว็บใช้อยู่แล้ว กรุณาตั้งรหัสอื่น").
- An optional field left empty is removed from the entry, unless the key already exists. Then it is kept, as `""` for
  strings and `[]` for lists. Never add empty optional keys, so diffs stay minimal.
- Unknown keys in a stored entry (such as `sample`) are preserved untouched.

Teacher limits:
- `name` is required, at most 120.
- At most: `fullName` 300, `role` 200, `born` 120, `bornPlace` 300, `ordained` 400, `died` 300, `age` 120, `temple` 300,
  `summary` 600.
- `status` is `compiled` or `pending`. `compiled` requires a non-empty `bioText`, because the site shows a profile page
  only for compiled entries with a bio.
- `bioText` and `teachingText`: at most 20,000 characters each, and each paragraph at most 4,000.
- Lists:
  - `works`: at most 30 items of at most 400;
  - `disciples`: at most 80 items of at most 120;
  - `sources`: at most 30 entries of `{ title: required, at most 300; url: optional https }`. A source without a link
    (a printed book) is stored as `{ title }`, and the site shows it as plain text.
- An empty list item is dropped.

Academic limits:
- `title`, `journal` and `authors` (at least 1) are required.
- At most: `type` 60, default `บทความวิชาการ`; `title` 500; `titleEn` 500; `journal` 200; `issueMonths` 100; `pages` 40;
  `issn` 60; `summary` 3,000, with newlines collapsed to spaces; `rights` 300.
- `authors`: at most 30 entries of `{ name: required, at most 150; affiliation: at most 300 }`.
- `volume`: an integer from 1 to 9999, or empty. `issue`: an integer from 1 to 999, or empty. Both are stored as
  numbers.
- `published`: required ("กรุณาใส่วันที่เผยแพร่"), a real calendar date `YYYY-MM-DD` from 1900 to 2100. The site's
  citation reads "(<year>)" and would show "()" without it. An article stored without a date gets one on its next save.
- `keywords`: at most 20 of at most 100.
- `url` and `pdf`: https, optional.

Journal limits (`validateJournal`):
- `name` is required, at most 300. At most: `nameEn`, `office` 300; `issn`, `frequency` 120; `field` 200; `tci`,
  `language` 100; `scope` 2,000.
- `related`: at most 30 of `{ title: required, at most 500; link: required }`. A link starting with `https:` follows
  the URL rule and is stored as `{ title, url }`; any other link must be a page of this site (`sitePathProblem` in
  `public/rules.js`: `name.html` with an optional `#anchor` or `?query`, nothing else) and is stored as
  `{ title, href }`, which the page shows as a link within the site.
- `links`: at most 30 of `{ label: required, at most 200; url: required https }`.
- `url`, `currentUrl`, `archiveUrl`: https, optional. `checked`: a date, optional.
- A new journal cannot take an element id of journals.html: `journal-list` or `journal-<n>-title`.

Media limits (`validateMedia`):
- `type` is `audio` or `video`. `title` is required, at most 300. At most: `speaker`, `source`, `recorded` 300;
  `duration` 20; `description` 2,000. Empty `duration` and `recorded` are stored as `null`.
- `youtubeId`: a YouTube link (`youtube.com/watch?v=`, `youtu.be/`, `/shorts/`, `/embed/`, `/live/`, on youtube.com,
  www., m., music., or youtube-nocookie.com, https only) or the bare 11-character id; the id is stored. It is
  required unless the stored item plays a file of its own (`src`).

Activity limits (`validateActivity`):
- `title` (at most 300) and `date` (a real date) are required. `endDate`: a date, not before `date`. At most: `time`
  100, `location` 300, `description` 3,000. `link`: https. Empty `endDate`, `time` and `link` are stored as `null`.
- `status`: `auto` (stored as `null`; the site works out upcoming or past from the dates), `upcoming` or `past`.

Dhamma article limits (`validateArticle`):
- `title` (at most 300), `topic`, `date` and `excerpt` (at most 600) and `bodyText` are required.
- `topic` is one of `ARTICLE_TOPICS` in `public/rules.js`, which must equal `topics` in `content/site.js` (a test
  checks it).
- `tags`: at most 20 of at most 60. `sources`: at most 30 of at most 400. `author` at most 150, `teacher` at most 150
  (empty: `null`), `source` at most 300.
- `bodyText`: at most 20,000 characters, each block at most 4,000; stored as HTML (§9).

Teaching limits (`validateTeaching`): `pali` and `thai` (at most 1,000 each) and `source` (at most 300) are required;
`topic` at most 60.

Ids: 3–60 characters for journals and teachings, 3–80 for media, activities and articles.

`validateTeacher(input, { existing, isCreate, id })`, `validateAcademic(...)` and the five above return one of:
- `{ ok: true, value }`, where `value` is the full entry to store, merged onto `existing`;
- `{ ok: false, fields }`.

## 8. Content file codec (`src/codec.js`)

The canonical file is one block comment header, then one assignment:

```
/* … Thai header … */
window.TEACHERS = [
  {
    "id": "luangpu-mun",
    …
  }
];
```

- `serializeContentFile(header, globalName, items)` returns
  `header.trimEnd() + '\n' + 'window.' + globalName + ' = ' + JSON.stringify(items, null, 2) + ';\n'`.
- `parseContentFile(text, globalName)` returns `{ header, items }`. It throws `FormatError` unless all of these hold:
  - the text before `window.<globalName> = ` is exactly one block comment, with whitespace around it;
  - the marker appears once, at the start of a line;
  - after it comes JSON followed by `;`, with only whitespace after that;
  - `JSON.parse` succeeds, and the result is an array of objects.
- Every file write goes through `serializeContentFile`. `parse(serialize(x))` deep-equals `x`.
- `entryHash(entry)` returns the hex SHA-256 of `JSON.stringify(entry)` as stored, first 32 characters. It is async
  (`crypto.subtle`).
- `orderKeys(entry, kind)`: the canonical key order first, then unknown keys in their existing order.
  - Teachers: id, name, fullName, role, born, bornPlace, ordained, died, age, temple, featured, status, image, summary,
    bio, teaching, works, disciples, sources.
  - Academic: id, type, title, titleEn, authors, journal, volume, issue, issueMonths, pages, published, issn, keywords,
    summary, url, pdf, rights.
  - Journals: id, name, nameEn, office, issn, frequency, field, tci, language, scope, related, links, url, currentUrl,
    archiveUrl, checked.
  - Media: id, type, title, speaker, duration, recorded, source, description, youtubeId, src, poster, sample.
  - Activities: id, title, date, endDate, time, location, description, status, image, link, sample.
  - Articles: id, title, topic, tags, author, teacher, source, sources, date, excerpt, image, featured, sample, body.
  - Teachings: id, pali, thai, source, topic.
  Existing entries keep their key order. Only new entries are ordered.
- `KINDS` maps each kind to its file and global: teachers (`content/teachers.js`, `TEACHERS`), academic
  (`content/academic.js`, `ACADEMIC`), journals (`content/journals.js`, `JOURNALS`), media (`content/media.js`,
  `MEDIA`), activities (`content/activities.js`, `ACTIVITIES`), articles (`content/articles.js`, `ARTICLES`) and
  teachings (`content/teachings.js`, `TEACHINGS`).

One-time conversion (`tools/content-format.mjs convert`):
- Evaluate the current file in a `node:vm` context that has only `window = {}`.
- Take the array and write the canonical form, keeping the header comment.
- Append Thai lines to the header:
  - the file is edited through the content admin;
  - a hand edit must stay JSON: quoted keys, double-quoted strings, no trailing commas, no comments in the list.
- Move the in-array comment of teachers.js (the line about the disciples' pending entries) into the header.
- Verify that the converted data deep-equals the evaluated original, and that `node --check` passes.

`tools/content-format.mjs check` parses every file of `KINDS` with the codec and fails on a format error. It also
warns about entries an unchanged save would refuse or rewrite. It is also a test.

## 9. Text and HTML (`src/text.js`)

- `escapeHtml` and `textToParagraphs` are defined in `public/rules.js` and re-exported by `src/text.js`, so the UI
  checks a changed bio for secrets in the very HTML the Worker stores (§7).
- `escapeHtml(s)` escapes `& < > " '`.
- `textToParagraphs(text)`:
  - normalize line endings, then split on blank lines;
  - in each paragraph, trim and join the inner newlines with a space, then escape it and wrap it in `<p>…</p>`;
  - join the paragraphs with `\n`. An empty result is `""`.
- `paragraphsToText(html)` returns `{ text, hasMarkup }`:
  - `</p>` followed by `<p…>` becomes a blank line, and every other tag is removed;
  - the entities `&amp; &lt; &gt; &quot; &#39; &#x27; &nbsp;` and other numeric entities are decoded;
  - each line is trimmed, and the whole is trimmed;
  - `hasMarkup` is true when the html has any tag other than a plain `<p>` or `</p>`: another tag, a comment, or a
    `<p>` with an attribute (`class`, `style`…), since an edit stores plain paragraphs and drops all of these.
    Whitespace or a `/` after the tag name is no attribute.
- Saving `bioText` or `teachingText`: if the submitted text makes the same paragraphs as
  `paragraphsToText(existing).text`, both normalized (§7) and whitespace aside, keep the stored HTML unchanged, so
  `<em>`, links and indentation survive an edit to other fields. Otherwise store `textToParagraphs(text)`. The UI
  makes the same comparison (`sameParagraphs` in `public/form-diff.js`: whitespace runs and U+00A0 count as one
  space), also when it decides which fields the editor changed for the box after "load latest" (§13).
- Raw HTML is never accepted from a client. bio and teaching are inserted as HTML by `js/teacher.js`.

A Dhamma article's `body` (inserted as HTML by `js/article.js`) has a richer text form, `articleTextToHtml` and
`articleHtmlToText` in `src/text.js`. Blocks are separated by blank lines:
- `## ` and `### ` start an `<h2>` and an `<h3>`;
- lines starting with `- ` make a `<ul>`, lines starting with `1. ` (any number) an `<ol>`;
- lines starting with `> ` make a `<blockquote>`: `> บาลี: …` becomes `<p class="pali">`, `> — …` a `<cite>`, any other
  line a `<p>`;
- any other block is a `<p>`, its lines joined with a space;
- in any block, `**text**` becomes `<strong>`; everything is escaped first.
`articleHtmlToText` reads that subset back and sets `hasMarkup` for anything else. A body whose text says the same as
the stored HTML keeps the HTML, like a bio.

## 10. Writing to GitHub (`src/github.js`)

The factory is `createRepoClient({ token, owner, repo, branch, fetchImpl = fetch, userAgent = 'kammathan-content-admin' })`.

- `readFile(path)` returns `{ text, blobSha }`, or null on 404.
  - It calls `GET /repos/{o}/{r}/contents/{path}?ref={branch}`.
  - It decodes the base64 content (with newlines) and decodes UTF-8 fatally.
- `commitChanges({ message, apply, maxAttempts = 4 })` returns `{ commitSha, commitUrl, result }`. Each attempt runs:
  1. `GET /repos/{o}/{r}/git/ref/heads/{branch}`, giving headSha;
  2. `GET /repos/{o}/{r}/git/commits/{headSha}`, giving baseTreeSha;
  3. `plan = await apply({ readAt, existsAt })`;
     - `readAt(path)` calls `GET /contents/{path}?ref={headSha}`;
     - for text it returns `{ text, blobSha }`, with `{ bytes }` for binary on request, or null;
     - `existsAt(path)` says whether a file is there from its folder's listing (`GET /contents/{folder}?ref=`), without
       downloading it (used before deleting a photo: GitHub refuses to delete a missing path);
     - plan is `{ files: [{ path, text } | { path, base64 } | { path, delete: true }], result }`;
  4. for each base64 file, `POST /git/blobs` with `{ content, encoding: 'base64' }`;
  5. `POST /git/trees` with `{ base_tree, tree: [...] }`:
     - a text file is entered as `{ path, mode: '100644', type: 'blob', content }`;
     - a delete is entered as `{ path, mode: '100644', type: 'blob', sha: null }`;
  6. `POST /git/commits` with `{ message, tree, parents: [headSha] }`;
  7. `PATCH /git/refs/heads/{branch}` with `{ sha, force: false }`. A 422 that is not a fast-forward starts the next
     attempt, which reads everything fresh, after a random pause of 100–800 ms (so colliding saves do not collide
     again in step).
- Lost answers: GitHub can apply a ref update while its answer is lost (a dropped connection, or a 5xx after the
  update). After any unclear answer to step 7 (no answer twice, a 5xx, a non-fast-forward, a transient refusal) the
  next attempt first looks whether that commit is in the branch's history: the head itself, the head's parent, or,
  since other saves may land on top during the pause, an older ancestor, which it asks of
  `GET /repos/{o}/{r}/compare/{headSha}...{ourSha}` (Contents: read). BASE is the branch head and HEAD our commit,
  so status `behind` (GitHub's ComparisonStatus: the head ref is behind the base ref) with `ahead_by` 0, or
  `identical`, means it landed; `ahead` (the branch is still before it) and `diverged` mean it did not. When it
  landed, the call returns that commit, so nothing is applied twice, the answer names the commit and the audit entry
  is written. After the last attempt the branch is checked once more the same way. (A ref update to the commit
  already at the head succeeds on its own.) If the compare request fails, the commit counts as not landed: a next
  attempt applies the change again on the fresh head, where the app's apply functions find it already in the
  content they read, so it is still never written twice (only that rare answer is less precise: 200 with
  `commitUrl: null` or a 409, and no audit entry); after the last attempt the call fails with that attempt's error.
- `apply` may throw a ConflictError (`exists`, `gone` or `conflict`) or a ValidationError. These are never retried.
- Request details:
  - headers: `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`,
    `X-GitHub-Api-Version: 2022-11-28`, `User-Agent`;
  - `cache: 'no-store'` on every request;
  - one retry after 500 ms on a network error or 5xx.
- Errors are a `GitHubError` with `.status` and `.code`:
  - 401 → `github_auth`;
  - 403 → `github_auth`, unless rate-limit headers say it is a rate limit, which is `github_unavailable`;
  - 404 on the ref or commit → `github_auth` (token scope);
  - 5xx or network after the retry → `github_unavailable`;
  - 409, or a 422 that reports a failed or locked ref update or "spammed" (transient, per GitHub's docs) →
    `github_unavailable`; on the ref update itself it starts the next attempt instead;
  - a ref update refused by branch protection or a ruleset → `github_auth`;
  - exhausted attempts while the branch kept moving → `busy` (503, "save again"; not `conflict`, because the editor's
    own entry did not change).
- Base64 (GitHub's file contents, and the plan's photo) is checked with a negated character class and the length
  rule, never with a grouped pattern: `(?:[A-Za-z0-9+/]{4})*` overflows V8's regexp stack from about 3.36 MB of data
  and costs milliseconds of CPU on a photo.
- `commitUrl` is `https://github.com/{o}/{r}/commit/{sha}`. No author or committer fields are sent, so the commit
  shows the token owner.
- Commit messages are Thai, tagged, and carry no personal data, for example:
  - `[content-admin] แก้ไขประวัติครูบาอาจารย์: luangpu-mun`;
  - `[content-admin] เพิ่มบทความวิชาการ: jmcr-9-3-836`;
  - `[content-admin] เปลี่ยนรูปครูบาอาจารย์: luangpu-sao`.

`dev/fake-github.mjs` exports `createFakeGitHub({ owner, repo, branch, files })`:
- `files` maps a path to a string or Uint8Array;
- it returns `{ fetch, readText(path), readBytes(path), commits(), failNext(kind) }`;
- `fetch` implements exactly the endpoints above (the compare endpoint with branch names or commit shas, as
  `git log BASE..HEAD`: status, `ahead_by`, `behind_by`, the commits and the changed files without patches), with
  realistic status codes and bodies, and requires a non-empty bearer token;
- `failNext` supports `'non-fast-forward'`, `'protected-branch'`, `'422-ref'`, `'5xx'`, `'401'`, `'403'`, `'403-rate'`,
  `'403-secondary'`, `'409'`, `'429'`, `'404'`, `'network'`, and `'applied-then-network'` / `'applied-then-5xx'`
  (the request is carried out, then its answer is lost);
- it keeps real git-like objects: blob, tree and commit shas, computed with SHA-1 over a git-style header, or any
  stable hash.

## 11. Photos

- Client side:
  - the editor picks a JPEG, PNG or WebP;
  - the browser draws it onto a white canvas at most 800 px on the long side;
  - it exports JPEG at quality 0.85, then lowers the quality (0.75, 0.65, 0.55) until the file is at most 500 KB;
  - it sends the result as base64. (Re-encoding on the canvas also drops the camera's Exif and GPS data.)
- The rights tick ("ชมรมมีสิทธิ์ใช้รูปนี้") is required. An optional note on the photo's source (at most 300
  characters) goes to the audit log only. It is normalized like a single-line field (`cleanLine`, §7), as the UI
  reads and measures it.
- Server side (`src/image.js`):
  - it decodes the base64 strictly (length rule, `atob`, and a `btoa` round trip, with no regular expression) and caps
    the result at 512,000 bytes;
  - it accepts only JPEG (`FF D8 FF`), which is all the UI sends; PNG and WebP get "รองรับเฉพาะรูปภาพแบบ JPEG";
  - it walks the JPEG's marker segments to the frame header (SOF) and refuses a size over 1,600 px on either side
    (or a missing frame header); it never reads the image data;
  - anything else gets 400 `invalid` with `fields.image`.
  - Not done, on purpose: refusing Exif/ICC segments or bytes after the image. Safari's canvas encoder may write
    such segments itself, the canvas never carries the camera's metadata over, and only allowlisted editors can call
    the API directly.
- The path is `assets/images/teachers/<id>-<yyyymmddhhmmss>-<6 hex>.jpg`: a new name on every upload so caches never
  serve an old photo, and the random part keeps two uploads within the same second apart. The commit adds the new
  file, deletes the previous photo file of that entry (if it is under `assets/images/teachers/`, no other entry uses
  it, and the folder listing shows it), and sets `image` in the same commit. The old photo is never downloaded, so a
  hand-added file of several MB is replaced or deleted like any other.
- Deleting a teacher or the photo deletes the file in the same commit, so no orphan photo stays online.

## 12. Audit log and rate limit

`src/audit.js` holds `class AuditCore`, which is pure and tested in Node. Its constructor is
`(storage, now = () => Date.now())`, where storage is a subset of Durable Object storage: `get`, `put`, `delete`,
`list({ prefix, limit, start, end, reverse })`.

Its methods:
- `append({ email, kind, id, action, commitSha, note })` stores `{ at: ISO, … }`.
  - The key is `'e:' + String(9e15 - atMs).padStart(16, '0') + ':' + 8 random hex chars`, so the newest sorts first.
  - Each append also prunes entries older than 365 days, at most 100 deletes per call.
- `recent(limit)` returns the newest entries, never one older than 365 days, and prunes a batch first.
- `pruneAll()` deletes everything older than 365 days in batches; `hasEntries()` says whether anything is left.
  `src/audit-do.js` arms a daily Durable Object alarm when it stores an entry; the alarm runs `pruneAll()` and re-arms
  while entries remain, so an idle log is emptied on time too.
- `countSince(email, sinceMs)` counts that email's entries since `sinceMs`. It scans the newest entries and stops at
  `sinceMs`.

The other files:
- `src/audit-do.js`: `export class AuditLog extends DurableObject`, delegating the three methods to AuditCore over RPC.
- `dev/fake-audit.mjs`: `createFakeAudit()` returns a stub with the same three async methods, backed by AuditCore and
  a Map storage.

In use:
- The app gets the stub with `env.AUDIT.get(env.AUDIT.idFromName('main'))`.
- `action` is one of `create`, `update`, `delete`, `photo`, `photo-delete`.
- An audit failure after a successful commit is logged. It does not turn the save into an error.

## 13. Editor UI (`public/`)

General:
- Thai, mobile first (editors use phones), and usable from 320 px wide.
- No inline scripts or styles (CSP).
- Vanilla JS with no build step. Modern evergreen browsers only.

Screens:
- **Header:** "ระบบผู้ดูแลเนื้อหา", the club name, the signed-in email, "ดูเว็บไซต์" (SITE_URL), and "ออกจากระบบ"
  (`/cdn-cgi/access/logout`).
- **Tabs:** ครูบาอาจารย์ / บทความวิชาการ / วารสารวิชาการ / สื่อธรรมะ / กิจกรรม / บทความธรรมะ / พุทธพจน์ / ประวัติการแก้ไข
  (two rows of four equal columns, one row of all eight from 1100 px).
- **List:** a card per entry, with its name or title, a status badge (มีประวัติแล้ว / รอประวัติ), a photo
  thumbnail, and "แก้ไข". A primary "+ เพิ่มครูบาอาจารย์" / "+ เพิ่มบทความ" button.
  - The other kinds share one card (`entryCard`): the name or title, a short line of details, a "ตัวอย่าง" badge for
    an entry with `sample: true`, and "แก้ไข". Each kind's form is declared in `public/app.js` (`KINDS` and its
    field specs); field types include a YouTube link (`youtube`) and a site-or-https link (`sitelink`).
- **Form:** labelled fields with hints, from the labels in §13.1.
  - Repeatable rows have add and remove buttons: works, disciples, sources, authors, keywords.
  - A bio paragraph hint: "เว้นบรรทัดว่างระหว่างย่อหน้า".
  - When `bioHasMarkup` or `teachingHasMarkup` is set (the stored HTML has a tag other than a plain `<p>`: italics, a
    link, a line break, a `<p>` with a class or style…), a note says: "ข้อความเดิมมีการจัดรูปแบบ เช่น ตัวเอียงหรือลิงก์ ถ้าแก้ช่องนี้
    การจัดรูปแบบเหล่านั้นจะหายไป". An edit of that field stores plain paragraphs (§9).
  - Save, cancel, and a delete with a confirm dialog that names the entry.
  - A guard for unsaved changes (beforeunload, and when leaving the form).
- **Photo:** the current photo, a file picker, the rights tick, the optional source note, "อัปโหลดรูป", and "ลบรูป".
  The photo actions are available only for a saved entry.
- **After a save:** a toast "บันทึกแล้ว เว็บไซต์จะอัปเดตภายในราว 2–10 นาที", with a link to the public page
  (`teacher.html?id=<id>` for a compiled teacher, `teachers.html` for a pending one, `academic.html#<id>` for an
  article, `journals.html#<id>` for a journal, `article.html?id=<id>` for a Dhamma article, the list page for media
  and activities, and the home page for a teaching).
- **Toasts:** one at a time (a new one replaces the old), at the bottom of the screen, just above the sticky save bar
  when a form is open (never over it), compact, for 7 seconds (longer while pointed at or focused), with a close
  button. A toast goes away as soon as the editor focuses a field, so it never sits over what is being typed.
- **Publish note** on every form: "เมื่อกดบันทึก ข้อมูลจะเผยแพร่เลยโดยไม่มีขั้นตรวจ หน้าเว็บจะเปลี่ยนภายในราว 2–10 นาที".
- **Errors:** the server's Thai message is shown in full; `fields` are mapped to inline errors.
  - A 409 offers "โหลดข้อมูลล่าสุด". The redrawn form holds the latest data, and a box "ช่องที่คุณแก้ไว้ (ยังไม่ได้บันทึก)"
    lists only the fields this editor changed (never the other editor's values) where they differ from the latest
    data. A bio or teaching is compared as the Worker decides whether it keeps the stored HTML (`sameParagraphs`,
    §9), so a difference only in spacing is no change; the box shows the text as typed. A field the editor emptied
    says "คุณลบข้อความในช่องนี้ไว้"; a field the other editor changed too is marked.
    A photo waiting for upload stays, and on its own opens no box (`public/form-diff.js`). The box itself starts with
    "โหลดข้อมูลล่าสุดแล้ว", and no toast is shown with it (a toast would cover its lower part on a phone; screen readers
    get the sentence from the status region). Without a box, the toast "โหลดข้อมูลล่าสุดแล้ว" says it.
  - A 409 `exists` on a new entry: "โหลดข้อมูลล่าสุด" opens the existing entry with that id (it may be the editor's own,
    saved a moment ago) with the box of typed differences.
  - A 401, or a redirect to the Access login, means the session expired: the banner "กรุณาเข้าสู่ระบบใหม่" with a
    reload button. Any later successful answer hides the banner.
  - No answer at all (offline, a dropped connection, a timeout) is not a session problem. A read shows "เชื่อมต่อไม่ได้
    …" with "ลองอีกครั้ง". A save is sent once more after 1.5 s (safe, see §6); if that is lost too the form says
    "ยังไม่ทราบว่าบันทึกสำเร็จหรือไม่" and that saving again is safe. A lost photo upload, photo delete or entry delete
    is checked against a fresh list before anything is said. "No change" after such a retry counts as saved. A write
    answered with success (2xx) whose body cannot be read as a JSON object counts as no answer too (its result is
    unknown), never as `internal`.
  - The csrf alert's reload button and the "ออกจากระบบ" links ask first when the form has unsaved text (iOS Safari
    does not fire `beforeunload`).
- **History tab:** time (Thai date and time), email, what, and a commit link.
- **Accessibility:**
  - real labels, and `aria-live` for toasts;
  - focus moves to the first invalid field, and to the heading on screen changes;
  - touch targets at least 44 px, visible focus, and WCAG AA contrast; field, radio-card and remove-button borders
    use `--field-line` (#8F826B, 3:1 or more against white, the panel and row cards; WCAG 1.4.11).
- **Look:** the site's palette and type scale. Read `css/style.css` for tokens, but do not import it.
- **Requests:** every write sends `X-Content-Admin: 1` and `Content-Type: application/json`, with
  `credentials: 'same-origin'`.

### 13.1 Labels

Teachers:

| Field | Label | Hint or options |
|---|---|---|
| id | รหัสหน้า (ภาษาอังกฤษ) | ใช้ในลิงก์ เช่น luangpu-thet ใช้ a–z ตัวเลข และขีดกลาง ตั้งแล้วเปลี่ยนไม่ได้ |
| name | ชื่อที่ใช้แสดง | |
| fullName | ชื่อเต็มหรือสมณศักดิ์ | |
| role | บทบาท (แสดงเหนือชื่อ) | |
| born | เกิด | |
| bornPlace | ภูมิลำเนา | |
| ordained | อุปสมบท | |
| died | มรณภาพ | |
| age | อายุและพรรษา | |
| temple | วัด | |
| summary | สรุปสั้น ๆ | |
| status | สถานะ | "มีประวัติแล้ว: แสดงหน้าประวัติเต็ม" / "รอประวัติ: แสดงเฉพาะชื่อและวัด" |
| bioText | ชีวประวัติโดยย่อ | |
| teachingText | แนวทางคำสอน | |
| works | คำสอนที่บันทึกไว้เป็นลายลักษณ์อักษร | |
| disciples | ศิษย์สำคัญ | |
| sources | แหล่งอ้างอิง | ชื่อแหล่งอ้างอิง และลิงก์ (https) ถ้ามี (sub-labels: ชื่อแหล่งอ้างอิง (จำเป็น), ลิงก์ (https) ถ้ามี) |

Articles:

| Field | Label | Hint |
|---|---|---|
| id | รหัสบทความ (ภาษาอังกฤษ) | เช่น jmcr-9-3-836 |
| type | ประเภท | |
| title | ชื่อบทความ (ภาษาไทย) | |
| titleEn | ชื่อบทความ (ภาษาอังกฤษ) | |
| authors | ผู้แต่ง | ชื่อ + สังกัด |
| journal | ชื่อวารสาร | |
| volume | ปีที่ | |
| issue | ฉบับที่ | |
| issueMonths | ช่วงเดือนของฉบับ | |
| pages | เลขหน้า | |
| published | วันที่เผยแพร่ (จำเป็น) | |
| issn | ISSN | |
| keywords | คำสำคัญ | |
| summary | สาระสำคัญโดยสรุป | สรุปด้วยถ้อยคำของชมรมเอง อย่าคัดลอกบทคัดย่อของวารสาร |
| url | ลิงก์หน้าบทความ | |
| pdf | ลิงก์หน้าเปิดอ่าน PDF บนเว็บไซต์ของวารสาร | |
| rights | ข้อความลิขสิทธิ์ | |

## 14. Local development and tests

- `dev/dev-access.mjs` exports `createDevAccess({ teamDomain = 'dev.cloudflareaccess.com', audience = 'dev-aud' })`.
  It returns `{ jwksFetch, sign(claims) }`:
  - the keys are runtime-generated RSASSA-PKCS1-v1_5 2048-bit keys;
  - `jwksFetch` is a fetch implementation that serves `https://<teamDomain>/cdn-cgi/access/certs`.
- `src/auth.js` exports `createAccessVerifier({ teamDomain, audience, fetchImpl = fetch, now, jwksTtlMs = 600000 })`.
  It returns `{ verify(token) }`, which resolves to `{ email, sub }` or throws an AuthError.
  - It accepts only `alg: RS256` with a known `kid`, and refetches once on an unknown kid. It never fetches a URL
    taken from the token.
  - It checks the claims:
    - `aud` contains `audience`;
    - `iss === 'https://' + teamDomain`;
    - `exp > now - 30 s`, and `iat` or `nbf` is not more than 60 s in the future;
    - `email` is a non-empty string;
    - `type === 'app'`, when present.
  - It caches the JWKS at module scope.
  - `parseEditorEmails(str)` returns a Set of lowercase emails.
- `createApp({ env, fetchImpl, now, verifier, repo, audit })` lets tests and the dev server inject every dependency.
  Production builds them from `env`.
- `dev/serve.mjs`: `node content-admin/dev/serve.mjs` serves http://localhost:8797 with:
  - the real app;
  - dev Access, signing a token for `DEV_EMAIL` (default `editor@example.com`) on every request;
  - `EDITOR_EMAILS = editor@example.com`;
  - a fake GitHub seeded from the working tree's `content/teachers.js` and `content/academic.js`, with writes kept in
    memory only;
  - a fake audit;
  - assets served from `public/`.
  - `DEV_EMAIL=other@example.com` simulates a non-editor. The site URL in dev is `http://localhost:8765`.
- Tests use `node:test` and run on Node 22 and 20: `node content-admin/tools/run-tests.mjs`.
  - `test/api.test.mjs` drives `createApp` end to end with the fakes. It covers every route and every error code,
    CSRF, the size limits, the rate limit, and conflicts. It also checks commit contents: no email in any commit
    message, one commit per action, and the photo add, delete and replace; lost ref-update answers, also with
    several other commits on top (a save, a photo and a delete each report their own commit and audit entry);
    repeated saves; `ctx.waitUntil`; a hand-added photo of several MB; an entry with a secret-looking value stored by
    hand that stays saveable; the photo note's normalization; the markup flags of a `<p>` with attributes.
  - `test/content-files.test.mjs` checks that the real `content/*.js` files parse, are canonical, compile and have
    valid unique ids: only what every save keeps true, because the deploy workflow runs it and content that editors or
    hand edits may legitimately change (an empty list, a source without a link) must never block a deploy of the
    admin. The no-op round trips run on `test/fixtures/`, frozen copies of the content of 30 Nov 2026.
  - `tools/content-format.mjs check` (run by the workflow too) also runs every entry through the validator as an
    unchanged save and prints a `WARN` line for an entry the admin could not save as it is or would rewrite; warnings
    never change its exit code.
  - `test/rules.test.mjs` (the shared normalization; the link, secret and reserved-id rules, Azure SAS links and
    tokens and connection-string keys among them; the messages naming the part to remove; the bio HTML shared with
    `src/text.js` and its secret check), `test/form-diff.test.mjs` (the box after "load latest", where a bio's
    spacing is no change; which bio text and which single-line value count as unchanged, and which changed bio is
    refused as a secret, compared with the Worker's own decision on the same variants; the note on formatted text),
    `test/deploy-workflow.test.mjs` (the deploy job's approval, pins and input check, run on throwaway copies) and
    `test/config.test.mjs` (package.json is an ES module package; the compatibility date).
  - `public/app.js` itself has no test harness: it needs a DOM and starts on import. Its pure logic lives in
    `public/rules.js` and `public/form-diff.js`, which the tests import.
  - Secret-shaped test values are built from pieces at run time, so no file holds one.

## 15. Deploy

`wrangler.toml` settings:
- `name = "kammathan-content-admin"`, `main = "src/index.js"`;
- a compatibility date the pinned wrangler (4.158.0) supports;
- `workers_dev = false`, `preview_urls = false`;
- `routes = [{ pattern = "admin.kammathanclub.com", custom_domain = true }]`;
- `[assets] directory = "./public", binding = "ASSETS", run_worker_first = true`;
- the vars from §4, the DO binding, and migration `v1` with `new_sqlite_classes = ["AuditLog"]`;
- `[observability] enabled = true`.

`.github/workflows/deploy-content-admin.yml`:
- It runs on a push to main that touches `content-admin/**` or the workflow itself, plus `workflow_dispatch`.
- A test job runs on Node 22 (`run-tests.mjs` and `content-format.mjs check`); it never references a secret.
- The deploy job needs the test job and runs in the GitHub Environment `content-admin`, whose protection rules are a
  required reviewer (the owner) and deployments from `main` only. It waits for approval before it starts, and only
  then can it read the environment secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. (A workflow that
  names a missing environment creates it without rules, so the setup guide creates it first.)
  - When those secrets are missing, its first step prints a Thai notice and every later step is skipped, without
    failing.
  - The input check (an inline node script, run from the repository root) refuses: `content-admin/wrangler.toml` or
    `package.json` whose SHA-256 differs from the pins written in the workflow; any top-level entry of
    `content-admin/` other than README.md, SETUP-TH.md, dev, docs, package.json, public, src, test, tools and
    wrangler.toml; anywhere inside it a symbolic link, a dotfile or dot-folder, `node_modules`, a nested
    `package.json`, `tsconfig.json`, `jsconfig.json`, another `wrangler.*`, or a `_headers` or `_redirects` file
    (Workers Static Assets reads those from the assets folder, so a push could change the editor UI's headers or send
    its pages elsewhere); and at the repository root any wrangler config, `package.json`, lockfile, npm/yarn/pnpm/bun
    config, `node_modules`, `.wrangler`, `tsconfig.json`, `jsconfig.json`, `.env*` or `.dev.vars*`.
  - `cloudflare/wrangler-action@v4` with `wranglerVersion: "4.158.0"`, `workingDirectory: content-admin` and
    `command: deploy --config wrangler.toml` (an explicit config: no `.wrangler/deploy` redirect and no config file
    in a parent folder is read).
  - Why: the Worker's `REPO_TOKEN` (Contents write) can push `content-admin/`, and a push starts this workflow. It
    cannot change the workflow (Workflows permission) or approve a deployment (Deployments: write). Without these
    controls such a push could rename the Worker (and inherit another Worker's secrets, as `wrangler deploy` keeps
    secrets), add routes, or run its own commands next to the Cloudflare token (a `[build]` command, a quoted
    `["build"]` table, an npm `bin`, a `.wrangler/deploy` redirect, a root `wrangler.json`, a symlinked asset).
  - After a reviewed change to `wrangler.toml` or `package.json` (for example the `ACCESS_*` values of setup step 4),
    update the pins in the same push: `shasum -a 256 content-admin/wrangler.toml content-admin/package.json`.
    `test/deploy-workflow.test.mjs` fails until they match.
  - The token: Account API token with Workers Admin (creating the Worker needs product-level Admin) and Workers Routes
    Edit on kammathanclub.com. After the first deploy, narrow it to Specified Workers → `kammathan-content-admin` →
    Editor, plus Workers Routes Edit on the zone (Cloudflare docs, Workers roles). Cloudflare also notes that Custom
    Domains do not yet support per-Worker roles: if the next deploy fails on permissions, go back to Admin; the
    approval and the input check still hold.
  - Not done: pinning `actions/checkout`, `actions/setup-node` and `cloudflare/wrangler-action` to full commit SHAs
    (the review's ACC-2). The SHAs could not be looked up and verified from this environment; a wrong SHA would break
    every deploy. Do it when the workflow is next edited with network access, with a `# vX.Y.Z` comment on each.
- The existing Pages workflow is untouched. It still deploys the site on every push to main, and it never publishes
  `content-admin/`.
- Verify against the current docs before writing:
  - the action's current major version and its inputs;
  - the custom-domain route syntax, and the API-token permissions it needs;
  - `run_worker_first`;
  - the SQLite DO migration on the Free plan.

## 16. Later, not now

These wait for later:
- PDF hosting for articles (user decision 5 is still open; today only links);
- editing the pages whose text lives in their HTML (about.html, kammathan.html, contact.html) and `content/site.js`;
- photos for activities, articles and media posters (their `image`/`poster` stay as stored);
- reordering entries;
- a preview before publishing.
