/* =====================================================================
   วารสารวิชาการ (หน้า journals.html)
   เพิ่มวารสารใหม่: คัดลอกรายการทั้งก้อน { ... } แล้วแก้ข้อมูล ใส่เฉพาะข้อมูลที่ตรวจได้จากเว็บไซต์ของวารสาร
   (ช่องไหนไม่รู้ ให้ลบบรรทัดนั้นทิ้ง หน้าเว็บจะไม่แสดงช่องนั้น)

   - name, nameEn     ชื่อวารสารภาษาไทย / อังกฤษ
   - office           ที่ตั้งของวารสารหรือกองบรรณาธิการ ตามหน้าติดต่อของวารสาร
   - issn, frequency  เลข ISSN และกำหนดออก
   - field, tci       สาขาของวารสาร และกลุ่มในฐานข้อมูล TCI (ถ้าวารสารแสดงไว้)
   - scope            ขอบเขตของวารสาร สรุปด้วยถ้อยคำของชมรมเอง
   - related          บทความในวารสารนี้ที่เกี่ยวกับชมรม
                      { title, href } = ลิงก์ในเว็บไซต์ชมรม   { title, url } = ลิงก์ไปเว็บไซต์ของวารสาร
   - links            ลิงก์ที่เป็นประโยชน์บนเว็บไซต์ของวารสาร { label, url }
   - url, currentUrl, archiveUrl   หน้าแรก ฉบับปัจจุบัน และฉบับย้อนหลังของวารสาร
   - checked          วันที่ตรวจข้อมูล (ปี ค.ศ. รูปแบบ YYYY-MM-DD)
   -------------------------------------------------------------------
   ไฟล์นี้แก้ไขผ่านระบบผู้ดูแลเนื้อหา (content-admin) ระบบจะเขียนไฟล์ใหม่ทั้งไฟล์ทุกครั้งที่บันทึก
   หากจำเป็นต้องแก้ด้วยมือ ข้อมูลหลังเครื่องหมาย = ต้องเป็น JSON ที่ถูกต้องเท่านั้น คือ
     - ชื่อช่องอยู่ในเครื่องหมายคำพูดคู่ เช่น "name"
     - ข้อความใช้เครื่องหมายคำพูดคู่ ("...") เท่านั้น
     - ไม่มีจุลภาค (,) ปิดท้ายก่อน ] หรือ }
     - ไม่มีคอมเมนต์ในรายการ ให้เขียนคำอธิบายไว้ในส่วนหัวนี้
   ตรวจรูปแบบไฟล์หลังแก้ด้วยคำสั่ง node content-admin/tools/content-format.mjs check
   ===================================================================== */
window.JOURNALS = [
  {
    "id": "jmcr",
    "name": "วารสารมณีเชษฐาราม วัดจอมมณี",
    "nameEn": "Journal of Mani Chettha Ram Wat Chommani",
    "office": "วัดจอมมณี อำเภอเมือง จังหวัดหนองคาย",
    "issn": "2774-0455 (ฉบับพิมพ์) · 2774-0978 (ออนไลน์)",
    "frequency": "ปีละ 6 ฉบับ (ทุก 2 เดือน)",
    "field": "มนุษยศาสตร์และสังคมศาสตร์",
    "tci": "TCI กลุ่มที่ 2",
    "language": "ไทย และอังกฤษ",
    "scope": "รับบทความวิจัย บทความวิชาการ และบทวิจารณ์หนังสือ ด้านศาสนาและปรัชญา วัฒนธรรมและประเพณีท้องถิ่น รัฐศาสตร์ รัฐประศาสนศาสตร์ การศึกษา สังคมวิทยาและมานุษยวิทยา รวมถึงงานสหวิทยาการ เพื่อสนับสนุนการศึกษาและการวิจัยของมหาวิทยาลัยสงฆ์ คณะสงฆ์ไทย และหน่วยงานอื่น ทุกบทความผ่านการประเมินโดยผู้ทรงคุณวุฒิแบบไม่เปิดเผยชื่อทั้งผู้เขียนและผู้ประเมิน",
    "related": [
      {
        "title": "แนวทางการบูรณาการกิจกรรมชมรมพุทธธรรมกรรมฐานเข้ากับการจัดการเรียนการสอนในระดับมหาวิทยาลัยฯ (ปีที่ 9 ฉบับที่ 3, 2569)",
        "href": "academic.html#jmcr-9-3-836"
      }
    ],
    "links": [
      {
        "label": "เกี่ยวกับวารสาร",
        "url": "https://so07.tci-thaijo.org/index.php/JMCR/about"
      },
      {
        "label": "กองบรรณาธิการ",
        "url": "https://so07.tci-thaijo.org/index.php/JMCR/about/editorialTeam"
      },
      {
        "label": "คำแนะนำสำหรับผู้เขียน",
        "url": "https://so07.tci-thaijo.org/index.php/JMCR/Guide"
      },
      {
        "label": "การส่งบทความ",
        "url": "https://so07.tci-thaijo.org/index.php/JMCR/about/submissions"
      },
      {
        "label": "ติดต่อวารสาร",
        "url": "https://so07.tci-thaijo.org/index.php/JMCR/about/contact"
      }
    ],
    "url": "https://so07.tci-thaijo.org/index.php/JMCR/index",
    "currentUrl": "https://so07.tci-thaijo.org/index.php/JMCR/issue/current",
    "archiveUrl": "https://so07.tci-thaijo.org/index.php/JMCR/issue/archive",
    "checked": "2026-11-29"
  },
  {
    "id": "jgsr",
    "name": "วารสารบัณฑิตศึกษาปริทรรศน์",
    "nameEn": "Journal of Graduate Studies Review",
    "office": "มหาวิทยาลัยมหาจุฬาลงกรณราชวิทยาลัย จังหวัดพระนครศรีอยุธยา",
    "issn": "3088-1110 (ออนไลน์)",
    "frequency": "ปีละ 3 ฉบับ (ม.ค.–เม.ย. / พ.ค.–ส.ค. / ก.ย.–ธ.ค.)",
    "field": "พระพุทธศาสนาและปรัชญา",
    "scope": "รับบทความวิจัย บทความวิชาการ และบทวิจารณ์หนังสือด้านพระพุทธศาสนาและปรัชญา บทความวิจัยและบทความวิชาการผ่านการประเมินโดยผู้ทรงคุณวุฒิอย่างน้อย 2 ท่าน แบบไม่เปิดเผยชื่อทั้งสองฝ่าย",
    "related": [
      {
        "title": "การศึกษาปัจจัยที่ทำให้เยาวชนสนใจการปฏิบัติธรรม ของกลุ่มพุทธธรรมกรรมฐาน (ปีที่ 20 ฉบับที่ 2, 2567)",
        "url": "https://so02.tci-thaijo.org/index.php/JGSR/article/view/264499"
      }
    ],
    "links": [
      {
        "label": "เกี่ยวกับวารสาร",
        "url": "https://so02.tci-thaijo.org/index.php/JGSR/about"
      },
      {
        "label": "กองบรรณาธิการ",
        "url": "https://so02.tci-thaijo.org/index.php/JGSR/about/editorialTeam"
      },
      {
        "label": "การส่งบทความ",
        "url": "https://so02.tci-thaijo.org/index.php/JGSR/about/submissions"
      },
      {
        "label": "ติดต่อวารสาร",
        "url": "https://so02.tci-thaijo.org/index.php/JGSR/about/contact"
      }
    ],
    "url": "https://so02.tci-thaijo.org/index.php/JGSR/index",
    "currentUrl": "https://so02.tci-thaijo.org/index.php/JGSR/issue/current",
    "archiveUrl": "https://so02.tci-thaijo.org/index.php/JGSR/issue/archive",
    "checked": "2026-11-29"
  }
];
