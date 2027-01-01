// SPDX-License-Identifier: AGPL-3.0-only
// 报价：列表、详情、分步填写、转成订单，还有单价设置和订单的预留材料。算法在 quote-calc.js，接口见 docs/quotes.md
'use strict';
const QT = { rows: null, more: false, err: '', one: null, oneErr: '', tab: 'cost', set: null, setErr: '', holds: null, at: 0 };
LIST.quotes = { q: '', st: '', sort: 'id', dir: -1, page: 1, per: 20, unit: '张', reset: { st: '' } };
LIST.prices = { q: '', cat: '', sort: 'name', dir: 1, page: 1, per: 20, unit: '种', reset: { cat: '' } };
PAGES.splice(PAGES.findIndex(p => p[0] === '设置'), 0, ['报价', [['quotes', '报价', 'money'], ['prices', '单价设置', 'money']]]);
ON_LOGOUT.push(() => { Object.assign(QT, { rows: null, more: false, err: '', one: null, oneErr: '', tab: 'cost', set: null, setErr: '', holds: null, at: 0 }); clearList('quotes'); clearList('prices'); });

const QT_ST = { draft: ['草稿', ''], sent: ['已发给客户', 'info'], won: ['已转订单', 'success'], lost: ['没谈成', ''] };
const quoteLabel = q => { const [t, k] = QT_ST[q.status]; return k ? status(t, k) : label(t); };
const quoteOver = q => q.status === 'sent' && q.valid < D.today;
const quoteYuan = n => orderYuan(quoteMath.r2(Number(n)));
const quoteFree = i => minus(i.qty, i.held || 0); // 没被别的订单留住的
const quoteNum = (s, max = 1e9, pos) => /^\d{1,9}(\.\d{1,4})?$/.test(num(s) || '0') && Number(num(s)) <= max && (!pos || Number(num(s)) > 0);

/* ---------- 读 ---------- */
async function loadQuotes(more) {
  try { const r = await call('/api/quotes' + (more ? '?before=' + QT.rows.at(-1).id : '')); QT.rows = more ? QT.rows.concat(r.rows) : r.rows; QT.more = r.more; QT.err = ''; } catch (e) { if (!QT.rows) QT.err = e.message; else toast('danger', e.message); }
  if (D && page === 'quotes' && !subId) draw();
}
async function loadQuote(id) {
  try { const q = await call('/api/quote?id=' + encodeURIComponent(id)); QT.one = q; QT.oneErr = ''; } catch (e) { QT.oneErr = e.message; QT.one = null; }
  if (D && page === 'quotes' && subId === String(id)) draw();
}
async function loadQuoteSet() { try { QT.set = await call('/api/quote/set'); QT.setErr = ''; } catch (e) { QT.setErr = e.message; } if (D && page === 'prices') draw(); }
const quoteFresh = () => { if (!D || !can('money')) return; if (page === 'quotes' && !subId && QT.rows) loadQuotes(); if (page === 'quotes' && subId && QT.one) loadQuote(subId); if (page === 'prices' && QT.set) loadQuoteSet(); };
ON_LOAD.push(quoteFresh); addEventListener('hashchange', quoteFresh);

/* ---------- 列表 ---------- */
FILTERS.quotes = () => [{ key: 'st', t: '状态', options: [['', '全部状态'], ...Object.entries(QT_ST).map(([k, v]) => [k, v[0]])] }];
ROWS.quotes = () => { const s = LIST.quotes, w = s.q.normalize('NFKC').trim().toLowerCase().split(/\s+/); return sorted((QT.rows || []).filter(q => (!s.st || q.status === s.st) && w.every(x => [q.no, q.title, q.customer_name, q.order_no].join(' ').normalize('NFKC').toLowerCase().includes(x))), s); };
TABLE.quotes = () => {
  const r = ROWS.quotes(), s = LIST.quotes;
  return table('报价', [
    { t: '报价', mod: 'pf-m-width-30', c: q => `<a href="#quotes/${q.id}">${esc(q.title)}</a>${small(esc(q.no))}` }, { t: '客户', sort: 'customer_name', c: q => esc(q.customer_name) },
    { t: '数量', td: 'pf-m-nowrap', c: q => amount(q.qty, q.unit) }, { t: '含税合计', sort: 'total', td: 'pf-m-nowrap', c: q => quoteYuan(q.total) }, { t: '有效期到', sort: 'valid', td: 'pf-m-nowrap', c: q => esc(q.valid) + (quoteOver(q) ? small('过期了') : '') },
    { t: '状态', td: 'pf-m-nowrap', c: q => quoteLabel(q) + (q.order_no ? small(`<a href="#orders/${q.ord}">${esc(q.order_no)}</a>`) : '') },
  ], QT.rows && slice(r, s), { list: 'quotes', state: s, grid: 'lg', none: noMatch('quotes') }) + (QT.rows ? pager('quotes', s, r.length, true) : '') + (QT.more ? small(`只读了最近的报价。${link('再读更早的', 'quotes-more')}`) : '');
};
VIEW.quotes = () => {
  if (subId) return quotePage();
  if (!QT.rows && !QT.err) queueMicrotask(loadQuotes);
  if (QT.err) return head('', '') + section(empty('没有读到报价', esc(QT.err), btn('再试一次', 'quotes-retry', { kind: 'primary' }), { kind: 'warning', icon: 'warning' }));
  if (QT.rows && !QT.rows.length) return head('材料单价和库存会自动带进来，谈成以后一键转成订单。', '') + section(empty('还没有报价', '先到“单价设置”里填好材料和工序的单价，报价时就不用每次再填。', btn('新建报价', 'quote-new', { kind: 'primary' }) + btn('去填单价', 'go', { kind: 'link', data: { to: 'prices' } })));
  return head('材料单价和库存会自动带进来，谈成以后一键转成订单。', actions([btn('新建报价', 'quote-new', { kind: 'primary' })])) + section(listBar('quotes', '搜单号、零件、客户') + `<div id="list">${TABLE.quotes()}</div>`, 'pf-m-fill');
};

/* ---------- 一张报价 ---------- */
const quoteCrumb = t => `<section class="pf-v6-c-page__main-breadcrumb"><div class="pf-v6-c-page__main-body">${paperCrumbs('#quotes', '报价', t)}</div></section>`;
function quotePage() {
  const q = QT.one?.id === Number(subId) ? QT.one : null;
  if (!q) {
    if (QT.oneId !== subId || (!QT.oneErr && !QT.oneBusy)) { QT.oneId = subId; QT.oneErr = ''; QT.oneBusy = true; QT.tab = 'cost'; queueMicrotask(() => loadQuote(subId).finally(() => { QT.oneBusy = false; })); }
    return quoteCrumb('报价') + section(QT.oneErr ? empty('打不开这张报价', esc(QT.oneErr), btn('回到报价列表', 'go', { kind: 'primary', data: { to: 'quotes' } }), { kind: 'warning', icon: 'warning' }) : `<div class="pf-v6-l-bullseye">${spinner()}</div>`);
  }
  const first = { draft: btn('标成已发给客户', 'quote-turn', { kind: 'primary', data: { to: 'sent' } }), sent: btn('客户同意，转成订单', 'quote-order', { kind: 'primary' }), lost: btn('重新打开', 'quote-turn', { kind: 'primary', data: { to: 'draft' } }), won: '' }[q.status];
  const acts = actions([first, q.status === 'draft' ? btn('转成订单', 'quote-order') : '', q.status === 'won' ? '' : btn('修改', 'quote-edit'), btn('打印报价单', 'quote-print'), q.status === 'won' ? '' : kebab('quote-one', '更多操作')].filter(Boolean));
  const tab = [['cost', '算价'], ['sheet', '报价单']];
  return quoteCrumb(q.no) + `<section class="pf-v6-c-page__main-section" aria-labelledby="page-title"><div class="pf-v6-c-page__main-body"><div class="pf-v6-l-flex pf-m-row-gap-md pf-m-justify-content-space-between pf-m-align-items-center"><div class="pf-v6-l-flex__item"><div class="pf-v6-l-flex pf-m-space-items-sm pf-m-align-items-center"><div class="pf-v6-l-flex__item"><h1 class="pf-v6-c-content--h1 pf-m-page-title" id="page-title">${esc(q.title)}</h1></div><div class="pf-v6-l-flex__item">${quoteLabel(q)}</div></div><p class="pf-v6-c-content--p">${esc(q.customer_name)}，${fmt(q.qty)} ${esc(q.unit)}，含税合计 ${quoteYuan(q.total)}</p></div><div class="pf-v6-l-flex__item">${acts}</div></div></div></section>
    <section class="pf-v6-c-page__main-tabs"><div class="pf-v6-c-page__main-body">${orderTabBar('报价内容', 'quote-tab', tab, QT.tab)}</div></section>` + section(`<section class="pf-v6-c-tab-content" role="tabpanel" aria-label="${tab.find(t => t[0] === QT.tab)[1]}" tabindex="0"><div class="pf-v6-c-tab-content__body">${QT.tab === 'sheet' ? quoteSheet(q) : quoteCost(q)}</div></section>`);
}
MENUS['quote-one'] = () => { const q = QT.one; return [[q.status === 'sent' && { t: '退回草稿', act: 'quote-turn', data: { to: 'draft' } }, q.status !== 'lost' && { t: '标成没谈成', act: 'quote-turn', data: { to: 'lost' } }, q.status === 'draft' && '-', q.status === 'draft' && { t: '删除', act: 'quote-del', danger: true }]]; };
// 库存够不够：need 是整批要的量
function quoteHave(id, need, mine = 0) {
  const i = id && item(id); if (!i) return small('不在库存里'); const free = plus(quoteFree(i), mine), short = minus(need, free);
  return `${short > 0 ? status(`还差 ${fmt(short)} ${i.unit}`, 'warning') : status('够用', 'success')}${small(esc(`现有 ${fmt(i.qty)}，${i.held ? `别的订单留了 ${fmt(minus(i.held, mine))}，` : ''}能用 ${fmt(Math.max(0, free))} ${i.unit}`))}`;
}
const quoteSums = r => [['材料费', r.materials], ['加工费', r.processes], ['包装、运费、分摊的工装', r.other], ['管理费', r.overhead], ['成本', r.cost, 1], ['利润', r.profit], ['不含税单价', r.net, 1], ['含税单价', r.unit, 1]];
const quoteTotals = (r, q) => describe([['含税单价', `<strong>${quoteYuan(r.unit)}</strong>`], [`货款（${fmt(num(q.qty))} ${q.unit}）`, quoteYuan(r.goods)], ['工装模具费（含税）', r.tooling ? quoteYuan(r.tooling) : ''], ['其中税额', quoteYuan(r.tax)], ['含税合计', `<strong>${quoteYuan(r.total)}</strong>`]], 'pf-m-2-col pf-m-3-col-on-lg');
const quoteSumTable = r => table('每件怎么算出来的', [{ t: '项目', c: x => (x[2] ? `<strong>${x[0]}</strong>` : x[0]) }, { t: '每件', td: 'pf-m-nowrap', c: x => (x[2] ? `<strong>${quoteYuan(x[1])}</strong>` : quoteYuan(x[1])) }], quoteSums(r));
function quoteCost(q) {
  const b = q.body, r = quoteMath.calc({ ...b, qty: q.qty }), done = q.status === 'won', rule = `管理费 ${b.overhead}%，利润按${b.profitMode === 'price' ? '售价' : '成本'}算 ${b.profit}%，税率 ${b.tax}%`;
  return stack(quoteOver(q) ? alertBox('warning', '这张报价过期了', '客户还要的话，先核对单价，再改有效期。') : '', grid([
    [card('合计', quoteTotals(r, q)), 'pf-m-12-col'],
    [card('材料', b.materials.length ? table('材料', [
      { t: '材料', c: m => (m.item && item(m.item) ? link(item(m.item).name, 'item', { id: m.item }) + small(esc(sub(item(m.item)))) : esc(m.name)) }, { t: '每件净用量', c: m => amount(m.net, m.unit) + small(`利用率 ${m.util}%`) },
      { t: '单价', td: 'pf-m-nowrap', c: m => (m.supplied ? label('客户供料', 'blue') : quoteYuan(m.price)) }, { t: '每件', td: 'pf-m-nowrap', c: m => quoteYuan(quoteMath.material(m)) }, { t: '整批要领', td: 'pf-m-nowrap', c: m => amount(quoteMath.need(m, q.qty), m.unit) }, ...(done ? [] : [{ t: '库存', c: m => quoteHave(m.item, quoteMath.need(m, q.qty)) }]),
    ], b.materials, { grid: 'xl' }) : '<p>没有用料。</p>'), 'pf-m-12-col'],
    [card('工序', b.processes.length ? table('工序', [{ t: '工序', c: p => esc(p.name) }, { t: '每件用量', c: p => amount(p.amount, p.unit) }, { t: '单价', c: p => quoteYuan(p.price) }, { t: '准备费', c: p => quoteYuan(p.setup) }, { t: '每件', c: p => quoteYuan(quoteMath.process(p, q.qty)) }], b.processes) : '<p>没有工序。</p>'), 'pf-m-7-col-on-xl'],
    [card('每件怎么算出来的', quoteSumTable(r) + small(rule)), 'pf-m-5-col-on-xl'],
    [card('其他', describe([['客户', `<a href="#customers/${q.customer}">${esc(q.customer_name)}</a>`], ['询价', q.enquiry ? `<a href="#enquiries/${q.enquiry}">看询价</a>` : ''], ['订单', q.order_no ? `<a href="#orders/${q.ord}">${esc(q.order_no)}</a>` : ''], ['图号', esc(b.drawing)], ['有效期到', esc(q.valid)], ['备注', esc(b.note)], ['录入', `${esc(q.user)}，${stamp(q.ts)}`]], 'pf-m-2-col pf-m-3-col-on-lg')), 'pf-m-12-col'],
  ], 'pf-m-all-12-col'));
}
// 给客户看的报价单：只有单价和金额，没有成本和利润
function quoteSheet(q) {
  const b = q.body, r = quoteMath.calc({ ...b, qty: q.qty }), c = q.company, money = n => orderYuan(n).slice(1), dl = rows => `<dl>${rows.filter(x => x[1]).map(([t, v]) => `<div><dt>${t}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  const rows = [[q.title, b.drawing, q.qty, q.unit, r.unit, r.goods], ...(r.tooling ? [['工装模具费', '', 1, '项', r.tooling, r.tooling]] : [])];
  return stack(c.name ? '' : alertBox('info', '公司资料还没填', '报价单上的公司名称会印成“待填”。请管理员在“合同和送货单”的“更多操作”里填。'), `<article class="paper" aria-label="报价单预览" tabindex="0">
    <header><p class="paper-from">${esc(c.name) || '（公司名称待填）'}</p><h2>报价单</h2></header>${dl([['报价单号', esc(q.no)], ['客户', esc(q.customer_name)], ['有效期到', esc(q.valid)], ['电话', esc(c.phone)], ['地址', esc(c.address)]])}
    <div class="paper-scroll"><table><thead><tr>${['序号', '名称', '图号', '数量', '单位', '含税单价（元）', '金额（元）'].map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x[0])}</td><td>${esc(x[1])}</td><td class="n">${fmt(x[2])}</td><td>${esc(x[3])}</td><td class="n">${money(x[4])}</td><td class="n">${money(x[5])}</td></tr>`).join('')}</tbody></table></div>
    <p class="paper-sum"><span>税率：${fmt(b.tax)}%，税额：${quoteYuan(r.tax)}</span><span>含税合计：${quoteYuan(r.total)}</span></p>${b.note ? `<h3>备注</h3><p>${esc(b.note)}</p>` : ''}
    <div class="paper-two paper-sign">${['报价人签字盖章', '客户确认签字'].map(t => `<section>${dl([[t, ' '], ['日期', ' ']])}</section>`).join('')}</div></article>`);
}
addEventListener('beforeprint', () => {
  const s = page === 'quotes' && subId && QT.one && $('#main .paper'); if (!s || $('#print-copy')) return;
  const box = document.createElement('div'); box.id = 'print-copy'; box.append(s.cloneNode(true)); document.body.append(box); printTitle = document.title; document.title = `报价单 ${QT.one.no}`;
});

/* ---------- 新建、修改：分步填 ---------- */
const QW_STEPS = ['基本信息', '材料', '工序', '费用和利润', '核对'];
const qwMat = () => ({ item: '', name: '', unit: 'kg', net: '', util: '100', price: '', scrap: '0', supplied: false });
const quoteLater = n => { const d = new Date(Date.parse(D.today) + n * 864e5); return d.toISOString().slice(0, 10); };
async function quoteNew(pre = {}) { if (can('money') && can('crm')) await quoteForm(null, pre); }
async function quoteForm(q, pre = {}) {
  const [c, s] = await Promise.all([call('/api/customers'), call('/api/quote/set')]), list = c.rows.filter(x => !x.off || x.id === q?.customer); QT.set = s;
  if (!list.length) { modal('先建客户', '<p>报价要选一个客户。现在还没有客户，请先到“客户”里新建。</p>', btn('去建客户', 'order-to-customers', { kind: 'primary' }) + btn('关闭', 'close', { kind: 'link' })); return; }
  const str = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' && k !== 'item' ? String(v) : v])), b = q?.body, set = s.set;
  const W = q ? { id: q.id, rev: q.rev, no: q.no, customer: q.customer, enquiry: q.enquiry, title: q.title, qty: String(q.qty), unit: q.unit, valid: q.valid, ...str({ ...b, materials: 0, processes: 0 }), materials: b.materials.map(m => ({ ...str(m), item: m.item || '' })), processes: b.processes.map(str) }
    : { customer: pre.customer || '', enquiry: pre.enquiry || null, title: pre.title || '', drawing: '', qty: '', unit: '件', valid: quoteLater(30), note: '', materials: [qwMat()], processes: set.processes.map(p => ({ name: p.name, unit: p.unit, amount: '', price: String(p.price), setup: String(p.setup) })), packing: '', freight: '', tooling: '', toolingMode: 'separate', overhead: String(set.overhead), profitMode: set.profitMode, profit: String(set.profit), tax: String(set.tax), sample: set.sample };
  const L = openLayer(`<div class="pf-v6-c-modal-box pf-m-lg" role="dialog" aria-modal="true" aria-label="${q ? '修改报价' : '新建报价'}"><div class="pf-v6-c-wizard"></div></div>`, { quote: Object.assign(W, { key: newKey(), step: 0, customers: list }) });
  L.submit = () => qwGo(L); qwDraw(L);
}
const qwUsed = p => Number(num(p.amount)) > 0 || (p.touched && Number(num(p.setup)) > 0); // 没填用量的工序不算进去
const qwBody = W => ({ ...W, materials: W.materials.filter(m => m.item || m.name.trim() || m.net), processes: W.processes.filter(qwUsed) });
const qwCell = (k, i, f, v, t, more = '') => cellInput(`data-qw="${k}" data-i="${i}" data-k="${f}" ${more}`, v, `第 ${i + 1} 行 ${t}`);
const qwPick = (k, i, f, opts, v, t) => `<div>${selectBox(opts, v, `data-qw="${k}" data-i="${i}" data-k="${f}" aria-label="${esc(`第 ${i + 1} 行 ${t}`)}"`)}</div>`;
const DEC = { attrs: 'inputmode="decimal" autocomplete="off"' };
const qwField = (i, f, t, v, o) => field(`m${i}${f}`, t, { ...o, value: v, attrs: `data-qw="m" data-i="${i}" data-k="${f}" ${o.attrs || ''}` });
const qwNeed = (W, m) => (quoteNum(m.net, 1e9, true) && quoteNum(m.util, 100, true) && isQty(W.qty) ? quoteMath.need(m, W.qty) : 0);
const qwMatInfo = (W, m) => { const n = qwNeed(W, m); return n ? `${small(`整批要 ${fmt(n)} ${esc(m.unit)}`)}${m.item ? quoteHave(m.item, n) : ''}` : small(m.item && item(m.item) ? `能用 ${fmt(Math.max(0, quoteFree(item(m.item))))} ${esc(m.unit)}` : ''); };
const qwProInfo = (W, p) => (qwUsed(p) && isQty(W.qty) ? quoteYuan(quoteMath.process(p, num(W.qty))) : small('不做'));
const QW_BODY = [
  W => `<form class="pf-v6-c-form" novalidate>${grid([
    field('customer', '客户', { need: 1, options: [['', '请选择'], ...W.customers.map(c => [c.id, c.name])], value: W.customer, attrs: W.id || W.enquiry ? 'disabled' : '' }), field('drawing', '图号', { value: W.drawing, attrs: 'maxlength="60" autocomplete="off"' }),
    [field('title', '零件名称', { need: 1, value: W.title, attrs: 'maxlength="80" autocomplete="off"', help: '会印在报价单上，也会变成订单名称。' }), 'pf-m-12-col'],
    field('qty', '数量', { need: 1, value: W.qty, attrs: 'inputmode="decimal" autocomplete="off"' }), field('unit', '单位', { need: 1, value: W.unit, attrs: 'maxlength="10" autocomplete="off"' }), field('valid', '有效期到', { need: 1, type: 'date', value: W.valid }), field('note', '备注', { value: W.note, attrs: 'maxlength="500" autocomplete="off"', help: '会印在报价单上，不要写成本。' }),
  ])}</form>`,
  W => {
    const items = [['', '不在库存里'], ...active().map(i => [i.id, [i.name, i.spec, i.code].filter(Boolean).join(' · ')])]; for (const m of W.materials) if (m.item && !items.some(x => String(x[0]) === String(m.item))) items.push([m.item, m.name]);
    return stack('选了库存里的物料，单价和能用的数量会自动带进来。用量按这种物料在库存里的单位填。客户供料不算钱，但转成订单时一样会预留。', ...W.materials.map((m, i) => `<div class="pf-v6-c-card pf-m-compact"><div class="pf-v6-c-card__header"><div class="pf-v6-c-card__actions">${iconBtn('close', 'qw-del', `删掉第 ${i + 1} 种材料`, { data: { k: 'materials', i } })}</div><div class="pf-v6-c-card__title"><h2 class="pf-v6-c-card__title-text">第 ${i + 1} 种材料</h2></div></div><div class="pf-v6-c-card__body"><div class="pf-v6-c-form">${grid([
      [qwField(i, 'item', '材料', m.item, { options: items }), 'pf-m-8-col-on-md'], [qwField(i, 'supplied', '谁出料', m.supplied ? '1' : '', { options: [['', '我们'], ['1', '客户']] }), 'pf-m-4-col-on-md'],
      ...(m.item ? [] : [[qwField(i, 'name', '材料名称', m.name, { attrs: 'maxlength="80"' }), 'pf-m-8-col-on-md'], [qwField(i, 'unit', '单位', m.unit, { attrs: 'maxlength="10"' }), 'pf-m-4-col-on-md']]),
      [qwField(i, 'net', `每件净用量${m.item ? `（${m.unit}）` : ''}`, m.net, DEC), 'pf-m-6-col pf-m-3-col-on-md'], [qwField(i, 'util', '利用率（%）', m.util, DEC), 'pf-m-6-col pf-m-3-col-on-md'],
      ...(m.supplied ? [] : [[qwField(i, 'price', '单价（元）', m.price, DEC), 'pf-m-6-col pf-m-3-col-on-md'], [qwField(i, 'scrap', '废料单价（元）', m.scrap, DEC), 'pf-m-6-col pf-m-3-col-on-md']]),
      [`<div data-qm="${i}">${qwMatInfo(W, m)}</div>`, 'pf-m-12-col'],
    ], 'pf-m-all-12-col')}</div></div></div>`), W.materials.length ? '' : '没有材料。来料加工可以不填。', btn('加一种材料', 'qw-add', { kind: 'link', data: { k: 'materials' } }));
  },
  W => { const at = p => W.processes.indexOf(p); return stack(W.sample ? alertBox('info', '工序的单价还没填过', '现在这些工序是例子。到“单价设置”里填一次，以后报价会自动带出来。') : '', '每件用量可以是小时、焊缝长度、面积、件数，和单价的单位对上就行。用量空着的工序不算。', table('工序', [
    { t: '工序', mod: 'pf-m-width-20', c: p => qwCell('p', at(p), 'name', p.name, '工序', 'maxlength="20"') }, { t: '每件用量', c: p => qwCell('p', at(p), 'amount', p.amount, '每件用量', 'inputmode="decimal"') }, { t: '单位', mod: 'pf-m-width-15', c: p => qwCell('p', at(p), 'unit', p.unit, '单位', 'maxlength="10"') }, { t: '单价（元）', c: p => qwCell('p', at(p), 'price', p.price, '单价', 'inputmode="decimal"') }, { t: '每批准备费（元）', c: p => qwCell('p', at(p), 'setup', p.setup, '准备费', 'inputmode="decimal"') },
    { t: '每件', td: 'pf-m-nowrap', c: p => `<div data-qp="${at(p)}">${qwProInfo(W, p)}</div>` }, { say: '操作', td: 'pf-m-nowrap', c: p => iconBtn('close', 'qw-del', `删掉第 ${at(p) + 1} 行`, { data: { k: 'processes', i: at(p) } }) },
  ], W.processes, { grid: 'lg', none: '没有工序。' }), btn('加一道工序', 'qw-add', { kind: 'link', data: { k: 'processes' } })); },
  W => `<form class="pf-v6-c-form" novalidate>${grid([
    field('packing', '每件包装费（元）', { value: W.packing, attrs: 'inputmode="decimal" autocomplete="off"' }), field('freight', '整批运费（元）', { value: W.freight, attrs: 'inputmode="decimal" autocomplete="off"' }), field('tooling', '工装模具费（元）', { value: W.tooling, attrs: 'inputmode="decimal" autocomplete="off"' }), field('toolingMode', '工装模具费怎么收', { options: [['separate', '单独列一行'], ['share', '摊进每件单价']], value: W.toolingMode, help: '单独列的只加税，不加管理费和利润。' }),
    field('overhead', '管理费（%）', { value: W.overhead, attrs: 'inputmode="decimal" autocomplete="off"', help: '按材料、加工和其他费用的合计算。' }), field('tax', '税率（%）', { value: W.tax, attrs: 'inputmode="decimal" autocomplete="off"' }), field('profitMode', '利润怎么算', { options: [['cost', '按成本加'], ['price', '按售价算']], value: W.profitMode }), field('profit', '利润（%）', { value: W.profit, attrs: 'inputmode="decimal" autocomplete="off"' }),
  ])}</form>`,
  W => { const q = qwBody(W), r = quoteMath.calc(q), short = q.materials.filter(m => m.item && item(m.item) && qwNeed(W, m) > quoteFree(item(m.item))), zero = [...q.materials.filter(m => !m.supplied && !Number(num(m.price))).map(m => m.name || item(m.item)?.name), ...q.processes.filter(p => !Number(num(p.price)) && !Number(num(p.setup))).map(p => p.name)];
    return stack(zero.length ? alertBox('warning', '有单价是 0', `${zero.map(esc).join('、')}。确认不是漏填再保存。`) : '', short.length ? alertBox('warning', '现在的库存不够做这一批', short.map(m => { const i = item(m.item); return `${esc(i.name)}还差 ${fmt(minus(qwNeed(W, m), quoteFree(i)))} ${esc(i.unit)}`; }).join('，') + '。报价可以先存，谈成以后记得补料。') : '', quoteTotals(r, q), quoteSumTable(r)); },
];
function qwDraw(L) {
  const W = L.quote, X = 'pf-v6-c-wizard', last = W.step === 4;
  $('.' + X, L.el).innerHTML = `<div class="${X}__header"><div class="${X}__close">${iconBtn('close', 'close', '关闭')}</div><div class="${X}__title"><h1 class="${X}__title-text">${W.id ? `修改报价 ${esc(W.no)}` : '新建报价'}</h1></div></div>
    <button type="button" class="${X}__toggle" data-act="wiz-nav" aria-expanded="false" aria-label="步骤"><span class="${X}__toggle-list"><span class="${X}__toggle-list-item"><span class="${X}__toggle-num">${W.step + 1}</span>${QW_STEPS[W.step]}</span></span><span class="${X}__toggle-icon">${icon('caret')}</span></button>
    <div class="${X}__outer-wrap"><div class="${X}__inner-wrap"><nav class="${X}__nav" aria-label="步骤"><ol class="${X}__nav-list" role="list">${QW_STEPS.map((s, i) => `<li class="${X}__nav-item"><button type="button" class="${X}__nav-link ${i === W.step ? 'pf-m-current' : ''}" ${i === W.step ? 'aria-current="step"' : ''} data-act="qw-go" data-i="${i}" ${i > W.step || (W.locked && i < W.step) ? 'disabled' : ''}><span class="${X}__nav-link-main"><span class="${X}__nav-link-text">${s}</span></span></button></li>`).join('')}</ol></nav>
    <main class="${X}__main" tabindex="-1"><div class="${X}__main-body"><div class="pf-v6-l-stack pf-m-gutter"><div class="pf-v6-l-stack__item" data-err aria-live="polite" hidden></div><div class="pf-v6-l-stack__item">${QW_BODY[W.step](W)}</div></div></div></main></div>
    <footer class="${X}__footer">${actions([W.step ? btn('上一步', 'qw-back', { attrs: W.locked ? 'disabled' : '' }) : '', btn(last ? '保存报价' : '下一步', 'qw-next', { kind: 'primary' })].filter(Boolean), [btn('取消', 'close', { kind: 'link' })])}</footer></div>`;
  (W.step === 0 ? $('form select:enabled, form input:enabled', L.el) : $('main', L.el)).focus({ preventScroll: true });
}
function qwCheck(L) {
  const W = L.quote; let ok = true; const mark = (k, i, f, m) => { const el = $(`[data-qw="${k}"][data-i="${i}"][data-k="${f}"]`, L.el); if (el && m && setError(el, m)) { if (ok) el.focus(); ok = false; } }, dec = (v, max) => !quoteNum(v, max) && (max ? `0 到 ${max}` : '要填数字'); let some = false;
  if (W.step === 0) return validate($('form', L.el), v => ({ qty: !isQty(v.qty) && '要填大于 0 的数' }));
  if (W.step === 1) W.materials.forEach((m, i) => { if (!m.item && !m.name.trim() && !m.net.trim()) return; if (!m.item) mark('m', i, 'name', !m.name.trim() && '请填写'); mark('m', i, 'unit', !m.unit.trim() && '请填写'); mark('m', i, 'net', !quoteNum(m.net, 1e9, true) && '要大于 0'); mark('m', i, 'util', !quoteNum(m.util, 100, true) && '要在 0 到 100 之间'); if (!m.supplied) { mark('m', i, 'price', dec(m.price)); mark('m', i, 'scrap', dec(m.scrap)); } });
  if (W.step === 1 && ok) { const ids = W.materials.map(m => String(m.item)).filter(Boolean), two = ids.findIndex((x, i) => ids.indexOf(x) !== i); if (two >= 0) { fail(L, new Error('同一种物料选了两次，请合成一行')); ok = false; } }
  if (W.step === 2) { W.processes.forEach((p, i) => { mark('p', i, 'amount', dec(p.amount)); mark('p', i, 'price', dec(p.price)); mark('p', i, 'setup', dec(p.setup)); if (qwUsed(p)) { some = true; mark('p', i, 'name', !p.name.trim() && '请填写'); } }); if (ok && !some && !qwBody(W).materials.length) { fail(L, new Error('材料和工序至少要填一项')); ok = false; } }
  if (W.step === 3) return validate($('form', L.el), v => ({ packing: dec(v.packing), freight: dec(v.freight), tooling: dec(v.tooling), overhead: dec(v.overhead, 1000), tax: dec(v.tax, 100), profit: dec(v.profit, v.profitMode === 'price' ? 99 : 1000) }));
  return ok;
}
function qwGo(L) { const W = L.quote; if (L.busy || !qwCheck(L)) return; if (W.step < 4) { W.step++; qwDraw(L); } else qwSave(L); }
const qwSave = L => run(L, async () => {
  const W = L.quote, q = qwBody(W);
  try {
    const r = await call('/api/quote', { key: W.key, ...(W.id ? { id: W.id, rev: W.rev } : { enquiry: W.enquiry }), customer: Number(W.customer), title: W.title, drawing: W.drawing, qty: num(W.qty), unit: W.unit, valid: W.valid, note: W.note, toolingMode: W.toolingMode, profitMode: W.profitMode, ...Object.fromEntries(['packing', 'freight', 'tooling', 'overhead', 'profit', 'tax'].map(k => [k, num(W[k])])),
      materials: q.materials.map(m => ({ item: Number(m.item) || null, name: m.item ? item(m.item)?.name || m.name : m.name, unit: m.unit, net: num(m.net), util: num(m.util), supplied: m.supplied, price: num(m.price), scrap: num(m.scrap) })), processes: q.processes.map(p => ({ name: p.name, unit: p.unit, amount: num(p.amount), price: num(p.price), setup: num(p.setup) })) });
    DONE(L, W.id ? '报价改好了' : `报价存好了，单号 ${r.no}`); QT.rows = null; QT.one = null; if (page === 'quotes' && subId === String(r.id)) loadQuote(subId); else location.hash = 'quotes/' + r.id;
  } catch (e) {
    if (e.unsure) { W.locked = true; qwDraw(L); e.message = '网络断了，不确定有没有存上。请再点一次“保存报价”，不会重复。'; } else if (e.status !== 401) W.locked = false;
    const to = { customer: 0, title: 0, qty: 0, unit: 0, valid: 0, drawing: 0, note: 0, materials: 1, processes: 2, packing: 3, freight: 3, tooling: 3, overhead: 3, profit: 3, tax: 3 }[e.field]; if (to !== undefined && !e.unsure) { W.step = to; qwDraw(L); } throw e;
  }
});
const qwInput = e => {
  const L = top1(), W = L?.quote, t = e.target, d = t.dataset; if (!W || !L.el.contains(t)) return; if (d.qw === undefined) { if (t.name) W[t.name] = t.value; return; }
  const i = Number(d.i), x = W[d.qw === 'm' ? 'materials' : 'processes'][i]; if (!x) return;
  if (d.qw === 'p') { x[d.k] = t.value; x.touched = true; $(`[data-qp="${i}"]`, L.el).innerHTML = qwProInfo(W, x); return; }
  if (d.k === 'supplied') x.supplied = !!t.value; else x[d.k] = t.value;
  if (d.k !== 'item' && d.k !== 'supplied') { $(`[data-qm="${i}"]`, L.el).innerHTML = qwMatInfo(W, x); return; }
  if (e.type !== 'change') return;
  // 选了物料：名称、单位、单价都跟着来
  if (d.k === 'item') { const it = item(t.value), p = QT.set.prices.find(y => y.id === it?.id); if (it) Object.assign(x, { name: it.name, unit: it.unit, price: p ? String(p.price) : '', scrap: p ? String(p.scrap) : '0', supplied: x.supplied || (it.cat === '客供料') }); else Object.assign(x, { name: '', price: '', scrap: '0' }); }
  qwDraw(L); $(`[data-qw="m"][data-i="${i}"][data-k="${d.k}"]`, L.el)?.focus();
};
document.addEventListener('input', qwInput); document.addEventListener('change', e => { if (e.target.matches('select[data-qw]')) qwInput(e); });

/* ---------- 转成订单 ---------- */
async function quoteOrder() {
  await load(); const q = QT.one, key = newKey(), b = q.body, mats = b.materials.filter(m => m.item && item(m.item)), same = active().filter(i => i.unit === q.unit), steps = b.processes.map(p => p.name);
  const L = formModal('转成订单', stack(quoteOver(q) ? alertBox('warning', '这张报价过期了', `有效期到 ${esc(q.valid)}。单价还按这张报价算。`) : '', `<p>${esc(q.customer_name)}，${esc(q.title)}，${fmt(q.qty)} ${esc(q.unit)}，含税合计 ${quoteYuan(q.total)}。订单、合同和送货单都用这张报价的数据。</p>`, grid([
    field('date', '下单日期', { need: 1, type: 'date', value: D.today, attrs: `max="${D.today}"` }), field('due', '交期', { need: 1, type: 'date' }), field('ref', '客户订单号', { attrs: 'maxlength="60" autocomplete="off"', help: '没有就不填。' }),
    field('item', '做好后放进库存的哪种物料', { options: [['', '不对应'], ...same.map(i => [i.id, sub(i) ? `${i.name} · ${sub(i)}` : i.name])], help: '选了以后，开送货单可以同时减库存。' }),
    [field('steps', '工序', { need: 1, area: 1, value: (steps.length ? steps : ['生产']).join('\n'), attrs: 'rows="5"', help: '一行一道，按先后顺序写。车间按这个更新进度。' }), 'pf-m-12-col'], [field('note', '备注', { attrs: 'maxlength="500" autocomplete="off"', help: '能看订单的人都看得到，不要写价格。' }), 'pf-m-12-col'],
  ]), mats.length ? `<h2 class="pf-v6-c-title pf-m-md">预留材料</h2>${table('预留材料', [{ t: '材料', c: m => nameCell(item(m.item)) }, { t: '要领', td: 'pf-m-nowrap', c: m => amount(quoteMath.need(m, q.qty), m.unit) }, { t: '库存', c: m => quoteHave(m.item, quoteMath.need(m, q.qty)) }, { t: '预留多少', mod: 'pf-m-width-20', c: m => cellInput(`inputmode="decimal" name="h${m.item}"`, item(m.item).unit === m.unit ? quoteMath.need(m, q.qty) : '', `${m.name} 预留多少`) }], mats)}${small('预留后，别人出库时会看到这些料已经有主。库存不够也能先预留，会提醒补料。不想预留就清空。')}` : ''), '转成订单', async v => {
    const r = await call('/api/quote/order', { key, id: q.id, rev: q.rev, date: v.date, due: v.due, ref: v.ref, note: v.note, item: Number(v.item) || null, steps: v.steps.split('\n').map(s => s.trim()).filter(Boolean).map(name => ({ name })), holds: mats.filter(m => num(v['h' + m.item])).map(m => ({ item: m.item, qty: num(v['h' + m.item]) })) });
    DONE(L, `订单建好了，单号 ${r.no}`); QT.rows = QT.one = null; ORD.at = 0; ORD.oneAt = 0; await load(); location.hash = 'orders/' + r.id;
  }, { size: 'pf-m-md', check: v => ({ due: v.due && v.due < v.date && '不能早于下单日期', ...Object.fromEntries(mats.map(m => ['h' + m.item, num(v['h' + m.item]) && !isQty(v['h' + m.item]) && '要填大于 0 的数'])) }) });
}

/* ---------- 单价设置 ---------- */
const priceOf = i => QT.set?.prices.find(p => p.id === i.id);
FILTERS.prices = () => [{ key: 'cat', t: '类别', options: catOptions() }];
ROWS.prices = () => { const s = LIST.prices; return sorted(active().filter(i => (!s.cat || i.cat === s.cat) && hit(i, s.q)), s); };
TABLE.prices = () => {
  const r = ROWS.prices(), s = LIST.prices;
  return table('材料单价', [{ t: '物料', sort: 'name', mod: 'pf-m-width-35', c: nameCell }, { t: '单价', td: 'pf-m-nowrap', c: i => { const p = priceOf(i); return p ? `${quoteYuan(p.price)} / ${esc(i.unit)}` : label('没填'); } }, { t: '废料单价', td: 'pf-m-nowrap', c: i => { const p = priceOf(i); return p ? `${quoteYuan(p.scrap)} / ${esc(i.unit)}` : ''; } }, { t: '上次改', c: i => { const p = priceOf(i); return p ? `${esc(p.user)}${small(stamp(p.ts))}` : ''; } }, { say: '操作', td: 'pf-m-nowrap', c: i => btn('改单价', 'price-edit', { kind: 'link inline', data: { id: i.id } }) }],
    QT.set && slice(r, s), { list: 'prices', state: s, none: s.q || s.cat ? noMatch('prices') : empty('库存里还没有物料', '先在“库存”里加物料，再来填单价。', '', { size: 'pf-m-sm' }) }) + pager('prices', s, r.length, true);
};
VIEW.prices = () => {
  if (!QT.set && !QT.setErr) queueMicrotask(loadQuoteSet); if (QT.setErr) return head('', '') + section(alertBox('danger', '没有读到单价', esc(QT.setErr), btn('再试一次', 'prices-retry', { kind: 'link inline' })));
  const s = QT.set?.set;
  return head('填一次，报价时自动带出来。改了只影响以后的报价。只有业务和管理员看得到。', s ? actions([btn('改工序单价和利润', 'quote-set', { kind: 'primary' })]) : '') + section(stack(s?.sample ? alertBox('info', '工序单价和利润还没填', '现在的管理费、利润和税率是例子，不是公司的真实数字。', link('现在填', 'quote-set')) : '',
    s ? card('工序单价', table('工序单价', [{ t: '工序', c: p => esc(p.name) }, { t: '单价', c: p => (p.price === '' ? label('没填') : `${quoteYuan(p.price)}${p.unit ? ' / ' + esc(p.unit) : ''}`) }, { t: '每批准备费', c: p => quoteYuan(p.setup) }], s.processes) + small(`管理费 ${s.overhead}%，利润按${s.profitMode === 'price' ? '售价' : '成本'}算 ${s.profit}%，税率 ${s.tax}%`)) : '', card('材料单价', listBar('prices', '搜名称、编码、规格') + `<div id="list">${TABLE.prices()}</div>`)));
};
function priceEdit(i) {
  const p = priceOf(i) || {};
  formModal(`${i.name} 的单价`, field('price', `单价（元 / ${i.unit}）`, { value: p.price ?? '', attrs: 'inputmode="decimal" autocomplete="off"', help: '不含税的进货价。清空就是不填。' }) + field('scrap', `废料单价（元 / ${i.unit}）`, { value: p.scrap ?? '', attrs: 'inputmode="decimal" autocomplete="off"', help: '边角料卖掉的价，没有就不填。' }), '保存', async (v, f, L) => { await call('/api/quote/price', { id: i.id, price: num(v.price), scrap: num(v.scrap) }); DONE(L, '单价改好了'); loadQuoteSet(); });
}
function quoteSet() {
  const s = QT.set.set, row = p => [p.name, p.price, p.unit, p.setup || ''].join('，').replace(/，+$/, '');
  formModal('改工序单价和利润', stack(field('processes', '工序单价', { need: 1, area: 1, value: s.processes.map(row).join('\n'), attrs: 'rows="9"', help: '一行一道，写成：名称，单价，单位，每批准备费。例如：焊接，80，小时，200' }), grid([field('overhead', '管理费（%）', { value: s.overhead, attrs: 'inputmode="decimal"' }), field('tax', '税率（%）', { value: s.tax, attrs: 'inputmode="decimal"' }), field('profitMode', '利润怎么算', { options: [['cost', '按成本加'], ['price', '按售价算']], value: s.profitMode }), field('profit', '利润（%）', { value: s.profit, attrs: 'inputmode="decimal"' })])), '保存', async (v, f, L) => {
    const processes = v.processes.split('\n').map(x => x.trim()).filter(Boolean).map(x => { const [name, price = '', unit = '', setup = ''] = x.split(/[，,\t]/).map(y => y.trim()); return { name, price: num(price), unit, setup: num(setup) }; });
    await call('/api/quote/set', { rev: s.rev, processes, overhead: num(v.overhead), tax: num(v.tax), profitMode: v.profitMode, profit: num(v.profit) }); DONE(L, '保存了'); loadQuoteSet();
  }, { size: 'pf-m-md' });
}

/* ---------- 订单里的“材料”一页：预留和领料 ---------- */
async function loadHolds(id) { try { QT.holds = { id, rows: (await call('/api/holds?order=' + id)).rows }; } catch (e) { QT.holds = { id, rows: [], err: e.message }; } if (D && page === 'orders' && Number(subId) === id && ORD.tab === 'holds') draw(); }
const holdLeft = h => Math.max(0, minus(h.qty, h.used));
ORDER_TAB.holds = o => {
  const h = QT.holds?.id === o.id ? QT.holds : null, open = o.status === 'open'; if (!h && !QT.holdsBusy) { QT.holdsBusy = true; queueMicrotask(() => loadHolds(o.id).finally(() => { QT.holdsBusy = false; })); }
  const b = h && open ? [can('stock.w') && h.rows.some(holdLeft) ? btn('领料', 'hold-take', { kind: 'primary' }) : '', can('order.w') ? btn(h.rows.length ? '改预留' : '预留材料', 'hold-edit') : ''].filter(Boolean) : [];
  const state = r => { const left = holdLeft(r), free = Math.max(0, minus(r.have, r.others)); return !open ? '' : !left ? status('领完了', 'success') : left > free ? status(`还差 ${fmt(minus(left, free))} ${r.unit}`, 'warning') : status('够用', 'success'); };
  return stack(open ? '' : alertBox('info', '订单已经结束，预留不再算数', '没领的材料已经放回去，别的订单可以用。'), b.length ? actions(b) : '', h?.err ? alertBox('danger', '没有读到预留', esc(h.err)) : table('预留的材料', [
    { t: '材料', c: r => link(r.name, 'item', { id: r.item }) + small(esc(sub(r))) }, { t: '预留', td: 'pf-m-nowrap', c: r => amount(r.qty, r.unit) }, { t: '已领', td: 'pf-m-nowrap', c: r => amount(r.used, r.unit) }, { t: '还没领', td: 'pf-m-nowrap', c: r => amount(holdLeft(r), r.unit) }, { t: '现有库存', c: r => amount(r.have, r.unit) + (r.others ? small(`别的订单留了 ${fmt(r.others)}`) : '') }, { t: '够不够', c: state },
  ], h && h.rows, { grid: 'lg', none: empty('还没有预留材料', '预留后，别人出库时会看到这些料已经有主，领料也能一次领齐。', '', { size: 'pf-m-sm' }) }));
};
// 先读到新的再关弹窗，免得马上又点时用的是旧数
const holdDone = async (L, text, id) => { await Promise.all([loadHolds(id), load()]).catch(() => {}); DONE(L, text); ORD.at = 0; loadOrder(id); };
function holdEdit() {
  const o = ORD.one, rows = QT.holds.rows, was = rows.map(r => ({ item: r.item, qty: r.qty })), W = [...rows.map(r => ({ item: r.item, qty: String(r.qty), used: r.used })), ...(rows.length ? [] : [{ item: '', qty: '' }])];
  const opts = [['', '请选择'], ...active().map(i => [i.id, [i.name, i.spec, i.code].filter(Boolean).join(' · ')])]; for (const r of rows) if (!opts.some(x => x[0] === r.item)) opts.push([r.item, r.name]);
  const body = () => table('预留材料', [{ t: '材料', mod: 'pf-m-width-50', c: x => qwPick('h', W.indexOf(x), 'item', x.used ? opts.filter(y => y[0] === x.item) : opts, x.item, '材料') }, { t: '预留多少', c: x => qwCell('h', W.indexOf(x), 'qty', x.qty, '预留多少', 'inputmode="decimal"') }, { t: '单位', c: x => esc(item(x.item)?.unit || '') }, { say: '操作', td: 'pf-m-nowrap', c: x => iconBtn('close', 'hold-del', `删掉第 ${W.indexOf(x) + 1} 行`, { data: { i: W.indexOf(x) }, attrs: x.used ? 'disabled' : '' }) }], W, { none: '没有要预留的材料。' }) + btn('加一种材料', 'hold-add', { kind: 'link' });
  const L = formModal('预留材料', `<div data-holds>${body()}</div>${small('领过料的不能去掉，可以把数量改小。')}`, '保存', async () => {
    const x = W.filter(r => r.item || r.qty.trim()); let ok = true; W.forEach((r, i) => { if (!x.includes(r)) return; const q = $(`[data-qw="h"][data-i="${i}"][data-k="qty"]`, L.el), s = $(`[data-qw="h"][data-i="${i}"][data-k="item"]`, L.el); if (!r.item) { setError(s, '请选择'); ok = false; } if (!isQty(r.qty)) { setError(q, '要填大于 0 的数'); ok = false; } }); if (!ok) return;
    await call('/api/holds', { order: o.id, was, rows: x.map(r => ({ item: Number(r.item), qty: num(r.qty) })) }); await holdDone(L, '预留改好了', o.id);
  }, { size: 'pf-m-md', holds: W }); L.redraw = () => { $('[data-holds]', L.el).innerHTML = body(); };
}
document.addEventListener('input', e => { const L = top1(), d = e.target.dataset; if (!L?.holds || d.qw !== 'h') return; L.holds[d.i][d.k] = e.target.value; if (d.k === 'item') { L.redraw(); $(`[data-qw="h"][data-i="${d.i}"][data-k="qty"]`, L.el).focus(); } });
function holdTake() {
  const o = ORD.one, key = newKey(), rows = QT.holds.rows.filter(holdLeft);
  const L = formModal('领料', `<p>会开一张“生产领料”出库单，库存和预留一起减。这次不领的清空。</p>${table('领料', [{ t: '材料', c: r => `${esc(r.name)}${small(esc(sub(r)))}` }, { t: '还没领', c: r => amount(holdLeft(r), r.unit) }, { t: '现有', c: r => amount(r.have, r.unit) }, { t: '这次领', mod: 'pf-m-width-20', c: r => cellInput(`inputmode="decimal" name="t${r.item}"`, Math.min(holdLeft(r), r.have) || '', `${r.name} 这次领`) }, { t: '批次或炉号', mod: 'pf-m-width-20', c: r => cellInput(`maxlength="60" name="b${r.item}"`, '', `${r.name} 批次或炉号`) }], rows)}${field('person', '领料人', { attrs: 'maxlength="30" autocomplete="off"' })}`, '确认领料', async v => {
    const lines = rows.filter(r => num(v['t' + r.item])).map(r => ({ item: r.item, qty: num(v['t' + r.item]), batch: v['b' + r.item] })); if (!lines.length) throw new Error('至少给一种材料填上数量');
    const r = await call('/api/hold/take', { key, order: o.id, person: v.person, lines }); M.rows = null; await holdDone(L, `领料好了，单号 ${r.no}`, o.id);
  }, { size: 'pf-m-lg', check: v => Object.fromEntries(rows.map(r => { const x = num(v['t' + r.item]); return ['t' + r.item, x && (!isQty(x) ? '要填大于 0 的数' : milli(x) > milli(r.have) && `只有 ${fmt(r.have)} ${r.unit}`)]; })) });
}

/* ---------- 点按 ---------- */
Object.assign(ACT, {
  'quote-new': () => quoteNew(), 'quote-edit': () => quoteForm(QT.one), 'quote-order': quoteOrder, 'quotes-more': () => loadQuotes(true), 'quotes-retry': () => { QT.err = ''; draw(); }, 'prices-retry': () => { QT.setErr = ''; draw(); },
  'quote-tab'(b) { QT.tab = b.dataset.tab; draw(); }, 'quote-print'() { if (QT.tab !== 'sheet') { QT.tab = 'sheet'; draw(); } print(); },
  'quote-turn'(b) {
    const q = QT.one, to = b.dataset.to, go = async () => { try { await call('/api/quote/status', { id: q.id, from: q.status, to }); } finally { QT.rows = null; await loadQuote(q.id); } };
    if (to === 'sent') return confirmBox('标成已发给客户？', `这里只记状态，不会自动发出去。请先打印报价单，或者自己发给客户。${q.enquiry ? '对应的询价会改成“已报价”。' : ''}`, '标成已发', go, 'info');
    return confirmBox({ lost: '标成没谈成？', draft: '改回草稿？' }[to], { lost: '以后还能重新打开。', draft: '改回草稿后可以修改，再重新发给客户。' }[to], '确定', go, 'info');
  },
  'quote-del': () => confirmBox(`删除 ${esc(QT.one.no)}？`, '删掉就没有了。', '删除', async () => { await call('/api/quote/delete', { id: QT.one.id }); QT.rows = QT.one = null; toast('success', '已删除'); location.hash = 'quotes'; }, 'danger'),
  'qw-go'(b) { const L = top1(), i = Number(b.dataset.i); if (L.busy || i === L.quote.step) return; L.quote.step = i; qwDraw(L); }, 'qw-back'() { const L = top1(); if (L.busy) return; L.quote.step--; qwDraw(L); }, 'qw-next': () => qwGo(top1()),
  'qw-add'(b) { const L = top1(), a = L.quote[b.dataset.k]; if (a.length >= 30) return toast('warning', '最多 30 行'); a.push(b.dataset.k === 'materials' ? qwMat() : { name: '', unit: '件', amount: '', price: '', setup: '' }); L.dirty = true; qwDraw(L); $(`[data-qw][data-i="${a.length - 1}"]`, L.el)?.focus(); },
  'qw-del'(b) { const L = top1(); L.quote[b.dataset.k].splice(b.dataset.i, 1); L.dirty = true; qwDraw(L); },
  'price-edit': b => priceEdit(item(b.dataset.id)), 'quote-set': quoteSet, 'hold-edit': holdEdit, 'hold-take': holdTake,
  'hold-add'() { const L = top1(); if (L.holds.length >= 30) return toast('warning', '最多 30 行'); L.holds.push({ item: '', qty: '' }); L.dirty = true; L.redraw(); }, 'hold-del'(b) { const L = top1(); L.holds.splice(b.dataset.i, 1); L.dirty = true; L.redraw(); },
});
