/* หน้าอ่านวารสารของชมรม: journal-read.html?id=<รหัสฉบับ>
   ข้อมูลฉบับมาจาก content/club-journal.js ภาพแต่ละหน้าและจำนวนหน้ามาจาก assets/journals/pages.js
   (สร้างด้วย tools/journal-pages.swift) หน้าแสดงเรียงลงมา ภาพโหลดเมื่อเลื่อนใกล้ถึง
   ลิงก์ #p<ลำดับหน้าในไฟล์ PDF> (เช่น #p11) พาไปยังหน้านั้น */
(function () {
  'use strict';
  var S = window.Site; if (!S) return;
  var esc = S.esc, I = S.ICONS;
  var root = document.getElementById('jr-root'); if (!root) return;

  var DOWNLOAD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 19h14"/></svg>';
  var own = function (o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); };

  var id = S.param('id') || '';
  var issue = null;
  if (/^[a-z0-9-]+$/.test(id)) {
    issue = (Array.isArray(window.CLUB_JOURNAL) ? window.CLUB_JOURNAL : []).filter(function (i) {
      return i && i.id === id && Number(i.volume) > 0 && Number(i.number) > 0;
    })[0] || null;
  }
  var info = issue && own(window.JOURNAL_PAGES, id) ? window.JOURNAL_PAGES[id] : null;
  var total = info ? Math.floor(Number(info.pages)) : 0;

  if (!issue || !(total > 0)) {
    S.setTitle('ไม่พบวารสารฉบับนี้');
    root.innerHTML = '<div class="container section">' + S.emptyState({
      icon: I.book,
      title: 'ยังไม่มีวารสารฉบับนี้ให้อ่านบนเว็บไซต์',
      text: 'ฉบับที่อ่านบนเว็บไซต์ได้มีปุ่ม "อ่านฉบับนี้" ในหน้าวารสาร',
      actions: '<a class="btn btn-primary btn-sm" href="journals.html">กลับไปหน้าวารสาร</a>'
    }) + '</div>';
    return;
  }

  var name = 'ปีที่ ' + Number(issue.volume) + ' ฉบับที่ ' + Number(issue.number);
  var months = issue.months == null ? '' : String(issue.months).trim().replace(/\s*[\-‐-—−]\s*/g, '–');
  var period = [months, issue.year == null ? '' : String(issue.year)].filter(Boolean).join(' ');
  var offset = Math.max(0, Math.floor(Number(info.offset)) || 0);
  var types = typeof info.types === 'string' ? info.types : '';
  var w = Number(info.width) || 1100, h = Number(info.height) || 1557;
  var nw = function (s) { return '<span class="cj-nw">' + esc(s) + '</span>'; };

  // ไฟล์ PDF ให้ดาวน์โหลด: เฉพาะไฟล์ .pdf ในเว็บไซต์นี้ (ลิงก์ไปเว็บอื่นดาวน์โหลดด้วยปุ่มนี้ไม่ได้)
  var pdf = '';
  if (typeof issue.link === 'string' && /\.pdf$/i.test(issue.link.trim())) {
    try {
      var u = new URL(issue.link.trim(), location.href);
      if (u.origin === location.origin) pdf = issue.link.trim();
    } catch (e) { pdf = ''; }
  }
  var mb = Number(info.pdfBytes) > 0 ? (Number(info.pdfBytes) / 1048576).toFixed(1) + ' MB' : '';
  function downloadButton(cls) {
    if (!pdf) return '';
    return '<a class="' + cls + '" href="' + esc(pdf) + '" download="' + esc('วารสารชมรมญาติธรรม ' + name + '.pdf') + '">' +
      DOWNLOAD + '<span class="cj-nw">ดาวน์โหลด PDF</span>' + (mb ? '<span class="jr-size cj-nw">' + esc(mb) + '</span>' : '') + '</a>';
  }

  // สารบัญ: เลขหน้าที่พิมพ์ในวารสาร + offset = ลำดับหน้าในไฟล์ PDF (หาเลขหน้าไม่ได้ ไม่ทำลิงก์)
  function pdfPage(printed) {
    var m = /\d+/.exec(String(printed == null ? '' : printed));
    var n = m ? Number(m[0]) + offset : 0;
    return n >= 1 && n <= total ? n : 0;
  }
  var contents = (Array.isArray(issue.contents) ? issue.contents : []).filter(function (c) {
    return c && typeof c.title === 'string' && c.title.trim();
  });
  var toc = contents.length ? '<details class="jr-toc">' +
    '<summary><span class="jr-toc-head">' + I.book + '<span>สารบัญ</span></span> <span class="jr-toc-count">' + nw(contents.length + ' เรื่อง') + '</span></summary>' +
    '<ol class="jr-toc-list" role="list">' + contents.map(function (c) {
      var p = pdfPage(c.page);
      var title = esc(c.title.trim());
      var authors = typeof c.authors === 'string' && c.authors.trim() ? '<span class="jr-toc-authors">' + esc(c.authors.trim()) + '</span>' : '';
      var page = c.page != null && String(c.page).trim() ? '<span class="jr-toc-page">' + nw('หน้า ' + String(c.page).trim()) + '</span>' : '';
      return '<li>' + (p ? '<a class="jr-toc-link" href="#p' + p + '">' : '<span class="jr-toc-link">') +
        '<span class="jr-toc-title">' + title + '</span>' + authors + page + (p ? '</a>' : '</span>') + '</li>';
    }).join('') + '</ol></details>' : '';

  function src(n) {
    var t = types.charAt(n - 1) === 'p' ? 'png' : 'jpg';
    return 'assets/journals/pages/' + id + '/' + ('00' + n).slice(-3) + '.' + t;
  }
  var pages = [];
  for (var n = 1; n <= total; n++) {
    pages.push('<li class="jr-page" id="p' + n + '">' +
      '<img src="' + esc(src(n)) + '" width="' + w + '" height="' + h + '" alt="' + esc('หน้าที่ ' + n + ' จาก ' + total) + '"' +
        (n > 2 ? ' loading="lazy"' : '') + ' decoding="async">' +
    '</li>');
  }

  S.setTitle('อ่านวารสาร ' + name + (period ? ' ' + period : ''),
    'อ่านวารสารชมรมญาติธรรม พุทธธรรมกรรมฐาน ' + name + (period ? ' ' + period : '') + ' ฉบับเต็มบนเว็บไซต์' + (pdf ? ' หรือดาวน์โหลดไฟล์ PDF' : ''));

  var options = [];
  for (var k = 1; k <= total; k++) options.push('<option value="' + k + '">' + k + '</option>');

  root.innerHTML =
    '<section class="jr-head">' +
      '<div class="container">' +
        '<p class="jr-back"><a href="journals.html">' + I.arrowRight + '<span>หน้าวารสาร</span></a></p>' +
        '<p class="jr-kicker"><span class="cj-kw">วารสารชมรมญาติธรรม</span> <span class="cj-kw">พุทธธรรมกรรมฐาน</span></p>' +
        '<h1 class="jr-title">' + nw('ปีที่ ' + Number(issue.volume)) + ' ' + nw('ฉบับที่ ' + Number(issue.number)) + '</h1>' +
        '<p class="jr-meta">' + (period ? nw(period) + ' · ' : '') + nw(total + ' หน้า') + '</p>' +
        '<div class="jr-actions">' + downloadButton('btn btn-primary') + '</div>' +
        toc +
      '</div>' +
    '</section>' +
    '<section class="jr-reader" aria-label="' + esc('หน้าวารสาร ' + name) + '">' +
      '<ol class="jr-pages" role="list">' + pages.join('') + '</ol>' +
      '<div class="container jr-end">' +
        '<p>จบ' + esc(name) + '</p>' +
        '<div class="jr-actions">' + downloadButton('btn btn-secondary') +
          '<a class="btn btn-secondary" href="journals.html">กลับไปหน้าวารสาร</a></div>' +
      '</div>' +
    '</section>' +
    '<div class="jr-bar" role="group" aria-label="ไปยังหน้า">' +
      '<label class="jr-bar-label" for="jr-goto">หน้า</label>' +
      '<select id="jr-goto" class="jr-goto">' + options.join('') + '</select>' +
      '<span class="jr-bar-total">/ ' + total + '</span>' +
    '</div>';

  var select = document.getElementById('jr-goto');
  var items = root.querySelectorAll('.jr-page');
  function go(n, smooth) {
    var el = document.getElementById('p' + n);
    if (!el) return;
    el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
  }
  select.addEventListener('change', function () {
    var n = Number(select.value);
    if (history.replaceState) history.replaceState(null, '', '#p' + n);
    go(n, false);
  });

  // หน้าที่อยู่กลางจอตอนนี้ แสดงในแถบเลือกหน้า
  if (typeof window.IntersectionObserver === 'function') {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) select.value = e.target.id.slice(1);
      });
    }, { rootMargin: '-50% 0px -50% 0px' });
    Array.prototype.forEach.call(items, function (li) { io.observe(li); });
  }

  // เปิดหน้ามาพร้อม #p<เลขหน้า>: หน้าสร้างหลังเบราว์เซอร์โหลดเสร็จ จึงเลื่อนไปให้เอง
  function fromHash() {
    var m = /^#p(\d+)$/.exec(location.hash);
    if (m) { select.value = m[1]; go(Number(m[1]), false); }
  }
  fromHash();
  window.addEventListener('hashchange', fromHash);
})();
