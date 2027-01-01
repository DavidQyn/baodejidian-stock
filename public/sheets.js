// SPDX-License-Identifier: AGPL-3.0-only
// 导入“进料、发货统计表”：一张分表一个型号，左边进料、右边发货。先预览对数，点确认才写进库存，可以整批撤回
'use strict';
const SH = { rows: null, book: null, name: '', party: '', busy: '' };
ON_LOGOUT.push(() => Object.assign(SH, { rows: null, book: null, name: '', party: '', busy: '' }));
PAGES[0][1].push(['sheets', '导入统计表', 2]); NOTE_KIND.sheets = '导入';
const loadSheets = fetchInto('/api/sheets', r => { SH.rows = r.rows || []; }, 'sheets');
const shSum = (m, k, q) => m.set(k, (m.get(k) || 0) + q), shWords = m => [...m].filter(x => x[1]).map(([k, q]) => `${k} ${fmt(q)}`).join('，');
const shText = v => (v === undefined || v === null ? '' : String(v).replace(/\s+/g, ' ').trim());

/* ---------- 读表 ----------
   一张分表：第三行是表头（日期、进料的零件、发货的零件、备注），下面是明细，到“合计”为止。列数每张不同，按表头认 */
function readSheet(s) {
  const name = s.name.trim(), R = s.rows, h = R.findIndex((r, i) => i < 10 && r && shText(r[0]) === '日期'); if (/^模板/.test(name)) return { name, skip: '模板' };
  if (h < 0 || !/进料/.test((R[h - 1] || []).map(shText).join(''))) return { name, skip: '不是进料发货表' };
  const heads = Array.from(R[h], shText), note = heads.indexOf('备注'), n = (note - 1) / 2, parts = heads.slice(1, 1 + n); if (note < 3 || !Number.isInteger(n) || parts.some((p, i) => p !== heads[1 + n + i])) return { name, skip: '', bad: '表头看不懂：进料和发货两边的零件要一样，最后一列是“备注”' };
  const base = name.replace(/进料发货单\s*\d*$/, '').trim(), kind = /[（(](.+?)[）)]/.exec(base)?.[1] || '', model = base.replace(/[（(].*?[）)]/g, '').trim() || base, code = (model + kind.replace(/[、，,\s]/g, '')).slice(0, 24);
  const x = { name, model, kind, code, parts: parts.filter(Boolean), rows: [], mode: 'yes', why: '', errors: [], totalOk: null }, sum = Array(2 * n).fill(0); let last = '';
  for (let i = h + 1; i < R.length; i++) {
    const r = R[i] || [], a = shText(r[0]), line = i + 1; if (a === '合计') { const t = r.slice(1, 1 + 2 * n).map(v => Number(v) || 0); x.totalOk = sum.every((q, k) => Math.abs(q - (t[k] || 0)) < 1e-6); break; }
    const date = xlDay(r[0], s.old), memo = shText(r[note]), w = { sheet: x, line, date, note: memo, in: new Map(), out: new Map(), on: true, why: [] }; if (a && !date && typeof r[0] !== 'number' && /[作做]废/.test(a)) x.dead = a; if (date) last = date;
    for (let c = 0; c < 2 * n; c++) {
      const v = r[1 + c]; if (v === undefined || shText(v) === '') continue; const q = Number(v), p = parts[c % n];
      if (!p || !Number.isFinite(q) || q < 0 || Math.abs(q * 1000 - Math.round(q * 1000)) > 1e-6) { x.errors.push(`第 ${line} 行的“${shText(v).slice(0, 20)}”不是数量`); continue; }
      if (q) { shSum(c < n ? w.in : w.out, p, q); sum[c] += q; }
    }
    if (!w.in.size && !w.out.size) continue; x.rows.push(w);
    if (!date) { w.date = last; w.why.push(last ? `没写日期，先按上一行的 ${last} 记` : '没写日期'); if (!last) w.on = false; }
    if (w.date > D.today) { w.on = false; w.why.push('日期在今天以后，记不进去'); }
    if (/实际|其中|不计入|出入/.test(memo)) w.why.push('备注里说数量有出入，按表里的数记');
  }
  if (x.dead) { x.mode = 'no'; x.why = `表里写着“${x.dead}”`; }
  return x;
}
// 有总表的，按总表里的“是否计入”来
function readChoice(sheets) {
  const m = new Map(); for (const { rows } of sheets) {
    const h = rows.findIndex(r => r && r.some(v => shText(v) === '是否计入') && r.some(v => shText(v) === '分表名称')); if (h < 0) continue;
    const H = Array.from(rows[h], shText), a = H.indexOf('是否计入'), b = H.indexOf('分表名称'); for (const r of rows.slice(h + 1)) if (r && shText(r[b])) m.set(shText(r[b]), shText(r[a]) !== '否');
  } return m;
}
const shSign = (w, t) => `${t}|${w.date}|${[...w[t]].map(([p, q]) => p + q).sort().join('|')}`;
function readBook(sheets) {
  const all = sheets.map(readSheet), use = all.filter(x => x.rows), pick = readChoice(sheets), seen = new Map();
  for (const x of use) for (const w of x.rows) for (const t of ['in', 'out']) if (w[t].size > 1) { const k = shSign(w, t); seen.set(k, [...(seen.get(k) || []), w]); }
  // 两张表里日期、零件、数量都一样：有凭据说明是同一笔的，只留一笔；没凭据的只提醒
  for (const g of seen.values()) for (const w of g) {
    const o = g.find(z => z.sheet !== w.sheet && z.sheet.code !== w.sheet.code && z.sheet.mode !== 'no'); if (!o || w.sheet.mode === 'no') continue; const at = `和“${o.sheet.name}”第 ${o.line} 行日期、数量一样`;
    const pre = z => /预投料/.test(z.sheet.name), drop = (/预投料/.test(w.note) && pre(o)) || pick.get(w.sheet.name) === false; if (drop) { w.on = false; w.why.push(at + '，同一笔只记一次'); } else if (w.in.size > 1 && o.on) w.why.push(at + '，看看是不是重复登记');
  }
  for (const x of use) { if (x.mode === 'yes' && pick.get(x.name) === false) { x.mode = 'level'; x.why = '总表里写着不计入'; } if (x.errors.length) x.mode = 'no'; }
  const b = { sheets: use, skipped: all.filter(x => !x.rows) };
  // 发货比进料多的记不进去：注明是别处的料的，先不记
  for (let again = true; again;) { again = false; const left = shPlan(b).left; for (const x of use) if (x.mode !== 'no') for (const w of x.rows) if (w.on && /预投料/.test(w.note) && [...w.out.keys()].some(p => left.get(`${x.code}-${p}`) < 0)) { w.on = false; w.why.push('用的是别的表的料，这张表里没有进料，记不进去'); again = true; } }
  return b;
}

/* ---------- 排成单据 ---------- */
function shPlan(b) {
  const items = new Map(), docs = [], left = new Map(), count = new Map();
  for (const x of b.sheets) {
    const rest = new Map(), put = (type, kind, w, ls) => {
      // 编号从内容来：同一份表以后加了几行再导，旧的认得出来，不会记两次
      const s = `${x.code}|${type === 'count' ? 'level|' + x.name : ''}|${w.date}|${type}|${[...ls].map(([p, q]) => p + '=' + q).sort().join('|')}`; shSum(count, s, 1); if (!w.on || x.mode === 'no') return;
      docs.push({ type, kind, date: w.date, note: [`${x.name} 第 ${w.line} 行`, w.note].filter(Boolean).join('，').slice(0, 300), sign: `${s}|${count.get(s)}`, lines: [...ls].map(([p, q]) => [`${x.code}-${p}`, q]), line: w.line });
      for (const [p, q] of ls) { const c = `${x.code}-${p}`; items.set(c, [c, `${x.model} ${p}`, x.kind]); shSum(rest, p, type === 'in' ? q : -q); shSum(left, c, type === 'in' ? q : -q); }
    };
    for (const w of x.rows) { if (w.in.size) put('in', /补报废|补料/.test(w.note) ? '其他入库' : '客户来料', w, w.in); if (w.out.size) put('out', /(^|[^补])报废/.test(w.note) ? '报废' : '成品发货', w, w.out); }
    if (x.mode === 'level') { const over = [...rest].filter(r => r[1] > 0), day = x.rows.map(w => w.date).sort().at(-1); if (over.length) put('count', '盘点调整', { date: day, line: 0, note: '账面剩下的盘平', on: true }, over); }
    x.rest = rest;
  }
  const rank = { in: 0, out: 1, count: 2 }; docs.sort((p, q) => (p.date < q.date ? -1 : p.date > q.date ? 1 : rank[p.type] - rank[q.type]));
  return { items: [...items.values()], docs, left };
}
// 按日期一张张记。有的发货登记得比进料早，先放一放，等进料记了再记
function shOrder(docs, start) {
  const have = new Map(start), out = []; let wait = []; const fit = x => x.type === 'in' || x.lines.every(([c, q]) => (have.get(c) || 0) >= q), go = x => { for (const [c, q] of x.lines) shSum(have, c, x.type === 'in' ? q : -q); out.push(x); };
  for (const x of docs) { if (!fit(x)) { wait.push(x); continue; } go(x); if (x.type === 'in') for (const y of wait.slice()) if (fit(y)) { go(y); wait = wait.filter(z => z !== y); } }
  return { out, wait };
}

/* ---------- 页面 ---------- */
const SH_MODE = [['yes', '导入'], ['level', '导入，剩下的盘平'], ['no', '不导入']];
const shCheck = (w, i) => `<div class="pf-v6-c-check pf-m-standalone"><input class="pf-v6-c-check__input" type="checkbox" data-sh-row="${i}" aria-label="导入${esc(w.sheet.name)}第 ${w.line} 行" ${w.on ? 'checked' : ''} ${w.sheet.mode === 'no' ? 'disabled' : ''}></div>`;
const shOdd = () => SH.book.sheets.flatMap(x => x.rows).filter(w => w.why.length);
VIEW.sheets = () => {
  if (!SH.rows) queueMicrotask(loadSheets); const b = SH.book;
  return head('把进料、发货统计表（.xlsx）里的记录放进库存。先预览对数，确认了才写进去。', '') + section(`<form class="pf-v6-c-form pf-m-limit-width" novalidate><div class="pf-v6-c-form__group"><div class="pf-v6-c-form__group-control">${filePick('sheet', '.xlsx', SH.name)}${helper('sheet-help', '文件只在您的浏览器里读，不上传。同一份表以后加了记录，可以再导一次，导过的会自动跳过。')}</div></div></form>`)
    + (b ? shPreview(b) : section(table('导入过的表', [{ t: '时间', c: x => stamp(x.ts) }, { t: '文件', td: 'pf-m-break-word', c: x => `${esc(x.name)}${small(esc(x.party))}${x.note ? small(esc(x.note)) : ''}` }, { t: '单据', c: x => `${fmt(x.docs)} 张` }, { t: '新建物料', c: x => `${fmt(x.items)} 种` }, { t: '谁导的', c: x => esc(x.user) }, { say: '操作', c: x => can('admin') && btn('撤回', 'sheet-undo', { kind: 'link inline danger', data: { id: x.id } }) }],
      SH.rows, { none: empty('还没有导入过', '选一个文件就能开始。', '', { size: 'pf-m-sm' }) })));
};
function shPreview(b) {
  const p = shPlan(b), { wait } = shOrder(p.docs, []), odd = shOdd(), bad = b.sheets.filter(x => x.errors.length).concat(b.skipped.filter(x => x.bad)), parts = new Map(); for (const [c, q] of p.left) { const k = c.slice(c.indexOf('-') + 1); shSum(parts, k, q); }
  const from = new Map(); for (const d of p.docs) for (const [c, q] of d.lines) { const k = c.slice(c.indexOf('-') + 1), r = from.get(k) || { in: 0, out: 0, count: 0 }; r[d.type] += q; from.set(k, r); } SH.stop = wait.length;
  return section(stack(
    bad.length ? alertBox('danger', '有分表读不了，没有算进来', bad.map(x => `${esc(x.name)}：${esc(x.bad || x.errors.slice(0, 3).join('；'))}`).join('<br>')) : '',
    wait.length ? alertBox('danger', '有发货比进料多，现在不能导入', wait.slice(0, 8).map(d => `${esc(d.note)}：${esc(d.lines.map(([c, q]) => `${c} ${q}`).join('，'))}`).join('<br>') + '<br>请在 Excel 里核对，或者在下面把那一行去掉。') : '',
    `<form class="pf-v6-c-form pf-m-limit-width" novalidate>${field('party', '客户', { need: 1, value: SH.party, help: '这份表是哪个客户的。单据和物料上都会写上。', attrs: 'maxlength="60" data-sh-party autocomplete="off"' })}</form>`,
    `<h2 class="pf-v6-c-title pf-m-lg">一共 ${fmt(p.docs.length)} 张单，${fmt(p.items.length)} 种物料</h2>`,
    table('按零件合计', [{ t: '零件', c: r => esc(r[0]) }, { t: '进料', c: r => digits(r[1].in) }, { t: '发货和报废', c: r => digits(r[1].out) }, { t: '盘平', tip: '账面剩下、实际已经没有的，用一张盘点单减掉。', c: r => digits(r[1].count) }, { t: '未发', tip: '导入以后的库存就是这个数。', c: r => `<strong>${digits(parts.get(r[0]) || 0)}</strong>` }], [...from], { none: '没有要导入的' })))
    + (odd.length ? section(stack(`<h2 class="pf-v6-c-title pf-m-lg">这 ${odd.length} 行请看一眼</h2><p>没打勾的不导入。觉得不对就改过来，下面的数会跟着变。</p>`, table('要看的行', [{ t: '导入', c: w => shCheck(w, odd.indexOf(w)) }, { t: '在哪', mod: 'pf-m-width-25', c: w => `${esc(w.sheet.name)}${small(`第 ${w.line} 行，${w.date || '没有日期'}`)}` }, { t: '内容', c: w => esc([w.in.size && '进料 ' + shWords(w.in), w.out.size && '发货 ' + shWords(w.out)].filter(Boolean).join('；')) + (w.note ? small(esc(w.note)) : '') }, { t: '为什么', c: w => esc(w.why.join('；')) }], odd, { grid: 'lg' }))) : '')
    + section(stack('<h2 class="pf-v6-c-title pf-m-lg">每张分表</h2>', table('分表', [{ t: '分表', c: x => `${esc(x.name)}${small(`${x.rows.length} 行${x.why ? '，' + esc(x.why) : ''}`)}` }, { t: '未发', c: x => esc(shWords(x.rest)) || '没有' }, { t: '原表合计', tip: '把每一行重新加一遍，和表里“合计”那一行比。', c: x => (x.totalOk === null ? '没有合计行' : x.totalOk ? status('一致', 'success') : status('合计公式有误，按明细算', 'warning')) },
      { t: '怎么导', mod: 'pf-m-width-20', c: x => selectBox(SH_MODE, x.mode, `data-sh-mode="${b.sheets.indexOf(x)}" aria-label="${esc(x.name)}怎么导" ${x.errors.length ? 'disabled' : ''}`) }], b.sheets, { grid: 'lg', none: empty('没有找到进料发货表', '分表的表头要有：日期、零件、备注，上面一行写着“进料”。', '', { size: 'pf-m-sm' }) }),
      b.skipped.length ? small(`没有读的表：${esc(b.skipped.map(x => `${x.name}（${x.skip || '读不了'}）`).join('，'))}`) : ''))
    + section(actions([btn('确认导入', 'sheet-go', { kind: 'primary', attrs: !p.docs.length || wait.length ? 'disabled' : '' }), btn('取消', 'sheet-no', { kind: 'link' })]), 'pf-m-sticky-bottom');
}
// 选好文件以后，readFile 会叫到这里
async function sheetFile(f, buf) {
  if (!/\.xlsx$/i.test(f.name)) return toast('danger', '请选 .xlsx 文件。.xls 请先在 Excel 里另存为 .xlsx');
  try { const s = await readXlsx(buf); SH.book = readBook(s); SH.name = f.name; SH.party = /^(.{2,20}?)进料/.exec(f.name)?.[1] || ''; } catch (e) { SH.book = null; SH.name = ''; toast('danger', e.message); } draw();
}
document.addEventListener('change', e => {
  const d = e.target.dataset; if (!d || page !== 'sheets' || !SH.book) return;
  if (d.shRow) shOdd()[d.shRow].on = e.target.checked; else if (d.shMode) SH.book.sheets[d.shMode].mode = e.target.value; else return; keepFocus(draw);
});
document.addEventListener('input', e => { if (e.target.dataset?.shParty !== undefined) SH.party = e.target.value; });
// 哪些没导入，跟着这次导入存下来，以后好查
const shLeft = b => [...b.sheets.filter(x => x.mode === 'no').map(x => `“${x.name}”整张（${x.why || x.errors[0] || '选了不导入'}）`), ...b.sheets.filter(x => x.mode !== 'no').flatMap(x => x.rows.filter(w => !w.on).map(w => `“${x.name}”第 ${w.line} 行（${w.why[0] || '选了不导入'}）`))].map((s, i) => (i ? '' : '没有导入：') + s).join('；').slice(0, 1000);
const shKey = async s => 'sheet-' + Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).slice(0, 20), x => x.toString(16).padStart(2, '0')).join('');
Object.assign(ACT, {
  'sheet-no'() { Object.assign(SH, { book: null, name: '', party: '' }); draw(); },
  async 'sheet-go'(b) {
    const party = SH.party.trim(), box = $('[data-sh-party]'); if (!party) { setError(box, '请填写客户'); return box.focus(); } busy(b, true, '正在核对');
    try {
      const p = shPlan(SH.book); await Promise.all(p.docs.map(async d => { d.key = await shKey(party + '|' + d.sign); }));
      const r = await call('/api/sheets/check', { party, keys: p.docs.map(d => d.key), codes: p.items.map(i => i[0]) }), have = new Set(r.have), fresh = p.docs.filter(d => !have.has(d.key));
      if (r.gone.length) return modal('表里少了以前导过的记录', `<p>下面这些以前导进来过，这次的表里没有了，可能是改过数量、日期，或者删掉了。</p><ul class="pf-v6-c-list" role="list">${r.gone.slice(0, 8).map(g => `<li>${esc(g.no)}，${esc(g.note)}</li>`).join('')}</ul><p>请先把以前那次撤回，再重新导这份表。</p>`, btn('知道了', 'close', { kind: 'primary' }), { kind: 'warning' });
      if (!fresh.length) return toast('info', '这份表里的记录都导过了，没有新的');
      const other = r.items.filter(i => !i.imp); if (other.length) throw new Error(`库存里已经有编码 ${other[0].code}，不是导入来的。请先改那个物料的编码`);
      const { out, wait } = shOrder(fresh, r.items.map(i => [i.code, i.qty])); if (wait.length) throw new Error(`库存不够记这一张：${wait[0].note}`);
      const key = newKey(), items = [...new Set(out.flatMap(d => d.lines.map(l => l[0])))], at = new Map(items.map((c, i) => [c, i])), by = new Map(p.items.map(i => [i[0], i])), name = SH.name;
      confirmBox('导入这份表？', `新增 ${fmt(out.length)} 张单${have.size ? `，以前导过的 ${fmt(have.size)} 张跳过` : ''}。导错了可以整批撤回。`, '导入', async () => {
        const o = await call('/api/sheets', { key, name, party, note: shLeft(SH.book), items: items.map(c => by.get(c)), docs: out.map(d => [d.type, d.kind, d.date, d.note, d.key, d.lines.map(([c, q]) => [at.get(c), q])]) });
        Object.assign(SH, { book: null, name: '', rows: null }); M.rows = null; await load(); toast('success', o.again ? '已经导过了，没有重复记' : `导入好了，${fmt(o.n)} 张单`);
      });
    } finally { if (b.isConnected) busy(b, false); }
  },
  'sheet-undo'(b) { const x = SH.rows.find(r => r.id === Number(b.dataset.id)); confirmBox('撤回这次导入？', `“${esc(x.name)}”带进来的 ${fmt(x.docs)} 张单和 ${fmt(x.items)} 种物料都会删掉。您在系统里自己记的不受影响。`, '撤回', async () => { await call('/api/sheets/undo', { id: x.id }); SH.rows = null; M.rows = null; await load(); toast('success', '已经撤回'); }, 'danger'); },
});
