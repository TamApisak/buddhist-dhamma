# Content admin: design contract

This is the build contract for the content admin of kammathanclub.com. It is also the maintainer reference.
The user-facing setup guide (Thai) is `content-admin/SETUP-TH.md`.

Status: in use at admin.kammathanclub.com since 2 Dec 2026 (teachers and academic articles), with five more kinds
since 5 Dec 2026. Written on 30 Nov 2026, before anything was built, and revised the same day after a security
and usability review (deploy approval and pinned deploy input, secret refusal, lost-answer handling, idempotent saves),
and after its final check (lost answers under several commits, secret messages that name the part and skip kept
values, the bare `sig` parameter, the write body limit, `_headers`/`_redirects`, the "load latest" toast, unreadable
success answers). Revised again on 1 Dec 2026: Azure Storage SAS links, one text normalization for the UI and the
Worker, and the note on formatted bio text; then Service Bus SAS tokens whose `sig` comes first, Azure
connection-string keys, links with extra slashes, one bio secret check (with its HTML) for the UI and the Worker,
spacing in the box after "load latest", the photo note's normalization, and a `<p>` with attributes as formatting.
Revised on 5 Dec 2026: five more content kinds (journals, media, activities, Dhamma articles, teachings; §1, §6–§9).
Revised on 6 Dec 2026 after a review of those kinds: an article body checked by one shared function and measured and
compared as it is read back (`articleBodyCheck`, `articleCanonicalText`; §7, §9, §13), a mark alone on its line,
numbered lists past 999, stored HTML whose text would build other HTML, the extra radio option only where the Worker
keeps the value (§7, §13), stored choices read as the form sends them, and numbers too large to save back (§8).
Revised on 7 Dec 2026: the club's own journal (`content/club-journal.js`) as an eighth kind, each issue saved with its
two cover files in one commit (§1, §5–§8, §10, §11.1, §12–§16). Revised again on 7 Dec 2026: the home page banner
(`content/home-banner.js`) as a ninth kind, one entry saved with its two image files in one commit, never deleted
(§1, §3, §5–§8, §10, §11.2, §12–§15).

## 1. Goal

Club editors keep the site's content lists up to date without a developer:
- the banner at the top of the home page, in `content/home-banner.js` (`window.HOME_BANNER`, one entry), with its two
  image files under `assets/images/home/` (§11.2);
- teacher biographies, in `content/teachers.js` (`window.TEACHERS`), with photos under `assets/images/teachers/`;
- academic articles, in `content/academic.js` (`window.ACADEMIC`);
- the club's own quarterly journal, in `content/club-journal.js` (`window.CLUB_JOURNAL`, page journals.html), with two
  cover files per issue under `assets/images/journals/` (§11.1);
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
  existing GitHub Pages workflow redeploys the static site in about 2 minutes; a browser or CDN cache may serve the
  old files for up to 10 minutes, so the site shows a save within about 2–10 minutes. There is no review step.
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

- The public site stays static. The admin writes the same data shapes that the renderers (`js/teachers.js`,
  `js/teacher.js`, `js/academic.js`, `js/main.js` and the other pages' scripts) already read, and `js/main.js` shows
  every value the admin accepts sensibly: an activity card shows a date range only when `endDate` differs from `date`;
  an activity or media card has a description paragraph only when there is a description; an activity's button reads
  "ดูรายละเอียดบน Facebook" only for a Facebook link (`facebook.com`, `fb.me`, `fb.watch` or any `*.facebook.com`
  host), and "ดูรายละเอียด" for any other link. The subtitle of the home page's teachings section names no particular
  scripture, so it fits a teaching from any source.
- The repository is public, so commit messages carry no personal data. The audit log holds the editor's email.

## 3. Layout and build ownership

Everything lives in `content-admin/`. The exceptions are the nine content files (seven converted by
`content-format.mjs convert`; `content/club-journal.js` was JSON from the start and took the admin lines into its
header on 7 Dec 2026, and `content/home-banner.js` was written with `serializeContentFile` the same day),
`.github/workflows/deploy-content-admin.yml`, the step "Check the content files the admin edits" in the site's
`.github/workflows/deploy-pages.yml` (§15), the display fixes in `js/main.js` and `index.html` (§2), and the home
page banner's display in `index.html`, `js/home.js` and `css/style.css` with its files in `assets/images/home/`
(§11.2).

| Path | Owner |
|---|---|
| `src/codec.js`, `src/text.js`, `src/validate.js`, `src/github.js` | core-data |
| `dev/fake-github.mjs` | core-data |
| `tools/content-format.mjs` and the conversion of the content files (§8 `KINDS`) | core-data |
| `test/codec.test.mjs`, `test/text.test.mjs`, `test/validate.test.mjs`, `test/github.test.mjs`, `test/content-files.test.mjs`, `test/kinds.test.mjs`, `test/club-journal.test.mjs`, `test/home-banner.test.mjs` | core-data |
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
  `content/board*.js`). Never edit the site's renderers or styles (the fixes listed in §2 and the banner's display,
  §11.2, are the only exceptions),
  `README.md`, `.gitignore` or `.claude/`.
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
4. Body limit: 1,000,000 bytes for `POST …/photo`, for `PUT /api/club-journal/:id`, which carries the issue's two
   covers, and for `PUT /api/home-banner/banner`, which carries the banner's two files (`PHOTO_BODY_LIMIT`), and
   600,000 bytes for other writes (`WRITE_BODY_LIMIT`), else 413 `too_large`. Read the body with a limit, and do not
   trust `Content-Length` alone.
   - A save is largest when every field is at its maximum in Thai (3 bytes a character in UTF-8), every list is full
     and every link is 2,000 characters of Thai: about 401 KB for a teacher (30 source links) and about 452 KB for a
     journal, the largest kind (30 related articles, 30 links, and `url`, `currentUrl` and `archiveUrl`).
     `test/kinds.test.mjs` builds the largest valid save of every kind, checks that each is under 80 percent of
     `WRITE_BODY_LIMIT`, and checks those two figures. An article body counts a run of spaces inside a line once but
     stores it as typed, so step 1 of its check (§7) caps it at four times the limit as typed: with 3-byte spaces
     (U+3000) and every other field full, that save is about 285 KB, which the test checks too. A character that JSON
     writes as a 6-byte escape (a control character such as a vertical tab, which the Worker reads as a space or
     drops) takes a save closer to the limit; past it, the answer is 413 as for any other. A 512,000-byte photo is
     682,668 characters of base64, about 684 KB with the rest of its body. A club journal save is largest with both
     covers at 307,200 bytes (819,200 characters of base64 together) and every field at its maximum, its table of
     contents included (30 rows): about 883 KB,
     which `test/club-journal.test.mjs` checks is under 90 percent of `PHOTO_BODY_LIMIT`. A banner save is largest with
     its files at their caps (460,800 and 184,320 bytes, 860,160 characters of base64 together) and 600 Thai
     characters of alt text: about 862 KB, which `test/home-banner.test.mjs` checks is under 90 percent of
     `PHOTO_BODY_LIMIT` too.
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
| `GET /api/<kind>` | | `{ items: [View] }` | `<kind>`: journals, media, activities, articles, teachings, club-journal, home-banner, site-text, page-text, journal-text |
| `PUT /api/<kind>/:id` | `{ baseHash, item: Input }` | `{ item: View, commitUrl, created }` | new media, activities, articles, teachings and club journal issues go first; a new journal goes last |
| `PUT /api/club-journal/:id` | `{ baseHash, item: ClubJournalInput, cover: { image906, image453 } }` | as above | `cover` is required on create and may be left out on update (§11.1) |
| `PUT /api/<text kind>/:id` | `{ baseHash, item: { text } }` | as above | site-text, page-text and journal-text: an existing spot only, and every `DELETE` gets 404 `not_found` (§11.3) |
| `PUT /api/home-banner/banner` | `{ baseHash, item: HomeBannerInput, banner: { image2000, image1000 } }` | as above | the banner's only write: any other id, and every `DELETE`, gets 404 `not_found`; `banner` is required on create and may be left out on update (§11.2) |
| `DELETE /api/<kind>/:id` | `{ baseHash }` | `{ commitUrl }` | a club journal issue's covers are deleted in the same commit; not for home-banner or the text kinds |
| `GET /api/history?limit=50` | | `{ items: [{ at, email, kind, id, action, commitUrl }] }` | newest first, limit at most 100 |

- `:id` must pass the id rule (§7), or the request gets 400 `invalid`.
- An entry that a fixed page of the site links to by its id cannot be deleted: its `DELETE` gets 409 `linked`, and
  nothing changes. `LINKED_ENTRIES` in `public/rules.js` lists these entries with where the link is (in Thai), and
  `linkedFrom(kind, id)` reads it: the Dhamma article `buddho-meditation` (the home page's button
  "อ่านคำแนะนำฉบับเต็ม") and the academic article `jmcr-9-3-836` (kammathan.html). The check comes right after the id
  check and the `baseHash` format check, before the file is read, so a well-formed `baseHash` of any value gets
  `linked`. `test/kinds.test.mjs` scans the root `*.html` pages for `article.html?id=`, `teacher.html?id=`,
  `academic.html#` and `journals.html#` links and checks them against `LINKED_ENTRIES` both ways: a page that gains
  such a link needs its entry added to `LINKED_ENTRIES`, which is a change to the admin's code and a redeploy of the
  admin. The test runs only when the admin is deployed, not with the site's own deploy, so a change to an `.html`
  page alone is caught at the next deploy of the admin, which then fails until the two agree.
- Concurrency is per entry. The server reads the file at the current head and finds the entry by id. Then:
  - create (`baseHash: null`) when the id already exists: 409 `exists`;
  - update or delete when the id is gone: 409 `gone`;
  - when the current entry's hash differs from `baseHash`: 409 `conflict`.
  Edits to other entries never conflict. The commit loop (§10) re-applies the change on a moved head.
- A repeated save is safe. Before answering `exists` or `conflict`, a PUT works out its result anyway (a repeated
  create as a create); when that result is exactly the stored entry, the answer is 200 with `commitUrl: null`
  (`created: false`) and nothing is committed. So the same save sent again after its answer was lost, by the UI's
  automatic retry or by the editor, never makes a duplicate or a false conflict. A different change still gets 409.
  A club journal save that sends covers, or a banner save that sends its files, is the stored entry only when both
  files at the head are exactly the ones sent (the same git blob ids, §10), so a new image with unchanged fields is
  still a change.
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
  - ArticleView: `body` is replaced by `bodyText` and `bodyHasMarkup` (§9);
  - ClubJournalView: plus `coverUrl`, the small cover on the site (`SITE_URL + '/assets/images/journals/<id>-453.jpg'`),
    or null for an id that fails the id rule;
  - HomeBannerView: plus `imageUrl`, the small file on the site with its version and `admin=1`
    (`SITE_URL + '/assets/images/home/banner-1000.jpg?v=<v>&admin=1'`, or `?admin=1` alone when the stored `v` is not
    8 lowercase hex characters), or null for an id that fails the id rule. `admin=1` keeps the admin's link apart from
    the home page's: in the minutes before the site redeploys, the admin may load a new version's link while the site
    still has the old file, and no browser or cache then holds the old image under the link the home page uses.
- JournalInput: `id`, `name`, `nameEn`, `office`, `issn`, `frequency`, `field`, `tci`, `language`, `scope`,
  `related[{title,link}]`, `links[{label,url}]`, `url`, `currentUrl`, `archiveUrl`, `checked`.
- MediaInput: `id`, `type`, `title`, `speaker`, `duration`, `recorded`, `source`, `description`, `youtubeId` (a YouTube
  link or the id), `sample` (§7). `src` and `poster` are not inputs. A new item gets `src: null`, `poster: null` and
  `sample: false`.
- ActivityInput: `id`, `title`, `date`, `endDate`, `time`, `location`, `description`, `status` (`auto`, `upcoming`,
  `past`), `link`, `sample`. `image` is not an input. A new item gets `image: null` and `sample: false`.
- ArticleInput: `id`, `title`, `topic`, `tags[]`, `author`, `teacher`, `source`, `sources[]`, `date`, `excerpt`,
  `bodyText`, `sample`. `image` and `featured` are not inputs. A new article gets `image: null`, `featured: false` and
  `sample: false`.
- TeachingInput: `id`, `pali`, `thai`, `source`, `topic`.
- ClubJournalInput: `volume` and `number`, read on create only: they make the id, `y<volume>-n<number>`, which the
  path's `:id` must be (`item.id`, as for every kind, is left out or equals `:id`); an update ignores both and keeps
  the stored values, which name the cover files.
  Then `year`, `months`, `scene`, `link` and `contents` (a list of `{ title, authors, page }`). The save's `cover`
  holds the two covers as base64 JPEGs, `image906` (906 × 1280) and `image453` (453 × 640), each at most 307,200
  bytes (§11.1).
- HomeBannerInput: `alt` only. The path's `:id` must be `banner` (`HOME_BANNER.id`); `item.id`, as for every kind, is
  left out or equals it. `width`, `height` and `v` are not inputs: a save with new files sets them from the large
  file (§11.2), and a save without keeps the stored values. The save's `banner` holds the two files as base64 JPEGs,
  `image2000` (2000 px wide, 500 to 1333 px high) and `image1000` (1000 px wide, half as high, rounded), at most
  460,800 and 184,320 bytes.
- A new entry is never a sample: `CREATE_FIXED` in `src/app.js` sets `sample: false` on create, whatever the input
  says.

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
| `linked` | 409 | หน้าอื่นของเว็บไซต์มีลิงก์มาที่รายการนี้ จึงลบจากระบบนี้ไม่ได้ ถ้าต้องการลบ กรุณาแจ้งผู้ดูแลระบบ |
| `github_auth` | 502 | ระบบบันทึกไม่ได้ เพราะสิทธิ์เข้าถึง GitHub ไม่ถูกต้องหรือหมดอายุ กรุณาแจ้งผู้ดูแลระบบ |
| `github_unavailable` | 502 | GitHub ไม่ตอบสนอง กรุณาลองใหม่อีกครั้ง |
| `busy` | 503 | มีการบันทึกพร้อมกันหลายรายการ ยังไม่ได้บันทึก กรุณากดบันทึกอีกครั้ง |
| `not_found` | 404 | ไม่พบสิ่งที่ขอ |
| `internal` | 500 | เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง |

`fields` for `invalid` maps each field name to its Thai message, such as `{ "name": "กรุณากรอกชื่อ" }`. A list item is
named `sources.2.url`. A journal's related link is named `related.2.link`, the form's field, whether it is stored as
`url` or `href`. A club journal save's covers are named `cover`: "กรุณาเลือกภาพปก" for a new issue without them,
"ข้อมูลภาพปกไม่ถูกต้อง กรุณาเลือกภาพปกใหม่" when `cover` is not an object, and "ภาพปกขนาด 906 × 1280 พิกเซล: " (or
453 × 640) followed by the image check's message (§11, with "รูปภาพต้องมีขนาดไม่เกิน 300 KB" as its size limit) or by
"ขนาดภาพไม่ตรง กรุณาเลือกภาพปกใหม่". A new or changed `link` to a file of the site that is not in the repository at the
commit's head gets `fields.link`: "ไม่พบไฟล์นี้ในเว็บไซต์ กรุณาตรวจที่อยู่ไฟล์ หรือแจ้งผู้ดูแลระบบให้นำไฟล์ขึ้นเว็บไซต์ก่อน".
A banner save's files are named `banner`: "กรุณาเลือกภาพแบนเนอร์" for a new banner without them, "ข้อมูลภาพแบนเนอร์ไม่ถูกต้อง
กรุณาเลือกภาพใหม่" when `banner` is not an object, and "ภาพแบนเนอร์ขนาดกว้าง 2,000 พิกเซล: " (or 1,000) followed by the
image check's message (§11, with "รูปภาพต้องมีขนาดไม่เกิน 450 KB" or 180 KB as its size limit and 2,000 pixels as its
side limit) or by "ขนาดหรือสัดส่วนของภาพไม่ตรง กรุณาเลือกภาพใหม่".

## 7. Data rules (`src/validate.js`)

Strings are normalized first, by `cleanLine` (single-line fields) and `cleanText` (bioText, teachingText, bodyText) in
`public/rules.js`. The UI reads text with the same two functions, so both sides measure, compare and check the same
text:
- `String(v)`, then `.normalize('NFC')`;
- in single-line fields, line breaks (CR, LF, NEL U+0085, U+2028, U+2029), tabs, VT and FF become spaces;
- in multi-paragraph fields, CRLF, CR, NEL and U+2028 become `\n`, U+2029 a blank line, and tabs, VT and FF spaces;
- remove the other C0 and C1 controls, DEL and U+FEFF;
- remove bidi controls U+202A–U+202E and U+2066–U+2069;
- replace unpaired surrogates with U+FFFD;
- trim; and in single-line fields, collapse whitespace runs to one space.

Other rules (the link, secret, reserved-id and article body rules live in `public/rules.js`, which the Worker imports
and the UI loads as `/rules.js`, so both refuse the same input with the same message):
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
  `public/rules.js` does both, and the UI runs it too, so the two never disagree. A changed article body is checked
  the same way, as typed and as the HTML `articleTextToHtml` builds (§9), by `articleSecretProblem`, on both sides.
  A new entry's id is checked too.
  - A value kept exactly as it is stored is not checked again: it is no new publication, and refusing it would block
    every save of the entry for a cause the editor did not add and may not see (a key inside an attribute of
    hand-written HTML, which the bio field shows as plain text). Kept means: the same text in a single-line or link
    field; a bio or teaching whose text says the same as the stored HTML (§9, the HTML is kept); an article body
    whose text makes the same HTML as the stored body's text (§9, the HTML is kept); a list item the stored list has
    in any place; a part of a row (a source, an author, a journal's related article or link) that a stored row has in
    the same field. The UI applies the same rule to the same normalized text, so the two never disagree about a value
    that differs from the stored one only in a U+2029, a NEL, a bidi control or another control character.
- Ids (`validateId`): `/^[a-z0-9]+(?:-[a-z0-9]+)*$/`, 3–60 characters for teachers and 3–80 for articles. An id
  cannot change after creation. A new article cannot take an element id of academic.html, where it becomes
  `<article id>`: `main`, `site-header`, `site-footer`, `site-nav`, `site-toast`, `academic-list` or `paper-<n>-title`
  ("รหัสนี้ตรงกับชื่อที่หน้าเว็บใช้อยู่แล้ว กรุณาตั้งรหัสอื่น").
- An optional field left empty is never added, so diffs stay minimal: a new entry leaves it out (no key, not
  `null`), and so does an update of an entry that lacks the key. An update of an entry that has the key keeps the
  key with an empty value: `null` for media `duration` and `recorded` (and the `youtubeId` of an item with its own
  `src`), activity `endDate`, `time` and `link`, Dhamma article `teacher`, and academic `volume` and `issue`; `[]`
  for lists; `""` for the other text, link and date fields.
- Keys of a stored entry that are not inputs (`image`, `featured`, `src`, `poster` and unknown keys) are preserved
  untouched.
- Choice fields (media `type`, activity `status`, Dhamma article `topic`; `choiceField`) take one of the form's
  choices, read with `cleanLine`. A stored text that is not one of them (a topic added to the site by hand, say) is
  kept when the input sends it back unchanged, read the same way, so the entry stays saveable; a stray space in it is
  tidied (a stored `"สมถะ "` is saved as `"สมถะ"`). Any other value outside the choices is refused, and so is a stored
  value that is not text. The UI shows such a stored text as an extra option of these three radios only
  (`keepStored`, §13); `test/rules.test.mjs` checks that the UI and the Worker name the same fields. The teacher's
  `status` is no choice field: only `compiled` or `pending` is accepted, whatever is stored.
- `sample` (media, activities, Dhamma articles; `sampleField`) marks demo content from when the site was built. The
  site shows such an entry with a "ตัวอย่าง" badge, and hides every one while `showSampleContent` in
  `content/site.js` is false. An absent, `null` or empty input keeps the stored value; `true`/`false` or
  `"true"`/`"false"` are stored as booleans; anything else gets "กรุณาเลือกว่ารายการนี้ยังเป็นเนื้อหาตัวอย่างหรือไม่". A
  new entry is never a sample (§6). The UI offers the choice only on an entry whose stored `sample` is true (§13).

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
  `public/rules.js`) and is stored as `{ title, href }`, which the page shows as a link within the site.
  - A site link is `name.html` with an optional `#anchor` or `?query`, nothing else (else `RULE_MESSAGES.sitePath`),
    and the page must be one of `SITE_PAGES`: index, about, kammathan, teachers, teacher, dhamma, article, academic,
    journals, media, activities and contact `.html` (`test/kinds.test.mjs` checks that each exists). Another
    well-formed page name gets `RULE_MESSAGES.sitePage`, "ไม่พบหน้านี้ในเว็บไซต์ชมรม กรุณาตรวจชื่อหน้า เช่น
    academic.html#jmcr-9-3-836".
  - A site link kept exactly as stored (an `href` the stored `related` list has) may name any page: it is already
    published, and the entry must stay saveable.
  - Every problem with a related link, a secret included, is reported under `related.N.link`, the field the form
    shows.
- `links`: at most 30 of `{ label: required, at most 200; url: required https }`.
- `url`, `currentUrl`, `archiveUrl`: https, optional. `checked`: a date, optional.
- A new journal cannot take an element id of journals.html: `main`, `site-header`, `site-footer`, `site-nav`,
  `site-toast`, `journal-list` or `journal-<n>-title`, nor one of the club journal's parts on the same page
  (js/journals.js): `latest`, `all-issues`, `academic-journals` or an id that starts with `cj-`. The page gives no id
  to a card whose id is one of these, so `journals.html#<id>` would not find it.

Media limits (`validateMedia`):
- `type` is `audio` or `video` (a choice field). `title` is required, at most 300. At most: `speaker`, `source`,
  `recorded` 300; `duration` 20; `description` 2,000. Emptied on an entry that has the key, `duration` and `recorded`
  are stored as `null`.
- `youtubeId`: a YouTube link (`youtube.com/watch?v=`, `youtu.be/`, `/shorts/`, `/embed/`, `/live/`, on youtube.com,
  www., m., music., or youtube-nocookie.com, https only) or the bare 11-character id; the id is stored. It is
  required unless the stored item plays a file of its own (`src`).
- `sample`: see above.

Activity limits (`validateActivity`):
- `title` (at most 300) and `date` (a real date) are required. `endDate`: a date, not before `date`. At most: `time`
  100, `location` 300, `description` 3,000. `link`: https. Emptied on an entry that has the key, `endDate`, `time` and
  `link` are stored as `null`.
- `status` (a choice field): `auto` (stored as `null`; the site works out upcoming or past from the dates),
  `upcoming` or `past`.
- `sample`: see above.

Dhamma article limits (`validateArticle`):
- `title` (at most 300), `topic`, `date` and `excerpt` (at most 600) and `bodyText` are required.
- `topic` (a choice field) is one of `ARTICLE_TOPICS` in `public/rules.js`. The topics are fixed in the admin's code
  and must equal `topics` in `content/site.js`: `test/kinds.test.mjs` runs site.js with `node:vm` and compares the
  two. Changing the topics means changing both files and redeploying the admin.
- `tags`: at most 20 of at most 60. `sources`: at most 30 of at most 400. `author` at most 150, `teacher` at most 150
  (emptied on an entry that has the key: `null`), `source` at most 300.
- `bodyText` (`articleBodyField`), stored as HTML (§9). `articleBodyCheck` in `public/rules.js`, which the UI calls
  too (§13), checks it in this order:
  1. before anything is converted, a text is refused ("ยาวเกินไป ใส่ได้ไม่เกิน 20,000 ตัวอักษร") when it is longer than
     twice the larger of 20,000 characters and the stored body read as text, counting each run of spaces (U+00A0 and
     U+3000 too, any but a line break) as one character, as the counter does inside a line, and every line break
     (each costs the later steps far more than a space); or when it is longer than four times that as typed, a cap on
     the work and on the stored HTML (spaces inside a line are stored as typed, §5) that only a text of mostly spaces
     reaches. The text read back can be much shorter than typed, so the real limit is step 4. The counter reads the
     text back, so for a text of tens of thousands of blank lines, spaces at a line's start or end or on a blank line,
     empty quote lines or long list numbers, which the text read back drops, it can show less than this step refuses;
  2. a text with the same `articleBodyKey` (§9) as the stored body read as text keeps the stored HTML unchanged and is
     not checked further, so a body written by hand beyond these limits stays saveable while it is unchanged. Both
     sides read the stored body with `articleStoredText` (`public/rules.js`): a body with markup but no text (an image,
     an embedded video, an `<hr>`, or markup written by hand that shows nothing, such as `<p><br></p>` or a comment:
     read back as no text with `hasMarkup`) is the empty text, so it stays as stored while the text is left empty,
     also when another field is changed. The editor sees the note (§13), and the reader does not judge what a tag
     shows. A body with no text and no such markup (`""`, `<p></p>`, `<p>&nbsp;</p>`), or none, is no body: the
     steps below apply;
  3. a text that builds no HTML (empty, or only empty quote lines such as `>` or `> —`) is refused as missing
     ("กรุณากรอกเนื้อหาบทความ");
  4. the text read back (`articleCanonicalText`, §9) must be at most 20,000 characters (`articleTextLength`), and its
     longest part at most 4,000 (`articleLongestPart`: a paragraph with its lines joined, a heading, a list item, or
     the text of a quote line without its marks; "มีย่อหน้าที่ยาวเกิน 4,000 ตัวอักษร
     กรุณาแบ่งเป็นย่อหน้าที่สั้นลง"). Both are measured as the text is read back, so a body measures the same as typed
     and when the entry is opened again: a body saved at the limit stays editable, and a text typed under 20,000
     characters can be refused when its marks, written out, take it over;
  5. it must be free of secrets as typed and as the HTML it becomes (`articleSecretProblem`);
  6. then `articleTextToHtml` builds the HTML to store.
- `sample`: see above.

Teaching limits (`validateTeaching`): `pali` and `thai` (at most 1,000 each) and `source` (at most 300) are required;
`topic` at most 60.

Club journal rules (`validateClubJournal`; the shared parts are in `public/rules.js`):
- `volume` (ปีที่) and `number` (ฉบับที่), on create only: whole numbers, 1–999 and 1–4 (`CLUB_JOURNAL_LIMITS`), Thai
  digits read as Arabic ones, with "กรุณาใส่ปีที่ของวารสาร เป็นตัวเลข 1–999" and "กรุณาใส่ฉบับที่ เป็นตัวเลข 1–4". They
  make the id, `clubJournalId(volume, number)` = `y<volume>-n<number>`; a path `:id` that differs gets `fields.id`
  "รหัสฉบับไม่ตรงกับปีที่และฉบับที่ กรุณาโหลดหน้าใหม่". An update does not read them: they name the cover files, so a wrong
  volume or number is fixed by deleting the issue and adding it again.
- `year`: a Buddhist-era year from 2500 to 2700 (`buddhistYearProblem`), "กรุณาใส่ปี พ.ศ. ที่พิมพ์บนปก เป็นตัวเลข 4 หลัก
  เช่น 2570"; a number from 1900 to 2200 is probably a Christian-era year and gets "ปีนี้น่าจะเป็นปี ค.ศ. …" instead.
- `months`: one of `CLUB_JOURNAL_MONTHS`, the four quarters as the covers print them ("มกราคม–มีนาคม" …), required
  ("กรุณาเลือกช่วงเดือนที่พิมพ์บนปก"); a stored value written another way stays while it is sent back unchanged, like the
  other choice fields.
- `scene`: required, at most 300 characters ("กรุณาบรรยายภาพบนปก").
- `link`: optional (a new issue stores `""` for none); an https link (`urlProblem`) or a file of this site under
  `assets/` (`assetPathProblem`: folders and a name of letters, digits, `.`, `_` and `-`, with an extension, at most
  300 characters; no part starts with a dot), free of secrets. A link kept exactly as stored is not checked again.
  That such a file is in the repository is checked by `src/app.js` at the commit's head (§6).
- `contents` (สารบัญ): optional, at most 30 rows in the issue's order, each `{ title, authors?, page? }`: `title`
  required ("กรุณากรอกชื่อเรื่อง"), at most 300 characters; `authors` at most 300 and `page` (text, such as "14") at most
  20, each stored only when given; a row left empty is dropped. An issue without contents stores no `contents` key.
  journals.html lists the contents of every issue that has them under the shelves (`#cj-contents`, one
  `#cj-toc-<id>` per issue).

Home page banner rules (`validateHomeBanner`):
- the id, on create only, must be `banner` (`HOME_BANNER.id` in `public/rules.js`), else `fields.id` "หน้าแรกมีภาพแบนเนอร์ได้
  ภาพเดียว รหัสต้องเป็น banner" (the route takes no other id anyway, §6);
- `alt`: required, at most 600 characters (`HOME_BANNER.altMax`), read as one line (`cleanLine`) and free of secrets,
  "กรุณาใส่คำอธิบายภาพ". It is the image's text alternative: the text printed on the banner and what it shows;
- `width`, `height` and `v` are kept as stored: only `src/app.js` sets them, from a new large file (§11.2).

Ids: 3–60 characters for journals and teachings, 3–80 for media, activities and articles, and at most 20 for the club
journal, whose id is made as above, and for the banner, whose id is `banner`.

`validateTeacher(input, { existing, isCreate, id })`, `validateAcademic(...)` and the seven above return one of:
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
  - `JSON.parse` succeeds, and the result is an array of objects;
  - no key is `__proto__` (a browser running the file would set the prototype), and every number is finite:
    `JSON.parse` reads a number too large for JavaScript (`1e999`) as `Infinity`, which no save could write back, so
    `content-format.mjs check` fails on it like on any other format error.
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
  - Club journal: id, volume, number, year, months, scene, link.
  - Home page banner: id, alt, width, height, v.
  - Text spots (all three kinds): id, page, label, format, text.
  Existing entries keep their key order. Only new entries are ordered.
- `KINDS` maps each kind to its file and global: teachers (`content/teachers.js`, `TEACHERS`), academic
  (`content/academic.js`, `ACADEMIC`), journals (`content/journals.js`, `JOURNALS`), media (`content/media.js`,
  `MEDIA`), activities (`content/activities.js`, `ACTIVITIES`), articles (`content/articles.js`, `ARTICLES`),
  teachings (`content/teachings.js`, `TEACHINGS`), club-journal (`content/club-journal.js`, `CLUB_JOURNAL`),
  home-banner (`content/home-banner.js`, `HOME_BANNER`), and the text spots (§11.3): site-text
  (`content/site-text.js`, `SITE_TEXT`), page-text (`content/page-text.js`, `PAGE_TEXT`) and journal-text
  (`content/journal-text.js`, `JOURNAL_TEXT`).

One-time conversion (`tools/content-format.mjs convert`):
- Evaluate the current file in a `node:vm` context that has only `window = {}`.
- Take the array and write the canonical form, keeping the header comment.
- Append Thai lines to the header (`ADMIN_LINES`):
  - the file is edited through the content admin;
  - a hand edit must stay JSON: quoted keys, double-quoted strings (a `"` inside text written `\"`, a line break
    `\n`), no trailing commas, no comments in the list;
  - check the file after a hand edit with `node content-admin/tools/content-format.mjs check`; if it reports `FAIL`,
    the site does not update until the file is fixed.
- Move the in-array comment of teachers.js (the line about the disciples' pending entries) into the header.
- Verify that the converted data deep-equals the evaluated original, and that `node --check` passes.

`tools/content-format.mjs check` parses every file of `KINDS` with the codec. It prints `FAIL` and exits 1 only when
a file cannot be read or the codec cannot parse it; the `FAIL` text then says to run
`node content-admin/tools/content-format.mjs convert` if the file is old JavaScript. Everything else is a `WARN` line
that never changes the exit code, because the site still works with such content (a banner `WARN` may leave the home
page without its banner, or with an old one, but the rest of the site is untouched):
- a file laid out differently from the canonical form: "the data is valid, but the layout differs from the canonical
  form at line N; the admin rewrites the file on its next save (or run: content-format.mjs convert)";
- a header without the content-admin lines;
- an invalid or repeated id (`idProblems`): the admin cannot save or delete that entry;
- an entry an unchanged save would refuse (with the fields to fix) or rewrite (`saveProblems`);
- for `content/home-banner.js`, a banner the home page would show wrongly (`bannerProblems`, §11.2): more than one
  entry, none with the id `banner` (an empty list included), image files missing or of the wrong size, or `width`,
  `height` or `v` that do not match the large file.

After the lines, Thai summaries say that no `WARN` stops a deploy: one for the banner's, `bannerProblems` and the
`idProblems` of `content/home-banner.js` (the home page may show no banner, an empty box while it loads, or an old
image until it is fixed; choosing a new image in the admin's "ภาพหน้าแรก" tab writes the files, the three fields and a
missing entry `banner` again, while an extra entry or an id other than `banner` needs a hand edit, which the line then
names, adding that the admin cannot save the banner while `banner` appears twice), and one for all the others (the
content still shows, but the admin may not save or delete those entries until the fields named are fixed), which
starts "WARN อื่น ๆ" when both are printed.

Both deploy workflows run it (§15); of its findings, only a `FAIL` stops a deploy. `test/content-files.test.mjs` runs
it too (§14).

## 9. Text and HTML (`src/text.js`)

- `escapeHtml`, `textToParagraphs` and `articleTextToHtml` are defined in `public/rules.js` and re-exported by
  `src/text.js`, so the UI checks a changed bio or article body for secrets in the very HTML the Worker stores (§7).
- `escapeHtml(s)` escapes `& < > " '`.
- `textToParagraphs(text)`:
  - normalize line endings, then split on blank lines;
  - in each paragraph, trim and join the inner newlines with a space, then escape it and wrap it in `<p>…</p>`;
  - join the paragraphs with `\n`. An empty result is `""`.
- `paragraphsToText(html)` returns `{ text, hasMarkup }`:
  - `</p>` followed by `<p…>` becomes a blank line, and every other tag is removed;
  - the entities `&amp; &lt; &gt; &quot; &nbsp;`, numeric entities (`&#39; &#x27;`…) and the punctuation names that
    HTML written by hand uses most are decoded, each to the character a browser shows for it, in one pass. The names
    (`NAMED_ENTITIES` in `src/text.js`): `&apos; &hellip; &mdash; &ndash; &lsquo; &rsquo; &ldquo; &rdquo;`,
    `&laquo; &raquo; &middot; &bull; &deg; &times; &copy; &reg; &trade;`. A number from 0x80 to 0x9F is its
    Windows-1252 character (`&#150;` an en dash), or the control character itself where there is none (`&#129;`);
    0, a surrogate and a number past U+10FFFF are U+FFFD;
  - each line is trimmed, and the whole is trimmed;
  - `hasMarkup` is true when the html has any tag other than a plain `<p>` or `</p>`: another tag, a comment, or a
    `<p>` with an attribute (`class`, `style`…), since an edit stores plain paragraphs and drops all of these.
    Whitespace or a `/` after the tag name is no attribute, and an end tag's attributes do nothing. A tag a browser
    reads otherwise than the reader is another tag too: one whose name runs on (`</p.>`, or `</p` with U+00A0 before
    the `>`, closes nothing; see the article body below), and an end tag a browser ends at another `>` than the
    reader, which reads any quoted string in a tag as one (`endTagReadAlike` in `src/text.js` follows HTML's
    tokenizer: a quote opens a value only after a name and `=`, so a browser ends `</p ">">` at the first `>` and
    shows `">`, and the value of `</p "=">` runs on over what follows). An end tag a browser ends at the same `>` is
    plain whatever its attributes: `</p "">`, `</p x="1"y="2">`, `</p x=1 y='>'>`, or `</p title="<b.">`, where no
    tag starts at the `<`, since each tag is checked where it starts. But a line break or a paragraph break in them
    is read from inside the attribute on to a later `>` where a quote is left open there: of the other kind
    (`</p x="<br y='">`, `</p x='</p><p y="'>`), or of the same kind when a later paragraph has a single one
    (`</p x="<br y=">`). The text read back then has part of the attribute and loses what follows up to that `>`,
    so an edit of it would change the page: the note it gets is needed. The same holds for `</strong>` in an
    article, but for the cases below. It is true as well for what a browser may show
    otherwise than as written, which an edit would escape: a reference left as written (another name such as
    `&hearts;` or `&AMP;`, one without `;` such as `&lt`, a number of more than 8 decimal or 7 hex digits), and a
    `<` before a letter, `!`, `?` or `/` (`<!x>`, `<?php ?>`, `</ x>`, an unclosed `<b`), which a browser reads as a
    tag or a comment. The admin escapes every `&` and `<` it stores, so its own HTML never sets it this way; a lone
    `&` before a letter in HTML written by hand (`AT&T`) gets a needless note, the safe side. It is true too for
    plain paragraphs whose text would build others, found by comparing the two as a browser lays them out
    (`paragraphsRenderKey` in `src/text.js`: each block's text, and whether it is in a `<p>`): text outside a `<p>`
    next to one, a blank line inside one (raw, as `&#10;&#10;` or as U+2029), a `<p>` that closes the one before on
    the same line, and a character the edit drops (a control or bidi character written as a reference). U+FEFF,
    raw or as a reference, is markup wherever it is: every edit drops it, yet a browser shows it, as it is no space
    HTML collapses (it keeps a space on either side, makes a line between blocks and stops a line break); the text
    read back keeps it inside a line. The text is
    compared normalized (NFC), as a save normalizes it (§7): a browser draws the letters of a Thai tone mark typed
    before the lower vowel, or of a Pali vowel stored decomposed, as it draws their NFC, so neither gets a note,
    which would wrongly say that formatting is lost. Some things can still change, without a note, once an edit has
    normalized such text: Chrome finds Thai line breaks with a dictionary of words in NFC, so a long paragraph typed
    tone mark first can break its lines at other places (usually better ones: the stored text can break inside a
    word) and gain or lose a line; an article's reading time (`Site.readMinutes` in `js/main.js`, which rounds its
    count of characters to 650 a minute) can change by a minute, at a rounding edge for a single character NFC
    composes (a Pali vowel stored decomposed is two characters, its NFC one); a few old compatibility characters
    that NFC replaces with another, such as U+2329, can look a little different; and NFC can move a mark past a mark
    of another script, which Chrome draws apart from it (a Latin overlay past a Thai tone mark, a mix no Thai or
    Pali text has), so the mark then sits on another letter. A run of more than 32 combining marks (a Thai or Pali
    letter has at most
    3) is markup, found before the comparison and so also as the admin would store it: Chrome puts at most 32 in
    order as it draws them, so a longer run out of order can show otherwise than its NFC, and NFC takes time that
    grows with the square of such a run. `hasMarkRun` (`src/text.js`) counts every combining mark in a row, each
    character as the marks it decomposes to (ī is i and U+0304, so ī and 32 marks is a run of 33), and as an edit
    would store it, without what `cleanText` drops (a control, U+FEFF, a bidi embedding, override or isolate), which
    joins the marks on either side; it is linear. That is at least as many as Chrome counts, whose runs, like NFC's,
    also end at a mark of combining class 0 (Thai U+0E31, U+0E34–U+0E37, U+0E47, U+0E4C–U+0E4E, U+034F): a longer
    run that such a mark splits gets a needless note, the safe side. A piece of the HTML's own text with such a run
    where the text read back has none (after an
    end tag whose attribute a line-break pattern reads from, above) is compared marked as it is, not normalized.
    HTML that is exactly its text rebuilt, as the admin writes it, skips the comparison. The comparison is linear in
    the length. (A save still normalizes the text the editor sends, and the
    stored bio read back to compare with it, so a save with thousands of combining marks out of order in one run,
    which no Thai or Pali text has, can run out of the Worker's CPU time.)
- Saving `bioText` or `teachingText`: if the submitted text makes the same paragraphs as
  `paragraphsToText(existing).text`, both normalized (§7) and whitespace aside, keep the stored HTML unchanged, so
  `<em>`, links and indentation survive an edit to other fields. Otherwise store `textToParagraphs(text)`. The UI
  makes the same comparison (`sameParagraphs` in `public/form-diff.js`: whitespace runs and U+00A0 count as one
  space), also when it decides which fields the editor changed for the box after "load latest" (§13).
- Raw HTML is never accepted from a client. bio and teaching are inserted as HTML by `js/teacher.js`.

A Dhamma article's `body` (inserted as HTML by `js/article.js`) has a richer text form. `articleTextToHtml` (with
`articleBlocks`) in `public/rules.js` builds the HTML, and `articleHtmlToText` in `src/text.js` reads it back. The form
is line-aware: a mark at the start of a line works on any line, with or without a blank line before it.
- Each line is trimmed. A blank line ends a paragraph, a list or a quote; a line of another kind ends it too.
- Plain lines next to each other form one `<p>`, joined with a space.
- `## ` starts an `<h2>` and `### ` an `<h3>`. A heading is exactly one line.
- `- ` (also `• ` or `* `) is an item of a `<ul>`; `1. ` or `1) ` (1–3 digits) an item of an `<ol>`. An ordered list
  keeps its first number as `<ol start="N">`, with the attribute only when N is not 1; later numbers are ignored, so a
  later item may have more digits (`1000. `), as the text read back from a list that counts past 999 has. With no
  list open, a line that starts `1000. ` is a paragraph.
- A line that is a mark and nothing else (`-`, `•`, `*`, `1.`, `2)`, `##`, `###`) is no mark: it is a `<p>` of its
  own. Joined to the lines around it, it would start their paragraph, and the text read back would be a list item or
  a heading.
- A line starting with `>` (usually `> `) is a line of a `<blockquote>`: `> บาลี: …` becomes `<p class="pali">`; a
  source line `> — …`, `> -- …`, `> - …` or `> – …` becomes `<cite>` (a hyphen or an en dash needs a space after
  it, or nothing after it); any other quote line becomes a `<p>`. An empty quote line (`>`), a pali line with nothing
  after `บาลี:` and a source line with nothing after its mark (`> —`, `> --`, a lone `> -` or `> –`) are dropped, and
  a quote with nothing left is left out.
- `**word**` is bold (`<strong>`) anywhere in a line; an unpaired `**` stays as typed. The bold pattern runs only up to
  the last `**` that can close a run, so it is linear in time.
- Everything is HTML-escaped first. The only tags are `p`, `h2`, `h3`, `ul`, `ol` (with `start`), `li`, `strong`,
  `blockquote`, `cite` and `p class="pali"`. Text such as `1.5 ล้าน`, `-ก` or `#แท็ก` is no mark.

`articleHtmlToText` reads that subset back as text, with blank lines between blocks: headings as `## ` and `### `, list
items as `- ` or numbered on from the `<ol start>` (N, N+1, …), quote lines as `> `, `> บาลี: ` and `> — `, and
`<strong>` as `**`, and decodes references as `paragraphsToText` does. It sets `hasMarkup` for anything the text form
cannot hold: another tag or attribute (a `<cite>` with a class, say), a `<br>` (read as a space), text outside these
blocks, a reference or a `<` that a browser may show otherwise (as for a bio, above), a tag a browser reads otherwise
than the reader would, and stored HTML whose text, typed back, would build other HTML. A browser ends a tag name only
at HTML's whitespace (space, tab, line feed, form feed, carriage return), `/` or `>`, so a tag whose name runs on
past its letters and digits (`</strong.>`, `</strong->`, `<h2` with U+00A0 before the `>`) closes or opens nothing,
and inside a tag only that whitespace counts as space (U+00A0 in `<ol start=…>` or `<p class=…>` is part of a name or
value). A `</strong>` a browser ends at another `>` than the reader is read otherwise too (as for a bio, above); one
it ends at the same `>` closes the bold whatever its attributes (`</strong "">` reads back as `**`), but for two
cases. Unlike a bio's, the article reader looks for a name that runs on anywhere in the HTML (its block patterns
take any `\s` as a space), so one inside such an attribute (`</strong title="<b.">`) is read as a tag: a needless
note, the safe side. And it ends a block at the block's own end tag, there too: `</p>` in the attribute of a
`</strong>` in a paragraph, or `</h2>` in a heading, splits the block in two with part of the attribute as text, and
`</li>` in a list item drops the rest of the item. An edit of that text would change the page, so the note it gets
is needed.
The site's pages are in standards mode, where a class matches only as written: `class="pali"` must be in lower case
(the attribute name may be in any case). The last case is found by comparing the two as rendered (`articleRenderKey`
in `src/text.js`: each block's kind, start and text, the text normalized as for a bio, with empty paragraphs left
out, and a raw reference or `<` marked; a run of more than 32 combining marks is markup before it, as for a bio,
and the same things can change without a note once an edit has normalized the text, the reading time among them).
HTML that is its text rebuilt but for its runs of spaces skips the comparison: the admin stores spaces inside a
line as typed (§5), and both the text read back and the comparison take a run (U+00A0 and U+3000 too) as one space.
So where U+00A0 or U+3000 shows otherwise than one space, an edit changes it with no note, also where the admin
typed it so (a U+3000 to lay out a chant): one U+3000 is full width, about four spaces, and two U+00A0 in a row, or
one next to a space, show wider than one space; a U+00A0 keeps the words on either side on one line, so an edit can
move a line break; one at the start of a line shows as an indent; and one alone in a paragraph (`<p>&nbsp;</p>`, as
HTML from an editor often has), or written raw between blocks, shows as a blank line. The other spaces `\s` matches
(U+2003 and its like) are read so too. A bio drops these too, but for a run inside a line, which it keeps. The
content files hold none of them. U+FEFF is markup wherever it is, as in a bio; in the text read back from a block it
is a space like the others, but text outside the blocks is read as a bio's, which keeps it inside a line (so marks
split by it there can still make a save slow, below).
It catches a `<p>` that starts like a mark (`<p>1. ก</p>`, or
`<p>&bull; ก</p>` once decoded), a quote `<p>` that starts like a source or pali line, bold that starts with a space,
an empty list item or heading, and a character the edit drops. What is left between list items or quote lines is
found in the same pass as they are, so the reader is linear in the length of HTML whose tags are closed, as the admin
writes it. HTML written by hand with many openers that have no plain end tag (HTML allows `<p>` and `<li>` without
one, and a block ends only at an end tag with nothing but whitespace before its `>`, so not at `</p x="1">` or
`</p/>`), or tags with no `>`, takes time that grows with the square of its length: 30,000 characters of
`<p>ก</p x="1">` take about 120 ms of CPU, on every list of articles too. As for a bio, a save normalizes the text,
so a body whose text read back holds thousands of combining marks out of order in one run (written so, or split
only by characters `cleanText` drops, such as a control, or U+FEFF between blocks) can run out of the Worker's CPU
time on a save, and makes the editor slow to type in. The Worker
and the UI compare two bodies as `articleBodyKey` (`public/rules.js`): the HTML that `articleTextToHtml` makes of the
text (after `cleanText`), with whitespace runs as one space. A submitted body with the same key as the stored body
read back as text keeps the stored HTML unchanged, like a bio (§7).

`articleCanonicalText` (`public/rules.js`) gives the text that `articleHtmlToText` reads back from the HTML of a text,
without building the HTML: blocks one blank line apart, whitespace runs as one space, and each mark written one way
(`- `, numbers counting on from the first, `> — `, `> บาลี: `). The limits of §7 are measured on it
(`articleTextLength` is its length). `test/kinds.test.mjs` runs 3,000 random texts (with a fixed seed) through both
and checks that they agree, that the HTML the admin builds is never flagged, and that the lengths and the body key
agree.

## 10. Writing to GitHub (`src/github.js`)

The factory is `createRepoClient({ token, owner, repo, branch, fetchImpl = fetch, userAgent = 'kammathan-content-admin' })`.

- `readFile(path)` returns `{ text, blobSha }`, or null on 404.
  - It calls `GET /repos/{o}/{r}/contents/{path}?ref={branch}`.
  - It decodes the base64 content (with newlines) and decodes UTF-8 fatally.
- `commitChanges({ message, apply, maxAttempts = 4 })` returns `{ commitSha, commitUrl, result }`. Each attempt runs:
  1. `GET /repos/{o}/{r}/git/ref/heads/{branch}`, giving headSha;
  2. `GET /repos/{o}/{r}/git/commits/{headSha}`, giving baseTreeSha;
  3. `plan = await apply({ readAt, existsAt, shaAt })`;
     - `readAt(path)` calls `GET /contents/{path}?ref={headSha}`;
     - for text it returns `{ text, blobSha }`, with `{ bytes }` for binary on request, or null;
     - `existsAt(path)` says whether a file is there from its folder's listing (`GET /contents/{folder}?ref=`), without
       downloading it (used before deleting a photo or a cover: GitHub refuses to delete a missing path, and for a
       club journal link to a file of the site);
     - `shaAt(path)` gives the file's git blob sha from the same listing, or null (used to see whether covers or
       banner files sent again are stored exactly so, §6);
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
  - `[content-admin] เปลี่ยนรูปครูบาอาจารย์: luangpu-sao`;
  - `[content-admin] แก้ไขภาพหน้าแรก: banner`.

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

### 11.1 Club journal covers

Each issue of the club's journal has two covers, at the names the site builds from its id (`js/journals.js`):
`assets/images/journals/<id>-906.jpg` (906 × 1280) and `<id>-453.jpg` (453 × 640). Unlike a teacher's photo they are
not a separate action: they travel in the issue's own save and are committed with it.
- Client side (`prepareCover` in `public/app.js`):
  - the editor picks a JPEG, PNG or WebP of the whole front cover, at most 40 MB;
  - the largest part of the picture with the cover's shape (906:1280) around its middle is kept. A part smaller than
    453 × 640 is refused ("ภาพนี้เล็กเกินไปสำหรับภาพปก …"). A part smaller than 906 × 1280 gets a note that the cover
    may not look sharp, and a crop of more than 3 percent of the picture a note naming the sides cut and asking the
    editor to check that the title and text of the cover are whole;
  - it is drawn on a white canvas at 906 × 1280, halving step by step first while it is more than twice that size,
    and the 453 × 640 cover is drawn from that canvas;
  - each is exported as JPEG at quality 0.9, then 0.85 and down to 0.55 until it is at most 307,200 bytes (300 KB);
    a cover still larger is refused;
  - the save sends both as base64 in `cover: { image906, image453 }` (§6). The form shows the two files' sizes before
    the save.
- Server side (`readCovers` in `src/app.js`):
  - each file goes through `parseImageUpload` (§11: strict base64, JPEG only, the frame header) with a cap of 307,200
    bytes, and must be exactly its size;
  - a new issue needs both; an update without `cover` keeps the stored covers;
  - the commit writes the content file and both covers (§10). A cover that replaces another keeps the file name, so
    a browser or the CDN may show the old cover for up to 10 minutes, as for any change (§1);
  - a save sent again with the same covers is unchanged only when both files at the head have the git blob ids of
    the files sent (`shaAt`, §6), so a lost answer never commits twice;
  - deleting an issue deletes both covers in the same commit, each one that the folder listing shows.
- After a save, the editor UI keeps the saved cover in the page (`state.localCovers`) and shows it in the list and the
  form until the page is reloaded, because the site has it only after it redeploys; the form's caption says the site
  changes within about 2–10 minutes. A save that changed nothing (the same files, answered "unchanged") keeps the
  files it sent too, which are what the repository holds, with that note only when a copy from an earlier save in
  this visit had it (the redeploy of that save may still be under way). For the banner, whose `v` shows that an
  earlier copy is the image stored now, that copy simply stays (§11.2). While a save is under way, "ไม่ใช้ภาพนี้",
  like picking an image, only shows the toast "กำลังบันทึก กรุณารอสักครู่" and is not kept for later: the save sends
  the image it started with.
- The audit log has one `create` or `update` entry per save, covers or not.

### 11.2 Home page banner

The home page opens with one banner (added on 7 Dec 2026). `content/home-banner.js` holds its one entry,
`{ id: "banner", alt, width, height, v }`, and its two files are `assets/images/home/banner-2000.jpg` (2000 px wide)
and `banner-1000.jpg` (1000 px wide), of the same shape. `width` and `height` are the large file's; `v` is the first
8 characters of its git blob id. Like the covers, the files travel in the entry's own save and are committed with it.
The entry is never deleted (§6), so the home page always has a banner unless the file is edited by hand.
- On the site (`index.html`, `js/home.js`, `css/style.css`):
  - `index.html` has an empty `<div class="home-banner" id="home-banner">` first in the hero section; while it is
    empty, `:empty` gives it a 2:1 box, so a 2:1 banner (the shape the editor's hint recommends) does not move the
    page when the image comes; a banner of another shape moves the content below it once. A `<noscript>` style hides
    the box and gives the hero the top padding it has without a banner.
  - `js/home.js` finds the entry whose id is `banner` (`HOME_BANNER.id`) before anything else (it does not need
    `js/main.js`). With `width` and `height` whole numbers from 1 to 10,000, it adds one `<img>` with `width` and
    `height`, `srcset` of the two files (`1000w`, `2000w`), `?v=<v>` on both links (when `v` is 8 lowercase hex
    characters), `fetchpriority="high"` and no lazy loading (it is the page's largest image), and the `alt` text (or
    the site's name when it is empty). Otherwise, or when the image fails to load, the box is hidden and the page
    shows as it did without a banner; until `js/home.js` runs, though, the empty box keeps its 2:1 space, so on a
    slow load the page moves up once. That is why `bannerProblems` warns when the entry is missing (§8), and why the
    entry is never deleted.
  - The box is as wide as the page's container (1200 px, with 1.25 rem on each side) and at most as wide as fits
    `100vh - 10rem` of height at the image's shape (`--banner-ratio`), but not narrower than 18 rem, so the whole
    image fits on the first screen under the header. It has rounded corners and a shadow; on a phone held upright (at most 679 px wide, portrait)
    it runs edge to edge under the header, while a phone held sideways keeps the corners and shadow.
  - `sizes` gives the same width as the CSS (with its height cap, at the image's shape), in px worked out from the
    page's root font size, which the text-size buttons change (a `rem` in `sizes` would count the browser's default
    font size instead). A change to the box's width or `@media` in `css/style.css` needs the same change in
    `bannerSizes` in `js/home.js` (`test/home-banner.test.mjs` pins both: the `sizes` it writes, and the CSS rules it
    copies, with the `--container` width and the `:empty` placeholder).
  - `?v=` keeps a browser or cache from showing an older image with a newer entry: a page that has the new `alt`,
    `width` and `height` never gets the old image kept under the same name. The host ignores the query, so the other
    way round can happen for a few minutes after a change: a page that still has the old entry (a tab left open, or
    the data file from a cache) gets the new image for a size it had not loaded yet. A new banner shows only when the
    site redeploys, 2–10 minutes after the save, like any change (other images of the site keep their names and may
    also wait out the 10-minute cache, §1).
- Client side (`prepareBanner` in `public/app.js`):
  - the editor picks a JPEG, PNG or WebP, at most 40 MB;
  - a picture 1.5 to 4 times as wide as high keeps its whole shape. A wider one loses some of its left and right
    sides, a higher one some of its top and bottom, around its middle, to the nearest allowed shape; a cut of more
    than half a percent gets a note naming the sides cut and asking the editor to check that the text on the banner
    is whole;
  - a picture more than 4 times as wide as high, at least 1,000 px wide but less than 250 px high, would be less than
    1,000 px wide after that cut: it is refused with "ภาพนี้กว้างเกิน 4 เท่าของความสูง …", which names the least height
    (250 px); any other picture (after the cut) less than 1,000 px wide is refused ("ภาพนี้เล็กเกินไปสำหรับแบนเนอร์ …"),
    and one less than 2,000 px wide gets a note that it may not look sharp on a large screen;
  - every prepared picture gets a last note asking the editor to check the alt text below it against the new image
    ("ตรวจคำอธิบายภาพด้านล่างให้ตรงกับภาพนี้ …"), because the alt text is the image for those who cannot see it;
  - it is drawn on a white canvas 2000 px wide and 500 to 1333 px high, halving step by step first while it is more
    than twice that size, and the 1000 px file (half as high, rounded) is drawn from that canvas;
  - each is exported as JPEG at quality 0.9, then 0.85 and down to 0.55, until the large one is at most 460,800 bytes
    (450 KB) and the small one at most 184,320 bytes (180 KB); a file still larger is refused;
  - the save sends both as base64 in `banner: { image2000, image1000 }` (§6). The form shows the two files' sizes
    before the save.
- Server side (`readBanner` in `src/app.js`):
  - each file goes through `parseImageUpload` (§11) with its byte cap and a side limit of 2,000 px; the large one must
    be 2000 px wide and 500 to 1333 px high (`HOME_BANNER.minHeight`, `maxHeight`), the small one 1000 px wide and
    exactly half as high, rounded (`bannerSmallHeight`);
  - the first save of the banner needs both; an update without `banner` keeps the stored files, `width`, `height`
    and `v`;
  - with new files, the entry gets the large file's `width` and `height` and the new `v`, and the commit writes the
    content file and both files (§10), keeping their names;
  - a save sent again with the same files is unchanged only when both files at the head have the git blob ids of
    the files sent (`shaAt`, §6), so a lost answer never commits twice.
- After a save, the editor UI keeps the saved banner in the page (`state.localCovers`, under `home-banner/banner`),
  with the `v` of the save's answer, and shows it until the page is reloaded, because the site has it only after it
  redeploys. When the entry, fetched again, has another `v` (a banner saved since, in another tab or by another
  editor), the copy in memory is dropped and the site's image shows (`localCoverOf`). A save that changed nothing
  keeps the files it sent, without the 2–10 minute note, unless a copy saved earlier in this visit has the same `v`:
  that copy stays, with its note (§11.1).
- The audit log has one `create` or `update` entry per save, with new files or not.
- `content-format.mjs check` checks the entry like the others (§8) and, with `bannerProblems`, that the file and the
  images agree: one entry (an empty list gets a `WARN` too), the id `banner`, the large file 2000 px wide and 500 to 1333 px high with the entry's
  `width` and `height`, `v` the first 8 characters of its git blob id, and the small file 1000 px wide and half as
  high. Each finding is a `WARN`, so it never stops a deploy, and it says what to fix. A large file that breaks the
  rules gets a line saying it must be replaced, and no value is taken from it (its size and id would be wrong values
  to copy): the entry's `width`, `height` and `v` are then checked against the rules alone (2000, 500 to 1333, 8
  characters 0-9 or a-f), and the small file against the entry's `height`. A new image
  saved through the admin sets them all; after replacing the files by hand, set `height` and `v` as the file's header
  says (`git hash-object assets/images/home/banner-2000.jpg`, first 8 characters).

### 11.3 Text spots of the pages

Added on 13 Dec 2026. Text on the site's own pages, which was written in the HTML, is edited in the admin, without
changing a page's layout, classes or icons. Three kinds, one file each, all with the entry
`{ id, page, label, format, text }` (`KEY_ORDER`):

- `page-text` (`content/page-text.js`, `PAGE_TEXT`): index, about, kammathan and contact (80 spots on 13 Dec 2026).
- `journal-text` (`content/journal-text.js`, `JOURNAL_TEXT`): journals.html's intro and its "เกี่ยวกับวารสาร"
  section, the four folded policy documents included (21 spots).
- `site-text` (`content/site-text.js`, `SITE_TEXT`): `site-description`, `site-footer-note`, `site-facebook-url` and
  `site-facebook-backup-url`, which `js/text-slots.js` puts into `window.SITE` (`description`, `footerNote`,
  `facebookUrl`, `facebookDirectUrl`) before `js/main.js` builds the header and footer.

The site side:
- A spot is an element with `data-text="<id>"`. Every page that loads content/site.js also loads site-text.js, its
  page's text file (if any) and `js/text-slots.js`, in that order, before js/main.js (404.html chains them in its
  loader). main.js builds the header and footer as soon as it runs, so the order matters.
- `js/text-slots.js` reads each spot's text in its `format`: `line` (up to 3 lines, joined with `<br>`), `para`,
  `paras` (blank-line paragraphs), `list` (a line per item, cloned from the first child, text into `[data-v]` or
  the item), `pairs` (blank-line blocks: the first line into `[data-k]`, the rest into `[data-v]`, a last line that
  is only a link into `[data-l]`'s href), `doc` (`##` h4, `###` h5, `####` p.cj-doc-label, `>` p.cj-doc-eg, `- `
  ul.cj-doc-bullets, `1.` / `(1)` / `1.1` ol.cj-doc-list with span.cj-doc-no, `|` rows in div.cj-doc-table with a
  thead) and `url`. Inline: `**bold**`, `[text](target)` with an https URL, `mailto:`, a page of the site
  (`name.html` with an optional query or fragment) or `facebook` (SITE.facebookUrl), and bare https URLs and emails
  as links. External links open in a new tab with a hidden "(เปิดในแท็บใหม่)". It builds DOM nodes, never HTML from
  text; a target it cannot use stays plain text.
- A spot whose text reads the same as the HTML (`sig`: the text, each element's tag and class, and each link's
  href, ignoring span, wbr, svg and .visually-hidden) keeps the HTML as it is, with its hand-tuned line breaks.
  Otherwise the spot is rebuilt from the text. An empty text hides the spot. `TextSlots.report()` in the console
  lists the spots that were rebuilt: after a hand edit of the HTML, its spot must be updated in the content file too.

The admin side:
- `public/rules.js`: `TEXT_KINDS`, `TEXT_FORMATS` (the longest text per format: line 400 and 3 lines, para 3,000,
  paras 12,000, list 12,000 and 100 items, pairs 12,000 and 50 blocks, doc 40,000, url `URL_MAX`), `TEXT_REQUIRED`
  (`site-description`; a url is never empty either), `TEXT_PAGES` (the groups of the list, with the page each one
  opens), `textSlotClean` (cleanText; a `line` trims each line and drops blank ones; a `url` is one line),
  `textLinkProblem` and `textSlotProblem`. The link check takes a target up to the first `)` or space, so
  `[x](javascript:alert(1))`, which the site would leave as text, is refused with its label too.
- `validateTextSlot(kind)`: the only input is `text`; `page`, `label` and `format` stay as stored. A create is
  refused (`MSG.textSlotNew`), and `matchRoute` routes only `PUT` for these kinds (a `DELETE` gets 404). A changed
  text is checked for secrets; an unchanged one is not (§8).
- The editor UI: one tab per kind (ข้อความหน้าเว็บ, เกี่ยวกับวารสาร next to วารสารชมรม, ข้อมูลทั่วไป before
  ประวัติการแก้ไข). `fixed` in `KINDS` takes away the add button, the "new" form (its address goes to the list) and
  the delete panel. The list is grouped by page (`groupOf`, an h2 per page with h3 card titles); a card shows the
  label and the first 140 characters of the text. The form has one field of type `pagetext`, whose spec comes from the
  entry's format (`fieldsFor`, read through `FormView.fieldSpec`): its rows, its limit and counter, and a hint with the
  marks of that format. "ดูหน้านี้บนเว็บไซต์" opens the spot's page.
- Commit subjects: `แก้ไขข้อความหน้าเว็บ`, `แก้ไขข้อความเกี่ยวกับวารสาร`, `แก้ไขข้อมูลทั่วไปของเว็บไซต์`.
- New spots are added by a developer: the `data-text` mark in the page, the entry in the content file, and the frozen
  copy in `test/fixtures/` (`test/page-text.test.mjs` checks that every mark has an entry and every entry a mark, once).
  `tools/text-slots-extract.js` (in the site's tools/) reads a page's spots back to text in their formats.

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
- `kind` is one of the nine kinds of §8 (`KINDS` in `src/audit.js`), and `action` one of `create`, `update`,
  `delete`, `photo`, `photo-delete`.
- An audit failure after a successful commit is logged. It does not turn the save into an error.

## 13. Editor UI (`public/`)

General:
- Thai, mobile first (editors use phones), and usable from 320 px wide.
- No inline scripts or styles (CSP).
- Vanilla JS with no build step. Modern evergreen browsers only.

Screens:
- **Header:** "ระบบผู้ดูแลเนื้อหา", the club name, the signed-in email, "ดูเว็บไซต์" (SITE_URL), and "ออกจากระบบ"
  (`/cdn-cgi/access/logout`).
- **Tabs:** ภาพหน้าแรก / ข้อความหน้าเว็บ / ครูบาอาจารย์ / บทความวิชาการ / วารสารชมรม / เกี่ยวกับวารสาร / วารสารวิชาการ /
  สื่อธรรมะ / กิจกรรม / บทความธรรมะ / พุทธพจน์ / ข้อมูลทั่วไป / ประวัติการแก้ไข (four rows of three equal columns with
  ประวัติการแก้ไข across a fifth row, and from 760 px three rows of five, ประวัติการแก้ไข taking the last three
  columns; thirteen labels do not fit one row of the 1,040 px page).
- **Single entry:** the home page banner is one entry, so its tab (`#/home-banner`) opens its form at once
  (`single` in `KINDS`): a plain heading "ภาพหน้าแรก" with an intro line, no list, no back link and no delete panel. A
  form address of it (`#/home-banner/…`) goes to `#/home-banner`, and after a save the form stays there.
- **List:** a card per entry, with its name or title, a status badge (มีประวัติแล้ว / รอประวัติ), a photo
  thumbnail, and "แก้ไข". A primary "+ เพิ่มครูบาอาจารย์" / "+ เพิ่มบทความ" button.
  - The other kinds share one card (`entryCard`): the name or title, a short line of details, a "ตัวอย่าง" badge for
    an entry with `sample: true`, and "แก้ไข". Each kind's form is declared in `public/app.js` (`KINDS` and its
    field specs); field types include a YouTube link (`youtube`), a site-or-https link (`sitelink`), an article
    body (`article`), an https-or-`assets/` link (`issuelink`) and an image saved with the entry (`cover`, §11.1 and
    §11.2). Optional spec keys:
    `requiredIf(item)` adds "(จำเป็น)" to the label for the entries it holds for (`validate()` has the rule itself),
    `onlyIf(item)` shows and sends the field only for those entries, `fixed` shows a saved entry's value as plain text
    that is not sent, and `problem(n)` gives an `int` field the message for a number it does not allow. A form section
    may have a `note`, one text for a new entry and one for a saved one.
  - The club journal's cards (`coverCard`) show the small cover (the site's, or the one just saved, §11.1),
    "ปีที่ X ฉบับที่ Y", the months and the year, and the badge "ฉบับล่าสุด" on the first card.
  - A list is in file order (§6), except the club journal's: newest issue first by volume, then number
    (`listOrder`), as the site picks its latest issue. Each tab has an intro line; the Dhamma articles tab's says
    that the site orders articles by publication date, newest first: "บทความในคลังธรรมะ และบทความล่าสุดบนหน้าแรก
    หน้าเว็บเรียงบทความตามวันที่เผยแพร่ ใหม่สุดก่อน".
- **Form:** labelled fields with hints, from the labels in §13.1.
  - Repeatable rows have add and remove buttons: works, disciples, sources, authors, keywords.
  - A bio paragraph hint: "เว้นบรรทัดว่างระหว่างย่อหน้า".
  - When `bioHasMarkup` or `teachingHasMarkup` is set (the stored HTML has a tag other than a plain `<p>`: italics, a
    link, a line break, a `<p>` with a class or style…), a note says: "ข้อความเดิมมีการจัดรูปแบบ เช่น ตัวเอียงหรือลิงก์ ถ้าแก้ช่องนี้
    การจัดรูปแบบเหล่านั้นจะหายไป". An edit of that field stores plain paragraphs (§9). An article body with
    `bodyHasMarkup` shows the same note.
  - A Dhamma article's body is a textarea of field type `article`. Its counter shows the length the Worker checks,
    the text as it is read back (`articleTextLength`, §9), so it can differ a little from what was typed: spaces run
    together count once, and a mark typed short (`>คำ`) counts as written out (`> คำ`). Step 1 of the check (§7)
    counts a run of spaces inside a line once too, so a body the counter shows within the limit is not refused as too
    long, unless it is over four times the limit as typed (mostly spaces), or over twice the limit with its line
    breaks, runs of spaces at a line's start or end or on a blank line (one each), empty quote lines and long list
    numbers, which the counter does not count (tens of thousands of blank lines, say). Two hints sit under its
    label, above the textarea: "ย่อหน้าใหม่ให้เว้นบรรทัดว่าง บรรทัดที่ขึ้นต้นด้วย ## เป็นหัวข้อ (### หัวข้อย่อย) ขึ้นต้นด้วย -
    เป็นรายการ และ 1. 2. 3. เป็นรายการเรียงลำดับ" and "บรรทัดที่ขึ้นต้นด้วย > อยู่ในกรอบพุทธพจน์ (> บาลี: … เป็นภาษาบาลี และ > — …
    หรือ > - … เป็นที่มา) ใส่ \*\*คำ\*\* เพื่อทำตัวหนา". The UI checks it with the Worker's own `articleBodyCheck`
    (§7), step for step, against the stored body's text as the form received it, and shows the same message as the
    Worker for each step.
  - The `sample` field of media, activities and Dhamma articles (`onlyIf`) appears only on an entry whose stored
    `sample` is true: a radio "เนื้อหาตัวอย่าง" with the options "ยังเป็นเนื้อหาตัวอย่าง: หน้าเว็บแสดงป้าย “ตัวอย่าง”" (`true`)
    and "เป็นเนื้อหาจริงของชมรมแล้ว: เอาป้าย “ตัวอย่าง” ออก" (`false`), and the hint "รายการนี้เป็นเนื้อหาสาธิตที่ใส่ไว้ตอนจัดทำเว็บไซต์
    เมื่อแก้เป็นเนื้อหาของชมรมแล้ว ให้เลือก “เป็นเนื้อหาจริงของชมรมแล้ว”". Once the entry is saved as real content, the
    radio no longer appears, so the change is one way in the editor.
  - A radio of a choice field (`keepStored`: media type, activity status, article topic; §7) whose stored text is not
    one of its options shows that text as an extra option, checked, described "ค่าเดิมของรายการนี้
    ซึ่งไม่อยู่ในตัวเลือกของระบบ", so saving the entry keeps it. Any other radio (the teacher's status), or a stored
    value that is not text, shows no option checked, and the editor must choose one: the Worker would refuse the
    value. A stored value is read with `cleanLine`, as the Worker reads it, so `"compiled "` is the option `compiled`.
  - A textarea starts `rows` lines high (2 to 14): its class `ta-N` gives it the matching `min-height` in
    `public/app.css`, and `test/rules.test.mjs` checks that every `rows` value the form uses has its rule. It grows
    with its text (`field-sizing: content`, or the `rows` attribute in browsers without it).
  - The YouTube link of a media item is marked "(จำเป็น)" (`requiredIf`) unless the item plays the club's own file
    (`src`).
  - The YouTube link and the site-or-https link inputs are text inputs with `inputmode="url"`, `autocapitalize="none"`,
    `spellcheck="false"` and `lang="en"`, so a phone neither capitalizes nor corrects them.
  - On a saved entry the id is shown read-only, with the hint "รหัสนี้ใช้ในลิงก์ของหน้าเว็บ จึงเปลี่ยนไม่ได้" for teachers,
    academic articles, journals and Dhamma articles, whose id is part of a page link, and "รหัสนี้ใช้อ้างอิงรายการในระบบ
    จึงเปลี่ยนไม่ได้" for media, activities and teachings. The club journal has no id field: a new issue's id is made
    from its ปีที่ and ฉบับที่ (`idOf`), which a saved issue shows as plain text (`fixed`) under the section note
    "ปีที่และฉบับที่เปลี่ยนไม่ได้ เพราะใช้เป็นรหัสของฉบับและชื่อไฟล์ภาพปก ถ้าใส่ผิด ให้ลบฉบับนี้แล้วเพิ่มใหม่".
  - Save, cancel, and a delete with a confirm dialog that names the entry. For an entry a fixed page of the site links
    to (`linkedFrom`, §6), the delete panel has no button and says instead: "รายการนี้ลบจากระบบนี้ไม่ได้
    เพราะ`<where>`ลิงก์มาที่รายการนี้ ถ้าต้องการลบ กรุณาแจ้งผู้ดูแลระบบให้แก้ลิงก์นั้นก่อน", where `<where>` is the place
    `LINKED_ENTRIES` names.
  - A guard for unsaved changes (beforeunload, and when leaving the form).
- **Photo:** the current photo, a file picker, the rights tick, the optional source note, "อัปโหลดรูป", and "ลบรูป".
  The photo actions are available only for a saved entry.
- **Cover** (club journal, `CoverField`): a field of the form, saved by its "บันทึก" (§11.1). It shows the current
  cover ("ภาพปกปัจจุบัน"), a picker ("เลือกภาพปก", or "เลือกภาพปกใหม่" once there is a cover), and while one is being
  prepared a spinner "กำลังเตรียมภาพปก…". A prepared cover shows beside the current one, outlined, as "ภาพปกใหม่
  (ยังไม่ได้บันทึก)" ("ภาพปกที่เลือกไว้ (ยังไม่ได้บันทึก)" on a new issue), with the sizes of the two files, the notes of
  §11.1 and "ไม่ใช้ภาพนี้". It counts as an unsaved change; a save while it is being prepared is stopped with
  "กำลังเตรียมภาพปก กรุณารอสักครู่แล้วกดบันทึกอีกครั้ง", and a new issue cannot be saved without one ("กรุณาเลือกภาพปก"). The
  automatic retry sends it again, and it stays through "โหลดข้อมูลล่าสุด": the 409 alert then adds "ภาพปกที่เลือกไว้จะยังอยู่
  ไม่ต้องเลือกใหม่".
  The home page banner has the same field (`IMAGE_FIELDS` in `public/app.js` gives each kind its noun, request key,
  hint, `prepare` and `body`), with "ภาพแบนเนอร์" in place of "ภาพปก" in every text above. Its two images sit one above
  the other, each at its own shape and never cut in the frame, and an empty frame is 2:1 (§11.2).
- **After a save:** a toast "บันทึกแล้ว เว็บไซต์จะอัปเดตภายในราว 2–10 นาที", with a link to the public page
  (`teacher.html?id=<id>` for a compiled teacher, `teachers.html` for a pending one, `academic.html#<id>` for an
  article, `journals.html#<id>` for a journal, `journals.html#cj-year-<volume>` (that volume's shelf) for a club
  journal issue, `article.html?id=<id>` for a Dhamma article, `media.html` for media,
  `activities.html` for an activity, and the home page for a teaching or the banner). For an activity that activities.html lists as
  past (status `past`, or status `auto` with its last day, `endDate` or else `date`, before today in Thailand), the
  link goes to `activities.html?tab=past`, which opens that page's "กิจกรรมที่ผ่านมา" tab.
- **Toasts:** one at a time (a new one replaces the old), at the bottom of the screen, just above the sticky save bar
  when a form is open (never over it), compact, for 7 seconds (longer while pointed at or focused), with a close
  button. A toast goes away as soon as the editor focuses a field, so it never sits over what is being typed.
- **Publish note** on every form: "เมื่อกดบันทึก ข้อมูลจะเผยแพร่เลยโดยไม่มีขั้นตรวจ หน้าเว็บจะเปลี่ยนภายในราว 2–10 นาที".
- **Errors:** the server's Thai message is shown in full; `fields` are mapped to inline errors.
  - A 409 offers "โหลดข้อมูลล่าสุด". The redrawn form holds the latest data, and a box "ช่องที่คุณแก้ไว้ (ยังไม่ได้บันทึก)"
    lists only the fields this editor changed (never the other editor's values) where they differ from the latest
    data. A bio or teaching is compared as the Worker decides whether it keeps the stored HTML (`sameParagraphs`,
    §9), so a difference only in spacing is no change; the box shows the text as typed. An article body is compared
    by `articleBodyKey` (`sameArticleBody`): a line break counts where it changes the HTML (a new paragraph, heading,
    list item or quote line), not inside a paragraph, and a difference only in the amount of spacing never counts (a
    space that makes a mark does: `-x` is a paragraph, `- x` a list item); the box shows the body with its line
    breaks, in a taller field. A field the editor emptied says "คุณลบข้อความในช่องนี้ไว้"; a field the other editor
    changed too is marked.
    A photo waiting for upload stays, and on its own opens no box (`public/form-diff.js`). The box itself starts with
    "โหลดข้อมูลล่าสุดแล้ว", and no toast is shown with it (a toast would cover its lower part on a phone; screen readers
    get the sentence from the status region). Without a box, the toast "โหลดข้อมูลล่าสุดแล้ว" says it.
  - A 409 `exists` on a new entry: "โหลดข้อมูลล่าสุด" opens the existing entry with that id (it may be the editor's own,
    saved a moment ago) with the box of typed differences.
  - A new club journal issue whose ปีที่ and ฉบับที่ the list already has is refused before it is sent, with
    "มีวารสารปีที่ X ฉบับที่ Y อยู่แล้ว" at ฉบับที่ (`existsMessage`); the Worker's 409 `exists` shows the same message
    there, and its alert explains that the issue may be the one just saved (`existsAdvice`).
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

Club journal (sections "ข้อมูลฉบับ", "ภาพปกและคำบรรยาย" and "ลิงก์"):

| Field | Label | Hint or options |
|---|---|---|
| volume | ปีที่ | (section note) ใส่ตามที่พิมพ์บนปก ปีที่และฉบับที่ตั้งแล้วเปลี่ยนไม่ได้ เพราะใช้เป็นรหัสของฉบับและชื่อไฟล์ภาพปก |
| number | ฉบับที่ | |
| year | ปี พ.ศ. | ตามที่พิมพ์บนปก เช่น 2570 |
| months | ช่วงเดือน | ตามที่พิมพ์บนปก; มกราคม–มีนาคม / เมษายน–มิถุนายน / กรกฎาคม–กันยายน / ตุลาคม–ธันวาคม |
| cover | ภาพปก | ใช้ไฟล์ JPG, PNG หรือ WebP ของหน้าปกทั้งหน้า ระบบจะตัดขอบให้ได้สัดส่วนของปก แล้วย่อเป็น 2 ขนาด … |
| scene | คำบรรยายภาพปก | บรรยายสั้น ๆ ว่าบนปกเป็นภาพอะไร … ใช้อธิบายภาพปกให้ผู้ที่มองไม่เห็นภาพ |
| link | ลิงก์อ่านฉบับเต็ม (ถ้ามี) | ลิงก์ https:// ของไฟล์ PDF หรือหน้าที่เปิดอ่านฉบับนี้ได้ หรือที่อยู่ไฟล์ในเว็บไซต์ที่ขึ้นต้นด้วย assets/ … |

Home page banner (one section, "ภาพแบนเนอร์และคำอธิบายภาพ"):

| Field | Label | Hint |
|---|---|---|
| banner | ภาพแบนเนอร์ | ใช้ไฟล์ JPG, PNG หรือ WebP ของภาพแนวนอนที่กว้างอย่างน้อย 1,000 และสูงอย่างน้อย 250 พิกเซล แนะนำภาพที่กว้าง 2 เท่าของความสูง ขนาด 2,000 × 1,000 พิกเซลขึ้นไป ระบบจะย่อเป็น 2 ขนาด … |
| alt | คำอธิบายภาพ | ใส่ข้อความที่พิมพ์อยู่บนภาพให้ครบ และบอกสั้น ๆ ว่าในภาพมีอะไร ผู้ที่มองไม่เห็นภาพจะได้ยินข้อความนี้แทนภาพ เมื่อเปลี่ยนภาพ อย่าลืมแก้คำอธิบายภาพให้ตรงกับภาพใหม่ |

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
  - a fake GitHub seeded from the working tree's nine content files (`SEED_PATHS`: teachers, academic, journals,
    media, activities, articles, teachings, club-journal and home-banner) and the images in `assets/images/teachers/`,
    `assets/images/journals/` and `assets/images/home/` (`IMAGE_DIRS`, so the folder listings of §10 see them), with
    writes kept in memory only;
  - a fake audit;
  - assets served from `public/`.
  - `DEV_EMAIL=other@example.com` simulates a non-editor. The site URL in dev is `http://localhost:8765`, the site's
    own preview (`node tools/serve.js`); `SITE_URL=http://localhost:<port>` (or `http://127.0.0.1:<port>`, nothing
    else) takes the images from another local preview, such as one of a git worktree.
- Tests use `node:test` and run on Node 22 and 20: `node content-admin/tools/run-tests.mjs`.
  - `test/api.test.mjs` drives `createApp` end to end with the fakes. It covers every route and every error code,
    CSRF, the size limits, the rate limit, and conflicts. It also checks commit contents: no email in any commit
    message, one commit per action, and the photo add, delete and replace; lost ref-update answers, also with
    several other commits on top (a save, a photo and a delete each report their own commit and audit entry);
    repeated saves; `ctx.waitUntil`; a hand-added photo of several MB; an entry with a secret-looking value stored by
    hand that stays saveable; the photo note's normalization; the markup flags of a `<p>` with attributes.
  - `test/content-files.test.mjs` checks that each of the nine real content files (`KINDS`) parses with the codec,
    that a browser running it sees exactly the parsed data, and that it passes `node --check`; and that
    `content-format.mjs check` exits 0 with an `OK` line for every file. That is only what the site and the admin
    need to read the files: the admin's deploy workflow runs the tests, and anything a hand edit may leave behind that
    the admin can still read (another layout, an unusual header, an empty list, a source without a link, an invalid
    or repeated id) must never block a deploy of the admin; `check` reports it as a `WARN` instead (§8). The file also
    tests the tool: the converter, `checkText` (only a file the codec cannot parse fails; another layout is a warning
    that names the first line that differs), `idProblems`, and `check` runs on copies, which fail on an unparsable
    file and only warn about entries the admin could not save as they are or would rewrite, another layout, a
    repeated id or a header without the content-admin lines. The no-op round trips run on `test/fixtures/`, frozen
    copies of the content of 30 Nov 2026.
  - `test/kinds.test.mjs` covers the five kinds added after teachers and academic, on `test/fixtures/` copies of
    5 Dec 2026: every entry saves unchanged; the validators, with `sample`, choice values kept as stored (a stray
    space tidied, a value that is not text refused), `articleBodyCheck` step by step with the Worker's messages (a
    chant laid out with spaces, U+00A0 or U+3000, typed over 40,000 characters, saves; step 1's caps on spaces, a run
    of any of them counting as one character and not none, and on line breaks, each at its exact limit, and on empty
    quote lines; a stored body over twice the limit kept unchanged), bodies near the
    limits measured as read back (one of 20,000 characters read back but typed shorter, and a source line of 4,000
    characters, both saved, opened again and edited), a stored body with markup but no text (an image, a video, a
    line break, a comment) kept on a save, and journal related links (`SITE_PAGES`, a kept link, `related.N.link`); the
    article text form (marks on any line, a mark alone on its line, `<ol start>` and lists past 999, the four source
    marks and empty quote lines, the `hasMarkup` cases, what is left between list items or quote lines, tags a browser
    reads otherwise (a name that runs on, an end tag a browser ends at another `>`; a form feed ends a name) and end
    tags with quotes of either kind that it ends at the same `>` (and the block's own end tag in such an attribute),
    text not in NFC (up to 32 combining marks in a row; a longer run is markup, also written as references, with a
    letter that decomposes and as the admin stores it), U+FEFF wherever it is, references and `<` written by hand, the
    read-back in linear CPU time on 40,000 list items or quote lines and on 100,000 combining marks out of order (also
    as references, split by characters an edit drops, or after an end tag), a save and the editor's count of 72,000
    marks split by U+FEFF in linear CPU time, bold in linear CPU time on hostile input,
    `articleCanonicalText` and the lengths on 3,000 random texts, typed references and tags among them,
    `articleLongestPart`, `articleSecretProblem`); and the API end to
    end, with the 409 `linked` delete and a sample article saved as real content. It also checks the site's own
    files: `content/site.js` topics (run with `node:vm`) against `ARTICLE_TOPICS`, that every page of `SITE_PAGES`
    exists, `LINKED_ENTRIES` against the links in the root `*.html` pages both ways (§6), and that a new academic
    article or journal cannot take an id written out in its page, in the page's script or in js/main.js (§7). And it
    builds the largest valid save of every kind: each must be under 80 percent of `WRITE_BODY_LIMIT`, the teacher
    about 401 KB and the journal, the largest kind, about 452 KB; so must the largest valid save of an article body
    of 3-byte spaces, about 285 KB (§5). (The club journal's and the banner's count there without their images.)
  - `test/club-journal.test.mjs` covers the club journal on `test/fixtures/club-journal.js`, a copy of 7 Dec 2026:
    the id and year rules, links (https or a file under `assets/`, a link kept as stored), every field's message as
    the form shows it, an update that keeps the volume and number, months kept as stored, and every issue saving
    unchanged; and the API end to end: the list with `coverUrl`, a new issue with both covers in one commit and first
    in the file, the cover checks (both needed on create, JPEG, exact sizes, 300 KB with exactly 307,200 bytes
    accepted), an update with and without covers, a save sent again (nothing committed; another in its place gets
    409), a link to a file that is not there, a delete that takes the covers with it, the body limit of its PUT
    (`PHOTO_BODY_LIMIT`, while other saves keep theirs), the largest valid save (about 883 KB, under 90 percent of
    `PHOTO_BODY_LIMIT`, §5), and that a cover's git blob id is the one the folder listing gives (§6).
  - `test/home-banner.test.mjs` covers the home page banner on `test/fixtures/home-banner.js`, a copy of 7 Dec 2026:
    the shape rules in `public/rules.js`, the alt text (required, 600 characters, one line, no secrets), an update
    that keeps `width`, `height` and `v`, the id `banner` on create, the entry saving unchanged; and the API end to
    end: the list with `imageUrl`, an alt-only save that keeps the files, a new image in one commit with its size and
    version, the image checks (both needed on create, JPEG, widths, heights in range and half as high, the byte
    caps), no other id and no delete, 409s, a first save after the file was emptied by hand, the body limit of its
    PUT to the byte (and a teaching's one byte past `WRITE_BODY_LIMIT`), the largest valid save (about 862 KB, under
    90 percent of `PHOTO_BODY_LIMIT`, §5); the site: `js/home.js` run in `node:vm` on a stub page (the entry
    `banner` with both files, `?v=`, size, alt text and `sizes` at two font sizes, `sizes` set before `srcset`, the
    box hidden when the image fails or the entry is missing or unusable), `index.html` loading the data first (both
    scripts deferred, attributes in any order) with its empty box and its `<noscript>` style (read word for word, its
    padding equal to `css/style.css`), four rules of `css/style.css` read word for word (`--container`, the start of
    the `.home-banner` rule: `position`, `z-index` and the width `bannerSizes` copies, the `:empty` placeholder, and
    the upright-phone `@media` with its width), and a banner saved through the API shown with the files it committed;
    and
    `bannerProblems` on image files made in a temporary folder (never the live ones), an empty list and a large file
    of the wrong size included, and `check` itself on the frozen fixtures with such files (no `WARN` for a banner that
    matches them, the banner's own summary line, and the hand edit named only for an extra or misnamed entry).
    These tests read the live `index.html`, `js/home.js` and `css/style.css`. The pairs to change together: the
    `.hero-inner` `padding-top` and the `<noscript>` style in `index.html`; the `.home-banner` width, `--container`
    and the upright-phone `@media` and `bannerSizes` in `js/home.js` (and the rules this test pins); the `:empty`
    placeholder and this test; `HOME_BANNER` and the file names `js/home.js` builds. The box (`id`, its class, no
    `hidden` or `style`, empty), the two deferred scripts in that order, the `<noscript>` style and the four pinned
    rules (spacing, `position: relative` and `z-index: 1` included) must stay as the test reads them, or the admin's
    next deploy stops at its tests.
  - `test/text.test.mjs` (the bio and teaching HTML: escaping, the paragraphs read back, the references a browser
    decodes, and `hasMarkup` for tags, tags a browser reads otherwise and end tags it ends at the same `>` (quotes of
    either kind, a `<` inside an attribute, a line break with an unclosed quote), and plain paragraphs the text form
    would lay out otherwise, in linear CPU time also on 100,000 combining marks out of order (also as references,
    split by characters an edit drops, or after an end tag), with text not in NFC plain up to 32 marks in a row, and
    U+FEFF markup wherever it is; and `hasMarkRun` against a count of the decomposed marks `cleanText` leaves, for
    every character below U+10000 and every mark or decomposing character past it (one in 61 of the others), in
    nine shapes of run, and on 20,000 random texts, with the bounds it relies on checked for every character).
  - `test/rules.test.mjs` (the shared normalization; the link, secret and reserved-id rules, Azure SAS links and
    tokens and connection-string keys among them, and the signed-JWT scan in linear CPU time, tried from a word
    boundary only and from the start on every call; the messages naming the
    part to remove; the bio HTML shared with `src/text.js` and its secret check; that the UI and the Worker both
    compare, measure and check an article body with the shared functions, and keep no copy of their own; that a
    radio offers a stored value that is no option exactly where the Worker keeps one; that every textarea height has
    its CSS rule), `test/form-diff.test.mjs` (the box after "load latest", where a bio's spacing is no change and an
    article body's line break counts where it changes the HTML; which bio text and which single-line value count as
    unchanged, and which changed bio is refused as a secret, compared with the Worker's own decision on the same
    variants; the note on formatted text),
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
- The site's Pages workflow (`.github/workflows/deploy-pages.yml`) deploys the site on every push to main, and it never
  publishes `content-admin/`. Its step "Check the content files the admin edits" runs
  `node content-admin/tools/content-format.mjs check` (§8) on all nine content files before the site files are
  collected: a `FAIL` (a file that cannot be read or parsed) stops the site deploy until the file is fixed; `WARN`
  lines do not.
- Verify against the current docs before writing:
  - the action's current major version and its inputs;
  - the custom-domain route syntax, and the API-token permissions it needs;
  - `run_worker_first`;
  - the SQLite DO migration on the Free plan.

## 16. Later, not now

These wait for later:
- PDF hosting for articles (user decision 5 is still open; today only links), and uploading the full text of a club
  journal issue (today its `link` may name a file under `assets/` only once that file is in the repository);
- editing the pages whose text lives in their HTML (about.html, kammathan.html, contact.html) and `content/site.js`;
- photos for activities, articles and media posters (their `image`/`poster` stay as stored);
- reordering entries;
- a preview before publishing.
