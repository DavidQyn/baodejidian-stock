// SPDX-License-Identifier: AGPL-3.0-only
// 在浏览器里读 .xlsx：它是一个压缩包，里面是 XML。只取每格的值，不算公式、不看图片和宏，文件不上传
'use strict';
// 解开后最多多大、多少个标签、多少行，防止很小的文件把页面卡死。真的表一般不到 1 MB
const XL_MAX = 2e7, XL_TAGS = 1e6, XL_ROWS = 10000, XL_TEXT = 500;
async function unzip(buf) {
  const v = new DataView(buf), u8 = new Uint8Array(buf), bad = () => new Error('这个文件打不开，请确认是 .xlsx 文件，没有加密码'); let e = buf.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw bad();
  const out = new Map(); let p = v.getUint32(e + 16, true), left = XL_MAX;
  for (let n = v.getUint16(e + 10, true); n > 0; n--) {
    if (p + 46 > buf.byteLength || v.getUint32(p, true) !== 0x02014b50) throw bad();
    const how = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true), name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl)); p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    out.set(name.replace(/^\//, ''), async () => {
      const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), raw = u8.subarray(from, from + size); if (how !== 0 && how !== 8) throw bad();
      const r = (how ? new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')) : new Blob([raw]).stream()).getReader(), dec = new TextDecoder(); let s = '';
      for (;;) { const { value, done } = await r.read(); if (done) break; if ((left -= value.length) < 0) { r.cancel(); throw new Error('这个文件太大了'); } s += dec.decode(value, { stream: true }); }
      return s + dec.decode();
    });
  }
  return out;
}
const readXlsx = async buf => { try { return await xlRead(buf); } catch (e) { throw /[\u4e00-\u9fff]/.test(e.message) ? e : new Error('这个文件读不了，请在 Excel 里另存一份再试'); } };
// 返回 [{ name 分表名, rows: [[值]] }]，行号从 0 开始，空格子是 undefined；数字是数字，别的是文字
async function xlRead(buf) {
  if (!globalThis.DecompressionStream) throw new Error('这个浏览器太旧，读不了 Excel，请先更新浏览器');
  let tags = 0, lines = 0; const zip = await unzip(buf), xml = async f => {
    const s = await zip.get(f)?.(); if (s === undefined) return null; if (/<!DOCTYPE/i.test(s)) throw new Error('这个文件里有不该有的内容，没有读');
    for (let i = -1; (i = s.indexOf('<', i + 1)) >= 0;) if (++tags > XL_TAGS) throw new Error('这个文件太大了');
    const x = new DOMParser().parseFromString(s, 'application/xml'); if (x.getElementsByTagName('parsererror').length) throw new Error('这个文件坏了，请在 Excel 里另存一份再试'); return x;
  };
  const all = (x, t) => [...x.getElementsByTagNameNS('*', t)], words = x => all(x, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('');
  const book = await xml('xl/workbook.xml'), rels = await xml('xl/_rels/workbook.xml.rels'); if (!book || !rels) throw new Error('这不是 Excel 的 .xlsx 文件');
  const to = new Map(all(rels, 'Relationship').map(r => [r.getAttribute('Id'), r.getAttribute('Target')])), ss = await xml('xl/sharedStrings.xml'), shared = ss ? all(ss, 'si').map(words) : [], out = [];
  const old = ['1', 'true'].includes(all(book, 'workbookPr')[0]?.getAttribute('date1904'));
  for (const s of all(book, 'sheet')) {
    const rid = [...s.attributes].find(a => a.localName === 'id' && a.prefix)?.value, t = to.get(rid), x = t && await xml(t.startsWith('/') ? t.slice(1) : 'xl/' + t), rows = []; if (!x) continue;
    let r = -1;
    for (const row of all(x, 'row')) {
      r = row.hasAttribute('r') ? Number(row.getAttribute('r')) - 1 : r + 1; if (!(r >= 0 && r < 20000)) continue; if (row.firstElementChild && ++lines > XL_ROWS) throw new Error(`行数太多了，一次最多 ${XL_ROWS} 行`); const cells = rows[r] = []; let c = -1;
      for (const k of row.children) {
        const a = /^[A-Z]+/.exec(k.getAttribute('r') || ''); c = a ? [...a[0]].reduce((n, h) => n * 26 + h.charCodeAt(0) - 64, 0) - 1 : c + 1; if (c > 200) continue;
        const type = k.getAttribute('t'), val = [...k.children].find(z => z.localName === 'v')?.textContent, v = type === 'inlineStr' ? words(k) : val === undefined ? undefined : type === 's' ? shared[Number(val)] : !type || type === 'n' ? Number(val) : val;
        if (v !== undefined && v !== '') cells[c] = typeof v === 'string' ? v.slice(0, XL_TEXT) : v;
      }
    }
    out.push({ name: (s.getAttribute('name') || '').slice(0, 60), rows, old });
  }
  return out;
}
// Excel 的日期是从 1899-12-30 起的天数（老 Mac 的表从 1904 年起）；也认写成文字的 2026/1/5
function xlDay(v, old) {
  if (typeof v === 'number') return v > 20000 && v < 80000 ? new Date(Date.UTC(1899, 11, 30) + (Math.floor(v) + (old ? 1462 : 0)) * 864e5).toISOString().slice(0, 10) : '';
  const m = /^\s*(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?\s*$/.exec(v ?? ''); return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
}
