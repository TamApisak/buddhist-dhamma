/* วารสารวิชาการ: ข้อมูลวารสารที่ตีพิมพ์งานเกี่ยวกับชมรมพุทธธรรมกรรมฐาน พร้อมลิงก์ไปยังเว็บไซต์ของวารสาร */
(function () {
  'use strict';
  var S = window.Site; if (!S) return;
  var esc = S.esc, I = S.ICONS;
  var list = S.$('#journal-list');
  if (!list) return;
  var all = S.visible(window.JOURNALS);
  var NEW_TAB = '<span class="visually-hidden"> (เปิดในแท็บใหม่)</span>';

  function extLink(href, cls, icon, label) {
    return '<a class="' + cls + '" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' +
      icon + '<span>' + esc(label) + '</span>' + NEW_TAB + '</a>';
  }

  // { title, href } = หน้าในเว็บไซต์ชมรม   { title, url } = เว็บไซต์ของวารสาร (แท็บใหม่)
  function relatedItem(r) {
    if (r.href) return '<li><a href="' + esc(r.href) + '">' + esc(r.title) + '</a></li>';
    return '<li><a href="' + esc(r.url) + '" target="_blank" rel="noopener noreferrer">' + esc(r.title) + NEW_TAB + '</a></li>';
  }

  // Thai has no spaces between words, so a long name may break mid-word; each space-separated part
  // of a journal name stays on one line when it fits (css/style.css .kw).
  function keepWords(text) {
    return String(text || '').split(/\s+/).filter(Boolean).map(function (w) { return '<span class="kw">' + esc(w) + '</span>'; }).join(' ');
  }

  function journalCard(j, i) {
    var facts = [
      j.office ? ['ที่ตั้ง', esc(j.office)] : null,
      j.issn ? ['ISSN', esc(j.issn)] : null,
      j.frequency ? ['กำหนดออก', esc(j.frequency)] : null,
      j.field ? ['สาขา', esc(j.field)] : null,
      j.tci ? ['ฐานข้อมูล', esc(j.tci)] : null,
      j.language ? ['ภาษา', esc(j.language)] : null
    ].filter(Boolean);
    var actions = [];
    if (j.url) actions.push(extLink(j.url, 'btn btn-primary', I.external, 'เข้าเว็บไซต์วารสาร'));
    if (j.currentUrl) actions.push(extLink(j.currentUrl, 'btn btn-secondary', I.book, 'ฉบับปัจจุบัน'));
    if (j.archiveUrl) actions.push(extLink(j.archiveUrl, 'btn btn-secondary', I.book, 'ฉบับย้อนหลัง'));
    var related = (j.related || []).filter(function (r) { return r.href || r.url; }).map(relatedItem).join('');
    var links = (j.links || []).filter(function (l) { return l.url && l.label; }).map(function (l) {
      return '<li><a href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer">' + esc(l.label) + NEW_TAB + '</a></li>';
    }).join('');

    return '<article class="paper journal"' + (j.id ? ' id="' + esc(j.id) + '"' : '') + ' aria-labelledby="journal-' + i + '-title">' +
      '<div class="card-top"><span class="tag">วารสารวิชาการ</span>' + S.sampleBadge(j) + '</div>' +
      '<h2 class="paper-title" id="journal-' + i + '-title">' + keepWords(j.name) + '</h2>' +
      (j.nameEn ? '<p class="paper-en" lang="en">' + esc(j.nameEn) + '</p>' : '') +
      (facts.length ? '<dl class="paper-facts">' + facts.map(function (f) { return '<div><dt>' + f[0] + '</dt><dd>' + f[1] + '</dd></div>'; }).join('') + '</dl>' : '') +
      (j.scope ? '<div class="paper-summary"><h3>ขอบเขตของวารสาร</h3><p>' + esc(j.scope) + '</p>' +
        '<p class="paper-note">สรุปโดยชมรมจากข้อมูลบนเว็บไซต์ของวารสาร</p></div>' : '') +
      (related ? '<div class="paper-block"><h3>บทความเกี่ยวกับชมรมพุทธธรรมกรรมฐานในวารสารนี้</h3><ul class="paper-links">' + related + '</ul></div>' : '') +
      (links ? '<details class="paper-more"><summary>ลิงก์สำหรับผู้เขียนและผู้สนใจ</summary><ul class="paper-links">' + links + '</ul></details>' : '') +
      (actions.length ? '<div class="paper-actions">' + actions.join('') + '</div>' : '') +
      (j.checked ? '<p class="paper-rights">ข้อมูลจากเว็บไซต์ของวารสาร ตรวจสอบเมื่อ ' + esc(S.thaiDate(j.checked)) + '</p>' : '') +
      '</article>';
  }

  if (!all.length) {
    list.innerHTML = S.emptyState({ icon: I.book, title: 'ยังไม่มีรายชื่อวารสารในขณะนี้', text: 'เมื่อชมรมรวบรวมวารสารวิชาการที่เกี่ยวข้อง จะนำมาจัดไว้ที่นี่', actions: S.fbButton() });
    return;
  }
  list.innerHTML = all.map(journalCard).join('');
})();
