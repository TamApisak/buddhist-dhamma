/* =====================================================================
   เครื่องมือสำหรับผู้พัฒนา: อ่านข้อความจาก HTML ของหน้าเว็บ ออกมาเป็นข้อความตามรูปแบบของ js/text-slots.js
   ใช้เมื่อเพิ่มจุดแก้ข้อความใหม่ (data-text) ในหน้าเว็บ แล้วต้องการข้อความตั้งต้นสำหรับไฟล์ content/…

   วิธีใช้: เปิดหน้าเว็บในเบราว์เซอร์ (ผ่าน node tools/serve.js) แล้ววางไฟล์นี้ในคอนโซล จากนั้นเรียก
     TextSlotsExtract({ 'about-lead': 'para', 'about-work': 'pairs', … })
   (ควรอ่านจาก HTML ของไฟล์ที่ยังไม่ผ่านสคริปต์ เช่น
     new DOMParser().parseFromString(await (await fetch('about.html')).text(), 'text/html')
    แล้วส่งเป็นค่าที่สอง เพราะหน้าที่เปิดอยู่อาจถูก js/text-slots.js เปลี่ยนเนื้อหาไปแล้ว)
   ได้ผลเป็น { รหัส: ข้อความ } ของทุกรหัสที่ส่งไป (รหัสที่ไม่พบในหน้าได้ค่า null)
   ข้อความที่ได้ เมื่อ js/text-slots.js แสดงผล จะได้เนื้อหาเหมือน HTML เดิม (window.TextSlots.report() ว่าง)
   ===================================================================== */
(function () {
  'use strict';

  function squash(s) { return String(s).replace(/\s+/g, ' '); }

  function visibleText(node) {
    var out = '';
    for (var c = node.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) out += c.nodeValue;
      else if (c.nodeType === 1 && !(c.classList && c.classList.contains('visually-hidden')) && c.tagName.toLowerCase() !== 'svg') out += visibleText(c);
    }
    return out;
  }

  function inline(node) {
    var out = '';
    for (var c = node.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) { out += c.nodeValue; continue; }
      if (c.nodeType !== 1) continue;
      var tag = c.tagName.toLowerCase();
      if (tag === 'svg' || tag === 'wbr' || (c.classList && c.classList.contains('visually-hidden'))) continue;
      if (tag === 'strong' || tag === 'b') { out += '**' + inline(c).trim() + '**'; continue; }
      if (tag === 'a') {
        var href = c.getAttribute('href') || '';
        var text = squash(visibleText(c)).trim();
        if (c.hasAttribute('data-fb-link')) out += '[' + text + '](facebook)';
        else if (/^https:\/\//.test(href) && text === href) out += href;
        else if (/^mailto:/.test(href) && 'mailto:' + text === href) out += text;
        else out += '[' + text + '](' + href + ')';
        continue;
      }
      out += inline(c);
    }
    return out;
  }

  function line(node) { return squash(inline(node)).trim(); }

  var FORMAT = {
    line: function (slot) {
      var parts = [''];
      (function walk(n) {
        for (var c = n.firstChild; c; c = c.nextSibling) {
          if (c.nodeType === 3) parts[parts.length - 1] += c.nodeValue;
          else if (c.nodeType === 1 && c.tagName.toLowerCase() === 'br') parts.push('');
          else if (c.nodeType === 1 && c.tagName.toLowerCase() !== 'svg') walk(c);
        }
      })(slot);
      return parts.map(function (p) { return squash(p).trim(); }).filter(Boolean).join('\n');
    },
    para: line,
    paras: function (slot) {
      return Array.prototype.map.call(slot.children, line).join('\n\n');
    },
    list: function (slot) {
      return Array.prototype.map.call(slot.children, function (li) { return line(li.querySelector('[data-v]') || li); }).join('\n');
    },
    pairs: function (slot) {
      return Array.prototype.map.call(slot.children, function (item) {
        var k = item.querySelector('[data-k]'), v = item.querySelector('[data-v]'), l = item.querySelector('[data-l]');
        var out = [];
        if (k) out.push(line(k));
        if (v) out.push(line(v));
        if (l) {
          var wrap = document.createElement('span');
          wrap.appendChild(l.cloneNode(true));
          out.push(line(wrap));
        }
        return out.join('\n');
      }).join('\n\n');
    },
    doc: function (slot) {
      var out = [];
      var prev = '';
      Array.prototype.forEach.call(slot.children, function (c) {
        var tag = c.tagName.toLowerCase(), text;
        var kind = tag;
        if (tag === 'h4') text = '## ' + line(c);
        else if (tag === 'h5') text = '### ' + line(c);
        else if (tag === 'p' && c.classList.contains('cj-doc-label')) { text = '#### ' + line(c); kind = 'label'; }
        else if (tag === 'p' && c.classList.contains('cj-doc-eg')) { text = '> ' + line(c); kind = 'eg'; }
        else if (tag === 'p') text = line(c);
        else if (tag === 'ul') text = Array.prototype.map.call(c.children, function (li) { return '- ' + line(li); }).join('\n');
        else if (tag === 'ol') {
          text = Array.prototype.map.call(c.children, function (li) {
            var no = li.querySelector('.cj-doc-no');
            return line(no) + ' ' + line(li.children[1]);
          }).join('\n');
        } else if (tag === 'div' && c.classList.contains('cj-doc-table')) {
          text = Array.prototype.map.call(c.querySelectorAll('tr'), function (tr) {
            return '| ' + Array.prototype.map.call(tr.children, line).join(' | ') + ' |';
          }).join('\n');
        } else throw new Error('ไม่รู้จักองค์ประกอบ ' + tag + ' ในเอกสาร');
        // ป้ายกำกับกับตัวอย่างที่ต่อกันอยู่ในก้อนเดียวกัน (ไม่เว้นบรรทัด) อ่านง่ายกว่า
        var joinTight = (kind === 'eg' && (prev === 'eg' || prev === 'label'));
        if (joinTight) out[out.length - 1] += '\n' + text; else out.push(text);
        prev = kind;
      });
      return out.join('\n\n');
    }
  };

  // root: เอกสารที่จะอ่าน (ค่าเริ่มต้นคือหน้าที่เปิดอยู่) เช่น HTML ของหน้าอื่นที่อ่านด้วย DOMParser
  window.TextSlotsExtract = function (formats, root) {
    var result = {};
    Object.keys(formats).forEach(function (id) {
      var slot = (root || document).querySelector('[data-text="' + id + '"]');
      result[id] = slot ? FORMAT[formats[id]](slot) : null;
    });
    return result;
  };
})();
