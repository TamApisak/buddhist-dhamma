/* =====================================================================
   วารสาร (journals.html)
   - วารสารของชมรม (content/club-journal.js): ฉบับล่าสุดในส่วนหัวของหน้า ชั้นหนังสือแยกตามปีที่
     และกรอบดูปกขนาดใหญ่ พร้อมปุ่มฉบับก่อนหน้า/ถัดไป
   - วารสารวิชาการที่ตีพิมพ์บทความเกี่ยวกับชมรมพุทธธรรมกรรมฐาน (content/journals.js) การ์ดละวารสาร
     พร้อมรายละเอียดแบบเปิด-ปิด
   ===================================================================== */
(function () {
  'use strict';
  var S = window.Site; if (!S) return;
  var esc = S.esc, I = S.ICONS;
  var NEW_TAB = '<span class="visually-hidden"> (เปิดในแท็บใหม่)</span>';
  var DOWNLOAD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 19h14"/></svg>';
  var NBSP = '\u00a0';   // ช่องว่างแบบไม่ตัดบรรทัด
  var WJ = '\u2060';     // ตัวเชื่อมที่มองไม่เห็น: ไม่ให้ตัดบรรทัดระหว่างข้อความกับไอคอนที่ตามมา
  // ภาพปกทุกฉบับสัดส่วน 906 × 1280 ตั้งชื่อตามรหัสฉบับ: assets/images/journals/<id>-453.jpg และ <id>-906.jpg
  var COVER_DIR = 'assets/images/journals/';
  var W = 906, H = 1280;
  // sizes = ความกว้างของปกที่ขนาดตัวอักษรปกติ (css/journals.css)
  // ปกฉบับล่าสุดในส่วนหัว (.cj-feature-media): จอกว้างตั้งแต่ 960 px กว้างไม่เกิน 23rem = 414 px (จอ 960–1180 px แคบกว่านี้เล็กน้อย)
  // จอที่เล็กกว่ากว้าง min(64vw, 17.5rem = 315 px)
  var HERO_SIZES = '(min-width: 960px) 414px, (min-width: 493px) 315px, 64vw';
  // ปกบนชั้น (.cj-shelf-item): แถวละ 2 เล่มบนจอแคบ แถวละ 4 เล่มเมื่อกรอบกว้างตั้งแต่ 600 px (จอราว 645 px)
  // ทุกเล่มเรียงแถวเดียวเมื่อกรอบกว้างตั้งแต่ 960 px (จอราว 1000 px) และกว้างสุดราว 210 px
  var SHELF_SIZES = '(min-width: 1250px) 210px, (min-width: 1000px) 17vw, (min-width: 645px) 22vw, 45vw';

  /* ---------- ตัวช่วยจัดบรรทัดข้อความภาษาไทย ---------- */
  function nw(s) { return '<span class="cj-nw">' + esc(s) + '</span>'; }
  function kw(html) { return '<span class="cj-kw">' + html + '</span>'; }
  // ช่วงเดือนขึ้นบรรทัดใหม่ได้เฉพาะหลังขีด เช่น "มกราคม–" / "มีนาคม 2570"
  function monthsHtml(m, year) {
    var p = String(m).split('–');
    var tail = year ? ' ' + year : '';
    if (p.length !== 2) return nw(m + tail);
    return nw(p[0] + '–') + '<wbr>' + nw(p[1] + tail);
  }
  // ตัวเลขติดกับคำหน้า/หลัง เช่น "ปีละ 6 ฉบับ" ไม่ให้ตัวเลขค้างท้ายบรรทัด
  function glue(s) { return String(s == null ? '' : s).replace(/ (?=\d)/g, NBSP).replace(/(\d) /g, '$1' + NBSP); }
  // ช่วงเดือนแบบย่อ เช่น "ม.ค.–เม.ย." อยู่ในบรรทัดเดียวกัน ไม่ตัดหลังขีด
  function ranges(html) {
    return String(html).replace(/[^\s\/()]+–[^\s\/()]+/g, function (m) { return '<span class="cj-nw">' + m + '</span>'; });
  }
  // ชื่อบทความ: วงเล็บท้ายชื่อ เช่น "(ปีที่ 9 ฉบับที่ 3, 2569)" อยู่ด้วยกันเมื่อพอดีบรรทัด
  // ถ้าไม่พอ ขึ้นบรรทัดใหม่ก่อนคำว่า "ฉบับที่" ได้ ("(ปีที่ 9 / ฉบับที่ 3, 2569)") ไม่ตัดกลางคำเป็น "ฉบับ / ที่ 3"
  // tail (ไอคอนลิงก์ภายนอก) ติดกับคำสุดท้ายเสมอ ไม่ตกไปอยู่บรรทัดใหม่ตามลำพัง
  function titleHtml(t, tail) {
    var s = String(t || ''), m = /^(.*?)\s*(\([^()]*\d[^()]*\))$/.exec(s);
    tail = tail || '';
    if (!m) return names(esc(s)) + tail;
    // แบ่งวงเล็บตรงช่องว่างที่ตามด้วยตัวอักษร ช่องว่างหน้าตัวเลขเปลี่ยนเป็นช่องว่างแบบไม่ตัดบรรทัด
    var units = m[2].split(/\s+(?=[^\s\d])/).map(function (u) { return u.replace(/ (?=\d)/g, NBSP); });
    var last = units.pop();
    return names(esc(m[1])) + ' ' + kw(units.map(function (u) { return kw(esc(u)); })
      .concat(kw('<span class="cj-nw">' + esc(last) + tail + '</span>')).join(' '));
  }
  // ข้อความภาษาไทยที่เว้นวรรคแบ่งวลีไว้แล้ว (เช่น คำบรรยายภาพปก ที่ตั้งของวารสาร): ขึ้นบรรทัดใหม่ตรงช่องว่าง ไม่ตัดกลางวลี
  function phrases(t) { return String(t || '').split(/\s+/).filter(Boolean).map(function (w) { return kw(names(esc(w))); }).join(' '); }
  // คำที่เบราว์เซอร์มักตัดกลางคำ เช่น "พุทธ / ธรรมกรรมฐาน" "มหาวิทยา / ลัยฯ" "บูรณา / การ" "ปฏิบัติ / ธรรม" "เข้า / กับ"
  // "การเรียนการ / สอน" "พระพุทธ / ศาสนา" "บท / วิจารณ์" "ผู้ / เขียน" "หน่วย / งาน" "ไม่เปิด / เผย" "สห / วิทยาการ"
  // "บทความ / วิชาการ" "ท้อง / ถิ่น" "มหาวิทยาลัย / สงฆ์" "อย่าง / น้อย" "การ / วิจัย" "ทั้ง / สองฝ่าย"
  // และ "ของ / กลุ่ม" ให้อยู่ด้วยกัน
  // ชื่อมหาวิทยาลัยที่ยาวกว่าบรรทัดบนมือถือ อยู่ด้วยกันเมื่อพอดีบรรทัด ถ้าไม่พอขึ้นบรรทัดใหม่ได้เฉพาะรอยต่อ
  // มหาวิทยาลัย | มหาจุฬาลงกรณ | ราชวิทยาลัย
  var KEEP = /มหาวิทยาลัย(มหาจุฬาลงกรณ|มหามกุฏ)ราชวิทยาลัย|พุทธธรรมกรรมฐาน|มหาวิทยาลัย(?:สงฆ์|ฯ)?|(?:การ)?ปฏิบัติธรรม|(?:การ)?บูรณาการ|เข้ากับ|การเรียนการสอน|พระพุทธศาสนา|ทุกบทความ|บทความ(?:วิชาการ|วิจัย)|บทวิจารณ์|ผู้ทรงคุณวุฒิ|(?:ผู้|การ)ประเมิน|ผู้เขียน|ผู้สนใจ|(?:ไม่)?เปิดเผย|หน่วยงาน|การศึกษา|การวิจัย|สหวิทยาการ|ท้องถิ่น|รวมถึง|คณะสงฆ์|อย่างน้อย|ทั้งสองฝ่าย|ของกลุ่ม/g;
  function names(html) {
    return String(html).replace(KEEP, function (m, uni) {
      if (uni) return kw(['มหาวิทยาลัย', uni, 'ราชวิทยาลัย'].map(function (p) { return '<span class="cj-nw">' + p + '</span>'; }).join('<wbr>'));
      return '<span class="cj-nw">' + m + '</span>';
    });
  }

  /* =====================================================================
     วารสารของชมรม
     ===================================================================== */
  // ลิงก์อ่านฉบับเต็ม: ลิงก์ https:// (หรือ http://) หรือที่อยู่ไฟล์ในเว็บไซต์นี้ (เช่น assets/journals/y2-n2.pdf)
  // ลิงก์แบบอื่น (เช่น javascript:) และที่อยู่ที่พาออกไปเว็บไซต์อื่นโดยไม่ได้ขึ้นต้นด้วย https:// ไม่ใช้
  function readLink(v) {
    var s = typeof v === 'string' ? v.trim() : '';
    if (!s) return '';
    try {
      var u = new URL(s, location.href);
      if (/^https?:\/\//i.test(s)) return /^https?:$/.test(u.protocol) ? s : '';
      return u.protocol === location.protocol && u.host === location.host ? s : '';
    } catch (e) { return ''; }
  }
  // สารบัญของฉบับ: เรื่องที่ไม่มีชื่อข้ามไป ผู้เขียนและเลขหน้าไม่มีก็ได้
  function readContents(list) {
    var text = function (v) { return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''; };
    return (Array.isArray(list) ? list : []).map(function (c) {
      return c ? { title: text(c.title), authors: text(c.authors), page: text(c.page) } : null;
    }).filter(function (c) { return c && c.title; });
  }
  // ฉบับที่ข้อมูลไม่ครบ (ไม่มีรหัส ปีที่ หรือฉบับที่) ข้ามไป หน้าเว็บส่วนอื่นยังแสดงได้ รหัสซ้ำใช้รายการแรก
  function readIssues(list) {
    var seen = Object.create(null), out = [];
    (Array.isArray(list) ? list : []).forEach(function (i) {
      if (!i || typeof i.id !== 'string' || !/^[a-z0-9-]+$/.test(i.id) || seen[i.id]) return;
      var volume = Number(i.volume), number = Number(i.number);
      if (!(volume > 0) || !(number > 0)) return;
      seen[i.id] = true;
      out.push({
        id: i.id, volume: volume, number: number,
        year: i.year == null ? '' : String(i.year),
        // ช่วงเดือนที่พิมพ์ด้วยขีดสั้น (-) หรือขีดแบบอื่น แสดงเป็นขีดยาว (–) เสมอ
        months: i.months == null ? '' : String(i.months).trim().replace(/\s*[\-\u2010-\u2014\u2212]\s*/g, '–'),
        scene: i.scene == null ? '' : String(i.scene),
        link: readLink(i.link),
        contents: readContents(i.contents)
      });
    });
    return out;
  }

  function issueName(i) { return 'ปีที่ ' + i.volume + ' ฉบับที่ ' + i.number; }
  function issueNameHtml(i) { return nw('ปีที่ ' + i.volume) + ' ' + nw('ฉบับที่ ' + i.number); }
  function period(i) { return [i.months, i.year].filter(Boolean).join(' '); }
  function altText(i) { return 'ปกวารสาร ' + issueName(i) + ' ' + period(i) + (i.scene ? ': ' + i.scene : ''); }
  function coverSrc(i, w) { return COVER_DIR + i.id + '-' + w + '.jpg'; }
  function coverImg(i, sizes, lazy) {
    var s = esc(coverSrc(i, 453)), l = esc(coverSrc(i, 906));
    return '<img src="' + s + '" srcset="' + s + ' 453w, ' + l + ' 906w" sizes="' + sizes + '"' +
      ' width="' + W + '" height="' + H + '" alt="' + esc(altText(i)) + '"' +
      (lazy ? ' loading="lazy"' : ' fetchpriority="high"') + ' decoding="async">';
  }
  // named: ต่อชื่อฉบับ (ซ่อนไว้สำหรับโปรแกรมอ่านหน้าจอ) เมื่อปุ่มอยู่ในรายการหลายฉบับ ลิงก์แต่ละฉบับจึงชื่อไม่ซ้ำกัน
  // ฉบับที่มีภาพหน้าวารสาร (assets/journals/pages.js) อ่านบนเว็บได้ที่ journal-read.html ในแท็บเดิม
  // ฉบับอื่นที่มีลิงก์ เปิดลิงก์นั้นในแท็บใหม่
  function readerHref(i, pdfPage) {
    var p = window.JOURNAL_PAGES;
    if (!p || !Object.prototype.hasOwnProperty.call(p, i.id) || !(Number(p[i.id].pages) > 0)) return '';
    return 'journal-read.html?id=' + encodeURIComponent(i.id) + (pdfPage ? '#p' + pdfPage : '');
  }
  function readButton(i, cls, named) {
    var reader = readerHref(i);
    var label = I.book + '<span>อ่านฉบับนี้</span>' + (named ? '<span class="visually-hidden"> ' + esc(issueName(i)) + '</span>' : '');
    if (reader) return '<a class="' + cls + '" href="' + esc(reader) + '">' + label + '</a>';
    return '<a class="' + cls + '" href="' + esc(i.link) + '" target="_blank" rel="noopener noreferrer">' + label + NEW_TAB + '</a>';
  }
  // ไฟล์ PDF ในเว็บไซต์นี้ (ลิงก์ไปเว็บอื่นใช้ปุ่มดาวน์โหลดไม่ได้)
  function pdfHref(i) {
    if (!i.link || !/\.pdf$/i.test(i.link)) return '';
    try { return new URL(i.link, location.href).origin === location.origin ? i.link : ''; } catch (e) { return ''; }
  }
  function downloadButton(i, cls, named) {
    var pdf = pdfHref(i);
    if (!pdf) return '';
    return '<a class="' + cls + '" href="' + esc(pdf) + '" download="' + esc('วารสารชมรมญาติธรรม ' + issueName(i) + '.pdf') + '">' +
      DOWNLOAD + '<span>ดาวน์โหลด PDF</span>' + (named ? '<span class="visually-hidden"> ' + esc(issueName(i)) + '</span>' : '') + '</a>';
  }
  // สารบัญ: เลขหน้าที่พิมพ์ในวารสาร + offset (assets/journals/pages.js) = ลำดับหน้าในไฟล์ PDF
  function pdfPageOf(i, printed) {
    var p = window.JOURNAL_PAGES && Object.prototype.hasOwnProperty.call(window.JOURNAL_PAGES, i.id) ? window.JOURNAL_PAGES[i.id] : null;
    var m = /\d+/.exec(printed || '');
    if (!p || !m) return 0;
    var n = Number(m[0]) + (Math.max(0, Math.floor(Number(p.offset)) || 0));
    return n >= 1 && n <= Number(p.pages) ? n : 0;
  }

  function renderClubJournal() {
    var hero = document.getElementById('cj-hero');
    var archive = document.getElementById('all-issues');
    var years = document.getElementById('cj-years');
    if (!hero || !archive || !years) return;
    // พื้นที่ที่ journals.html จองไว้ (ปกเปล่าบนแท่นวาง และที่ว่างของข้อมูลฉบับล่าสุด) ให้หน้าไม่กระโดดระหว่างรอสคริปต์
    // เอาออกแล้วใส่ของจริงแทนในคราวเดียว
    Array.prototype.forEach.call(hero.querySelectorAll('[data-cj-ph]'), function (el) { el.parentNode.removeChild(el); });
    // เก่า → ใหม่ (ปีที่ แล้วฉบับที่) ใช้กับปุ่มฉบับก่อนหน้า/ถัดไปในกรอบดูปก ฉบับล่าสุดคือรายการสุดท้าย
    var chrono = readIssues(window.CLUB_JOURNAL).sort(function (a, b) { return (a.volume - b.volume) || (a.number - b.number); });
    if (!chrono.length) { archive.hidden = true; return; }
    var latest = chrono[chrono.length - 1];

    /* ---------- ฉบับล่าสุด (ในส่วนหัวของหน้า) ---------- */
    // ป้าย "ฉบับล่าสุด" ที่มองเห็นซ่อนจากโปรแกรมอ่านหน้าจอ เพราะหัวข้อ h2 มีคำนี้อยู่แล้ว (ซ่อนไว้ในหัวข้อ)
    // ผู้ที่ไล่ฟังตามหัวข้อจึงได้ยินว่าเป็นฉบับล่าสุดด้วย
    hero.insertAdjacentHTML('beforeend',
      '<div class="cj-feature-media">' +
        '<button type="button" class="cj-feature-book" data-cj-open="' + esc(latest.id) + '" aria-haspopup="dialog" aria-label="' + esc('ดูปกขนาดใหญ่ ' + issueName(latest) + ' ' + period(latest) + ' (ฉบับล่าสุด)') + '">' +
          '<span class="cj-book cj-book--lg">' + coverImg(latest, HERO_SIZES, false) + '</span>' +
        '</button>' +
        '<span class="cj-wood cj-stand" aria-hidden="true"></span>' +
      '</div>' +
      '<article class="cj-latest cj-anchor" id="latest" aria-labelledby="cj-latest-title">' +
        '<p class="cj-latest-badge" aria-hidden="true">' + I.lotus + '<span>ฉบับล่าสุด</span></p>' +
        '<h2 class="cj-feature-title" id="cj-latest-title"><span class="visually-hidden">ฉบับล่าสุด </span>' + issueNameHtml(latest) + '</h2>' +
        (period(latest) ? '<p class="cj-feature-months">' + monthsHtml(latest.months, latest.year) + '</p>' : '') +
        (latest.scene ? '<p class="cj-feature-scene"><span class="cj-scene-label">ภาพปก</span> ' + phrases(latest.scene) + '</p>' : '') +
        '<div class="cj-feature-actions">' +
          (latest.link || readerHref(latest) ? readButton(latest, 'btn btn-primary') : '') +
          downloadButton(latest, 'btn btn-secondary') +
          (latest.contents.length ? '<a class="btn btn-secondary" href="#' + esc(tocId(latest)) + '">' + I.book + '<span>ดูสารบัญ</span></a>' : '') +
          '<button type="button" class="btn btn-secondary" data-cj-open="' + esc(latest.id) + '" aria-haspopup="dialog">' + I.image + '<span>ดูปกขนาดใหญ่</span></button>' +
        '</div>' +
      '</article>');

    /* ---------- ชั้นหนังสือ แยกตามปีที่ (ปีที่ใหม่สุดก่อน ในชั้นเรียงฉบับที่ 1 → 4 จากซ้ายไปขวา) ---------- */
    function shelfItem(i) {
      var isLatest = i === latest;
      // ชื่อปุ่มขึ้นต้นด้วยข้อความบนป้ายใต้ปก (ฉบับที่ ช่วงเดือน ฉบับล่าสุด) ผู้ที่สั่งงานด้วยเสียงจึงเรียกปุ่มตามที่เห็นได้
      var name = 'ฉบับที่ ' + i.number + (i.months ? ' ' + i.months : '') + (isLatest ? ' ฉบับล่าสุด' : '') +
        ' ปีที่ ' + i.volume + (i.year ? ' พ.ศ. ' + i.year : '') + ' ดูปกขนาดใหญ่';
      return '<li class="cj-shelf-item">' +
        '<button type="button" class="cj-shelf-btn" data-cj-open="' + esc(i.id) + '" aria-haspopup="dialog" aria-label="' + esc(name) + '">' +
          // ภาพปกใส่ภายหลัง (fillShelf ด้านล่าง) กรอบหนังสือจองที่ไว้ตามสัดส่วนปกแล้ว หน้าจึงไม่กระโดด
          '<span class="cj-book cj-book--sm" data-cj-cover="' + esc(i.id) + '"></span>' +
          '<span class="cj-wood cj-ledge" aria-hidden="true"></span>' +
          '<span class="cj-shelf-label">' +
            '<span class="cj-shelf-no">' + nw('ฉบับที่ ' + i.number) + '</span>' +
            (i.months ? ' <span class="cj-shelf-months">' + monthsHtml(i.months) + '</span>' : '') +
            (isLatest ? ' <span class="cj-shelf-new">ฉบับล่าสุด</span>' : '') +
          '</span>' +
        '</button>' +
      '</li>';
    }
    var vols = Object.create(null), byId = Object.create(null);
    chrono.forEach(function (i) { (vols[i.volume] = vols[i.volume] || []).push(i); byId[i.id] = i; });
    years.innerHTML = Object.keys(vols).map(Number).sort(function (a, b) { return b - a; }).map(function (v) {
      var list = vols[v];
      var be = list.map(function (i) { return i.year; }).filter(function (y, n, arr) { return y && arr.indexOf(y) === n; });
      return '<section class="cj-year" aria-labelledby="cj-year-' + esc(v) + '">' +
        '<h3 class="cj-plaque" id="cj-year-' + esc(v) + '"><span class="cj-plaque-vol">ปีที่ ' + esc(v) + '</span>' +
          (be.length ? '<span class="visually-hidden"> · </span><span class="cj-plaque-be">พ.ศ. ' + esc(be.join('–')) + '</span>' : '') + '</h3>' +
        '<ul class="cj-shelf" role="list">' + list.map(shelfItem).join('') + '</ul>' +
      '</section>';
    }).join('');

    // ภาพปกบนชั้นเริ่มโหลดเมื่อปกฉบับล่าสุดด้านบน (ภาพใหญ่ที่สุดของหน้า) โหลดเสร็จ จึงไม่แย่งความเร็วอินเทอร์เน็ตกัน
    // หรือเมื่อผู้อ่านเลื่อนลงมาถึงชั้นหนังสือก่อน ปกฉบับล่าสุดบนชั้นใช้ sizes เดียวกับด้านบน
    // เบราว์เซอร์จึงเลือกไฟล์เดียวกับที่โหลดไว้แล้ว ไม่ดาวน์โหลดซ้ำ
    var filled = false, io = null;
    function fillShelf() {
      if (filled) return;
      filled = true;
      if (io) io.disconnect();
      Array.prototype.forEach.call(years.querySelectorAll('[data-cj-cover]'), function (spot) {
        var i = byId[spot.getAttribute('data-cj-cover')];
        if (i) spot.innerHTML = coverImg(i, i === latest ? HERO_SIZES : SHELF_SIZES, true);
      });
    }
    var heroImg = hero.querySelector('.cj-feature-book img');
    if (!heroImg || heroImg.complete || typeof window.IntersectionObserver !== 'function') fillShelf();
    else {
      heroImg.addEventListener('load', fillShelf);
      heroImg.addEventListener('error', fillShelf);
      io = new IntersectionObserver(function (entries) {
        if (entries.some(function (e) { return e.isIntersecting; })) fillShelf();
      });
      io.observe(years);
    }

    renderContents(chrono);
    initLightbox(chrono, latest);
  }

  /* ---------- สารบัญแต่ละฉบับ (ฉบับใหม่สุดก่อน ฉบับแรกเปิดไว้ ฉบับอื่นกดชื่อเพื่อเปิด) ---------- */
  function tocId(i) { return 'cj-toc-' + i.id; }
  function renderContents(chrono) {
    var section = document.getElementById('cj-contents');
    var box = document.getElementById('cj-toc-list');
    if (!section || !box) return;
    var issues = chrono.filter(function (i) { return i.contents.length; }).reverse();
    if (!issues.length) { section.hidden = true; return; }
    // ชื่อผู้เขียนแต่ละคนไม่ตัดกลางชื่อ (คั่นด้วยจุลภาค หรือ " และ" หน้าชื่อสุดท้าย)
    function authorsHtml(t) {
      return t.split(/(,\s*|\s+และ)/).map(function (part, n) { return n % 2 ? esc(part) : (part ? kw(esc(part)) : ''); }).join('');
    }
    function entry(c) {
      var href = readerHref(this, pdfPageOf(this, c.page));
      return '<li class="cj-toc-item">' +
        (href ? '<a class="cj-toc-title" href="' + esc(href) + '">' + names(esc(c.title)) + '</a>'
          : '<span class="cj-toc-title">' + names(esc(c.title)) + '</span>') +
        (c.authors ? '<span class="cj-toc-authors">' + authorsHtml(c.authors) + '</span>' : '') +
        (c.page ? '<span class="cj-toc-page">' + nw('หน้า ' + c.page) + '</span>' : '') +
      '</li>';
    }
    box.innerHTML = issues.map(function (i, k) {
      return '<details class="cj-toc-issue cj-anchor" id="' + esc(tocId(i)) + '"' + (k === 0 ? ' open' : '') + '>' +
        '<summary>' +
          '<span class="cj-toc-name">' + issueNameHtml(i) + '</span>' +
          (period(i) ? ' <span class="cj-toc-period">' + monthsHtml(i.months, i.year) + '</span>' : '') +
          ' <span class="cj-toc-count">' + nw(i.contents.length + ' เรื่อง') + '</span>' +
        '</summary>' +
        '<ol class="cj-toc-list" role="list">' + i.contents.map(entry, i).join('') + '</ol>' +
        (i.link || readerHref(i) ? '<p class="cj-toc-read">' + readButton(i, 'btn btn-secondary btn-sm', true) +
          downloadButton(i, 'btn btn-secondary btn-sm', true) + '</p>' : '') +
      '</details>';
    }).join('');
    section.hidden = false;
  }

  /* ---------- หัวข้อที่พับไว้ (details.cj-anchor): ลิงก์ #cj-… เปิดหัวข้อนั้นให้ ---------- */
  // เช่น ปุ่ม "ดูสารบัญ" (#cj-toc-<รหัสฉบับ>) หรือ #cj-process #cj-ethics #cj-guidelines #cj-references ในส่วนเกี่ยวกับวารสาร
  function initAnchors() {
    function openFromHash(scroll) {
      var id = '';
      try { id = decodeURIComponent(location.hash.slice(1)); } catch (e) { return; }
      var d = /^cj-/.test(id) ? document.getElementById(id) : null;
      if (!d || d.tagName !== 'DETAILS') return;
      d.open = true;
      if (scroll) d.scrollIntoView();
    }
    // หน้าเปิดมาพร้อม #cj-… : สารบัญสร้างหลังหน้าโหลด เบราว์เซอร์จึงยังไม่ได้เลื่อนไปให้ ส่วนหัวข้อที่พับไว้ต้องเปิดก่อนจึงเห็นเนื้อหา
    openFromHash(true);
    window.addEventListener('hashchange', function () { openFromHash(false); });
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href^="#cj-"]');
      var d = a && document.getElementById(a.getAttribute('href').slice(1));
      if (d && d.tagName === 'DETAILS') d.open = true;   // ลิงก์เดิมซ้ำ (ไม่มี hashchange) ก็เปิดให้
    });
  }

  /* ---------- ดูปกขนาดใหญ่ ---------- */
  function initLightbox(chrono, latest) {
    var dlg = document.getElementById('cj-lb');
    if (!dlg) return;
    var lbTitle = document.getElementById('cj-lb-title');
    var lbMonths = document.getElementById('cj-lb-months');
    var lbLatest = document.getElementById('cj-lb-latest');
    var lbLive = document.getElementById('cj-lb-live');
    var lbRead = document.getElementById('cj-lb-read');
    var lbReadNewTab = lbRead.querySelector('.visually-hidden');
    var closeBtn = dlg.querySelector('[data-cj-close]');
    var prevBtn = dlg.querySelector('[data-cj-step="-1"]');
    var nextBtn = dlg.querySelector('[data-cj-step="1"]');
    var figure = dlg.querySelector('[data-cj-backdrop]');
    closeBtn.innerHTML = I.close;
    prevBtn.insertAdjacentHTML('afterbegin', I.arrowRight);
    nextBtn.insertAdjacentHTML('beforeend', I.arrowRight);
    lbRead.insertAdjacentHTML('afterbegin', I.book);

    var lbImg = null, current = -1, lastTrigger = null, openedAt = 0;
    var canModal = typeof dlg.showModal === 'function';

    // ภาพปกของฉบับนี้ที่โหลดไว้แล้วบนหน้า (ส่วนหัวหรือชั้นหนังสือ) ขนาดที่เบราว์เซอร์เลือกให้จอนี้
    function loadedCover(i) {
      var imgs = document.querySelectorAll('[data-cj-open="' + i.id + '"] img');
      for (var n = 0; n < imgs.length; n++) {
        if (imgs[n].complete && imgs[n].naturalWidth && imgs[n].currentSrc) return imgs[n].currentSrc;
      }
      return '';
    }
    // ปุ่มก่อนหน้า/ถัดไปเมื่อสุดทางแล้วใช้ aria-disabled (ไม่ใช้ disabled) จึงยังโฟกัสอยู่ที่ปุ่มเดิมได้
    // ผู้ที่กดปุ่มเดิมซ้ำด้วยคีย์บอร์ดจะไม่ถูกย้ายโฟกัสไปอีกปุ่มแล้วย้อนทิศ
    function setStep(btn, target, word) {
      if (target) {
        btn.removeAttribute('aria-disabled');
        btn.setAttribute('aria-label', word + ': ' + issueName(target) + ' ' + period(target));
      } else {
        btn.setAttribute('aria-disabled', 'true');
        btn.setAttribute('aria-label', word + ' (ไม่มี)');
      }
    }
    function show(idx, announce) {
      var i = chrono[idx];
      if (!i) return;
      current = idx;
      if (!lbImg) {
        lbImg = document.createElement('img');
        lbImg.className = 'cj-lb-img';
        lbImg.width = W;
        lbImg.height = H;
        lbImg.decoding = 'async';
        figure.appendChild(lbImg);
      }
      var isLatest = i === latest;
      // ป้าย "ฉบับล่าสุด" ที่มองเห็นซ่อนจากโปรแกรมอ่านหน้าจอ ใส่คำนี้ไว้ในชื่อฉบับแทน ชื่อของกรอบจึงมีคำนี้ด้วย
      lbTitle.innerHTML = issueNameHtml(i) + (isLatest ? '<span class="visually-hidden"> (ฉบับล่าสุด)</span>' : '');
      lbMonths.innerHTML = period(i) ? monthsHtml(i.months, i.year) : '';
      lbLatest.hidden = !isLatest;
      lbImg.alt = altText(i);
      lbImg.src = loadedCover(i) || coverSrc(i, 453);   // แสดงทันทีจากภาพที่โหลดไว้แล้ว
      var hi = new Image();                                // แล้วเปลี่ยนเป็นไฟล์ขนาด 906 px
      hi.onload = function () { if (chrono[current] === i) lbImg.src = hi.src; };
      hi.src = coverSrc(i, 906);
      // ปุ่ม "อ่านฉบับนี้" แสดงเฉพาะฉบับที่มีลิงก์ในข้อมูล
      // อ่านบนเว็บไซต์ (journal-read.html) ในแท็บเดิม หรือเปิดลิงก์ของฉบับในแท็บใหม่
      var reader = readerHref(i);
      if (reader || i.link) {
        lbRead.href = reader || i.link;
        if (reader) { lbRead.removeAttribute('target'); lbRead.removeAttribute('rel'); }
        else { lbRead.target = '_blank'; lbRead.rel = 'noopener noreferrer'; }
        lbReadNewTab.hidden = !!reader;
        lbRead.hidden = false;
      } else { lbRead.hidden = true; lbRead.removeAttribute('href'); }
      setStep(prevBtn, chrono[idx - 1], 'ฉบับก่อนหน้า');
      setStep(nextBtn, chrono[idx + 1], 'ฉบับถัดไป');
      if (announce) lbLive.textContent = issueName(i) + ' ' + period(i) + (isLatest ? ' (ฉบับล่าสุด)' : '');
    }
    function go(d) {
      var idx = current + d;
      // สุดทางแล้ว: ไม่เปลี่ยนฉบับ โฟกัสอยู่ที่เดิม แจ้งผู้ใช้โปรแกรมอ่านหน้าจอ
      if (idx < 0 || idx >= chrono.length) { lbLive.textContent = d < 0 ? 'ไม่มีฉบับก่อนหน้า' : 'ไม่มีฉบับถัดไป'; return; }
      show(idx, true);
      // ปุ่ม "อ่านฉบับนี้" ที่โฟกัสอยู่ถูกซ่อน (ฉบับที่ไปถึงไม่มีลิงก์) หรือโฟกัสไม่ได้อยู่ในกรอบ:
      // ย้ายโฟกัสไปปุ่มทิศเดียวกับที่กด ไม่ให้โฟกัสหลุดออกจากกรอบ
      var a = document.activeElement;
      if (!a || !dlg.contains(a) || a.hidden) (d < 0 ? prevBtn : nextBtn).focus();
    }
    function open(id, trigger) {
      var idx = -1;
      chrono.forEach(function (i, k) { if (i.id === id) idx = k; });
      if (idx < 0) return;
      lastTrigger = trigger || null;
      lbLive.textContent = '';
      show(idx, false);
      document.documentElement.classList.add('cj-lb-open');
      if (canModal) dlg.showModal(); else dlg.setAttribute('open', '');
      openedAt = Date.now();
      closeBtn.focus();
    }
    function onClosed() {
      document.documentElement.classList.remove('cj-lb-open');
      if (lastTrigger && document.body.contains(lastTrigger)) lastTrigger.focus({ preventScroll: true });
    }
    function close() {
      if (!dlg.open) return;
      if (canModal) dlg.close(); else { dlg.removeAttribute('open'); onClosed(); }
    }
    dlg.addEventListener('close', onClosed);

    document.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('[data-cj-open]') : null;
      if (!t) return;
      e.preventDefault();
      open(t.getAttribute('data-cj-open'), t);
    });
    dlg.addEventListener('click', function (e) {
      var t = e.target;
      // กดพื้นที่ว่างรอบภาพเพื่อปิด ยกเว้นคลิกที่สองของการดับเบิลคลิกที่ปก (กรอบเพิ่งเปิดจากคลิกแรก
      // คลิกที่สองจึงตกที่พื้นที่ว่างของกรอบ) และคลิกที่ตามมาติด ๆ หลังเปิดกรอบ
      if (t === dlg || t === figure) {
        if (e.detail < 2 && Date.now() - openedAt > 500) close();
        return;
      }
      if (t.closest('[data-cj-close]')) { close(); return; }
      var step = t.closest('[data-cj-step]');
      if (step) go(Number(step.getAttribute('data-cj-step')));
    });
    // Esc ปิดกรอบ ลูกศรซ้าย/ขวาเปลี่ยนฉบับ: ฟังที่ window ช่วง capture จึงทำงานเหมือนกันไม่ว่าโฟกัสอยู่ที่ใด
    // และปิดด้วยโค้ดของหน้าเอง (คืนโฟกัส ปลดล็อกการเลื่อนหน้า) ไม่พึ่งการปิดอัตโนมัติของเบราว์เซอร์
    window.addEventListener('keydown', function (e) {
      if (!dlg.open) return;
      if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); close(); return; }
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
    }, true);
    // ปัดซ้าย/ขวาบนภาพปกด้วยนิ้วเดียวเพื่อเปลี่ยนฉบับ ไม่นับการถ่างหรือหุบสองนิ้วเพื่อซูมภาพ
    // และไม่นับการลากนิ้วขณะหน้าจอถูกซูมอยู่ (เป็นการเลื่อนดูภาพที่ขยาย)
    var swipe = null, multi = false;
    dlg.addEventListener('touchstart', function (e) {
      if (e.touches.length > 1) { multi = true; swipe = null; return; }
      multi = false;
      var p = e.changedTouches[0];
      swipe = p && figure.contains(e.target) ? { x: p.clientX, y: p.clientY, id: p.identifier } : null;
    }, { passive: true });
    dlg.addEventListener('touchend', function (e) {
      if (e.touches.length) return;   // ยังมีนิ้วแตะจออยู่
      var s = swipe, wasMulti = multi, p = e.changedTouches[0];
      swipe = null;
      multi = false;
      if (wasMulti || !s || !p || p.identifier !== s.id) return;
      if (window.visualViewport && window.visualViewport.scale > 1.01) return;
      var dx = p.clientX - s.x, dy = p.clientY - s.y;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
    }, { passive: true });
    dlg.addEventListener('touchcancel', function () { swipe = null; multi = false; }, { passive: true });
  }

  /* =====================================================================
     วารสารวิชาการ (content/journals.js)
     ===================================================================== */
  function extLink(href, cls, icon, label, who) {
    return '<a class="' + cls + '" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + icon + '<span>' + esc(label) + '</span>' +
      // ชื่อวารสารซ่อนไว้สำหรับโปรแกรมอ่านหน้าจอ ลิงก์ชื่อเดียวกันของสองการ์ดจึงไม่ซ้ำกันเมื่อฟังเป็นรายการลิงก์
      (who ? '<span class="visually-hidden"> ' + esc(who) + '</span>' : '') + NEW_TAB + '</a>';
  }
  // ISSN: เลขแต่ละชุดไม่ถูกตัดกลางเลข แต่ละชุดพร้อมวงเล็บอยู่ด้วยกันเมื่อพอดีบรรทัด
  // และจุดคั่น (·) ติดท้ายชุดแรก ไม่ค้างอยู่บรรทัดเดียวตามลำพัง ข้อความในวงเล็บ เช่น "(ฉบับพิมพ์)" ไม่ถูกตัดกลางคำ
  function issnHtml(s) {
    var parts = String(s).split(/\s*·\s*/).map(function (p) {
      return esc(p).replace(/\d{4}-\d{3}[\dXx]|\([^()]*\)/g, function (m) { return '<span class="cj-nw">' + m + '</span>'; });
    });
    return parts.map(function (p, n) { return kw(p + (n < parts.length - 1 ? NBSP + '·' : '')); }).join(' ');
  }
  // รายละเอียดทั้งหมดของวารสาร (ข้อมูลเดียวกับหน้าวารสารวิชาการเดิม) ปิดไว้ก่อน การ์ดจึงกระชับ
  function journalDetails(j) {
    var facts = [
      ['ที่ตั้ง', j.office && phrases(j.office)],
      ['ISSN', j.issn && issnHtml(j.issn)],
      ['กำหนดออก', j.frequency && ranges(names(esc(glue(j.frequency).replace(/\s+\/\s+/g, NBSP + '/ '))))],
      ['สาขา', j.field && names(esc(j.field))],
      ['ฐานข้อมูล', j.tci && esc(glue(j.tci))],
      ['ภาษา', j.language && esc(j.language)]
    ].filter(function (f) { return f[1]; });
    var links = (j.links || []).filter(function (l) { return l && l.url && l.label; }).map(function (l) {
      return '<li><a href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer">' + names(esc(l.label)) + WJ + I.external + NEW_TAB + '</a></li>';
    }).join('');
    var actions = [];
    if (j.currentUrl) actions.push(extLink(j.currentUrl, 'btn btn-secondary btn-sm', I.book, 'ฉบับปัจจุบัน', j.name));
    if (j.archiveUrl) actions.push(extLink(j.archiveUrl, 'btn btn-secondary btn-sm', I.book, 'ฉบับย้อนหลัง', j.name));
    var body =
      (facts.length ? '<dl class="cj-acad-facts">' + facts.map(function (f) { return '<div><dt>' + f[0] + '</dt><dd>' + f[1] + '</dd></div>'; }).join('') + '</dl>' : '') +
      (j.scope ? '<div class="cj-acad-scope"><h4 class="cj-acad-sub">ขอบเขตของวารสาร</h4><p>' + names(esc(glue(j.scope))) + '</p>' +
        '<p class="cj-acad-note">' + kw('สรุปโดยชมรม') + kw('จากข้อมูลบนเว็บไซต์') + kw('ของวารสาร') + '</p></div>' : '') +
      (links ? '<div class="cj-acad-links"><h4 class="cj-acad-sub">' + kw('ลิงก์สำหรับผู้เขียน') + kw('และผู้สนใจ') + '</h4><ul>' + links + '</ul></div>' : '') +
      (actions.length ? '<div class="cj-acad-actions">' + actions.join('') + '</div>' : '') +
      (j.checked ? '<p class="cj-acad-checked">' + kw('ข้อมูลจากเว็บไซต์') + kw('ของวารสาร') + ' ' + kw('ตรวจสอบเมื่อ') + ' ' + nw(S.thaiDate(j.checked)) + '</p>' : '');
    if (!body) return '';
    // คำว่า "รายละเอียดวารสาร" อยู่บรรทัดเดียวกันเมื่อพอดี ถ้าไม่พอขึ้นบรรทัดใหม่ตรงรอยต่อของสองคำ
    return '<details class="cj-acad-more"><summary><span>' + kw('รายละเอียด') + kw('วารสาร') + '</span>' + (j.name ? '<span class="visually-hidden"> ' + esc(j.name) + '</span>' : '') + '</summary>' +
      '<div class="cj-acad-body">' + body + '</div></details>';
  }
  function journalCard(j, k, usedIds) {
    // บรรทัดสั้นบรรทัดเดียว: สาขา · กำหนดออก (ตัดวงเล็บรายละเอียดเดือนออก เช่น "ปีละ 6 ฉบับ (ทุก 2 เดือน)" → "ปีละ 6 ฉบับ")
    var freq = String(j.frequency || '').replace(/\s*\([^()]*\)\s*$/, '');
    var meta = [[I.book, j.field], [I.calendar, freq]].filter(function (f) { return f[1]; }).map(function (f) {
      return '<span class="cj-acad-fact">' + f[0] + '<span>' + names(esc(glue(f[1]))) + '</span></span>';
    }).join('');
    // { title, href } = หน้าในเว็บไซต์ชมรม   { title, url } = เว็บไซต์ของวารสาร (แท็บใหม่)
    var related = (j.related || []).filter(function (r) { return r && r.title && (r.href || r.url); }).map(function (r) {
      return r.href
        ? '<li><a href="' + esc(r.href) + '">' + titleHtml(r.title) + '</a></li>'
        : '<li><a href="' + esc(r.url) + '" target="_blank" rel="noopener noreferrer">' + titleHtml(r.title, I.external + NEW_TAB) + '</a></li>';
    }).join('');
    // ชื่อวารสาร: แยกคำว่า "วารสาร" ออกจากชื่อเฉพาะ จะได้ขึ้นบรรทัดใหม่ตรงรอยต่อนี้แทนกลางชื่อ
    var name = String(j.name || '').split(/\s+/).filter(Boolean).map(function (w) {
      var m = /^(วารสาร)(.+)$/.exec(w);
      return m ? kw(esc(m[1])) + kw(esc(m[2])) : kw(esc(w));
    }).join(' ');
    var badge = S.sampleBadge(j);
    var foot = (j.url ? extLink(j.url, 'btn btn-ghost btn-sm cj-acad-link', I.external, 'เว็บไซต์วารสาร', j.name) : '') + journalDetails(j);
    // id ของการ์ด = id ของวารสาร ลิงก์ journals.html#<id> จึงพามาที่การ์ดนี้
    // ถ้า id ซ้ำกับส่วนอื่นของหน้านี้ (เช่น latest, all-issues หรือขึ้นต้นด้วย cj-) หรือซ้ำกับการ์ดก่อนหน้า จะไม่ใส่ id ให้การ์ดนี้
    // ลิงก์ในหน้าและป้ายชื่อของกรอบดูปกจึงยังชี้ถูกที่
    var id = j.id == null ? '' : String(j.id);
    if (id && (/^cj-/.test(id) || document.getElementById(id) || usedIds[id])) id = '';
    if (id) usedIds[id] = true;
    return '<article class="cj-acad-card cj-anchor"' + (id ? ' id="' + esc(id) + '"' : '') + ' aria-labelledby="journal-' + k + '-title">' +
      (badge ? '<div class="cj-acad-top">' + badge + '</div>' : '') +
      '<h3 class="cj-acad-name" id="journal-' + k + '-title">' + name + '</h3>' +
      (j.nameEn ? '<p class="cj-acad-en" lang="en">' + esc(j.nameEn) + '</p>' : '') +
      (meta ? '<p class="cj-acad-meta">' + meta + '</p>' : '') +
      (related ? '<div class="cj-acad-related"><p class="cj-acad-label">' + kw('บทความเกี่ยวกับ') + kw(names('ชมรมพุทธธรรมกรรมฐาน')) + kw(nw('ในวารสารนี้')) + '</p><ul>' + related + '</ul></div>' : '') +
      (foot ? '<div class="cj-acad-foot">' + foot + '</div>' : '') +
    '</article>';
  }
  function renderAcademic() {
    var list = document.getElementById('journal-list');
    if (!list) return;
    var all = Array.isArray(window.JOURNALS) ? S.visible(window.JOURNALS) : [];
    if (!all.length) {
      // ไม่มีวารสารให้แสดง: ซ่อนคำนำที่บอกว่า "ในวารสารต่อไปนี้" เหลือหัวข้อและข้อความว่ายังไม่มีรายชื่อ
      var intro = document.getElementById('cj-acad-intro');
      if (intro) intro.hidden = true;
      list.classList.remove('cj-acad-grid');
      list.innerHTML = S.emptyState({ icon: I.book, title: 'ยังไม่มีรายชื่อวารสารในขณะนี้', text: 'เมื่อชมรมรวบรวมวารสารวิชาการที่เกี่ยวข้อง จะนำมาจัดไว้ที่นี่', actions: S.fbButton() });
      return;
    }
    var usedIds = Object.create(null);
    list.innerHTML = all.map(function (j, k) { return journalCard(j, k, usedIds); }).join('');
  }

  // แต่ละส่วนทำงานแยกกัน ข้อมูลส่วนหนึ่งผิดพลาด อีกส่วนยังแสดงได้
  [renderClubJournal, renderAcademic, initAnchors].forEach(function (render) {
    try { render(); } catch (err) { if (window.console) window.console.error(err); }
  });
})();
