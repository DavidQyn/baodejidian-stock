// SPDX-License-Identifier: AGPL-3.0-only
// 合同和送货单：列表、分步开单、预览和打印。打印的样子在 print.css
'use strict';
const PA = { tab: 'delivery', rows: null, one: null, set: null };
const PAPER = { delivery: '送货单', contract: '合同' };
const mayDeal = () => can('paper') && can('money');
LIST.papers = { q: '', st: '', sort: 'id', dir: -1, page: 1, per: 20, unit: '张', reset: { st: '' } };
PAGES.splice(PAGES.findIndex(g => g[0] === '设置'), 0, ['单据', [['papers', '合同和送货单', 'order.w']]]);
ON_LOGOUT.push(() => { Object.assign(PA, { tab: 'delivery', rows: null, one: null, set: null }); clearList('papers'); });

/* ---------- 列表 ---------- */
const paperYuan = n => '¥' + Number(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const paperStatus = p => (p.status === 'void' ? label('已作废') : label('已开出', 'green'));
const paperOrder = p => (p.order_no ? (pageOf('orders') ? `<a href="#orders/${p.order}">${esc(p.order_no)}</a>` : esc(p.order_no)) : '');
FILTERS.papers = () => [{ key: 'st', t: '状态', options: [['', '全部状态'], ['issued', '已开出'], ['void', '已作废']] }];
ROWS.papers = () => { const s = LIST.papers, q = s.q.normalize('NFKC').trim().toLowerCase().split(/\s+/); return sorted((PA.rows || []).filter(p => (!s.st || p.status === s.st) && q.every(w => [p.no, p.customer_name, p.order_no, p.title, p.stock_no].join(' ').normalize('NFKC').toLowerCase().includes(w))), s); };
TABLE.papers = () => {
  const r = ROWS.papers(), s = LIST.papers, any = s.q || s.st, name = PAPER[PA.tab];
  return table(name, [
    { t: '单号', td: 'pf-m-nowrap', c: p => `<a href="#papers/${p.id}">${p.status === 'void' ? `<span class="voided">${esc(p.no)}</span>` : esc(p.no)}</a>` },
    { t: '客户', sort: 'customer_name', c: p => esc(p.customer_name) }, { t: '订单', c: p => `${paperOrder(p)}${p.title ? small(esc(p.title)) : ''}` },
    { t: '日期', sort: 'date', td: 'pf-m-nowrap', c: p => esc(p.date) }, { t: '状态', td: 'pf-m-nowrap', c: paperStatus },
    ...(PA.tab === 'delivery' ? [{ t: '出库单', td: 'pf-m-nowrap', c: p => (p.stock_no ? link(p.stock_no, 'doc', { no: p.stock_no }) : '') }] : []),
    { t: '开单人', c: p => esc(p.user) },
  ], PA.rows && slice(r, s), { list: 'papers', state: s, grid: 'lg', none: any ? noMatch('papers') : empty(`还没有${name}`, PA.tab === 'contract' ? '选一张订单，产品和单价会自动带进来。' : '选一张订单，填这次送多少，就能打印。', btn('开' + name, 'paper-new', { kind: 'primary', data: { type: PA.tab } }), { size: 'pf-m-sm' }) })
    + (PA.rows ? pager('papers', s, r.length, true) : '');
};
let paperSeq = 0;
async function loadPapers() {
  const n = ++paperSeq, type = PA.tab; let rows = [], r;
  try { do { r = await call(`/api/papers?type=${type}${rows.length ? '&before=' + rows.at(-1).id : ''}`); if (n !== paperSeq || !D) return; rows = rows.concat(r.rows); } while (r.more && rows.length < 3000); PA.rows = rows; }
  catch (e) { if (n !== paperSeq || !D) return; PA.rows ??= []; toast('danger', e.message); }
  if (page === 'papers' && !subId) redraw('papers');
}
// 别人可能也在开单：回到列表、定时更新时都重新读一次
const paperFresh = () => { if (D && page === 'papers' && !subId && PA.rows) loadPapers(); };
ON_LOAD.push(paperFresh); addEventListener('hashchange', paperFresh);
async function loadPaperSet() { try { PA.set = await call('/api/paper/settings'); if (page === 'papers' && !subId && D && !layers.length) draw(); } catch { /* 只是少一条提醒 */ } }
function paperTips() {
  if (!can('admin') || !PA.set) return ''; const s = PA.set, out = [];
  if (PA.tab === 'contract' && s.sample) out.push(alertBox('warning', '示例条款，请先让公司确认', '现在的合同条款只是例子。换成公司自己的条款之前，每份合同上都会印这句话。', link('改合同条款', 'paper-terms')));
  if (!s.company.name) out.push(alertBox('info', '公司资料还没填', `单据上的公司名称、地址和电话会印成“待填”。${can('root') ? '' : '请 root 来填。'}`, can('root') ? link('填公司资料', 'paper-company') : ''));
  return out.length ? section(stack(...out)) : '';
}
VIEW.papers = () => {
  if (subId) return paperPage(); PA.one = null;
  if (PA.tab === 'contract' && !mayDeal()) PA.tab = 'delivery';
  if (!PA.rows) queueMicrotask(loadPapers); if (can('admin') && !PA.set) queueMicrotask(loadPaperSet);
  const tabs = ['delivery', mayDeal() && 'contract'].filter(Boolean);
  return head('从订单直接开。开出去以后不能改，开错了就作废，再重新开一张。', actions([btn('开送货单', 'paper-new', { kind: PA.tab === 'delivery' ? 'primary' : 'secondary', data: { type: 'delivery' } }), mayDeal() ? btn('开合同', 'paper-new', { kind: PA.tab === 'contract' ? 'primary' : 'secondary', data: { type: 'contract' } }) : '', can('admin') ? menuToggle('更多操作', 'papers') : ''])) + paperTips()
    + section(`<div class="pf-v6-c-tabs" role="region" aria-label="单据类型"><ul class="pf-v6-c-tabs__list" role="tablist" aria-label="单据类型">${tabs.map(t => `<li class="pf-v6-c-tabs__item ${t === PA.tab ? 'pf-m-current' : ''}" role="presentation"><button type="button" class="pf-v6-c-tabs__link" role="tab" id="papers-${t}" aria-controls="papers-panel" aria-selected="${t === PA.tab}" ${t === PA.tab ? '' : 'tabindex="-1"'} data-act="paper-tab" data-type="${t}"><span class="pf-v6-c-tabs__item-text">${PAPER[t]}</span></button></li>`).join('')}</ul></div>
    <section class="pf-v6-c-tab-content" id="papers-panel" role="tabpanel" aria-labelledby="papers-${PA.tab}" tabindex="0"><div class="pf-v6-c-tab-content__body pf-m-padding">${listBar('papers', '搜单号、客户、订单')}<div id="list">${TABLE.papers()}</div></div></section>`);
};
document.addEventListener('keydown', e => {
  const t = e.target; if (!t.matches?.('[data-act="paper-tab"]') || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  const all = $$('[data-act="paper-tab"]'), n = all[(all.indexOf(t) + 1) % all.length]; e.preventDefault(); if (n !== t) { const k = n.dataset.type; paperTab(k); $('#papers-' + k)?.focus(); }
});
function paperTab(t) { if (PA.tab === t) return; PA.tab = t; PA.rows = null; clearList('papers'); draw(); }

/* ---------- 一张单 ---------- */
const paperCrumbs = (href, up, now) => `<nav class="pf-v6-c-breadcrumb" aria-label="当前位置"><ol class="pf-v6-c-breadcrumb__list" role="list"><li class="pf-v6-c-breadcrumb__item"><a href="${href}" class="pf-v6-c-breadcrumb__link">${esc(up)}</a></li><li class="pf-v6-c-breadcrumb__item"><span class="pf-v6-c-breadcrumb__item-divider">${icon('next')}</span><span class="pf-v6-c-breadcrumb__link pf-m-current" aria-current="page">${esc(now)}</span></li></ol></nav>`;
function paperPage() {
  const p = PA.one?.id === Number(subId) ? PA.one : null, back = paperCrumbs('#papers', '合同和送货单', p ? p.no : '单据');
  if (!p) {
    if (PA.one?.bad !== subId) { queueMicrotask(loadPaper); return section(stack(back, `<div class="pf-v6-l-bullseye">${spinner('xl')}</div>`)); }
    return section(stack(back, empty('打不开这张单', esc(PA.one.msg), btn('回到列表', 'go', { kind: 'primary', data: { to: 'papers' } }))));
  }
  const dead = p.status === 'void', b = p.body;
  return `<section class="pf-v6-c-page__main-breadcrumb"><div class="pf-v6-c-page__main-body">${back}</div></section><section class="pf-v6-c-page__main-section" aria-labelledby="page-title"><div class="pf-v6-c-page__main-body"><div class="pf-v6-l-flex pf-m-row-gap-md pf-m-justify-content-space-between pf-m-align-items-center"><div class="pf-v6-l-flex__item"><h1 class="pf-v6-c-content--h1 pf-m-page-title" id="page-title">${PAPER[p.type]} ${esc(p.no)}</h1><p class="pf-v6-c-content--p">${esc(p.customer_name)} ${paperStatus(p)}</p></div><div class="pf-v6-l-flex__item">${actions([btn('打印', 'paper-print', { kind: 'primary' }), dead ? '' : btn('作废', 'paper-void', { kind: 'secondary danger' })])}</div></div></div></section>`
    + section(stack(dead ? alertBox('warning', '这张单已经作废', `${esc(p.void_note)}。${esc(p.void_user)}，${stamp(p.void_ts)}`) : '',
      b.sample && !dead ? alertBox('warning', '示例条款，请先让公司确认', '这份合同用的还是示例条款，先不要签。请管理员换成公司自己的条款后，作废这份，重新开一份。') : '',
      b.customer.hidden ? alertBox('info', '收货人和电话没有显示', '联系方式只有业务和管理员能看到。打印后可以手写，或者请业务来打印。') : '',
      card('开单信息', describe([['订单', paperOrder(p)], ['日期', esc(p.date)], ['出库单', p.stock_no ? link(p.stock_no, 'doc', { no: p.stock_no }) : ''], ['开单人', `${esc(p.user)}，${stamp(p.ts)}`]], 'pf-m-2-col pf-m-3-col-on-lg')),
      paperSheet(p)));
}
async function loadPaper() {
  const id = subId; try { PA.one = await call('/api/paper?id=' + encodeURIComponent(id)); } catch (e) { PA.one = { bad: id, msg: e.message }; }
  if (D && page === 'papers' && subId === id) draw();
}
// 纸上的样子。预览和打印用同一份，黑白也看得清
function paperSheet(p) {
  const b = p.body, deal = p.type === 'contract', c = b.company, u = b.customer, todo = v => esc(v) || '待填', blank = v => esc(v) || (u.hidden ? '' : '待填');
  const dl = rows => `<dl>${rows.map(([t, v]) => `<div><dt>${t}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  const heads = deal ? ['序号', '名称', '图号', '数量', '单位', '单价（元）', '金额（元）'] : ['序号', '名称', '图号', '数量', '单位', '备注'], money = n => Number(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const lines = s => esc(s).replace(/\n/g, '<br>');
  return `<article class="paper" aria-label="${PAPER[p.type]}预览" tabindex="0">
    ${p.status === 'void' ? '<p class="paper-mark">已作废</p>' : ''}${b.sample ? '<p class="paper-mark">示例条款，请先让公司确认</p>' : ''}
    <header>${deal ? '' : `<p class="paper-from">${esc(c.name) || '（公司名称待填）'}</p>`}<h2>${PAPER[p.type]}</h2></header>
    ${dl([[deal ? '合同编号' : '送货单号', esc(p.no)], [deal ? '签订日期' : '送货日期', esc(p.date)], ['订单号', esc(b.order.no)], ...(b.order.ref ? [['客户订单号', esc(b.order.ref)]] : [])])}
    <div class="paper-two">${deal
      ? `<section><h3>供方</h3>${dl([['名称', todo(c.name)], ['地址', todo(c.address)], ['电话', todo(c.phone)], ['税号', todo(c.tax)], ['开户行和账号', todo(c.bank)]])}</section><section><h3>需方</h3>${dl([['名称', esc(u.name)], ['地址', blank(u.address)], ['联系人', blank(u.contact)], ['电话', blank(u.phone)]])}</section>`
      : `<section><h3>发货方</h3>${dl([['地址', todo(c.address)], ['电话', todo(c.phone)], ['物流公司', esc(b.carrier)], ['司机或送货人', esc(b.driver)]])}</section><section><h3>收货方</h3>${dl([['名称', esc(u.name)], ['地址', blank(u.address)], ['收货人', blank(u.contact)], ['电话', blank(u.phone)]])}</section>`}</div>
    <div class="paper-scroll"><table><thead><tr>${heads.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${b.lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.name)}</td><td>${esc(l.drawing)}</td><td class="n">${fmt(l.qty)}</td><td>${esc(l.unit)}</td>${deal ? `<td class="n">${money(l.price)}</td><td class="n">${money(l.amount)}</td>` : '<td></td>'}</tr>`).join('')}</tbody></table></div>
    ${deal ? `<p class="paper-sum"><span>合计（大写）：人民币${esc(b.capital)}</span><span>合计：${paperYuan(b.total)}</span></p>
    <h3>交货日期</h3><p>${esc(b.due)}</p><h3>付款方式</h3><p>${lines(b.pay)}</p><h3>其他条款</h3><p>${lines(b.terms)}</p>` : `${b.note ? `<h3>备注</h3><p>${esc(b.note)}</p>` : ''}`}
    <div class="paper-two paper-sign">${(deal ? ['供方签字盖章', '需方签字盖章'] : ['发货人签字', '收货人签字']).map(t => `<section>${dl([[t, ''], ['日期', '']])}</section>`).join('')}</div>
  </article>`;
}
// 打印时把这张纸单独放到最外层，页面其他东西都不印。直接按 Ctrl+P 也一样
let printTitle = '';
addEventListener('beforeprint', () => {
  const s = page === 'papers' && subId && $('#main .paper'); if (!s || $('#print-copy')) return;
  const box = document.createElement('div'); box.id = 'print-copy'; box.append(s.cloneNode(true)); document.body.append(box); printTitle = document.title; document.title = `${PAPER[PA.one.type]} ${PA.one.no}`;
});
addEventListener('afterprint', () => { if (!$('#print-copy')) return; $('#print-copy').remove(); document.title = printTitle; });
function paperVoid() {
  const p = PA.one, key = newKey(), out = p.type === 'delivery';
  formModal(`作废 ${p.no}？`, `<p>${out ? `订单的已送数量会退回去${p.stock_no ? `，出库单 ${esc(p.stock_no)} 也会冲销，货退回库存` : ''}。` : ''}作废后不能恢复，单据还能查到，会标成“已作废”。</p>${field('note', '原因', { need: 1, help: '比如：数量开错了。', attrs: 'maxlength="300" autocomplete="off"' })}`, '作废', async (v, f, L) => {
    await call('/api/paper/void', { id: p.id, note: v.note, key }); DONE(L, `${p.no} 已作废`); PA.one = PA.rows = M.rows = null; await load();
  }, { kind: 'warning', okKind: 'danger' });
}

/* ---------- 分步开单 ---------- */
const paperSwitch = (name, text, on) => { const id = newId(); return `<label class="pf-v6-c-switch" for="${id}"><input class="pf-v6-c-switch__input" type="checkbox" role="switch" id="${id}" name="${name}" aria-labelledby="${id}-t" ${on ? 'checked' : ''}><span class="pf-v6-c-switch__toggle"></span><span class="pf-v6-c-switch__label" id="${id}-t" aria-hidden="true">${esc(text)}</span></label>`; };
const pwOrders = W => W.orders.filter(o => !W.customer || o.customer === Number(W.customer));
const pwPicked = W => W.info.lines.filter(l => num(W['q' + l.id])); // 送货单里填了数的行
const pwPosts = l => l.have !== null;
const pwPart = l => `${esc(l.name)}${l.drawing ? small(esc(l.drawing)) : ''}`;
const pwPick = ['选订单', W => {
  if (!W.orders.length) return empty('没有可以开单的订单', W.type === 'delivery' ? '订单都送完了，或者还没有订单。' : '先建一张订单，再来开合同。', '', { size: 'pf-m-sm' });
  const cs = [...new Map(W.orders.map(o => [o.customer, o.customer_name]))].sort((a, b) => collator.compare(a[1], b[1]));
  return `<form class="pf-v6-c-form" novalidate data-pw>${field('customer', '客户', { options: [['', '全部客户'], ...cs], value: W.customer })}${field('order', '订单', { need: 1, options: [['', '请选择'], ...pwOrders(W).map(o => [o.id, `${o.no} ${o.title}（${o.customer_name}）`])], value: W.order, help: W.type === 'delivery' ? '只列还有货没送完的订单。' : '产品、数量和单价都从订单里来。' })}</form>`;
}, L => validate($('form', L.el))];
const pwAlready = W => (W.info.papers.length ? alertBox('info', `这张订单已经开过${PAPER[W.type]}`, `${W.info.papers.map(esc).join('、')}。${W.type === 'contract' ? '如果是重开，记得把旧的作废。' : ''}`) : '');
const PW = {
  contract: [pwPick, ['交货和条款', W => stack(pwAlready(W), W.info.sample ? alertBox('warning', '示例条款，请先让公司确认', '下面的条款只是例子。现在开的合同上会印这句话，先不要签。') : '', `<form class="pf-v6-c-form" novalidate data-pw>${grid([
    field('date', '签订日期', { need: 1, type: 'date', value: W.date, attrs: `max="${D.today}"` }), field('due', '交货日期', { need: 1, type: 'date', value: W.due }),
    [field('pay', '付款方式', { need: 1, area: 1, value: W.pay, attrs: 'rows="2" maxlength="500"' }), 'pf-m-12-col'], [field('terms', '其他条款', { need: 1, area: 1, value: W.terms, attrs: 'rows="9" maxlength="5000"', help: '横线是要填的地方。这里改的只影响这一份合同。' }), 'pf-m-12-col'],
  ])}</form>`), L => validate($('form', L.el), v => ({ date: v.date > D.today && '不能晚于今天', due: v.due < v.date && '不能早于签订日期' }))],
  ['核对', W => stack(W.info.sample ? alertBox('warning', '示例条款，请先让公司确认', '合同上会印这句话。') : '', W.info.missing.length ? alertBox('info', '公司资料没填全', `合同上会印“待填”的有：${W.info.missing.map(esc).join('、')}。请管理员在“更多操作”里填。`) : '',
    describe([['客户', esc(W.info.order.customer_name)], ['订单', esc(W.info.order.no)], ['签订日期', esc(W.date)], ['交货日期', esc(W.due)]], 'pf-m-2-col pf-m-3-col-on-lg'),
    table('合同内容', [{ t: '产品', c: pwPart }, { t: '数量', c: l => amount(l.qty, l.unit) }, { t: '单价', c: l => paperYuan(l.price) }, { t: '金额', c: l => paperYuan(l.amount) }], W.info.lines),
    describe([['合计', `<strong>${paperYuan(W.info.total)}</strong>`], ['大写', esc(W.info.capital)], ['付款方式', esc(W.pay).replace(/\n/g, '<br>')], ['其他条款', esc(W.terms).replace(/\n/g, '<br>')]], ''))]],
  delivery: [pwPick, ['填数量', W => stack(table('这次送多少', [
    { t: '产品', c: pwPart }, { t: '订了', c: l => amount(l.qty, l.unit) }, { t: '已送', c: l => amount(l.sent, l.unit) }, { t: '没送', c: l => amount(l.left, l.unit) },
    { t: '库存', c: l => (pwPosts(l) ? amount(l.have, l.unit) : small(esc(l.why))) }, { t: '这次送', mod: 'pf-m-width-20', c: l => (l.left ? cellInput(`inputmode="decimal" name="q${l.id}" data-ship="${l.id}"`, W['q' + l.id], `${l.name} 这次送`) : '送完了') },
  ], W.info.lines, { grid: 'lg' }), btn('没送的全部送', 'pw-all', { kind: 'link inline' }), W.info.lines.some(pwPosts) ? `<div>${paperSwitch('post', '同时从库存扣掉', W.post)}${small('会自动开一张“成品发货”出库单。已经另外开过出库单的，请关掉，免得扣两次。')}</div>` : small('这张订单没有能扣库存的物料，只记送了多少。')), pwQty],
  ['送货信息', W => `<form class="pf-v6-c-form" novalidate data-pw>${grid([field('date', '送货日期', { need: 1, type: 'date', value: W.date, attrs: `max="${D.today}"` }), field('carrier', '物流公司', { value: W.carrier, attrs: 'maxlength="60" autocomplete="off"', help: '自己送就不填。' }),
    field('driver', '司机或送货人', { value: W.driver, attrs: 'maxlength="60" autocomplete="off"' }), field('note', '备注', { value: W.note, attrs: 'maxlength="300" autocomplete="off"', help: '会印在送货单上。' })])}</form>`, L => validate($('form', L.el), v => ({ date: v.date > D.today && '不能晚于今天' }))],
  ['核对', W => stack(W.info.company ? '' : alertBox('info', '公司资料还没填', '送货单上的公司名称会印成“待填”。请管理员在“更多操作”里填。'),
    describe([['客户', esc(W.info.order.customer_name)], ['订单', esc(W.info.order.no)], ['送货日期', esc(W.date)], ['物流公司', esc(W.carrier)], ['司机或送货人', esc(W.driver)], ['备注', esc(W.note)]], 'pf-m-2-col pf-m-3-col-on-lg'),
    table('这次送的', [{ t: '产品', c: pwPart }, { t: '这次送', c: l => `<strong>${amount(num(W['q' + l.id]), l.unit)}</strong>` }, { t: '送后还差', c: l => amount(minus(l.left, num(W['q' + l.id])), l.unit) }, { t: '库存', c: l => (W.post && pwPosts(l) ? '会扣掉' : '不扣') }], pwPicked(W)))]],
};
function pwQty(L) {
  const W = L.W, bad = {}, use = {}; let some = false;
  for (const l of W.info.lines) {
    const v = W['q' + l.id]; if (!l.left || !v?.trim() || Number(num(v)) === 0) { W['q' + l.id] = ''; continue; } some = true;
    if (!isQty(v)) bad[l.id] = '要填大于 0 的数字，最多三位小数'; else if (milli(num(v)) > milli(l.left)) bad[l.id] = `只剩 ${fmt(l.left)} ${l.unit} 没送`;
    else if (W.post && pwPosts(l) && (use[l.item] = plus(use[l.item] || 0, num(v))) > l.have) bad[l.id] = `库存只有 ${fmt(l.have)} ${l.unit}`;
  }
  if (!some) { fail(L, new Error('至少给一种产品填上数量')); return false; }
  $$('[data-ship]', L.el).forEach(el => { clearError(el); if (bad[el.dataset.ship]) setError(el, bad[el.dataset.ship]); }); $('[data-ship][aria-invalid]', L.el)?.focus(); return !Object.keys(bad).length;
}
async function paperNew(type, o = {}) {
  if (type === 'contract' ? !mayDeal() : !can('paper') && !can('order.w')) return toast('warning', '您的账号没有这个权限');
  const rows = (await call('/api/paper/orders?type=' + type)).rows, W = { type, step: 0, key: newKey(), orders: rows, info: null, customer: o.customer ? String(o.customer) : '', order: '', date: D.today, due: '', pay: '', terms: '', carrier: '', driver: '', note: '', post: true };
  if (rows.some(r => r.id === Number(o.order))) W.order = String(o.order); else if (o.order) toast('warning', type === 'delivery' ? '这张订单没有要送的货了' : '这张订单不在进行中，不能开合同');
  const L = openLayer(`<div class="pf-v6-c-modal-box pf-m-lg" role="dialog" aria-modal="true" aria-label="开${PAPER[type]}"><div class="pf-v6-c-wizard"></div></div>`, { W });
  pwDraw(L, true); if (W.order) await pwNext();
}
function pwDraw(L, first) {
  const W = L.W, S = PW[W.type], X = 'pf-v6-c-wizard', last = W.step === S.length - 1, none = !W.orders.length;
  $('.' + X, L.el).innerHTML = `<div class="${X}__header"><div class="${X}__close">${iconBtn('close', 'close', '关闭')}</div><div class="${X}__title"><h1 class="${X}__title-text">开${PAPER[W.type]}</h1></div></div>
    <button type="button" class="${X}__toggle" data-act="wiz-nav" aria-expanded="false" aria-label="步骤"><span class="${X}__toggle-list"><span class="${X}__toggle-list-item"><span class="${X}__toggle-num">${W.step + 1}</span>${S[W.step][0]}</span></span><span class="${X}__toggle-icon">${icon('caret')}</span></button>
    <div class="${X}__outer-wrap"><div class="${X}__inner-wrap"><nav class="${X}__nav" aria-label="步骤"><ol class="${X}__nav-list" role="list">${S.map((s, i) => `<li class="${X}__nav-item"><button type="button" class="${X}__nav-link ${i === W.step ? 'pf-m-current' : ''}" ${i === W.step ? 'aria-current="step"' : ''} data-act="pw-go" data-i="${i}" ${i > W.step || (W.unsure && i < W.step) ? 'disabled' : ''}><span class="${X}__nav-link-main"><span class="${X}__nav-link-text">${s[0]}</span></span></button></li>`).join('')}</ol></nav>
    <main class="${X}__main" tabindex="-1"><div class="${X}__main-body"><div class="pf-v6-l-stack pf-m-gutter"><div class="pf-v6-l-stack__item" data-err aria-live="polite" hidden></div><div class="pf-v6-l-stack__item">${S[W.step][1](W)}</div></div></div></main></div>
    <footer class="${X}__footer">${actions([W.step ? btn('上一步', 'pw-back', { attrs: W.unsure ? 'disabled' : '' }) : '', none ? '' : last ? btn('确认开' + PAPER[W.type], 'pw-save', { kind: 'primary' }) : btn('下一步', 'pw-next', { kind: 'primary' })], [btn('取消', 'close', { kind: 'link' })])}</footer></div>`;
  (first ? $('select', L.el) || $('footer button', L.el) : $('main', L.el))?.focus({ preventScroll: true });
}
async function pwNext() {
  const L = top1(), W = L?.W; if (!W?.orders || L.busy || !PW[W.type][W.step][2](L)) return;
  if (W.step) { W.step++; return pwDraw(L); }
  await run(L, async () => {
    const r = await call(`/api/paper/new?type=${W.type}&order=${W.order}`); if (!layers.includes(L)) return;
    if (W.info?.order.id !== r.order.id) { for (const k of Object.keys(W)) if (/^q\d+$/.test(k)) delete W[k]; Object.assign(W, { due: r.order.due >= D.today ? r.order.due : '', pay: r.pay || '', terms: r.terms || '' }); }
    W.info = r; W.step = 1; pwDraw(L);
  });
}
const pwSave = L => run(L, async () => {
  const W = L.W, own = W.type === 'contract' ? { due: W.due, pay: W.pay, terms: W.terms, total: W.info.total.toFixed(2) } : { carrier: W.carrier, driver: W.driver, note: W.note, post: W.post, lines: pwPicked(W).map(l => ({ line: l.id, qty: num(W['q' + l.id]) })) };
  try {
    const r = await call('/api/paper', { key: W.key, type: W.type, order: W.info.order.id, date: W.date, ...own });
    DONE(L, `${PAPER[W.type]}开好了，单号 ${r.no}`); PA.tab = W.type; PA.rows = M.rows = null; location.hash = 'papers/' + r.id; await load();
  } catch (e) { // 网断了，不知道开没开成：只能原样再点一次，后台靠编号防止开两张
    W.unsure = !!e.unsure; $$('[data-act="pw-back"]', L.el).forEach(b => { b.disabled = W.unsure; }); $$('[data-act="pw-go"]', L.el).forEach((b, i) => { b.disabled = i > W.step || (W.unsure && i < W.step); });
    if (e.unsure) { L.dirty = true; e.message = '网络断了，不确定有没有开成。请再点一次“确认”，不会重复开。'; } throw e;
  }
});
document.addEventListener('change', e => {
  const L = top1(), W = L?.W, t = e.target; if (!W?.orders || !L.el.contains(t)) return;
  if (t.name === 'post') W.post = t.checked;
  if (t.name === 'customer' && !pwOrders(W).some(o => String(o.id) === W.order)) { const s = pwOrders(W); W.order = s.length === 1 ? String(s[0].id) : ''; pwDraw(L); $('[name="order"]', L.el).focus(); }
});
document.addEventListener('submit', e => { if (e.target.hasAttribute('data-pw')) ACT['pw-next'](); });

/* ---------- 公司资料、合同条款 ---------- */
async function paperCompany() {
  const c = (PA.set = await call('/api/paper/settings')).company, f = (k, t, n, help) => field(k, t, { value: c[k], help, attrs: `maxlength="${n}" autocomplete="off"` });
  formModal('公司资料', `<p>印在合同和送货单上。没填的会印成“待填”。已经开出去的单不会跟着变。</p>${f('name', '公司名称', 80, '写营业执照上的全称。')}${f('address', '地址', 150)}${f('phone', '电话', 40)}${f('tax', '税号', 40, '只印在合同上。')}${f('bank', '开户行和账号', 150, '只印在合同上。')}`, '保存', async (v, x, L) => { await call('/api/paper/company', v); PA.set = null; DONE(L, '已保存'); draw(); });
}
async function paperTerms() {
  const s = PA.set = await call('/api/paper/settings');
  formModal('合同条款', `${s.sample ? `<div class="pf-v6-c-form__group">${alertBox('warning', '示例条款，请先让公司确认', '下面只是例子，不能直接用来签。请换成公司自己的条款，最好请懂合同的人看过。')}</div>` : ''}${field('pay', '付款方式', { need: 1, area: 1, value: s.pay, attrs: 'rows="2" maxlength="500"' })}${field('terms', '其他条款', { need: 1, area: 1, value: s.terms, attrs: 'rows="10" maxlength="5000"', help: '新开的合同会带出这些内容，每份还能单独改。' })}<div class="pf-v6-c-form__group"><div class="pf-v6-c-form__group-control">${paperSwitch('ok', '公司已经确认，可以用来签', !s.sample)}${small('没打开时，每份合同上都会印“示例条款，请先让公司确认”。')}</div></div>`, '保存', async (v, x, L) => { await call('/api/paper/terms', { pay: v.pay, terms: v.terms, ok: !!v.ok }); PA.set = null; DONE(L, '已保存'); draw(); }, { size: 'pf-m-md' });
}
const paperDemo = rows => rows?.some(p => p.demo);
MENUS.papers = () => [[{ t: '公司资料', act: 'paper-company', off: !can('root'), sub: can('root') ? '' : '开户行和账号在里面，只有 root 能改' }, { t: '合同条款', act: 'paper-terms' }, '-', paperDemo(PA.rows) ? { t: '清掉示例单据', act: 'paper-demo-clear', danger: true } : { t: '放示例单据', act: 'paper-demo', sub: '要先有示例订单', off: !!PA.rows?.length }]];
Object.assign(ACT, {
  'paper-tab': b => paperTab(b.dataset.type), 'paper-new': b => paperNew(b.dataset.type), 'paper-print': () => window.print(), 'paper-void': paperVoid, 'paper-company': paperCompany, 'paper-terms': paperTerms,
  'pw-next': pwNext, 'pw-save': () => pwSave(top1()),
  'pw-back'() { const L = top1(); if (L.busy) return; L.W.step--; pwDraw(L); }, 'pw-go'(b) { const L = top1(), i = Number(b.dataset.i); if (L.busy || L.W.step === i) return; L.W.step = i; pwDraw(L); },
  'pw-all'() { const L = top1(); L.W.info.lines.forEach(l => { L.W['q' + l.id] = l.left ? String(l.left) : ''; }); L.dirty = true; pwDraw(L); },
  async 'paper-demo'() { await call('/api/papers/demo', {}); PA.rows = null; draw(); toast('success', '示例单据放好了'); },
  'paper-demo-clear': () => confirmBox('清掉示例单据？', '只删用示例订单开的单，您自己的会留着。', '清掉', async () => { await call('/api/papers/demo/clear', {}); PA.rows = PA.one = null; draw(); toast('success', '示例单据清掉了'); }, 'danger'),
});
