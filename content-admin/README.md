# ระบบผู้ดูแลเนื้อหา (content admin)

บันทึกสำหรับผู้ดูแลระบบและนักพัฒนา

ระบบนี้ให้ผู้แก้ไขของชมรมปรับเนื้อหาของเว็บไซต์ได้เองที่ <https://admin.kammathanclub.com>

| แท็บ | ไฟล์ | หน้าเว็บ |
|---|---|---|
| ครูบาอาจารย์ | `content/teachers.js` และรูปใน `assets/images/teachers/` | teachers.html, teacher.html |
| บทความวิชาการ | `content/academic.js` | academic.html |
| วารสารชมรม | `content/club-journal.js` และภาพปกใน `assets/images/journals/` (README หลักข้อ 3.7.1) | journals.html |
| วารสารวิชาการ | `content/journals.js` | journals.html |
| สื่อธรรมะ | `content/media.js` (ลิงก์ YouTube) | media.html |
| กิจกรรม | `content/activities.js` | activities.html และหน้าแรก |
| บทความธรรมะ | `content/articles.js` | dhamma.html, article.html และหน้าแรก |
| พุทธพจน์ | `content/teachings.js` | หน้าแรก |

หน้าที่ข้อความอยู่ใน HTML (about.html, kammathan.html, contact.html) และการตั้งค่าใน `content/site.js` ยังแก้ผ่านระบบนี้ไม่ได้

วารสารชมรมแต่ละฉบับบันทึกพร้อมภาพปก 2 ขนาด (`<id>-906.jpg` และ `<id>-453.jpg`) ใน commit เดียว หน้าระบบตัดและย่อภาพปกจากภาพที่ผู้แก้ไขเลือก ส่วน Worker ตรวจว่าเป็น JPEG ขนาดตรงและไม่เกิน 300 KB ต่อไฟล์ การลบฉบับลบภาพปกทั้ง 2 ไฟล์ใน commit เดียวกัน รายละเอียดอยู่ใน DESIGN.md §11.1

- เข้าสู่ระบบด้วยอีเมลผ่าน Cloudflare Access (รหัสยืนยันทางอีเมล ไม่มีรหัสผ่าน)
- Cloudflare Worker `kammathan-content-admin` ตรวจโทเค็นของ Access ซ้ำ และตรวจรายชื่อ `EDITOR_EMAILS`
- ทุกการบันทึกเป็น commit เดียวบน `main` ผ่าน GitHub API จากนั้น workflow เดิมนำเว็บขึ้น GitHub Pages ในราว 2 นาที แต่เบราว์เซอร์และแคชของ GitHub Pages (CDN) อาจส่งหน้าเดิมได้นานถึง 10 นาที หน้าระบบจึงบอกผู้แก้ไขว่าเว็บไซต์จะอัปเดตภายในราว 2–10 นาที
- ระบบแยกจากกระดานสนทนาธรรม (`backend/`) โดยสิ้นเชิง ไม่ใช้โค้ด การเข้าสู่ระบบ หรือข้อมูลร่วมกัน
- ไม่มี dependency ภายนอก

รายการตัวอย่าง (`sample: true`) ของสื่อธรรมะ กิจกรรม และบทความธรรมะ มีช่อง "เนื้อหาตัวอย่าง" ให้ผู้แก้ไขเปลี่ยนเป็นเนื้อหาจริงของชมรม เมื่อบันทึกเป็นเนื้อหาจริงแล้ว ช่องนี้จะไม่แสดงอีก (เปลี่ยนกลับเป็นตัวอย่างในระบบไม่ได้) ส่วนรายการที่สร้างในระบบได้ `sample: false` เสมอ

ค่าบางอย่างของเว็บไซต์อยู่ในโค้ดของระบบด้วย (`public/rules.js`) ถ้าเปลี่ยนที่เว็บไซต์ ต้องแก้ที่นี่ใน push เดียวกัน แล้วนำระบบขึ้นใหม่ (ต้องรอเจ้าของ repository อนุมัติ) `test/kinds.test.mjs` ตรวจว่าตรงกันเมื่อนำระบบขึ้น ส่วนการนำเว็บไซต์ขึ้นไม่ได้ตรวจ ถ้าแก้เฉพาะหน้าเว็บ การนำระบบขึ้นครั้งถัดไปจะไม่ผ่านจนกว่าจะแก้ให้ตรงกัน

- `ARTICLE_TOPICS` ตัวเลือกหัวข้อบทความ ต้องเท่ากับ `topics` ใน `content/site.js`
- `LINKED_ENTRIES` รายการที่หน้า `*.html` ของเว็บไซต์ลิงก์มาถึงด้วยรหัส (`article.html?id=`, `teacher.html?id=`, `academic.html#`, `journals.html#`) ได้แก่ บทความ `buddho-meditation` (หน้าแรก) และบทความวิชาการ `jmcr-9-3-836` (kammathan.html) ระบบไม่ยอมให้ลบรายการเหล่านี้ (409 `linked`) และหน้าระบบแสดงเหตุผลแทนปุ่มลบ
- `SITE_PAGES` หน้าที่ลิงก์ "บทความเกี่ยวกับชมรม" ของวารสารชี้ไปได้ (ลิงก์ที่บันทึกไว้แล้วใช้ต่อได้แม้ไม่อยู่ในรายการ)

เอกสารที่เกี่ยวข้อง

- [docs/DESIGN.md](docs/DESIGN.md) สัญญาการออกแบบ: API, รหัสข้อผิดพลาด, กฎข้อมูล, ลำดับการเขียน GitHub และ header ความปลอดภัย
- [SETUP-TH.md](SETUP-TH.md) คู่มือตั้งค่าสำหรับอาสาสมัคร (ทำบนโทรศัพท์ได้)

## โครงสร้างโฟลเดอร์

```
src/        โค้ดของ Worker (index.js คือจุดเริ่ม, app.js คือลำดับการตรวจคำขอ)
public/     หน้าระบบสำหรับผู้แก้ไข (HTML, CSS, JS ไม่มีขั้น build)
            rules.js คือการทำข้อความให้เป็นรูปแบบเดียวกัน (normalization) กฎลิงก์ รหัสลับ และรหัสที่จองไว้
            รวมทั้ง HTML ที่ Worker เก็บ ทั้งย่อหน้าประวัติ (textToParagraphs) และเนื้อหาบทความ (articleTextToHtml)
            และค่าที่ต้องตรงกับเว็บไซต์ (ARTICLE_TOPICS, LINKED_ENTRIES, SITE_PAGES) ใช้ร่วมกันทั้งหน้าระบบและ Worker
            กฎของวารสารชมรมอยู่ที่นี่ด้วย (CLUB_JOURNAL_MONTHS, รหัสฉบับ, ปี พ.ศ. และลิงก์ไฟล์ใน assets/)
            form-diff.js คือการเทียบค่าในฟอร์ม (ช่องที่แก้ และข้อความประวัติหรือเนื้อหาบทความที่ถือว่าไม่ได้แก้)
dev/        เซิร์ฟเวอร์ทดลองในเครื่อง และของจำลอง (GitHub, Access, บันทึกประวัติ)
test/       ชุดทดสอบ (node:test) และ test/fixtures/ สำเนาไฟล์เนื้อหาทั้ง 8 ไฟล์ที่ตรึงไว้
            (teachers.js และ academic.js วันที่ 30 พ.ย. 2569 อีก 5 ไฟล์วันที่ 5 ธ.ค. 2569 และ club-journal.js วันที่ 7 ธ.ค. 2569)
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
- GitHub จำลองเริ่มจากไฟล์เนื้อหาทั้ง 8 ไฟล์ใน `content/` และรูปใน `assets/images/teachers/` กับ `assets/images/journals/` ของเครื่อง
- **การบันทึกอยู่ในหน่วยความจำเท่านั้น** ไม่แก้ไฟล์ใน repository และไม่ติดต่อ GitHub จริง
- กด Ctrl+C เพื่อหยุด

ตัวเลือก

- `DEV_EMAIL=other@example.com` จำลองผู้ที่เข้าสู่ระบบแล้วแต่ไม่มีสิทธิ์แก้ไข (ได้ 403 `not_editor`)
- `DEV_EMAIL=none` จำลองคำขอที่ไม่มีโทเค็นของ Access (ได้ 401 `unauthenticated`)
- `PORT=0` ใช้พอร์ตว่างใดก็ได้ ระบบจะพิมพ์ที่อยู่ให้

รูปบนหน้าระบบโหลดจาก `SITE_URL` ซึ่งในโหมดนี้คือ <http://localhost:8765> ให้เปิดเว็บไซต์ด้วย `node tools/serve.js` ควบคู่กัน รูปที่อัปโหลดในโหมดทดลองอยู่ใน GitHub จำลองเท่านั้น จึงไม่แสดง ยกเว้นภาพปกวารสารชมรมที่เพิ่งบันทึก ซึ่งหน้าระบบแสดงจากภาพในเบราว์เซอร์จนกว่าจะโหลดหน้าใหม่ (ระบบจริงก็ทำแบบนี้ เพราะเว็บไซต์เปลี่ยนภาพภายในราว 2–10 นาที)

## ทดสอบ

```bash
node content-admin/tools/run-tests.mjs              # ทุกไฟล์ใน test/
node content-admin/tools/run-tests.mjs api auth     # เฉพาะไฟล์ที่ชื่อมีคำว่า api หรือ auth
node content-admin/tools/content-format.mjs check   # ตรวจไฟล์เนื้อหาทั้ง 8 ไฟล์
```

- `check` แจ้ง `FAIL` และจบด้วย exit 1 เฉพาะเมื่ออ่านไฟล์ไม่ได้ หรือ codec (`src/codec.js`) parse ไฟล์ไม่ได้ ซึ่งระบบทำงานกับไฟล์นั้นไม่ได้เลย ข้อความ FAIL แนะนำให้รัน `content-format.mjs convert` ถ้าไฟล์ยังเป็น JavaScript แบบเดิม
- นอกนั้นเป็น `WARN` ซึ่งไม่เปลี่ยน exit code: ไฟล์จัดบรรทัดต่างจากรูปแบบมาตรฐาน (บอกบรรทัดแรกที่ต่าง ระบบเขียนไฟล์ใหม่เมื่อบันทึกครั้งถัดไป) หัวไฟล์ไม่มีข้อความเรื่องระบบผู้ดูแลเนื้อหา (`ADMIN_LINES`) รหัสไม่ถูกหรือซ้ำ (ระบบบันทึกหรือลบรายการนั้นไม่ได้) และรายการที่ระบบบันทึกไม่ได้ตามที่เป็นอยู่ (พร้อมช่องที่ต้องแก้) หรือจะเขียนใหม่เมื่อบันทึกครั้งถัดไป
- workflow ของ GitHub Pages (ขั้น *Check the content files the admin edits*) และ workflow ของระบบนี้รัน `check` ทั้งคู่ ในผลของ `check` มีเพียง `FAIL` ที่หยุดการนำขึ้น
- ชุดทดสอบตรวจไฟล์เนื้อหาจริงเฉพาะสิ่งที่เว็บไซต์และระบบต้องใช้อ่านไฟล์ (codec อ่านได้ เบราว์เซอร์เห็นข้อมูลเดียวกัน ผ่าน `node --check` และ `check` ไม่มี `FAIL`) เนื้อหาที่ผู้แก้ไขเปลี่ยน หรือการแก้ด้วยมือที่ระบบยังอ่านได้ จึงไม่ทำให้การนำระบบขึ้นติดขัด การบันทึกผ่านระบบทดสอบกับสำเนาใน `test/fixtures/`
- `test/kinds.test.mjs` ทดสอบวารสาร สื่อธรรมะ กิจกรรม บทความธรรมะ และพุทธพจน์ (กฎของแต่ละชนิด เนื้อหาบทความ เนื้อหาตัวอย่าง ค่าเดิมที่ไม่อยู่ในตัวเลือก และ API) และอ่านไฟล์จริงของเว็บไซต์ด้วย: `topics` ใน `content/site.js` ต้องเท่ากับ `ARTICLE_TOPICS` ทุกหน้าใน `SITE_PAGES` ต้องมีอยู่ ลิงก์ในหน้า `*.html` ที่โฟลเดอร์หลักต้องตรงกับ `LINKED_ENTRIES` ทั้งสองทาง และรหัสที่เขียนไว้ใน academic.html, journals.html, สคริปต์ของสองหน้านี้ และ `js/main.js` ต้องเป็นรหัสที่บทความวิชาการหรือวารสารใหม่ตั้งไม่ได้
- ไฟล์เดียวกันสร้างคำขอบันทึกที่ใหญ่ที่สุดที่ผ่านการตรวจของทุกชนิด (ทุกช่องยาวสุดเป็นภาษาไทย ทุกลิงก์ 2,000 ตัวอักษร) แล้วตรวจว่าเล็กกว่า 80% ของ `WRITE_BODY_LIMIT` (600,000 ไบต์): ครูบาอาจารย์ราว 401 KB และวารสารซึ่งใหญ่ที่สุดราว 452 KB
- `test/club-journal.test.mjs` ทดสอบวารสารชมรม: รหัสฉบับ ปี พ.ศ. ช่วงเดือน และลิงก์ ทุกฉบับในสำเนาวันที่ 7 ธ.ค. 2569 บันทึกซ้ำได้โดยไม่เปลี่ยน และ API ตั้งแต่ต้นจนจบ (ภาพปก 2 ขนาดใน commit เดียวกับข้อมูล ขนาดและชนิดของภาพ การแก้โดยไม่ส่งภาพปก การส่งซ้ำ ลิงก์ไฟล์ใน `assets/` ที่ต้องมีอยู่จริง และการลบพร้อมภาพปก) คำขอบันทึกวารสารชมรมใช้ขีดจำกัด `PHOTO_BODY_LIMIT` (1,000,000 ไบต์) เพราะมีภาพปก ไฟล์นี้ตรวจว่าคำขอที่ใหญ่ที่สุด (ภาพปก 2 ไฟล์ ไฟล์ละ 300 KB และทุกช่องยาวสุด) ราว 826 KB เล็กกว่า 90% ของขีดจำกัดนั้น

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

- commit ของผู้แก้ไขแตะเฉพาะ `content/`, `assets/images/teachers/` และ `assets/images/journals/` จึงไม่ทำให้ workflow นี้ทำงาน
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
