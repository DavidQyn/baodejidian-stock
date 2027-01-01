// SPDX-License-Identifier: AGPL-3.0-only
// 导入前的格式整理：表头叫法不一样、日期写成文字、数量带单位、一行一条的流水账，都先排成标准样子再读。改了什么、哪行认不出，都列给人看
'use strict';
const TD_SAY = { date: '日期写成了文字，改成标准日期', num: '数量带了单位、逗号或全角字，改成数字', down: '日期或型号空着，按上面一行补上' };
const tdText = v => (v === undefined || v === null ? '' : String(v).normalize('NFKC').replace(/\s+/g, ' ').trim()), tdHead = v => tdText(v).replace(/\s|\(.*?\)|[:*]/g, '');
// 各种叫法。整格对上才算，免得把“备注日期”也当成日期
const TD_NAMES = { date: /^(日期|时间|年月日|(送货|发货|出货|进料|来料|收货|收料|出入库|单据)日期)$/, model: /^(型号|机型|产品|产品型号|产品名称|项目|车型|规格型号)$/, part: /^(零件|零件名称|名称|品名|部件|物料|物料名称|货物名称)$/, in: /^(进料|来料|入库|收料|收货|进货)(数量|数|件数)?$/, out: /^(发货|出库|送货|交货|出货)(数量|数|件数)?$/, type: /^(类型|进出|出入|出入库|收发|进\/出|方向)$/, qty: /^(数量|件数|数目|个数)$/, note: /^(备注|说明|附注)$/ };
const TD_IN = /进料|来料|入库|收料|收货|进货/, TD_OUT = /发货|出库|送货|交货|出货/, TD_SUM = /^(合计|小计|总计|累计)/;

// 日期：2026-1-5、2026.1.5、20260105、26/1/5、1月5日（没写年份的用 year）。返回 { day, fixed 是不是改过, guess 年份是猜的 }
function tdDay(v, old, year) {
  const a = xlDay(v, old); if (a) return { day: tdReal(a) ? a : '' }; const s = tdText(v).replace(/\s/g, '').replace(/(星期|周).$/, ''); let m, g = false;
  if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s)) || (m = /^(\d{4}|\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})[日号]?$/.exec(s))) m = [m[1].length === 2 ? '20' + m[1] : m[1], m[2], m[3]];
  else if (year && (m = /^(\d{1,2})[-/.月](\d{1,2})[日号]?$/.exec(s)) && typeof v === 'string') { m = [year, m[1], m[2]]; g = true; } else return { day: '' };
  const day = `${m[0]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`; return tdReal(day) ? { day, fixed: true, guess: g } : { day: '' };
}
const tdReal = s => { const d = new Date(s + 'T00:00:00Z'); return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === s; };
// 数量：1,200、１２０、120件、120 pcs。空的和横线当没有。认不出返回 NaN
function tdNum(v) {
  if (typeof v === 'number') return { n: v }; if (/\d\s+\d/.test(tdText(v))) return { n: NaN }; const s = tdText(v).replace(/\s/g, ''); if (/^([-/—–]+|无)?$/.test(s)) return { n: null };
  const m = /^(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(件|个|只|根|套|张|块|片|条|支|kg|公斤|pcs|pc)?$/i.exec(s); return m ? { n: Number(m[1].replaceAll(',', '') + (m[2] || '')), fixed: true } : { n: NaN };
}

/* ---------- 一行一条的流水账：日期、型号、零件、进料、发货、备注 ---------- */
function tdFind(R) {
  for (let h = 0; h < Math.min(R.length, 15); h++) {
    const H = Array.from(R[h] || [], tdHead), c = {}; for (const k in TD_NAMES) { const i = H.findIndex(t => TD_NAMES[k].test(t)); if (i >= 0) c[k] = i; }
    if (c.date !== undefined && c.part !== undefined && (c.in !== undefined || c.out !== undefined || (c.type !== undefined && c.qty !== undefined))) return { h, c };
  } return null;
}
function tdFlat(s, map) {
  const R = s.rows, { h, c } = map, fixes = {}, lost = [], by = new Map(), fix = (k, line) => (fixes[k] ??= []).push(line), cell = (r, k) => (c[k] === undefined ? undefined : r[c[k]]); let day = '', model = '';
  const known = new Set(Object.values(c)), extra = Array.from(R[h] || [], tdText).filter((t, i) => t && !known.has(i));
  for (let i = h + 1; i < R.length; i++) {
    const r = R[i], line = i + 1; if (!r || !r.some(v => tdText(v))) continue; if (['date', 'model', 'part'].some(k => TD_SUM.test(tdText(cell(r, k))))) continue; const miss = why => lost.push({ line, why, text: r.map(tdText).filter(Boolean).join('，').slice(0, 80) });
    const raw = cell(r, 'date'), part = tdText(cell(r, 'part')), d = tdDay(raw, s.old, day.slice(0, 4)), note = tdText(cell(r, 'note')); if (c.model !== undefined && tdText(cell(r, 'model'))) model = tdText(cell(r, 'model')); else if (c.model !== undefined && model) fix('down', line);
    if (tdText(raw) && !d.day) { miss(`日期“${tdText(raw).slice(0, 20)}”看不懂`); continue; } if (d.day) { day = d.day; if (d.fixed) fix('date', line); } else if (day) fix('down', line); else { miss('没写日期'); continue; }
    if (!part) { miss('没写零件'); continue; } if (c.model !== undefined && !model) { miss('没写型号'); continue; }
    let a = tdNum(cell(r, 'in')), b = tdNum(cell(r, 'out')); if (c.type !== undefined && c.qty !== undefined && c.in === undefined && c.out === undefined) { const q = tdNum(cell(r, 'qty')), t = tdText(cell(r, 'type')), to = TD_IN.test(t) || t === '进' || t === '入' ? 1 : TD_OUT.test(t) || t === '出' || t === '发' ? 2 : 0; if (!to) { miss(`不知道“${t.slice(0, 20)}”是进还是出`); continue; } a = to === 1 ? q : { n: null }; b = to === 2 ? q : { n: null }; }
    const wrong = [a, b].find(q => q.n !== null && (!Number.isFinite(q.n) || q.n < 0 || Math.abs(q.n * 1000 - Math.round(q.n * 1000)) > 1e-6)); if (wrong) { miss('数量看不懂'); continue; } if (!a.n && !b.n) { miss('没写数量'); continue; } if (a.fixed || b.fixed) fix('num', line);
    const m = c.model === undefined ? s.name.trim() : model, x = by.get(m) || { parts: new Set(), rows: [] }; by.set(m, x); x.parts.add(part);
    // 同一天、同一个型号、备注一样的几行，算同一张单
    const last = x.rows.at(-1); if (last && last.day === day && last.note === note && last.at === line - 1 && !last.got.has(part)) { last.got.set(part, [a.n, b.n]); last.at = line; } else x.rows.push({ day, note, line, at: line, got: new Map([[part, [a.n, b.n]]]), guess: d.guess });
  }
  const out = [...by].map(([name, x]) => tdSheet(name, [...x.parts], x.rows, s)); const say = [`按一行一条的流水读${by.size > 1 || c.model !== undefined ? `，分成 ${by.size} 个型号` : ''}`]; if (extra.length) say.push(`这几列没有用到：${extra.slice(0, 8).join('、')}`);
  return { sheets: out, info: { name: s.name, say, fixes, lost } };
}
// 排成读表那边认识的样子：第三行是表头，左边进料，右边发货
function tdSheet(name, parts, rows, s) {
  const rest = rows.map(w => Object.assign([w.day, ...parts.map(p => w.got.get(p)?.[0] ?? undefined), ...parts.map(p => w.got.get(p)?.[1] ?? undefined), w.note || undefined], { line: w.line, guess: w.guess }));
  return { name, old: s.old, from: s.name, rows: [[], [undefined, '进料'], ['日期', ...parts, ...parts, '备注'], ...rest] };
}

// 合计下面又写的、有日期又有数量的行：不读，但要说出来
const tdBelow = (R, i, dc, cols, old, day) => R.slice(i + 1).flatMap((r, k) => (r && tdDay(r[dc], old, day.slice(0, 4)).day && cols.some(c => tdNum(r[c]).n) ? [{ line: r.line || i + k + 2, why: '写在合计下面，没有读', text: r.map(tdText).filter(Boolean).join('，').slice(0, 80) }] : []));

/* ---------- 左右两边的表：表头不在第三行、两边零件顺序不一样、备注不在最后 ---------- */
function tdWide(s) {
  const R = s.rows; for (let h = 0; h < Math.min(R.length, 15); h++) {
    const H = Array.from(R[h] || [], tdHead), dc = H.findIndex(t => TD_NAMES.date.test(t)); if (dc < 0) continue; const G = Array.from(R[h - 1] || [], tdText), cols = []; let side = '', nc = -1;
    for (let i = 0; i < Math.max(H.length, G.length); i++) {
      const g = G[i] || ''; if (TD_IN.test(g)) side = 'in'; else if (TD_OUT.test(g)) side = 'out'; if (i === dc || !H[i]) continue; if (TD_NAMES.note.test(H[i])) { nc = i; continue; } if (TD_SUM.test(H[i])) continue;
      const own = /^(进料|来料|入库|收料)(.+)$/.exec(H[i]) ? 'in' : /^(发货|出库|送货|出货)(.+)$/.exec(H[i]) ? 'out' : ''; if (own) cols.push([i, own, H[i].slice(2)]); else if (side) cols.push([i, side, H[i]]);
    }
    if (!cols.length || new Set(cols.map(x => x[1] + x[2])).size !== cols.length) continue; const parts = [...new Set(cols.map(x => x[2]))], fixes = {}, lost = [], rows = []; let day = '';
    for (let i = h + 1; i < R.length; i++) {
      const r = R[i], line = i + 1; if (!r || !r.some(v => tdText(v))) continue; if (/^(小计|累计)/.test(tdText(r[dc]))) continue; if (TD_SUM.test(tdText(r[dc]))) { lost.push(...tdBelow(R, i, dc, cols.map(x => x[0]), s.old, day)); break; } const miss = why => lost.push({ line, why, text: r.map(tdText).filter(Boolean).join('，').slice(0, 80) }), got = new Map(), d = tdDay(r[dc], s.old, day.slice(0, 4)); let bad = '', num = false;
      for (const [k, side, p] of cols) { const q = tdNum(r[k]); if (q.n === null || q.n === 0) continue; if (!Number.isFinite(q.n) || q.n < 0 || Math.abs(q.n * 1000 - Math.round(q.n * 1000)) > 1e-6) { bad = `“${tdText(r[k]).slice(0, 20)}”不是数量`; break; } num ||= q.fixed; const o = got.get(p) || [null, null]; o[side === 'in' ? 0 : 1] = q.n; got.set(p, o); }
      if (bad) { miss(bad); continue; } if (!got.size) continue; if (tdText(r[dc]) && !d.day) { miss(`日期“${tdText(r[dc]).slice(0, 20)}”看不懂`); continue; } if (d.day) { day = d.day; if (d.fixed) (fixes.date ??= []).push(line); } else if (day) (fixes.down ??= []).push(line); else { miss('没写日期'); continue; }
      if (num) (fixes.num ??= []).push(line); rows.push({ day, note: nc < 0 ? '' : tdText(r[nc]), line, got, guess: d.guess });
    }
    if (rows.length) return { sheets: [tdSheet(s.name, parts, rows, s)], info: { name: s.name, say: ['表头的位置或者顺序和标准的不一样，按名称重新对好了'], fixes, lost } };
  } return null;
}
// 标准的原样不动；不标准的先试流水账，再试左右两边的表；都不像的留给人指定列
function tidyBook(sheets, maps = new Map()) {
  const out = [], infos = []; for (const s of sheets) {
    const map = maps.get(s.name), std = !map && readSheet(s); if (std && (std.rows || std.skip === '模板')) { out.push(s); continue; }
    const r = map ? tdFlat(s, map) : /未发货|总表|汇总/.test(s.name) ? null : tdFind(s.rows) ? tdFlat(s, tdFind(s.rows)) : tdWide(s); if (r && r.sheets.length) { out.push(...r.sheets); infos.push(r.info); } else { out.push(s); if (r) infos.push(r.info); }
  } return { sheets: out, infos };
}

/* ---------- 写 .xlsx：标准模板、整理好的表 ---------- */
const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; }), crc32 = u => { let c = 0xffffffff; for (const b of u) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zipStore(files) {
  const enc = new TextEncoder(), parts = [], tail = []; let at = 0, size = 0; for (const [name, text] of files) {
    const n = enc.encode(name), d = enc.encode(text), c = crc32(d), h = new DataView(new ArrayBuffer(30)), t = new DataView(new ArrayBuffer(46)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(12, 33, true); h.setUint32(14, c, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, n.length, true);
    t.setUint32(0, 0x02014b50, true); t.setUint16(4, 20, true); t.setUint16(6, 20, true); t.setUint16(14, 33, true); t.setUint32(16, c, true); t.setUint32(20, d.length, true); t.setUint32(24, d.length, true); t.setUint16(28, n.length, true); t.setUint32(42, at, true); parts.push(h, n, d); tail.push(t, n); at += 30 + n.length + d.length; size += 46 + n.length;
  }
  const e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, at, true); return new Blob([...parts, ...tail, e], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
// sheets：[{ name, widths, rows }]。第一行是表头；{ day } 是日期，数字是数字，别的是文字
function writeXlsx(sheets) {
  const x = s => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]), H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', O = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006';
  const cell = (v, r, c) => { const at = String.fromCharCode(65 + c) + (r + 1); if (v === undefined || v === null || v === '') return ''; if (v.day) return `<c r="${at}" s="2"><v>${Math.round((Date.parse(v.day) - Date.UTC(1899, 11, 30)) / 864e5)}</v></c>`; if (typeof v === 'number') return `<c r="${at}"><v>${v}</v></c>`; return `<c r="${at}" t="inlineStr"${r ? '' : ' s="1"'}><is><t xml:space="preserve">${x(v)}</t></is></c>`; };
  return zipStore([
    ['[Content_Types].xml', `${H}<Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${H}<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${O}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${H}<workbook xmlns="${M}" xmlns:r="${O}"><sheets>${sheets.map((s, i) => `<sheet name="${x(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${H}<Relationships xmlns="${P}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${O}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${O}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${H}<styleSheet xmlns="${M}"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Microsoft YaHei"/></font><font><b/><sz val="11"/><name val="Microsoft YaHei"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE0F0FF"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>`],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, `${H}<worksheet xmlns="${M}"><sheetViews><sheetView workbookViewId="0"${i ? '' : ' tabSelected="1"'}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${s.widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"${s.days === c ? ' style="2"' : ''}/>`).join('')}</cols><sheetData>${s.rows.map((r, n) => `<row r="${n + 1}">${r.map((v, c) => cell(v, n, c)).join('')}</row>`).join('')}</sheetData></worksheet>`]),
  ]);
}
const TD_COLS = ['日期', '型号', '零件', '进料', '发货', '备注'], TD_WIDTH = [14, 20, 18, 12, 12, 36];
const tdTemplate = () => writeXlsx([{ name: '进料发货', widths: TD_WIDTH, days: 0, rows: [TD_COLS] }, { name: '模板说明', widths: [14, 70], rows: [['栏目', '怎么填'], ['日期', '写成 2026-01-05 这样。'], ['型号', '产品型号，同一个型号每次写法要一样。'], ['零件', '例如 左边框。一种零件一行。'], ['进料', '客户来料的数量，只写数字。没有就空着。'], ['发货', '发给客户的数量，只写数字。没有就空着。'], ['备注', '可以不填。写“报废”的发货按报废记，写“补料”的进料按其他入库记。'], ['例子', '2026-01-05，示例型号，左边框，进料 100']] }]);
const tdRows = b => b.sheets.filter(x => !x.errors.length).flatMap(x => x.rows.flatMap(w => [...new Set([...w.in.keys(), ...w.out.keys()])].map(p => [w.date ? { day: w.date } : '', `${x.model}${x.kind ? `（${x.kind}）` : ''}`, p, w.in.get(p), w.out.get(p), w.note])));
