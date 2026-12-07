/* หน้าแรก: ภาพแบนเนอร์บนสุด พุทธพจน์แนะนำ บทความล่าสุด และกิจกรรม */
(function () {
  'use strict';

  // ภาพแบนเนอร์บนสุด: รายการรหัส banner ใน content/home-banner.js (รายการเดียวกับที่ระบบผู้ดูแลเนื้อหาแก้)
  // ไฟล์ภาพ assets/images/home/banner-1000.jpg และ banner-2000.jpg ต่อท้ายด้วย ?v=<รุ่นของภาพ>
  // เบราว์เซอร์และแคชจึงไม่นำภาพเก่าที่จำไว้ใต้ชื่อไฟล์เดิมมาแสดงกับข้อมูลชุดใหม่
  // ถ้าไม่มีรายการ banner, width/height ไม่ใช่จำนวนเต็ม 1–10000 หรือเปิดภาพไม่ได้ กล่องจะถูกซ่อน
  // หน้าแรกแสดงเหมือนไม่มีแบนเนอร์ (alt ว่างใช้ชื่อชมรมแทน, v ผิดรูปแบบใช้ลิงก์ที่ไม่มี ?v=)
  // ส่วนนี้ไม่ใช้ window.Site จึงทำงานแม้ js/main.js โหลดไม่ได้
  var BANNER_ID = 'banner';
  // sizes คือความกว้างของ .home-banner ตาม css/style.css (ถ้าแก้ความกว้างหรือ @media ที่นั่น ต้องแก้ที่นี่ด้วย)
  // เขียนเป็นพิกเซล เพราะ rem ใน sizes นับจากขนาดตัวอักษรเริ่มต้นของเบราว์เซอร์ ไม่ใช่ของหน้า
  // จึงคูณจากขนาดตัวอักษรของหน้าเอง (18px ปกติ และเปลี่ยนตามปุ่มขนาดตัวอักษร)
  function bannerSizes(ratio) {
    var rem = 18;
    try { rem = parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 18; } catch (e) { /* 18px */ }
    // จอเตี้ย: กว้างไม่เกินที่ทั้งภาพอยู่ในจอแรก (100vh - 10rem) แต่ไม่แคบกว่า 18rem
    var cap = 'max(' + 18 * rem + 'px, calc((100vh - ' + 10 * rem + 'px) * ' + ratio + '))';
    return '(max-width: 679px) and (orientation: portrait) min(100vw, ' + cap + '), ' +
      'min(1200px, calc(100vw - ' + 2.5 * rem + 'px), ' + cap + ')';
  }
  function renderBanner(box) {
    var list = window.HOME_BANNER;
    var b = null;
    if (Array.isArray(list)) {
      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].id === BANNER_ID) { b = list[i]; break; }
      }
    }
    var size = function (n) { return typeof n === 'number' && n % 1 === 0 && n > 0 && n <= 10000; };
    if (!b || !size(b.width) || !size(b.height)) {
      box.hidden = true;
      return;
    }
    var ratio = b.width / b.height;
    var query = typeof b.v === 'string' && /^[0-9a-f]{8}$/.test(b.v) ? '?v=' + b.v : '';
    var file = function (w) { return 'assets/images/home/' + BANNER_ID + '-' + w + '.jpg' + query; };
    var site = window.SITE && typeof window.SITE.name === 'string' ? window.SITE.name : '';
    var img = document.createElement('img');
    img.alt = typeof b.alt === 'string' && b.alt.trim() ? b.alt.trim() : site;
    img.width = b.width;
    img.height = b.height;
    img.decoding = 'async';
    img.setAttribute('fetchpriority', 'high'); // ภาพใหญ่สุดของหน้า (LCP): ห้ามใส่ loading="lazy"
    img.addEventListener('error', function () { box.hidden = true; });
    img.sizes = bannerSizes(ratio); // ตั้ง sizes ก่อน srcset และ src เบราว์เซอร์จึงเลือกไฟล์ถูกตั้งแต่แรก
    img.srcset = file(1000) + ' 1000w, ' + file(2000) + ' 2000w';
    img.src = file(1000);
    box.style.setProperty('--banner-ratio', String(ratio));
    box.appendChild(img);
  }
  var banner = document.getElementById('home-banner');
  if (banner) {
    try { renderBanner(banner); } catch (e) { banner.hidden = true; }
  }

  var S = window.Site; if (!S) return;
  var esc = S.esc;

  var tEl = S.$('#featured-teachings');
  if (tEl) {
    var teachings = (window.TEACHINGS || []).slice(0, 3);
    tEl.innerHTML = teachings.map(function (t) {
      return '<blockquote class="quote-card">' +
        '<p class="quote-pali" lang="pi">' + esc(t.pali) + '</p>' +
        '<p class="quote-thai">' + esc(t.thai) + '</p>' +
        '<footer class="quote-src">ที่มา: ' + esc(t.source) + '</footer>' +
        '</blockquote>';
    }).join('');
  }

  var aEl = S.$('#recent-articles');
  if (aEl) {
    var arts = S.visible(window.ARTICLES).sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); }).slice(0, 3);
    aEl.innerHTML = arts.length
      ? arts.map(S.articleCard).join('')
      : S.emptyState({ title: 'ยังไม่มีบทความ', text: 'ทีมงานกำลังจัดเตรียมเนื้อหา โปรดติดตามธรรมะประจำวันได้ที่เพจ Facebook ของชมรม', actions: S.fbButton() });
    if (!arts.length) aEl.classList.remove('grid-3');
  }

  var acEl = S.$('#home-activities');
  if (acEl) {
    var acts = S.visible(window.ACTIVITIES);
    var upcoming = acts.filter(function (a) { return S.activityStatus(a) === 'upcoming'; }).sort(function (a, b) { return a.date.localeCompare(b.date); });
    var past = acts.filter(function (a) { return S.activityStatus(a) === 'past'; }).sort(function (a, b) { return b.date.localeCompare(a.date); });
    var pick = upcoming.concat(past).slice(0, 3);
    if (pick.length) {
      acEl.innerHTML = pick.map(function (a) { return S.activityCard(a); }).join('');
    } else {
      acEl.classList.remove('grid-3');
      acEl.innerHTML = S.emptyState({
        title: 'ยังไม่มีประกาศกิจกรรม',
        text: 'ประกาศกิจกรรมและงานจิตอาสาล่าสุดจะเผยแพร่ทางเพจ Facebook ของชมรมก่อนเสมอ',
        actions: S.fbButton()
      });
    }
  }
})();
