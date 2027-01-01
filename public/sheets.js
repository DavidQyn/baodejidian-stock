// SPDX-License-Identifier: AGPL-3.0-only
// 导入“进料、发货统计表”：一张分表一个型号，左边进料、右边发货。先预览对数，点确认才写进库存，可以整批撤回
'use strict';
const SH = { rows: null, raw: null, maps: new Map(), book: null, name: '', party: '', look: null, keys: new Map() };
ON_LOGOUT.push(() => Object.assign(SH, { rows: null, raw: null, maps: new Map(), book: null, name: '', party: '', look: null, keys: new Map() }));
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
  const x = { name, model, kind, code, parts: parts.filter(Boolean), rows: [], mode: 'yes', why: '', errors: [], totalOk: null, fixes: {}, lost: [] }, sum = Array(2 * n).fill(0); let last = '';
  for (let i = h + 1; i < R.length; i++) {
    const r = R[i] || [], a = shText(r[0]), line = r.line || i + 1; if (a === '合计') { const t = r.slice(1, 1 + 2 * n).map(v => Number(v) || 0); x.totalOk = sum.every((q, k) => Math.abs(q - (t[k] || 0)) < 1e-6); x.lost = tdBelow(R, i, 0, sum.map((_, c) => c + 1), s.old, last); break; }
    const got = tdDay(r[0], s.old, last.slice(0, 4)), date = got.day, memo = shText(r[note]), w = { sheet: x, line, date, note: memo, in: new Map(), out: new Map(), on: true, why: [] }; if (a && !date && typeof r[0] !== 'number' && /[作做]废/.test(a)) x.dead = a; if (date) last = date; if (got.fixed) (x.fixes.date ??= []).push(line); if (got.guess || r.guess) w.why.push(`没写年份，先按 ${date.slice(0, 4)} 年记`);
    for (let c = 0; c < 2 * n; c++) {
      const v = r[1 + c]; if (v === undefined || shText(v) === '') continue; const t = tdNum(v), q = t.n, p = parts[c % n]; if (q === null) continue; if (t.fixed && typeof v === 'string' && !/^\d+(\.\d+)?$/.test(shText(v))) (x.fixes.num ??= []).push(line);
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
function readBook(sheets, maps) {
  const tidy = tidyBook(sheets, maps), all = tidy.sheets.map(readSheet), use = all.filter(x => x.rows), pick = readChoice(sheets), seen = new Map();
  for (const x of use) for (const w of x.rows) for (const t of ['in', 'out']) if (w[t].size > 1) { const k = shSign(w, t); seen.set(k, [...(seen.get(k) || []), w]); }
  // 两张表里日期、零件、数量都一样：有凭据说明是同一笔的，只留一笔；没凭据的只提醒
  for (const g of seen.values()) for (const w of g) {
    const o = g.find(z => z.sheet !== w.sheet && z.sheet.code !== w.sheet.code && z.sheet.mode !== 'no'); if (!o || w.sheet.mode === 'no') continue; const at = `和“${o.sheet.name}”第 ${o.line} 行日期、数量一样`;
    const pre = z => /预投料/.test(z.sheet.name), drop = (/预投料/.test(w.note) && pre(o)) || pick.get(w.sheet.name) === false; if (drop) { w.on = false; w.why.push(at + '，同一笔只记一次'); } else if (w.in.size > 1 && o.on) w.why.push(at + '，看看是不是重复登记');
  }
  for (const x of use) { if (x.mode === 'yes' && pick.get(x.name) === false) { x.mode = 'level'; x.why = '总表里写着不计入'; } if (x.errors.length) x.mode = 'no'; }
  const b = { sheets: use, skipped: all.filter(x => !x.rows), infos: [...tidy.infos, ...use.filter(x => (Object.keys(x.fixes).length || x.lost.length) && !tidy.sheets.find(s => s.name === x.name)?.from).map(x => ({ name: x.name, say: [], fixes: x.fixes, lost: x.lost }))] };
  // 发货比进料多的记不进去：注明是别处的料的，先不记
  for (let again = true; again;) { again = false; const left = shPlan(b).left; for (const x of use) if (x.mode !== 'no') for (const w of x.rows) if (w.on && /预投料/.test(w.note) && [...w.out.keys()].some(p => left.get(`${x.code}-${p}`) < 0)) { w.on = false; w.why.push('用的是别的表的料，这张表里没有进料，记不进去'); again = true; } }
  return b;
}

/* ---------- 排成单据 ---------- */
// all：没打勾的也算上，用来查重复
function shPlan(b, all = false) {
  const items = new Map(), docs = [], left = new Map(), count = new Map();
  for (const x of b.sheets) {
    const rest = new Map(), put = (type, kind, w, ls) => {
      // 编号从内容来：同一份表以后加了几行再导，旧的认得出来，不会记两次
      const s = `${x.code}|${type === 'count' ? 'level|' + x.name : ''}|${w.date}|${type}|${[...ls].map(([p, q]) => p + '=' + q).sort().join('|')}`; shSum(count, s, 1); if (!all && (!w.on || x.mode === 'no')) return;
      docs.push({ w, type, kind, date: w.date, note: [`${x.name} 第 ${w.line} 行`, w.note].filter(Boolean).join('，').slice(0, 300), sign: `${s}|${count.get(s)}`, lines: [...ls].map(([p, q]) => [`${x.code}-${p}`, q]), line: w.line });
      for (const [p, q] of ls) { const c = `${x.code}-${p}`; items.set(c, [c, `${x.model}${x.kind ? `（${x.kind}）` : ''} ${p}`, '']); shSum(rest, p, type === 'in' ? q : -q); shSum(left, c, type === 'in' ? q : -q); }
    };
    for (const w of x.rows) { if (w.in.size) put('in', /补报废|补料/.test(w.note) ? '其他入库' : '客户来料', w, w.in); if (w.out.size) put('out', /(^|[^补])报废/.test(w.note) ? '报废' : '成品发货', w, w.out); }
    if (x.mode === 'level' && !(all && x.errors.length)) { const over = [...rest].filter(r => r[1] > 0), day = x.rows.map(w => w.date).sort().at(-1); if (over.length) put('count', '盘点调整', { date: day, line: 0, note: '账面剩下的盘平', on: true }, over); }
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

/* ---------- 找重复 ----------
   只提醒，导不导由人定。一模一样的（客户、型号、日期、零件、数量都一样，而且是从表里导来的）默认跳过，像的默认导入 */
const shDays = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
function shSame(docs, past, keyOf) {
  const byKey = new Map(past.map(d => [d.key, d])), mine = new Set(docs.map(keyOf)), groups = new Map(), sig = (t, ls) => `${t}|${ls.map(l => l.join('=')).sort().join('|')}`, names = (t, ls) => `${t}|${ls.map(l => l[0]).sort().join('|')}`, put = (k, d) => groups.set(k, [...(groups.get(k) || []), d]);
  for (const d of past) if (!mine.has(d.key)) { put(sig(d.type, d.ls), d); put('~' + names(d.type, d.ls) + d.date, d); }
  const out = new Map(), used = new Set(), free = l => (l || []).filter(x => !used.has(x.no)); for (const d of docs) {
    const o = byKey.get(keyOf(d)); if (o) { out.set(d, { o, same: true, say: '以前导过，一模一样' }); continue; } if (d.type === 'count') continue;
    const a = free(groups.get(sig(d.type, d.lines))).filter(x => shDays(x.date, d.date) <= 3).sort((x, y) => shDays(x.date, d.date) - shDays(y.date, d.date))[0], b = a || free(groups.get('~' + names(d.type, d.lines) + d.date))[0]; if (!b) continue; used.add(b.no);
    const n = shDays(b.date, d.date); out.set(d, { o: b, same: false, say: a ? (n ? `零件、数量一样，日期差 ${n} 天` : '日期、零件、数量都一样') : '同一天、同样的零件，数量不同' });
  } return out;
}
const shKeyOf = d => SH.keys.get(d.sign);
const shTake = (d, dup) => { const x = dup.get(d); return !x ? true : x.same ? d.w.take?.[d.type] === true : d.w.take?.[d.type] !== false; };
// 算好编号，去后台问这些物料有过哪些记录
async function shLook() {
  const party = SH.party.trim(), b = SH.book, docs = shPlan(b, true).docs, keys = new Map(await Promise.all([...docs, ...shPlan(b).docs].map(async d => [d.sign, await shKey(party + '|' + d.sign)]))), codes = [...new Set(docs.flatMap(d => d.lines.map(l => l[0])))];
  const r = docs.length ? await call('/api/sheets/check', { party: party || '（没填）', keys: [...new Set(keys.values())], codes }) : { items: [], past: [], gone: [] }; if (SH.book !== b || SH.party.trim() !== party) return; SH.keys = keys; SH.look = r;
}
// 现在这样勾，会导哪些、跳过哪些、有没有记不进去的
function shNow() {
  const p = shPlan(SH.book), r = SH.look, dup = shSame(p.docs, r.past, shKeyOf), fresh = p.docs.filter(d => shTake(d, dup)), have = new Map(r.items.map(i => [i.code, i.qty])), { out, wait } = shOrder(fresh, have), after = new Map(have);
  for (const d of fresh) for (const [c, q] of d.lines) shSum(after, c, d.type === 'in' ? q : -q);
  return { ...p, alien: r.items.filter(i => !i.imp || i.owner !== SH.party.trim()), dup, fresh, out, wait, skip: p.docs.length - fresh.length, off: p.items.filter(([c]) => Math.abs((after.get(c) || 0) - (p.left.get(c) || 0)) > 1e-6).map(([c]) => [c, after.get(c) || 0, p.left.get(c) || 0]) };
}

/* ---------- 页面 ---------- */
const SH_MODE = [['yes', '导入'], ['level', '导入，剩下的盘平'], ['no', '不导入']];
const shBox = (on, attrs) => `<div class="pf-v6-c-check pf-m-standalone"><input class="pf-v6-c-check__input" type="checkbox" ${on ? 'checked' : ''} ${attrs}></div>`;
const shCheck = (w, i) => shBox(w.on, `data-sh-row="${i}" aria-label="导入${esc(w.sheet.name)}第 ${w.line} 行" ${w.sheet.mode === 'no' ? 'disabled' : ''}`);
const shOdd = () => SH.book.sheets.flatMap(x => x.rows).filter(w => w.why.length);
VIEW.sheets = () => {
  if (!SH.rows) queueMicrotask(loadSheets); const b = SH.book;
  const pick = card('选文件', stack(dropBox('sheet', '.xlsx', '只收一个 .xlsx 文件，最大 20 MB', SH.name), small('文件只在您的浏览器里读，不上传。同一份表以后加了记录，可以再导一次，导过的会自动跳过。'), `<div>${btn('下载标准模板', 'sheet-template', { kind: 'link inline' })}${small('表头叫法不同、日期写成文字、数量带单位的表也能读，会先整理再给您看。')}</div>`));
  return head('把进料、发货统计表（.xlsx）里的记录放进库存。先预览对数，确认了才写进去。', '') + (b ? section(pick) + shPreview(b) : section(two(pick, card('导入日志', SH.rows && !SH.rows.length ? '还没有导入过。导过的文件会记在这里，可以整批撤回。' : table('导入日志', [{ t: '时间', td: 'pf-m-nowrap', c: x => stamp(x.ts) }, { t: '文件', td: 'pf-m-break-word', c: x => `${esc(x.name)}${small(esc(x.party))}${x.note ? `<div>${btn('看没导入的', 'sheet-note', { kind: 'link inline', data: { id: x.id } })}</div>` : ''}` }, { t: '导了', td: 'pf-m-nowrap', c: x => `${fmt(x.docs)} 张单${x.items ? small(`新建 ${fmt(x.items)} 种物料`) : ''}` }, { t: '跳过', td: 'pf-m-nowrap', c: x => (x.skip ? `${fmt(x.skip)} 张` : '没有') }, { t: '谁导的', td: 'pf-m-nowrap', c: x => esc(x.user) }, { t: '状态', td: 'pf-m-nowrap', c: x => (x.undone ? label('已撤回') + small(stamp(x.undone)) + small(esc(x.undone_by)) : status('在用', 'success')) }, { say: '操作', td: 'pf-m-nowrap', c: x => (can('admin') && !x.undone ? btn('撤回', 'sheet-undo', { kind: 'link inline danger', data: { id: x.id } }) : '') }],
      SH.rows, { none: '' })))));
};
function shPreview(b) {
  if (!SH.look) return section(`<div class="pf-v6-l-bullseye">${spinner('lg')}</div>`); const p = shNow(), { wait, dup, fresh, skip } = p, odd = shOdd(), bad = b.sheets.filter(x => x.errors.length).concat(b.skipped.filter(x => x.bad)), parts = new Map(); for (const [c, q] of p.left) { const k = c.slice(c.indexOf('-') + 1); shSum(parts, k, q); }
  const from = new Map(); for (const d of p.docs) for (const [c, q] of d.lines) { const k = c.slice(c.indexOf('-') + 1), r = from.get(k) || { in: 0, out: 0, count: 0 }; r[d.type] += q; from.set(k, r); }
  return section(stack(
    bad.length ? alertBox('danger', '有分表读不了，没有算进来', bad.map(x => `${esc(x.name)}：${esc(x.bad || x.errors.slice(0, 3).join('；'))}`).join('<br>')) : '',
    wait.length ? alertBox('danger', '有发货比进料多，现在不能导入', wait.slice(0, 8).map(d => `${esc(d.note)}：${esc(d.lines.map(([c, q]) => `${c} ${q}`).join('，'))}`).join('<br>') + '<br>请在 Excel 里核对，或者在下面把那一行去掉。') : '',
    p.alien.length ? alertBox('danger', '有编码和库存里别的物料重了，现在不能导入', p.alien.slice(0, 6).map(i => `${esc(i.code)}：${i.imp ? `是${esc(i.owner || '别的客户')}的` : '不是导入来的'}`).join('<br>') + '<br>请先改库存里那个物料的编码，或者检查下面的客户有没有填对。') : '',
    SH.look.gone.length ? alertBox('warning', '以前导过的，这次的表里没有了', `${SH.look.gone.slice(0, 6).map(g => `${esc(g.no)}，${esc(g.note)}`).join('<br>')}${SH.look.gone.length > 6 ? `<br>一共 ${SH.look.gone.length >= 50 ? '50 张以上' : SH.look.gone.length + ' 张'}` : ''}<br>可能是改过日期、数量，或者删掉了。直接导的话，旧的那张还在，可能会多记。最好先在导入日志里撤回上一次，再重新导这份表。`) : '',
    p.off.length && fresh.length ? alertBox('info', `导完以后，有 ${p.off.length} 种物料的库存和表里的未发不一样`, `${p.off.slice(0, 6).map(([c, q, w]) => `${esc(c)}：库存会是 ${fmt(q)}，表里是 ${fmt(w)}`).join('<br>')}<br>系统里另外记过出入库，或者上面有跳过的、再导一次的，就会这样。`) : '',
    card(`这次导 ${fmt(fresh.length)} 张单${skip ? `，跳过 ${fmt(skip)} 张` : ''}`, stack(`<form class="pf-v6-c-form pf-m-limit-width" novalidate>${field('party', '客户', { need: 1, value: SH.party, help: '这份表是哪个客户的。单据和物料上都会写上。', attrs: 'maxlength="60" data-sh-party autocomplete="off"' })}</form>`,
    `表里一共 ${fmt(p.docs.length)} 张单，${fmt(p.items.length)} 种物料。下面是整张表的合计，可以和原表对。`,
    table('按零件合计', [{ t: '零件', c: r => esc(r[0]) }, { t: '进料', c: r => digits(r[1].in) }, { t: '发货和报废', c: r => digits(r[1].out) }, { t: '盘平', tip: '账面剩下、实际已经没有的，用一张盘点单减掉。', c: r => digits(r[1].count) }, { t: '未发', tip: '导入以后的库存就是这个数。', c: r => `<strong>${digits(parts.get(r[0]) || 0)}</strong>` }], [...from], { none: '没有要导入的' })))))
    + shTidy(b) + shDup(dup)
    + (odd.length ? section(card(`这 ${odd.length} 行请看一眼`, stack(`<p>没打勾的不导入。觉得不对就改过来，下面的数会跟着变。</p>`, table('要看的行', [{ t: '导入', c: w => shCheck(w, odd.indexOf(w)) }, { t: '在哪', mod: 'pf-m-width-25', c: w => `${esc(w.sheet.name)}${small(`第 ${w.line} 行，${w.date || '没有日期'}`)}` }, { t: '内容', c: w => esc([w.in.size && '进料 ' + shWords(w.in), w.out.size && '发货 ' + shWords(w.out)].filter(Boolean).join('；')) + (w.note ? small(esc(w.note)) : '') }, { t: '为什么', c: w => esc(w.why.join('；')) }], odd, { grid: 'lg' })))) : '')
    + section(card('每张分表', stack(table('分表', [{ t: '分表', c: x => `${esc(x.name)}${small(`${x.rows.length} 行${x.why ? '，' + esc(x.why) : ''}`)}` }, { t: '未发', c: x => esc(shWords(x.rest)) || '没有' }, { t: '原表合计', tip: '把每一行重新加一遍，和表里“合计”那一行比。', c: x => (x.totalOk === null ? '没有合计行' : x.totalOk ? status('一致', 'success') : status('合计公式有误，按明细算', 'warning')) },
      { t: '怎么导', mod: 'pf-m-width-20', c: x => selectBox(SH_MODE, x.mode, `data-sh-mode="${b.sheets.indexOf(x)}" aria-label="${esc(x.name)}怎么导" ${x.errors.length ? 'disabled' : ''}`) }], b.sheets, { grid: 'lg', none: empty('没有找到进料发货表', '分表的表头要有：日期、零件、备注，上面一行写着“进料”。', '', { size: 'pf-m-sm' }) }),
      b.skipped.length ? small(`没有读的表：${esc(b.skipped.map(x => `${x.name}（${x.skip || '读不了'}）`).join('，'))}`) : '')))
    + section(actions([btn('确认导入', 'sheet-go', { kind: 'primary', attrs: !fresh.length || wait.length || p.alien.length ? 'disabled' : '' }), btn('取消', 'sheet-no', { kind: 'link' })]), 'pf-m-sticky-bottom');
}
// 自动整理了什么、哪些行认不出、哪些分表要人指定列
const shMany = a => ((l = [...new Set(a)]) => `第 ${l.slice(0, 5).join('、')} 行${l.length > 5 ? ` 等 ${l.length} 行` : ''}`)();
function shTidy(b) {
  const T = b.infos, lost = T.flatMap(t => t.lost.map(x => ({ ...x, name: t.name }))), ask = SH.raw.filter(s => b.skipped.some(x => x.name === s.name.trim() && x.skip !== '模板') && s.rows.filter(Boolean).length > 2); if (!T.length && !ask.length) return '';
  const done = T.map(t => `<li><strong>${esc(t.name)}</strong>${small([...t.say, ...Object.entries(t.fixes).map(([k, l]) => `${TD_SAY[k]}：${shMany(l)}`)].map(esc).join('<br>') || '没有改动')}</li>`).join('');
  return section(card('格式整理', stack(T.length ? `<ul class="pf-v6-c-list pf-m-plain" role="list">${done}</ul>` : '',
    lost.length ? stack(alertBox('warning', `有 ${lost.length} 行认不出，没有算进来`, '请在 Excel 里改好再选一次，或者确认这几行不用导。'), table('认不出的行', [{ t: '在哪', mod: 'pf-m-width-25', c: x => `${esc(x.name)}${small(`第 ${x.line} 行`)}` }, { t: '为什么', c: x => esc(x.why) }, { t: '原来写的', c: x => esc(x.text) }], lost.slice(0, 50), { none: '' }), lost.length > 50 ? small('只列出前 50 行。') : '') : '',
    ask.length ? `<div>这几张分表没有读，要是里面有进料发货，请指定哪一列是什么：${ask.slice(0, 20).map(s => btn(s.name, 'sheet-map', { kind: 'link inline', data: { n: SH.raw.indexOf(s) } })).join('，')}</div>` : '',
    T.length && b.sheets.length ? `<div>${btn('下载整理好的表', 'sheet-tidied', { kind: 'secondary' })}</div>` : '')));
}
// 手工指定列
function shMap(s) {
  const first = s.rows.findIndex(r => r && r.filter(v => tdText(v)).length > 2), old = SH.maps.get(s.name), auto = old || tdFind(s.rows) || { h: Math.max(0, first), c: {} }, letter = i => (i > 25 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + i % 26);
  const show = (v, r) => tdText(typeof v === 'number' && xlDay(v, s.old) && r ? xlDay(v, s.old) : v).slice(0, 12), opts = h => { const wide = Math.min(40, Math.max(0, ...s.rows.slice(h, h + 20).map(r => r?.length || 0))), next = s.rows.slice(h + 1).find(r => r?.some(v => tdText(v))) || []; return [['', '没有这一列'], ...Array.from({ length: wide }, (_, i) => [i, `${letter(i)} 列：${show(s.rows[h]?.[i]) || '（空）'}${show(next[i], 1) ? `，例如 ${show(next[i], 1)}` : ''}`])]; };
  const F = [['date', '日期', 1], ['model', '型号', 0, '没有的话，用分表的名字当型号。'], ['part', '零件', 1], ['in', '进料数量', 0], ['out', '发货数量', 0], ['note', '备注', 0]], body = (h, c) => F.map(([k, t, need, help]) => field(k, t, { need, help, options: opts(h), value: c[k] ?? '' })).join('');
  const L = formModal(`“${s.name}”哪一列是什么`, `${field('head', '表头在第几行', { need: 1, type: 'number', value: auto.h + 1, attrs: 'min="1" max="50" step="1"' })}<div class="pf-v6-c-form" data-map>${body(auto.h, auto.c)}</div>`, '按这样读', async (v, f, box) => {
    const c = Object.fromEntries(F.filter(([k]) => v[k] !== '').map(([k]) => [k, Number(v[k])])); if (c.in === undefined && c.out === undefined) throw Object.assign(new Error('进料数量和发货数量，至少要选一列'), { field: 'in' }); if (new Set(Object.values(c)).size !== Object.keys(c).length) throw new Error('有两项选了同一列，请检查');
    SH.maps.set(s.name, { h: Number(v.head) - 1, c }); SH.book = readBook(SH.raw, SH.maps); SH.look = null; close(box); draw(); await shLook(); draw();
  });
  $('[name=head]', L.el).addEventListener('change', e => { const h = Math.min(50, Math.max(1, Math.round(Number(e.target.value)) || 1)) - 1; e.target.value = h + 1; $('[data-map]', L.el).innerHTML = body(h, tdFind([...Array(h), s.rows[h]])?.c || {}); });
}
const shWhat = ls => ls.slice(0, 6).map(([c, q]) => `${c.slice(c.indexOf('-') + 1)} ${fmt(q)}`).join('，');
function shDup(dup) {
  const l = [...dup].filter(([d]) => d.type !== 'count').sort((a, b) => a[1].same - b[1].same), near = l.filter(x => !x[1].same).length, MAX = 100; SH.dup = l; if (!l.length) return '';
  return section(card(`可能重复的 ${fmt(l.length)} 张`, stack(`<p>${near ? `有 ${fmt(near)} 张和库存里已有的单子很像，先勾着，是重复的就去掉勾。` : ''}${l.length > near ? `有 ${fmt(l.length - near)} 张以前导过，默认跳过。` : ''}同一天同样的数量，也可能真的是两笔，请您定。</p>`, actions([btn('全部跳过', 'sheet-take', { kind: 'secondary', data: { v: 0 } }), btn('全部导入', 'sheet-take', { kind: 'link', data: { v: 1 } })]),
    table('可能重复的', [{ t: '导入', c: ([d], i) => shBox(shTake(d, dup), `data-sh-take="${l.findIndex(x => x[0] === d)}" aria-label="导入${esc(d.note)}"`) }, { t: '表里的', mod: 'pf-m-width-25', c: ([d]) => `${esc(d.w.sheet.name)}${small(`第 ${d.line} 行，${d.date}`)}` }, { t: '内容', c: ([d]) => `${TYPES[d.type]}：${esc(shWhat(d.lines))}` }, { t: '和哪张像', td: 'pf-m-nowrap', c: ([, x]) => `${esc(x.o.no)}${small(`${x.o.date}${x.o.imp ? '，导入的' : '，手工记的'}`)}` }, { t: '哪里像', c: ([, x]) => `${x.say}${!x.same && /数量不同/.test(x.say) ? small(`那张是：${esc(shWhat(x.o.ls))}`) : ''}` }], l.slice(0, MAX), { grid: 'lg' }), l.length > MAX ? small(`只列出前 ${MAX} 张，上面两个按钮对全部有效。`) : '')));
}
// 选好文件以后，readFile 会叫到这里
async function sheetFile(f, buf) {
  if (!/\.xlsx$/i.test(f.name)) return toast('danger', '请选 .xlsx 文件。.xls 请先在 Excel 里另存为 .xlsx');
  try { const s = await readXlsx(buf); SH.raw = s; SH.maps = new Map(); SH.book = readBook(s); SH.look = null; SH.name = f.name; SH.party = /^(.{2,20}?)进料/.exec(f.name)?.[1] || ''; draw(); await shLook(); } catch (e) { SH.book = SH.raw = null; SH.name = ''; toast('danger', e.message); } draw();
}
document.addEventListener('change', e => {
  const d = e.target.dataset; if (!d || page !== 'sheets' || !SH.book) return;
  if (d.shTake) { const [x] = SH.dup[d.shTake]; (x.w.take ??= {})[x.type] = e.target.checked; } else if (d.shRow) shOdd()[d.shRow].on = e.target.checked; else if (d.shMode) SH.book.sheets[d.shMode].mode = e.target.value; else if (d.shParty === undefined) return;
  const look = () => shLook().then(() => SH.book && !SH.going && keepFocus(draw), x => toast('danger', x.message));
  // 填完客户马上点“确认导入”：先别重画，不然按钮被换掉，点了没反应
  if (d.shParty !== undefined) { clearTimeout(SH.wait); SH.wait = setTimeout(() => SH.book && !SH.going && look(), 300); return; }
  keepFocus(draw); if (!d.shTake) look(); // 客户、盘平变了，编号也跟着变，重新查
});
document.addEventListener('input', e => { if (e.target.dataset?.shParty !== undefined) SH.party = e.target.value; });
// 哪些没导入，跟着这次导入存下来，以后好查
const shLeft = b => [...b.sheets.filter(x => x.mode === 'no').map(x => `“${x.name}”整张（${x.why || x.errors[0] || '选了不导入'}）`), ...b.sheets.filter(x => x.mode !== 'no').flatMap(x => x.rows.filter(w => !w.on).map(w => `“${x.name}”第 ${w.line} 行（${w.why[0] || '选了不导入'}）`)), ...b.infos.flatMap(t => t.lost.map(x => `“${t.name}”第 ${x.line} 行（${x.why}）`))].join('；').slice(0, 1000);
const shKey = async s => 'sheet-' + Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).slice(0, 20), x => x.toString(16).padStart(2, '0')).join('');
Object.assign(ACT, {
  'sheet-template': () => saveBlob(tdTemplate(), '进料发货标准模板.xlsx'), 'sheet-tidied': () => saveBlob(writeXlsx([{ name: '进料发货', widths: TD_WIDTH, days: 0, rows: [TD_COLS, ...tdRows(SH.book)] }]), `整理好的-${SH.name}`), 'sheet-map': b => shMap(SH.raw[b.dataset.n]),
  'sheet-no'() { Object.assign(SH, { book: null, look: null, name: '', party: '' }); draw(); },
  'sheet-take'(b) { for (const [d] of SH.dup) (d.w.take ??= {})[d.type] = b.dataset.v === '1'; keepFocus(draw); },
  async 'sheet-go'(b) {
    const party = SH.party.trim(), box = $('[data-sh-party]'); if (!party) { setError(box, '请填写客户'); return box.focus(); } busy(b, true, '正在核对'); SH.going = true;
    try {
      await shLook(); const p = shNow(), { out, wait, skip, dup } = p; // 再问一次，免得别人刚记过
      if (p.alien.length || wait.length || !out.length) { draw(); throw new Error(p.alien.length ? '有编码和别的物料重了' : wait.length ? '刚刚有人动过库存，现在不够记了，请再看一下' : '没有要导入的'); }
      const key = newKey(), items = [...new Set(out.flatMap(d => d.lines.map(l => l[0])))], at = new Map(items.map((c, i) => [c, i])), by = new Map(p.items.map(i => [i[0], i])), name = SH.name, twice = out.filter(d => dup.get(d)?.same).length, near = out.filter(d => dup.get(d)?.same === false).length;
      const ks = new Map(out.map(d => [d, dup.get(d)?.same ? 'again-' + newKey() : shKeyOf(d)]));
      confirmBox('导入这份表？', `${SH.look.gone.length ? '以前导过的有些行，这次的表里没有了，可能会多记。' : ''}新增 ${fmt(out.length)} 张单${skip ? `，跳过 ${fmt(skip)} 张` : ''}。${twice ? `其中 ${fmt(twice)} 张以前导过，会再记一次。` : ''}${near ? `其中 ${fmt(near)} 张和已有的单子很像。` : ''}导错了可以在导入日志里整批撤回。`, '导入', async () => {
        const o = await call('/api/sheets', { key, name, party, note: shLeft(SH.book), skip, items: items.map(c => by.get(c)), docs: out.map(d => [d.type, d.kind, d.date, d.note, ks.get(d), d.lines.map(([c, q]) => [at.get(c), q])]) });
        Object.assign(SH, { book: null, look: null, name: '', rows: null }); M.rows = null; await load(); toast('success', o.again ? '已经导过了，没有重复记' : `导入好了，${fmt(o.n)} 张单`);
      });
    } finally { SH.going = false; if (b.isConnected) busy(b, false); }
  },
  'sheet-note'(b) { const x = SH.rows.find(r => r.id === Number(b.dataset.id)); modal('这次没导入的', `<ul class="pf-v6-c-list" role="list">${x.note.split('；').map(t => `<li>${esc(t)}</li>`).join('')}</ul>`, btn('关闭', 'close', { kind: 'primary' })); },
  async 'sheet-undo'(b) {
    const x = SH.rows.find(r => r.id === Number(b.dataset.id)), u = await call('/api/sheets/uses', { id: x.id }), go = force => async () => { await call('/api/sheets/undo', { id: x.id, force }); SH.rows = null; M.rows = null; await load(); toast('success', '已经撤回'); };
    if (!u.n && !u.tied) return confirmBox('撤回这次导入？', `“${esc(x.name)}”带进来的 ${fmt(x.docs)} 张单${x.items ? `和 ${fmt(x.items)} 种物料` : ''}都会删掉，日志里留一条“已撤回”。您在系统里自己记的不受影响。`, '撤回', go(false), 'danger');
    confirmBox('这些物料后来又用过，还要撤回？', `${u.n ? `导入以后，又有 ${u.n > 100 ? '100 张以上' : `${u.n} 张`}单子动过这些物料：${u.rows.map(r => `${esc(r.no)}（${esc(r.kind)}）`).join('，')}${u.n > u.rows.length ? ' 等' : ''}。` : '这些物料已经用在订单、预留或单价里了。'}<br><br>撤回的话，原来的单子和物料都留着，系统另开一张盘点单，把这次导进来的数减回去。减了会变成负数的，就不能撤回。`, '还是撤回', go(true), 'danger');
  },
});
