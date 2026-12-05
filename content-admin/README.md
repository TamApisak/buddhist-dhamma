# ระบบผู้ดูแลเนื้อหา (content admin)

บันทึกสำหรับผู้ดูแลระบบและนักพัฒนา

ระบบนี้ให้ผู้แก้ไขของชมรมปรับเนื้อหาของเว็บไซต์ได้เองที่ <https://admin.kammathanclub.com>

| แท็บ | ไฟล์ | หน้าเว็บ |
|---|---|---|
| ครูบาอาจารย์ | `content/teachers.js` และรูปใน `assets/images/teachers/` | teachers.html, teacher.html |
| บทความวิชาการ | `content/academic.js` | academic.html |
| วารสารวิชาการ | `content/journals.js` | journals.html |
| สื่อธรรมะ | `content/media.js` (ลิงก์ YouTube) | media.html |
| กิจกรรม | `content/activities.js` | activities.html และหน้าแรก |
| บทความธรรมะ | `content/articles.js` | dhamma.html, article.html |
| พุทธพจน์ | `content/teachings.js` | หน้าแรก |

หน้าที่ข้อความอยู่ใน HTML (about.html, kammathan.html, contact.html) และการตั้งค่าใน `content/site.js` ยังแก้ผ่านระบบนี้ไม่ได้

- เข้าสู่ระบบด้วยอีเมลผ่าน Cloudflare Access (รหัสยืนยันทางอีเมล ไม่มีรหัสผ่าน)
- Cloudflare Worker `kammathan-content-admin` ตรวจโทเค็นของ Access ซ้ำ และตรวจรายชื่อ `EDITOR_EMAILS`
- ทุกการบันทึกเป็น commit เดียวบน `main` ผ่าน GitHub API จากนั้น workflow เดิมนำเว็บขึ้น GitHub Pages ภายในราว 1–2 นาที
- ระบบแยกจากกระดานสนทนาธรรม (`backend/`) โดยสิ้นเชิง ไม่ใช้โค้ด การเข้าสู่ระบบ หรือข้อมูลร่วมกัน
- ไม่มี dependency ภายนอก

เอกสารที่เกี่ยวข้อง

- [docs/DESIGN.md](docs/DESIGN.md) สัญญาการออกแบบ: API, รหัสข้อผิดพลาด, กฎข้อมูล, ลำดับการเขียน GitHub และ header ความปลอดภัย
- [SETUP-TH.md](SETUP-TH.md) คู่มือตั้งค่าสำหรับอาสาสมัคร (ทำบนโทรศัพท์ได้)

## โครงสร้างโฟลเดอร์

```
src/        โค้ดของ Worker (index.js คือจุดเริ่ม, app.js คือลำดับการตรวจคำขอ)
public/     หน้าระบบสำหรับผู้แก้ไข (HTML, CSS, JS ไม่มีขั้น build)
            rules.js คือการทำข้อความให้เป็นรูปแบบเดียวกัน (normalization) กฎลิงก์ รหัสลับ และรหัสที่จองไว้
            รวมทั้ง HTML ของย่อหน้าประวัติที่ Worker เก็บ (textToParagraphs) ใช้ร่วมกันทั้งหน้าระบบและ Worker
            form-diff.js คือการเทียบค่าในฟอร์ม (ช่องที่แก้ และข้อความประวัติที่ถือว่าไม่ได้แก้)
dev/        เซิร์ฟเวอร์ทดลองในเครื่อง และของจำลอง (GitHub, Access, บันทึกประวัติ)
test/       ชุดทดสอบ (node:test) และ test/fixtures/ สำเนาไฟล์เนื้อหาวันที่ 30 พ.ย. 2569
tools/      run-tests.mjs และ content-format.mjs
wrangler.toml   การตั้งค่า Worker (ค่าใน [vars] เป็นค่าสาธารณะ)
```

## ทดลองในเครื่อง

ใช้ Node 22 (Node 20 ก็ได้) คำสั่งทั้งหมดรันที่โฟลเดอร์เว็บไซต์ และไม่ต้องติดตั้งอะไรเพิ่ม

```bash
node content-admin/dev/serve.mjs
```

เปิด <http://localhost:8797>

- ระบบจริงทำงานกับของจำลอง: Access จำลองลงชื่อให้ `editor@example.com` ทุกคำขอ
- GitHub จำลองเริ่มจากไฟล์เนื้อหาทั้ง 7 ไฟล์ใน `content/` ของเครื่อง
- **การบันทึกอยู่ในหน่วยความจำเท่านั้น** ไม่แก้ไฟล์ใน repository และไม่ติดต่อ GitHub จริง
- กด Ctrl+C เพื่อหยุด

ตัวเลือก

- `DEV_EMAIL=other@example.com` จำลองผู้ที่เข้าสู่ระบบแล้วแต่ไม่มีสิทธิ์แก้ไข (ได้ 403 `not_editor`)
- `DEV_EMAIL=none` จำลองคำขอที่ไม่มีโทเค็นของ Access (ได้ 401 `unauthenticated`)
- `PORT=0` ใช้พอร์ตว่างใดก็ได้ ระบบจะพิมพ์ที่อยู่ให้

รูปบนหน้าระบบโหลดจาก `SITE_URL` ซึ่งในโหมดนี้คือ <http://localhost:8765> ให้เปิดเว็บไซต์ด้วย `node tools/serve.js` ควบคู่กัน รูปที่อัปโหลดในโหมดทดลองอยู่ใน GitHub จำลองเท่านั้น จึงไม่แสดง

## ทดสอบ

```bash
node content-admin/tools/run-tests.mjs              # ทุกไฟล์ใน test/
node content-admin/tools/run-tests.mjs api auth     # เฉพาะไฟล์ที่ชื่อมีคำว่า api หรือ auth
node content-admin/tools/content-format.mjs check   # ตรวจรูปแบบไฟล์เนื้อหาทั้ง 7 ไฟล์
```

- `check` แจ้ง `WARN` สำหรับรายการที่ระบบบันทึกไม่ได้ตามที่เป็นอยู่ (พร้อมช่องที่ต้องแก้) หรือจะเขียนใหม่เมื่อบันทึกครั้งถัดไป คำเตือนไม่ทำให้คำสั่งล้มเหลว
- ชุดทดสอบตรวจไฟล์เนื้อหาจริงเฉพาะสิ่งที่ทุกการบันทึกรักษาไว้ (อ่านได้ รูปแบบมาตรฐาน รหัสถูกและไม่ซ้ำ) เนื้อหาที่ผู้แก้ไขเปลี่ยนจึงไม่ทำให้การนำระบบขึ้นติดขัด

- ทดสอบได้ทั้ง Node 22 (`~/.nvm/versions/node/v22.23.3/bin/node`) และ Node 20
- ห้ามใส่รหัสลับจริงในชุดทดสอบ กุญแจและโทเค็นทั้งหมดสร้างขึ้นตอนรัน
- ในโฟลเดอร์ `content-admin/` ใช้ `npm test`, `npm run dev` และ `npm run check-format` แทนได้

## การนำขึ้น (deploy)

workflow `.github/workflows/deploy-content-admin.yml` ทำงานเมื่อ push ไป `main` ที่แก้ `content-admin/**` หรือแก้ตัว workflow เอง และเมื่อกด Run workflow ในแท็บ Actions

1. **Test** รันชุดทดสอบบน Node 22 และ `content-format.mjs check` (งานนี้ไม่เห็นรหัสลับใด ๆ)
2. **Deploy to Cloudflare** ทำงานใน GitHub Environment `content-admin`
   - **รอเจ้าของ repository กดอนุมัติ** (Required reviewers) ก่อนเริ่ม และนำขึ้นได้จาก `main` เท่านั้น รหัสลับ `CLOUDFLARE_API_TOKEN` และ `CLOUDFLARE_ACCOUNT_ID` เป็น Environment secrets จึงใช้ได้หลังอนุมัติเท่านั้น
   - ถ้ายังไม่มีรหัสลับ จะแจ้งเตือนแล้วข้ามการนำขึ้น โดยไม่ถือว่าล้มเหลว
   - ตรวจก่อนนำขึ้น: `content-admin/wrangler.toml` และ `package.json` ต้องมี SHA-256 ตรงกับค่าที่ล็อกไว้ใน workflow, ใน `content-admin/` มีได้เฉพาะรายการที่รู้จัก ไม่มี symlink, dotfile, `node_modules`, `package.json` ซ้อน, `tsconfig.json`, `jsconfig.json`, `_headers` หรือ `_redirects` (Workers Static Assets อ่านสองไฟล์หลังจากโฟลเดอร์ assets จึงใช้เปลี่ยน header หรือส่งหน้าระบบไปที่อื่นได้) และที่โฟลเดอร์หลักต้องไม่มีไฟล์ตั้งค่าของ wrangler, npm หรือ `.env`
   - จากนั้นใช้ `cloudflare/wrangler-action@v4` ล็อก wrangler ไว้ที่รุ่น 4.158.0 ด้วยคำสั่ง `deploy --config wrangler.toml` (อ่านไฟล์ตั้งค่านี้ไฟล์เดียว)
   - เหตุผล: `REPO_TOKEN` push ไฟล์ใน `content-admin/` ได้ และการ push ทำให้ workflow นี้ทำงาน แต่ `REPO_TOKEN` แก้ workflow ไม่ได้และอนุมัติการนำขึ้นไม่ได้ หากไม่มีการอนุมัติและการตรวจนี้ การแก้เช่นนั้นจะเปลี่ยนชื่อ Worker (แล้วได้รหัสลับของ Worker อื่นในบัญชีเดียวกัน) เพิ่ม route หรือรันคำสั่งของตนข้างโทเค็น Cloudflare ได้
   - **หลังแก้ `wrangler.toml` หรือ `package.json`** (เช่น ใส่ `ACCESS_TEAM_DOMAIN` และ `ACCESS_AUD`) ต้องแก้ค่า `PINS` ใน workflow ใน push เดียวกัน: `shasum -a 256 content-admin/wrangler.toml content-admin/package.json` ชุดทดสอบ `test/deploy-workflow.test.mjs` จะไม่ผ่านจนกว่าค่าตรงกัน
   - งานค้าง: ล็อก `actions/checkout`, `actions/setup-node` และ `cloudflare/wrangler-action` ด้วย commit SHA เต็ม 40 ตัว (ทำเมื่อแก้ workflow ครั้งถัดไปในที่ที่ตรวจ SHA ได้)

ข้อควรรู้

- commit ของผู้แก้ไขแตะเฉพาะ `content/` และ `assets/images/teachers/` จึงไม่ทำให้ workflow นี้ทำงาน
- workflow ของ GitHub Pages ไม่เผยแพร่ `content-admin/`
- **Worker commit ลง `main` เองด้วย** ก่อน push จากเครื่องทุกครั้ง ให้รัน `git pull --rebase` ก่อน

การตั้งค่า

- **ค่าสาธารณะ** อยู่ใน `wrangler.toml` `[vars]`
  - `ACCESS_TEAM_DOMAIN` และ `ACCESS_AUD` ว่างไว้จนกว่าผู้ดูแลจะส่งค่าจาก SETUP-TH.md ขั้นที่ 4
  - ใส่ค่า แก้ค่า `PINS` ของ `wrangler.toml` ใน workflow แล้ว commit แล้ว push จากนั้นแจ้งผู้ดูแลให้กดอนุมัติ
  - ระหว่างที่ยังว่าง ทุกคำขอได้ 503 `not_configured`
- **รหัสลับ** `REPO_TOKEN` และ `EDITOR_EMAILS` ใส่ใน Cloudflare dashboard เป็นชนิด Secret
  - `wrangler deploy` ไม่ลบ Secret
  - แต่จะเขียนทับตัวแปรชนิด Text ที่ตั้งใน dashboard ด้วยค่าจาก `[vars]`
- `compatibility_date = "2026-04-01"`
  - รองรับโดย wrangler 4.158.0 (workerd 1.20261104.1)
  - หลัง `cache_option_enabled` (2024-11-11) ซึ่งจำเป็นสำหรับ `cache: 'no-store'`
  - ก่อนวันที่ `nodejs_compat` เปิดเป็นค่าเริ่มต้น (2026-08-04)
- `[observability]` เปิดไว้เฉพาะบันทึกของโค้ดเอง ส่วน `invocation_logs = false` ปิดบันทึกคำขออัตโนมัติ
  - เหตุผล: header ของคำขอมีอีเมลและโทเค็นของ Access
  - หลังนำขึ้น ให้ดู CPU time ของการอัปโหลดและเปลี่ยนรูปจริงใน Workers Observability (แผน Free ให้ 10 ms ต่อคำขอ) ถ้าใกล้ 10 ms บ่อย ให้พิจารณาแผน Paid
- Durable Object `AuditLog` ใช้ migration `v1` แบบ `new_sqlite_classes` ซึ่งแผน Free รองรับ
  - เอกสารปัจจุบันของ Cloudflare แนะนำรูปแบบ `exports` สำหรับ Worker ใหม่
  - ย้ายไปภายหลังได้โดยไม่ต้องย้ายข้อมูล แต่ย้อนกลับไม่ได้

## ย้อนกลับ (rollback)

- **เนื้อหาผิด**
  - แก้กลับในระบบ วิธีนี้เร็วที่สุด
  - หรือ `git revert <sha>` ของ commit นั้นแล้ว push ลิงก์ commit อยู่ในแท็บประวัติการแก้ไข
  - ถ้าข้อมูลที่ไม่ควรเปิดเผยหลุดขึ้นไป อย่าลืมว่า repository เป็นสาธารณะ ฉบับเดิมยังอยู่ในประวัติ git
- **โค้ดของ Worker ผิด**
  - Cloudflare dashboard › Workers & Pages › `kammathan-content-admin` › **Deployments** › ⋯ ที่รุ่นก่อนหน้า › **Rollback** (ย้อนได้ถึง 100 รุ่นล่าสุด)
  - หรือ revert commit ใน `content-admin/` แล้ว push
  - การย้อนกลับไม่เปลี่ยนค่า Secret และข้ามการเปลี่ยน migration ของ Durable Object ไม่ได้
- **หยุดระบบฉุกเฉิน**
  - ลบ Secret `EDITOR_EMAILS` แล้วกด Deploy ทุกคำขอจะได้ 503 `not_configured`
  - หรือลบโทเค็น GitHub ของระบบ การบันทึกจะหยุดทันที (ได้ 502 `github_auth`)
  - ถ้าสงสัยว่า `REPO_TOKEN` รั่ว: ลบโทเค็นที่ GitHub ทันที และอย่าอนุมัติการนำขึ้นที่ไม่ได้คาดไว้ (Reject)

## เปลี่ยนโทเค็น (rotation)

- **`REPO_TOKEN`** (GitHub fine-grained token: เฉพาะ repository นี้, Contents อ่านและเขียน, หมดอายุ 365 วัน)
  1. สร้างใหม่ตาม SETUP-TH.md ขั้นที่ 8
  2. ใส่ค่าใหม่ใน Worker แล้วกด Deploy
  3. ทดลองบันทึก 1 ครั้ง
  4. ลบโทเค็นเดิม
  - ถ้ารั่ว ให้ลบที่ GitHub ก่อนทันที แล้วจึงสร้างใหม่
- **`CLOUDFLARE_API_TOKEN`** (account API token เก็บใน Environment secrets ของ `content-admin`)
  - การนำขึ้นครั้งแรกต้องใช้ Workers Admin (สร้าง Worker) และ Workers Routes Edit เฉพาะ zone kammathanclub.com
  - หลังนำขึ้นครั้งแรก ลดสิทธิ์เป็น Specified Workers › `kammathan-content-admin` › Editor และ Workers Routes Edit (SETUP-TH.md ขั้นที่ 7) เอกสารของ Cloudflare ระบุว่า Custom Domain ยังไม่รองรับสิทธิ์ราย Worker ถ้าการนำขึ้นครั้งถัดไปไม่ผ่าน ให้กลับไปใช้ Admin การอนุมัติและการตรวจไฟล์ยังคุ้มครองอยู่
  1. สร้างใหม่หรือกด Roll
  2. อัปเดต Environment secret ใน GitHub
  3. ลบโทเค็นเดิม
