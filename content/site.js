/* =====================================================================
   ข้อมูลตั้งค่าเว็บไซต์
   แก้ไขไฟล์นี้เพื่อเปลี่ยนชื่อ ลิงก์ เมนู หัวข้อธรรมะ และการแสดงเนื้อหาตัวอย่าง
   ===================================================================== */
window.SITE = {
  name: "ชมรมญาติธรรม พุทธธรรมกรรมฐาน",
  nameLine1: "ชมรมญาติธรรม",
  nameLine2: "พุทธธรรมกรรมฐาน",
  tagline: "เรียนรู้ธรรมะ ฝึกใจให้สงบ ร่วมสร้างประโยชน์แก่สังคม",

  // คำอธิบายชมรมตามที่ปรากฏบนเพจ Facebook (ตรวจสอบเมื่อ 5 พฤศจิกายน 2569)
  description: "ชมรมอิสระทำกิจกรรมด้านพระพุทธศาสนา เผยแผ่หลักธรรมคำสอนพระกรรมฐานสายหลวงปู่มั่น ภูริทัตโต รวมถึงกิจกรรมจิตอาสาและสาธารณะประโยชน์",
  category: "องค์กรไม่แสวงหาผลกำไร",

  // ลิงก์เพจ Facebook (ลิงก์แชร์ที่ชมรมให้มา และลิงก์ตรงของเพจ)
  facebookUrl: "https://www.facebook.com/share/18MSoWDR1o/",
  facebookDirectUrl: "https://www.facebook.com/profile.php?id=61585955151482",
  facebookLabel: "เพจ Facebook ชมรมญาติธรรม พุทธธรรมกรรมฐาน",

  // โลโก้: เมื่อได้รับไฟล์โลโก้จริง ให้วางไว้ใน assets/images/ แล้วแก้ path ด้านล่าง
  // และเปลี่ยน logoIsPlaceholder เป็น false
  logo: "assets/images/logo.png",
  logoIsPlaceholder: false,

  // true  = แสดงเนื้อหาตัวอย่างพร้อมป้าย "ตัวอย่าง" (ใช้ระหว่างจัดทำเว็บไซต์)
  // false = ซ่อนเนื้อหาตัวอย่างทั้งหมด (ใช้เมื่อเผยแพร่จริง)
  showSampleContent: true,

  nav: [
    { href: "index.html",      label: "หน้าแรก",              page: "home" },
    { href: "about.html",      label: "ชมรมญาติธรรมฯ",        page: "about" },
    { href: "kammathan.html",  label: "ชมรมพุทธธรรมกรรมฐาน",   page: "kammathan" },
    { href: "teachers.html",   label: "ครูบาอาจารย์",          page: "teachers" },
    { href: "academic.html",   label: "บทความวิชาการ",         page: "academic" },
    { href: "journals.html",   label: "วารสารวิชาการ",         page: "journals" },
    { href: "media.html",      label: "สื่อธรรมะ",             page: "media" },
    { href: "activities.html", label: "กิจกรรมและจิตอาสา",     page: "activities" },
    { href: "contact.html",    label: "ติดต่อเรา",             page: "contact" }
  ],

  // หัวข้อสำหรับตัวกรองในคลังธรรมะ (ต้องตรงกับค่า topic ในบทความ)
  topics: ["ศีล", "สมาธิ", "ปัญญา", "การเจริญสติ", "ธรรมะในชีวิตประจำวัน"],

  footerNote: "เว็บไซต์นี้จัดทำขึ้นเพื่อเผยแผ่ธรรมะเป็นธรรมทาน และไม่มีการรับบริจาคออนไลน์"
};
