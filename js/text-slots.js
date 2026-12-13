/* =====================================================================
   ข้อความหน้าเว็บที่แก้ได้ในระบบผู้ดูแลเนื้อหา (แท็บ "ข้อความหน้าเว็บ" "เกี่ยวกับวารสาร" และ "ข้อมูลทั่วไป")

   1) ข้อมูลทั่วไปของเว็บ (content/site-text.js) แทนค่าใน window.SITE ก่อน js/main.js วาดหัวและท้ายเว็บ
      ไฟล์นี้จึงต้องโหลดหลัง content/site.js และ content/site-text.js แต่ก่อน js/main.js
   2) ข้อความในหน้า: ทุกองค์ประกอบที่มี data-text="<รหัส>" ใช้ข้อความของรายการรหัสนั้น
      จาก content/page-text.js (window.PAGE_TEXT) หรือ content/journal-text.js (window.JOURNAL_TEXT)
      - ข้อความใน HTML คือข้อความสำรอง (ใช้เมื่อไม่มีรายการ หรือเปิดหน้าโดยไม่มี JavaScript)
      - ถ้าข้อความของรายการ "เหมือน" ข้อความใน HTML (เทียบตัวอักษร โครงสร้าง และลิงก์ ไม่สนใจ span)
        หน้าเว็บคง HTML เดิมไว้ทั้งหมด การตัดบรรทัดที่จัดไว้ (cj-kw, cj-nw) จึงยังอยู่จนกว่าจะมีคนแก้ข้อความ
      - ถ้าต่างกัน หน้าเว็บสร้างเนื้อหาใหม่จากข้อความของรายการตามรูปแบบ (format) ของรายการนั้น
      - ข้อความว่าง: ซ่อนองค์ประกอบนั้น
      ถ้าแก้ข้อความใน HTML ด้วยมือ ต้องแก้ข้อความในไฟล์ content/… ให้ตรงด้วย ไม่อย่างนั้นหน้าเว็บจะแสดงข้อความในไฟล์ content
      (ตรวจได้ด้วย window.TextSlots.report() ในคอนโซลของเบราว์เซอร์ ซึ่งบอกรายการที่ข้อความไม่ตรงกับ HTML)

   รูปแบบข้อความ (format) — ดูคำอธิบายเต็มใน README หัวข้อ "ข้อความหน้าเว็บ"
     line   ข้อความบรรทัดเดียว (ขึ้นบรรทัดใหม่ได้ไม่เกิน 3 บรรทัด เป็นการตัดบรรทัดในหัวข้อ)
     para   ย่อหน้าเดียว
     paras  หลายย่อหน้า เว้นบรรทัดว่างระหว่างย่อหน้า
     list   รายการ บรรทัดละ 1 ข้อ
     pairs  หัวข้อกับรายละเอียด: บรรทัดแรกเป็นหัวข้อ บรรทัดต่อไปเป็นรายละเอียด เว้นบรรทัดว่างระหว่างข้อ
     doc    เอกสารยาว: ## หัวข้อ  ### หัวข้อย่อย  #### ป้ายกำกับ  > ตัวอย่าง  - รายการ  1. รายการมีเลข  | ตาราง |
     url    ลิงก์ https (ใช้กับข้อมูลทั่วไปของเว็บเท่านั้น)
   ในข้อความ (ยกเว้น line และ url): **ตัวหนา**  [ข้อความลิงก์](https://… หรือ หน้า.html หรือ mailto:… หรือ facebook)
   และลิงก์ https:// หรืออีเมลที่พิมพ์ไว้เฉย ๆ กลายเป็นลิงก์ให้เอง
   ===================================================================== */
(function () {
  'use strict';

  var W = window;

  /* ---------- 1. ข้อมูลทั่วไปของเว็บ ---------- */

  // รหัสรายการใน content/site-text.js -> ชื่อค่าใน window.SITE
  var SITE_KEYS = {
    'site-description': 'description',
    'site-footer-note': 'footerNote',
    'site-facebook-url': 'facebookUrl',
    'site-facebook-backup-url': 'facebookDirectUrl'
  };

  function isHttps(v) { return /^https:\/\/[^\s"'<>\\]+$/.test(v); }

  if (W.SITE && Array.isArray(W.SITE_TEXT)) {
    W.SITE_TEXT.forEach(function (e) {
      if (!e || typeof e.text !== 'string' || !Object.prototype.hasOwnProperty.call(SITE_KEYS, e.id)) return;
      var v = e.text.replace(/\s+/g, ' ').trim();
      if (e.format === 'url' ? !isHttps(v) : (!v && e.id === 'site-description')) return;
      W.SITE[SITE_KEYS[e.id]] = v;
    });
  }

  function site(key) { return W.SITE && typeof W.SITE[key] === 'string' ? W.SITE[key] : ''; }

  /* ---------- 2. อ่านข้อความ ---------- */

  function lines(text) { return String(text).replace(/\r\n?/g, '\n').split('\n'); }

  // ข้อความแบ่งเป็นก้อนตามบรรทัดว่าง: [[บรรทัด, …], …] (ตัดช่องว่างหัวท้ายของแต่ละบรรทัด)
  function blocks(text) {
    var out = [], cur = null;
    lines(text).forEach(function (raw) {
      var line = raw.trim();
      if (!line) { cur = null; return; }
      if (!cur) { cur = []; out.push(cur); }
      cur.push(line);
    });
    return out;
  }

  // ลิงก์ที่ใช้ได้: https, mailto, หน้าในเว็บนี้ (ชื่อ.html) หรือคำว่า facebook (ลิงก์เพจของชมรม)
  function linkTarget(raw) {
    var t = String(raw || '').trim();
    if (t === 'facebook') return { href: site('facebookUrl') || '#', fb: true };
    if (isHttps(t)) return { href: t, external: true };
    if (/^mailto:[^\s"'<>\\:/]+@[^\s"'<>\\:/]+$/.test(t)) return { href: t };
    if (/^[a-z0-9][a-z0-9-]{0,60}\.html(?:[?#][A-Za-z0-9._~=&%-]{1,200})?$/.test(t)) return { href: t };
    return null;
  }

  var INLINE = /\*\*(?=\S)([\s\S]*?\S)\*\*|\[([^\[\]\n]+)\]\(([^()\s]+)\)|(https:\/\/[^\s<>"'()\[\]\\]+)|([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;

  // ข้อความในบรรทัด -> รายการชิ้น { t: 'text' | 'b' | 'a', … }
  function inline(text, noBold) {
    var out = [], last = 0, m;
    var s = String(text);
    var re = new RegExp(INLINE.source, 'g'); // ของใหม่ทุกครั้ง: inline เรียกตัวเองซ้อน (ตัวหนา ข้อความลิงก์)
    while ((m = re.exec(s))) {
      if (m[1] !== undefined && noBold) { re.lastIndex = m.index + 2; continue; }
      if (m.index > last) out.push({ t: 'text', v: s.slice(last, m.index) });
      if (m[1] !== undefined) {
        out.push({ t: 'b', c: inline(m[1], true) });
      } else if (m[2] !== undefined) {
        var target = linkTarget(m[3]);
        if (target) out.push({ t: 'a', target: target, c: inline(m[2], true) });
        else out.push({ t: 'text', v: m[0] });
      } else if (m[4] !== undefined) {
        // จุด จุลภาค ฯลฯ ท้ายลิงก์ไม่ใช่ส่วนของลิงก์
        var url = m[4].replace(/[.,;:!?]+$/, '');
        out.push({ t: 'a', target: { href: url, external: true }, c: [{ t: 'text', v: url }] });
        if (url.length < m[4].length) out.push({ t: 'text', v: m[4].slice(url.length) });
      } else {
        out.push({ t: 'a', target: { href: 'mailto:' + m[5] }, c: [{ t: 'text', v: m[5] }] });
      }
      last = re.lastIndex;
    }
    if (last < s.length) out.push({ t: 'text', v: s.slice(last) });
    return out;
  }

  /* ---------- 3. สร้างเนื้อหา ---------- */

  function el(tag, cls) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    return node;
  }

  function appendInline(parent, text) {
    (Array.isArray(text) ? text : inline(text)).forEach(function (part) {
      if (part.t === 'text') { parent.appendChild(document.createTextNode(part.v)); return; }
      if (part.t === 'b') { var b = el('strong'); appendInline(b, part.c); parent.appendChild(b); return; }
      var a = el('a');
      a.setAttribute('href', part.target.href);
      appendInline(a, part.c);
      if (part.target.fb) a.setAttribute('data-fb-link', '');
      if (part.target.external || part.target.fb) {
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
        var note = el('span', 'visually-hidden');
        note.textContent = ' (เปิดในแท็บใหม่)';
        a.appendChild(note);
      }
      parent.appendChild(a);
    });
    return parent;
  }

  function fill(target, text) {
    while (target.firstChild) target.removeChild(target.firstChild);
    appendInline(target, text);
  }

  // สำเนาของแม่แบบลำดับที่ i (ถ้าข้อมากกว่าแม่แบบ ใช้แม่แบบตัวสุดท้าย)
  function cloneTemplate(templates, i, fallbackTag) {
    var t = templates.length ? templates[Math.min(i, templates.length - 1)] : null;
    return t ? t.cloneNode(true) : el(fallbackTag || 'li');
  }

  var RENDER = {
    line: function (box, text) {
      lines(text).map(function (l) { return l.trim(); }).filter(Boolean).forEach(function (l, i) {
        if (i) box.appendChild(el('br'));
        box.appendChild(document.createTextNode(l));
      });
    },
    para: function (box, text) {
      appendInline(box, lines(text).map(function (l) { return l.trim(); }).filter(Boolean).join(' '));
    },
    paras: function (box, text) {
      blocks(text).forEach(function (b) { box.appendChild(appendInline(el('p'), b.join(' '))); });
    },
    list: function (box, text, templates) {
      lines(text).map(function (l) { return l.trim(); }).filter(Boolean).forEach(function (l, i) {
        var item = cloneTemplate(templates, i);
        fill(item.querySelector('[data-v]') || item, l);
        box.appendChild(item);
      });
    },
    pairs: function (box, text, templates) {
      blocks(text).forEach(function (b, i) {
        var item = cloneTemplate(templates, i);
        var k = item.querySelector('[data-k]'), v = item.querySelector('[data-v]'), l = item.querySelector('[data-l]');
        var rest = b.slice(1);
        // บรรทัดสุดท้ายที่เป็นลิงก์อย่างเดียว ไปอยู่ในตำแหน่งลิงก์ของแม่แบบ (ถ้ามี)
        var lm = rest.length > 1 && l ? /^\[([^\[\]\n]+)\]\(([^()\s]+)\)$/.exec(rest[rest.length - 1]) : null;
        if (l) {
          if (lm && linkTarget(lm[2])) { rest = rest.slice(0, -1); fill(l, [{ t: 'a', target: linkTarget(lm[2]), c: inline(lm[1], true) }]); l.parentNode.replaceChild(l.firstChild, l); }
          else l.parentNode.removeChild(l);
        }
        if (k) fill(k, b[0]);
        if (v) fill(v, rest.join(' '));
        else if (!k) fill(item, b.join(' '));
        box.appendChild(item);
      });
    },
    doc: function (box, text) {
      var list = null;
      lines(text).forEach(function (raw) {
        var line = raw.trim(), m, node;
        if (!line) { list = null; return; }
        if ((m = /^(#{2,4})\s+(.+)$/.exec(line))) {
          node = m[1].length === 4 ? el('p', 'cj-doc-label') : el(m[1].length === 2 ? 'h4' : 'h5');
          box.appendChild(appendInline(node, m[2])); list = null; return;
        }
        if ((m = /^>\s*(.*)$/.exec(line))) {
          if (m[1]) box.appendChild(appendInline(el('p', 'cj-doc-eg'), m[1]));
          list = null; return;
        }
        if ((m = /^[-•*]\s+(.+)$/.exec(line))) {
          if (!list || list.kind !== 'ul') { list = { kind: 'ul', node: el('ul', 'cj-doc-bullets') }; list.node.setAttribute('role', 'list'); box.appendChild(list.node); }
          list.node.appendChild(appendInline(el('li'), m[1])); return;
        }
        if ((m = /^(\(\d{1,3}\)|\d{1,3}\.(?:\d{1,3}\.?)*)\s+(.+)$/.exec(line))) {
          if (!list || list.kind !== 'ol') { list = { kind: 'ol', node: el('ol', 'cj-doc-list') }; list.node.setAttribute('role', 'list'); box.appendChild(list.node); }
          var li = el('li'), no = el('span', 'cj-doc-no');
          no.textContent = m[1];
          li.appendChild(no);
          li.appendChild(appendInline(el('span'), m[2]));
          list.node.appendChild(li); return;
        }
        if (line.charAt(0) === '|') {
          var cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) { return c.trim(); });
          if (!list || list.kind !== 'table') {
            var wrap = el('div', 'cj-doc-table'), table = el('table');
            var head = el('thead'), tr = el('tr');
            cells.forEach(function (c) { var th = el('th'); th.setAttribute('scope', 'col'); tr.appendChild(appendInline(th, c)); });
            head.appendChild(tr); table.appendChild(head);
            list = { kind: 'table', node: el('tbody') };
            table.appendChild(list.node); wrap.appendChild(table); box.appendChild(wrap);
            return;
          }
          var row = el('tr');
          cells.forEach(function (c, i) {
            var cell = el(i ? 'td' : 'th');
            if (!i) cell.setAttribute('scope', 'row');
            row.appendChild(appendInline(cell, c));
          });
          list.node.appendChild(row); return;
        }
        // ย่อหน้า: บรรทัดที่ติดกันรวมเป็นย่อหน้าเดียว
        if (list && list.kind === 'p') { list.node.appendChild(document.createTextNode(' ')); appendInline(list.node, line); return; }
        list = { kind: 'p', node: appendInline(el('p'), line) };
        box.appendChild(list.node);
      });
    }
  };

  /* ---------- 4. เทียบกับ HTML เดิม ---------- */

  // ลายเซ็นของเนื้อหา: ตัวอักษร (ยุบช่องว่าง) + ชื่อแท็กและคลาส + ลิงก์ ไม่นับ span, wbr, svg
  // และข้อความสำหรับโปรแกรมอ่านหน้าจอ (.visually-hidden)
  function sig(node) {
    var out = [];
    (function walk(n) {
      for (var c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) { out.push(c.nodeValue); continue; }
        if (c.nodeType !== 1) continue;
        var tag = c.tagName.toLowerCase();
        if (tag === 'svg' || tag === 'wbr' || (c.classList && c.classList.contains('visually-hidden'))) continue;
        if (tag === 'br') { out.push('\u0001br\u0002'); continue; }
        if (tag === 'span') { walk(c); continue; }
        var cls = typeof c.className === 'string' && c.className ? '.' + c.className.trim().split(/\s+/).sort().join('.') : '';
        var href = tag === 'a' ? '@' + (c.getAttribute('href') || '') : '';
        out.push('\u0001' + tag + cls + href + '\u0002');
        walk(c);
        out.push('\u0001/' + tag + '\u0002');
      }
    })(node);
    return out.join('').replace(/\s+/g, ' ').replace(/ ?(\u0001[^\u0002]*\u0002) ?/g, '$1').trim();
  }

  /* ---------- 5. ใส่ข้อความลงในหน้า ---------- */

  var entries = {};
  [W.PAGE_TEXT, W.JOURNAL_TEXT].forEach(function (list) {
    if (!Array.isArray(list)) return;
    list.forEach(function (e) {
      if (e && typeof e.id === 'string' && typeof e.text === 'string' && Object.prototype.hasOwnProperty.call(RENDER, e.format)) entries[e.id] = e;
    });
  });

  var differs = [];

  function apply(slot) {
    var e = entries[slot.getAttribute('data-text')];
    if (!e) return;
    if (!e.text.trim()) { slot.hidden = true; return; }
    var templates = [];
    if (e.format === 'list' || e.format === 'pairs') {
      for (var c = slot.firstElementChild; c; c = c.nextElementSibling) templates.push(c.cloneNode(true));
    }
    var box = slot.cloneNode(false);
    RENDER[e.format](box, e.text, templates);
    if (sig(box) === sig(slot)) return;
    differs.push(e.id);
    while (slot.firstChild) slot.removeChild(slot.firstChild);
    while (box.firstChild) slot.appendChild(box.firstChild);
  }

  Array.prototype.forEach.call(document.querySelectorAll('[data-text]'), apply);

  // ที่อยู่เพจ Facebook ที่แสดงเป็นตัวอักษร และลิงก์สำรองของเพจ (หน้าติดต่อเรา)
  Array.prototype.forEach.call(document.querySelectorAll('[data-fb-url-text]'), function (node) {
    if (site('facebookUrl')) node.textContent = site('facebookUrl');
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-fb-backup-link]'), function (a) {
    if (site('facebookDirectUrl')) a.setAttribute('href', site('facebookDirectUrl'));
  });

  W.TextSlots = {
    // รหัสของรายการที่ข้อความไม่ตรงกับ HTML ของหน้านี้ (หน้าเว็บจึงสร้างเนื้อหาใหม่จากไฟล์ content)
    report: function () { return differs.slice(); },
    sig: sig
  };
})();
