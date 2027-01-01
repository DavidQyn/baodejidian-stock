// SPDX-License-Identifier: AGPL-3.0-only
// 订单进度：列表、右边的抽屉、整页详情、新建和修改。接口见 docs/orders.md
'use strict';

/* ---------- 状态 ---------- */
// rows 列表，one 现在看的那张，side 抽屉里打开的编号，tab 详情停在哪一页，papers 这张订单的单据
const ORD = { rows: null, more: false, today: '', at: 0, err: '', one: null, oneAt: 0, oneErr: '', side: 0, tab: 'steps', papers: null, seq: 0 };
LIST.orders = { q: '', tab: 'open', customer: '', sort: 'due', dir: 1, page: 1, per: 20, unit: '张', reset: { customer: '' } };
ON_LOGOUT.push(() => { Object.assign(ORD, { rows: null, more: false, at: 0, err: '', one: null, oneAt: 0, oneErr: '', side: 0, tab: 'steps', papers: null }); ORD.seq++; clearList('orders'); Object.assign(LIST.orders, { tab: 'open', sort: 'due', dir: 1 }); });
PAGES.splice(PAGES.findIndex(p => p[0] === '设置'), 0, ['订单', [['orders', '订单进度', 'order']]]);

const ORD_TABS = [['open', '进行中'], ['late', '已拖期'], ['done', '已完成'], ['all', '全部']];
const orderDays = o => Math.round((Date.parse(o.due) - Date.parse(ORD.today || o.today || D.today)) / 864e5);
const orderLate = o => o.status === 'open' && orderDays(o) < 0;
const orderIn = (o, tab) => tab === 'all' || (tab === 'late' ? orderLate(o) : o.status === tab);
const orderLabel = o => (o.status === 'done' ? status('已完成', 'success') : o.status === 'cancel' ? label('已取消') : orderLate(o) ? status('已拖期', 'danger') : status('进行中', 'info'));
const orderDueText = o => { if (o.status !== 'open') return ''; const n = orderDays(o); return n < 0 ? `拖了 ${-n} 天` : n ? `还有 ${n} 天` : '今天要交'; };
const orderDue = o => `${esc(o.due)}${small(orderDueText(o))}`;
const orderYuan = n => '¥' + Number(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const orderHit = (o, q) => { q = q.normalize('NFKC').trim().toLowerCase(); return !q || q.split(/\s+/).every(w => [o.no, o.title, o.ref, o.customer_name].join(' ').normalize('NFKC').toLowerCase().includes(w)); };
const orderCustomerLink = o => (can('crm') && pageOf('customers') ? `<a href="#customers/${o.customer}">${esc(o.customer_name)}</a>` : esc(o.customer_name));

/* ---------- 零件：进度条、步骤、标签页 ---------- */
// 宽度要用脚本设，因为页面不许写行内样式
const orderBars = () => { for (const b of $$('[data-bar-w]')) b.style.width = b.dataset.barW + '%'; };
function orderBar(title, done, all, ok) {
  const id = newId(), p = 'pf-v6-c-progress', n = all ? Math.round(done / all * 100) : 0; queueMicrotask(orderBars);
  return `<div class="${p} pf-m-sm ${ok ? 'pf-m-success' : ''}"><div class="${p}__description" id="${id}">${esc(title)}</div><div class="${p}__status" aria-hidden="true"><span class="${p}__measure">${done} / ${all}</span>${ok ? `<span class="${p}__status-icon">${icon('success')}</span>` : ''}</div><div class="${p}__bar" role="progressbar" aria-valuemin="0" aria-valuemax="${all}" aria-valuenow="${done}" aria-valuetext="${all} 道工序做完 ${done} 道" aria-labelledby="${id}"><div class="${p}__indicator" data-bar-w="${n}"></div></div></div>`;
}
const orderProgress = o => orderBar(o.step ? (o.step_status === 'doing' ? o.step : `等${o.step}`) : '都做完了', o.steps_done, o.steps, !o.step);
// list：[名字, 文字, 数量]
const orderTabBar = (name, act, list, now, mod = 'pf-m-page-insets') => `<div class="pf-v6-c-tabs ${mod}" role="region" aria-label="${esc(name)}"><ul class="pf-v6-c-tabs__list" role="tablist" aria-label="${esc(name)}">${list.map(([k, t, n]) => `<li class="pf-v6-c-tabs__item ${k === now ? 'pf-m-current' : ''}" role="presentation"><button type="button" class="pf-v6-c-tabs__link" role="tab" aria-selected="${k === now}" data-act="${act}" data-tab="${k}"><span class="pf-v6-c-tabs__item-text">${esc(t)}</span>${n == null ? '' : `<span class="pf-v6-c-badge ${k === 'late' && n ? 'pf-m-unread' : 'pf-m-read'}">${n}</span>`}</button></li>`).join('')}</ul></div>`;
const ORDER_STEP_ICON = '<svg class="pf-v6-svg" fill="currentColor" viewBox="0 0 32 32" aria-hidden="true" width="1em" height="1em"><path d="M16 1C7.729 1 1 7.729 1 16s6.729 15 15 15 15-6.729 15-15S24.271 1 16 1Zm0 28C8.832 29 3 23.168 3 16S8.832 3 16 3s13 5.832 13 13-5.832 13-13 13Zm10-13c0 5.523-4.477 10-10 10S6 21.523 6 16 10.477 6 16 6s10 4.477 10 10Z"/></svg>';
function orderStepper(o) {
  const X = 'pf-v6-c-progress-stepper__step', edit = o.status === 'open' && can('order.w'), go = (s, t, to, kind) => btn(t, 'order-step', { kind: kind + ' small', data: { id: s.id, from: s.status, to } });
  return `<ol class="pf-v6-c-progress-stepper pf-m-vertical" role="list">${o.steps.map(s => {
    const [mod, say, ic, text] = { todo: ['pf-m-pending', '还没开始', '', '还没开始'], doing: ['pf-m-info pf-m-current', '正在做', ORDER_STEP_ICON, `正在做，${stamp(s.ts)} 开始`], done: ['pf-m-success', '做完了', icon('success'), `做完了，${stamp(s.ts)}`] }[s.status];
    const acts = edit ? { todo: [go(s, '开始', 'doing', 'secondary')], doing: [go(s, '做完', 'done', 'primary'), go(s, '退回', 'todo', 'link')], done: [go(s, '退回', 'doing', 'link')] }[s.status] : null;
    return `<li class="${X} ${mod}" role="listitem" aria-label="${say}"><div class="${X}-connector"><span class="${X}-icon">${ic}</span></div><div class="${X}-main"><div class="${X}-title">${esc(s.name)}</div><div class="${X}-description"><div class="pf-v6-l-flex pf-m-space-items-sm pf-m-align-items-center"><span>${text}</span>${acts ? actions(acts) : ''}</div></div></div></li>`;
  }).join('')}</ol>`;
}
// 从询价到发货的六大步：宽屏横着排，手机上竖着排
function orderStages(o) {
  const X = 'pf-v6-c-progress-stepper', S = o.stages || [], now = S.findIndex(s => s.st !== 'done' && s.st !== 'none'), edit = o.status !== 'cancel' && can('order.w');
  const LOOK = { done: ['pf-m-success', '做完了', icon('success')], doing: ['pf-m-info', '正在做', ORDER_STEP_ICON], todo: ['pf-m-pending', '还没开始', ''], none: ['pf-m-pending', '没有记录', ''] };
  return `<ol class="${X} pf-m-vertical pf-m-horizontal-on-lg" role="list" aria-label="从询价到发货">${S.map((s, i) => {
    const [mod, say, ic] = LOOK[s.st], when = s.ts ? stamp(s.ts) : s.day || '', text = [s.say || (s.st === 'done' ? '' : say), s.who, when, s.note].filter(Boolean);
    return `<li class="${X}__step ${mod} ${i === now ? 'pf-m-current' : ''}" role="listitem" aria-label="${esc(s.name)}，${say}"${i === now ? ' aria-current="step"' : ''}><div class="${X}__step-connector"><span class="${X}__step-icon">${ic}</span></div><div class="${X}__step-main"><div class="${X}__step-title">${esc(s.name)}</div><div class="${X}__step-description">${text.map(t => `<div>${esc(t)}</div>`).join('')}${edit && (s.hand || s.st !== 'done') ? btn(s.hand ? '改' : '补记', 'order-stage', { kind: 'link inline', data: { k: s.k }, attrs: `aria-label="${s.hand ? '改' : '补记'}${esc(s.name)}"` }) : ''}</div></div></li>`;
  }).join('')}</ol>`;
}
function orderStage(b) {
  const o = ORD.one, s = o.stages.find(x => x.k === b.dataset.k), put = async (v, L, say) => { await call('/api/order/stage', { id: o.id, stage: s.k, ...v }); await loadOrder(o.id); DONE(L, say); };
  const L = formModal(`${s.hand ? '改' : '补记'}“${s.name}”`, `<p>系统里没有记、但其实已经做完的，在这里补一笔。改动会留在“记录”里。</p>${field('day', '哪天做完的', { need: 1, type: 'date', value: s.day || D.today, attrs: `max="${D.today}"` })}${field('who', '经手人', { need: 1, value: s.hand ? s.who : D.me.name, attrs: 'maxlength="40" autocomplete="off"' })}${field('note', '说明', { value: s.note || '', attrs: 'maxlength="200" autocomplete="off"' })}${s.hand ? `<div>${link('去掉这笔补记', 'order-stage-del')}</div>` : ''}`, '保存', (v, f, L) => put(v, L, '记好了'));
  L.stageDel = () => run(L, () => put({ del: true }, L, '补记去掉了'));
}
const orderNext = o => (o.status === 'open' && can('crm') && o.steps.every(s => s.status === 'done') ? alertBox('success', '工序都做完了', '货也送完的话，可以把订单标成已完成。', link('标成已完成', 'order-turn', { to: 'done' })) : '');
const orderFacts = (o, mod) => describe([['客户', orderCustomerLink(o)], ['交期', orderDue(o)], ['客户订单号', esc(o.ref)], ['下单日期', esc(o.date)], ['状态', orderLabel(o)], ['询价', o.enquiry && can('crm') && pageOf('enquiries') ? `<a href="#enquiries/${o.enquiry}">看这条询价</a>` : ''], ['录入', `${esc(o.user)}，${stamp(o.ts)}`], ['备注', esc(o.note)]], mod);

/* ---------- 从后台读 ---------- */
async function loadOrders(more) {
  const n = ++ORD.seq, first = !ORD.rows?.length, before = more === true ? Math.min(...ORD.rows.filter(o => o.status !== 'open').map(o => o.id)) : 0;
  try {
    const r = await call('/api/orders' + (before ? '?before=' + before : '')); if (n !== ORD.seq || !D) return;
    Object.assign(ORD, { rows: before ? ORD.rows.concat(r.rows) : r.rows, more: r.more, today: r.today, at: Date.now(), err: '' });
  } catch (e) { if (n !== ORD.seq || !D) return; ORD.at = Date.now(); if (ORD.rows) toast('danger', e.message); else ORD.err = e.message; }
  if (page === 'orders' && !subId) { if (!first && $('[data-order-tabs]') && ORD.rows?.length && $('#list')) { $('[data-order-tabs]').innerHTML = orderTabs(); redraw('orders'); } else draw(); }
}
async function loadOrder(id) {
  id = Number(id); ORD.oneAt = Date.now(); ORD.oneId = id;
  try { const o = await call('/api/order?id=' + id); if (ORD.oneId !== id || !D) return; ORD.one = o; ORD.oneErr = ''; } catch (e) { if (ORD.oneId !== id || !D) return; if (ORD.one?.id === id && e.unsure) return; ORD.one = null; ORD.oneErr = e.message; }
  if (page !== 'orders') return;
  if (Number(subId) === id) draw(); else if (!subId && ORD.side === id) drawOrderSide();
}
async function loadOrderPapers(id) {
  try { const r = await call('/api/papers?order=' + id); ORD.papers = { id, rows: r.rows || [] }; } catch (e) { ORD.papers = { id, rows: [], err: e.message }; }
  if (page === 'orders' && Number(subId) === id && ORD.tab === 'papers' && D) draw();
}
// 改过以后，列表和这张订单都重新读
const orderAgain = id => Promise.all([loadOrder(id), loadOrders()]);

/* ---------- 列表 ---------- */
FILTERS.orders = () => [{ key: 'customer', t: '客户', options: [['', '全部客户'], ...[...new Map((ORD.rows || []).map(o => [String(o.customer), o.customer_name]))].sort((a, b) => collator.compare(a[1], b[1]))] },
  { key: 'order', t: '排序', options: [['due', '交期近的在前'], ['-due', '交期远的在前'], ['-id', '最新的在前'], ['customer_name', '按客户']] }];
ROWS.orders = () => { const s = LIST.orders; return sorted((ORD.rows || []).filter(o => orderIn(o, s.tab) && (!s.customer || String(o.customer) === s.customer) && orderHit(o, s.q)), s); };
const orderTabs = () => orderTabBar('订单状态', 'orders-tab', ORD_TABS.map(([k, t]) => [k, t, ORD.rows ? ORD.rows.filter(o => orderIn(o, k)).length + (ORD.more && (k === 'done' || k === 'all') ? '+' : '') : null]), LIST.orders.tab);
const ORDER_NONE = { open: ['没有进行中的订单', '新订单建好后会列在这里。'], late: ['没有拖期的订单', '过了交期还没完成的，会列在这里。'], done: ['还没有完成的订单', '订单标成“已完成”后，会列在这里。'], all: ['还没有订单', ''] };
TABLE.orders = () => {
  const s = LIST.orders, r = ROWS.orders(), t = ORDER_NONE[s.tab], old = ORD.more && (s.tab === 'done' || s.tab === 'all');
  return table('订单', [
    { t: '订单', mod: 'pf-m-width-30', c: o => `${link(o.title, 'order-open', { id: o.id })}${small(esc([o.no, o.ref].filter(Boolean).join(' · ')))}` },
    { t: '客户', sort: 'customer_name', c: o => esc(o.customer_name) },
    { t: '交期', sort: 'due', td: 'pf-m-nowrap', c: orderDue },
    { t: '进度', mod: 'pf-m-width-25', c: orderProgress },
    { t: '状态', td: 'pf-m-nowrap', c: orderLabel },
  ], ORD.rows && slice(r, s), { list: 'orders', state: s, grid: 'md', none: s.q || s.customer ? noMatch('orders') : empty(t[0], t[1], '', { size: 'pf-m-sm' }) })
    + (ORD.rows ? pager('orders', s, r.length, true) : '') + (old ? small(`只读了最近的订单。${link('再读更早的', 'orders-more')}`) : '');
};
const orderDemo = () => (ORD.rows?.some(o => o.demo) ? section(alertBox('info', '现在有示例订单', '名称带“示例”的都不是真的，只用来试操作。', can('admin') ? link('清掉示例订单', 'orders-demo-clear') : '')) : '');
const orderNewBtn = () => (can('crm') ? btn('新建订单', 'order-new', { kind: 'primary' }) : '');
const orderDrawer = html => `<div class="pf-v6-c-drawer ${ORD.side ? 'pf-m-expanded' : ''}" data-side><div class="pf-v6-c-drawer__main"><div class="pf-v6-c-drawer__content"><div class="pf-v6-c-drawer__body">${html}</div></div><div class="pf-v6-c-drawer__panel" data-side-panel>${ORD.side ? orderSide() : ''}</div></div></div>`;
function orderSide() {
  const o = ORD.one?.id === ORD.side ? ORD.one : null, row = ORD.rows?.find(x => x.id === ORD.side), t = o || row;
  const done = o && o.steps.filter(s => s.status === 'done').length;
  return `<div class="pf-v6-c-drawer__head"><h2 class="pf-v6-c-title pf-m-lg" tabindex="-1" data-side-title>${esc(t?.title || '订单')}</h2><div class="pf-v6-c-drawer__actions"><div class="pf-v6-c-drawer__close">${iconBtn('close', 'order-side-close', '关掉这一栏')}</div></div></div>
    <div class="pf-v6-c-drawer__description">${esc(t?.no || '')}</div><div class="pf-v6-c-drawer__body">${o ? stack(
    actions([`<a class="${B} pf-m-secondary" href="#orders/${o.id}"><span class="${B}__text">看全部内容</span></a>`, can('crm') && o.status === 'open' ? btn('修改', 'order-edit') : '']),
    orderNext(o), orderFacts(o, 'pf-m-2-col'), orderBar('工序', done, o.steps.length, done === o.steps.length), orderStepper(o)) : ORD.oneErr ? alertBox('danger', '没有读到这张订单', esc(ORD.oneErr)) : spinner('lg')}</div>`;
}
function drawOrderSide() { const p = $('[data-side-panel]'); if (!p) return; keepFocus(() => { p.innerHTML = ORD.side ? orderSide() : ''; $('[data-side]').classList.toggle('pf-m-expanded', !!ORD.side); }); }

VIEW.orders = () => {
  if (subId) return orderPage();
  if (Date.now() - ORD.at > 5000 && !ORD.loading) { ORD.loading = true; queueMicrotask(() => Promise.all([loadOrders(), ORD.side && loadOrder(ORD.side)]).finally(() => { ORD.loading = false; })); }
  if (ORD.side && ORD.oneId !== ORD.side) { const id = ORD.side; ORD.oneId = id; ORD.oneErr = ''; queueMicrotask(() => loadOrder(id)); }
  const sum = ORD.rows && `${ORD.rows.filter(o => orderIn(o, 'open')).length} 张进行中，${ORD.rows.filter(orderLate).length} 张拖期`;
  if (ORD.err) return head('', '') + section(empty('没有读到订单', esc(ORD.err), btn('再试一次', 'orders-retry', { kind: 'primary' }), { kind: 'warning', icon: 'warning' }));
  if (ORD.rows && !ORD.rows.length) return head('每张订单做到哪道工序，都在这里看。', '') + section(empty('还没有订单', can('crm') ? '建好订单，车间就能在这里更新进度。' : '等业务建好订单，这里就能看到进度。', orderNewBtn() + (can('admin') ? btn('先放示例订单试试', 'orders-demo', { kind: 'link' }) : '')));
  return head(sum || '每张订单做到哪道工序，都在这里看。', actions([orderNewBtn(), can('admin') ? menuToggle('更多操作', 'orders-more') : ''].filter(Boolean))) + orderDemo()
    + `<section class="pf-v6-c-page__main-tabs"><div class="pf-v6-c-page__main-body" data-order-tabs>${orderTabs()}</div></section>`
    + section(orderDrawer(listBar('orders', '搜单号、名称、客户') + `<div id="list">${TABLE.orders()}</div>`), 'pf-m-fill');
};
MENUS['orders-more'] = () => [[{ t: '改常用工序', act: 'order-steps' }]];

/* ---------- 整页详情 ---------- */
const orderCrumb = o => `<section class="pf-v6-c-page__main-breadcrumb"><div class="pf-v6-c-page__main-body"><nav class="pf-v6-c-breadcrumb" aria-label="位置"><ol class="pf-v6-c-breadcrumb__list" role="list"><li class="pf-v6-c-breadcrumb__item"><a href="#orders" class="pf-v6-c-breadcrumb__link">订单进度</a></li><li class="pf-v6-c-breadcrumb__item"><span class="pf-v6-c-breadcrumb__item-divider">${icon('next')}</span><a href="#orders/${esc(subId)}" class="pf-v6-c-breadcrumb__link pf-m-current" aria-current="page">${esc(o?.no || '订单')}</a></li></ol></nav></div></section>`;
const orderPapersOk = () => typeof paperNew === 'function' && (can('paper') || can('order.w'));
function orderPage() {
  const id = Number(subId), ok = Number.isSafeInteger(id) && id > 0, o = ok && ORD.one?.id === id ? ORD.one : null;
  if (ok && (ORD.oneId !== id || Date.now() - ORD.oneAt > 15000)) { if (ORD.oneId !== id) ORD.oneErr = ''; if (ORD.pageId !== id) { ORD.pageId = id; ORD.tab = 'steps'; } queueMicrotask(() => loadOrder(id)); ORD.oneAt = Date.now(); ORD.oneId = id; }
  if (!o) return orderCrumb() + section(!ok || ORD.oneErr ? empty('打不开这张订单', esc(ORD.oneErr || '地址不对。'), btn('回到订单列表', 'go', { kind: 'primary', data: { to: 'orders' } }), { kind: 'warning', icon: 'warning' }) : `<div class="pf-v6-l-bullseye">${spinner()}</div>`);
  const list = [['steps', '进度'], ['lines', '明细'], ['holds', '材料'], ['logs', '记录'], ...(orderPapersOk() ? [['papers', '单据']] : [])], tab = list.some(t => t[0] === ORD.tab) ? ORD.tab : 'steps';
  const acts = can('crm') ? actions(o.status === 'open' ? [btn('标成已完成', 'order-turn', { kind: 'primary', data: { to: 'done' } }), btn('修改订单', 'order-edit'), kebab('order-one', '更多操作')] : [btn('重新打开', 'order-turn', { data: { to: 'open' } })]) : '';
  return orderCrumb(o) + `<section class="pf-v6-c-page__main-section" aria-labelledby="page-title"><div class="pf-v6-c-page__main-body"><div class="pf-v6-l-flex pf-m-row-gap-md pf-m-justify-content-space-between pf-m-align-items-center"><div class="pf-v6-l-flex__item"><div class="pf-v6-l-flex pf-m-column pf-m-space-items-sm"><div class="pf-v6-l-flex__item"><div class="pf-v6-l-flex pf-m-space-items-sm pf-m-align-items-center"><div class="pf-v6-l-flex__item"><h1 class="pf-v6-c-content--h1 pf-m-page-title" id="page-title">${esc(o.title)}</h1></div><div class="pf-v6-l-flex__item">${orderLabel(o)}</div></div></div><div class="pf-v6-l-flex__item"><p class="pf-v6-c-content--p">${esc(o.customer_name)}，交期 ${esc(o.due)}${o.status === 'open' ? '，' + orderDueText(o) : ''}</p></div></div></div>${acts ? `<div class="pf-v6-l-flex__item">${acts}</div>` : ''}</div></div></section>
    <section class="pf-v6-c-page__main-tabs"><div class="pf-v6-c-page__main-body">${orderTabBar('订单内容', 'order-tab', list, tab)}</div></section>` + section(`<section class="pf-v6-c-tab-content" role="tabpanel" aria-label="${list.find(t => t[0] === tab)[1]}" tabindex="0"><div class="pf-v6-c-tab-content__body">${ORDER_TAB[tab](o)}</div></section>`);
}
MENUS['order-one'] = () => [[{ t: '取消订单', act: 'order-turn', data: { to: 'cancel' }, danger: true }]];
const orderLineCols = o => [
  { t: '零件', mod: 'pf-m-width-25', c: l => `${esc(l.name)}${l.drawing ? small('图号 ' + esc(l.drawing)) : ''}` },
  { t: '库存物料', c: l => (l.item ? link(l.item_name, 'item', { id: l.item }) + small(esc(l.item_code)) : '') },
  { t: '数量', td: 'pf-m-nowrap', c: l => amount(l.qty, l.unit) }, { t: '已送', td: 'pf-m-nowrap', c: l => amount(l.sent, l.unit) }, { t: '未送', td: 'pf-m-nowrap', c: l => (l.sent < l.qty ? amount(minus(l.qty, l.sent), l.unit) : status('送完了', 'success')) },
  ...(can('money') ? [{ t: '单价', td: 'pf-m-nowrap', c: l => (l.price == null ? '' : orderYuan(l.price)) }, { t: '金额', td: 'pf-m-nowrap', c: l => (l.price == null ? '' : orderYuan(orderLineMoney(l))) }] : []),
];
const orderLineMoney = l => Math.round(milli(l.qty) * Math.round(l.price * 100) / 1000) / 100;
const orderTotal = ls => { const none = ls.filter(l => l.price == null || l.price === '').length; return none === ls.length ? '都还没填单价' : `合计 ${orderYuan(ls.reduce((n, l) => n + (l.price == null || l.price === '' ? 0 : Math.round(orderLineMoney(l) * 100)), 0) / 100)}${none ? `，其中 ${none} 行还没填单价` : ''}`; };
const ORDER_TAB = {
  steps: o => stack(orderNext(o), o.stages?.length ? `<div class="pf-v6-c-card"><div class="pf-v6-c-card__body stages">${orderStages(o)}</div></div>` : '', `<div class="two">${grid([[card('工序', orderStepper(o)), 'pf-m-7-col-on-lg'], [card('订单信息', orderFacts(o, '')), 'pf-m-5-col-on-lg']], 'pf-m-all-12-col')}</div>`),
  lines: o => stack(table('零件明细', orderLineCols(o), o.lines, { grid: 'lg' }), can('money') ? `<p>${orderTotal(o.lines)}</p>` : ''),
  logs: o => table('记录', [{ t: '时间', td: 'pf-m-nowrap', c: l => stamp(l.ts) }, { t: '账号', c: l => esc(l.user) }, { t: '做了什么', td: 'pf-m-nowrap', c: l => esc(l.act) }, { t: '说明', mod: 'pf-m-width-50', c: l => esc(l.note) }], o.logs) + (o.logs.length >= 200 ? small('只列最近 200 条。') : ''),
  papers(o) {
    const p = ORD.papers?.id === o.id ? ORD.papers : null; if (!p && !ORD.papersBusy) { ORD.papersBusy = true; queueMicrotask(() => loadOrderPapers(o.id).finally(() => { ORD.papersBusy = false; })); }
    const b = o.status === 'cancel' ? [] : [can('paper') && can('money') && o.status === 'open' ? btn('开合同', 'order-paper', { data: { type: 'contract' } }) : '', btn('开送货单', 'order-paper', { data: { type: 'delivery' } })].filter(Boolean);
    return stack(b.length ? actions(b) : '', p?.err ? alertBox('danger', '没有读到单据', esc(p.err)) : table('单据', [
      { t: '单号', c: x => `<a href="#papers/${x.id}">${esc(x.no)}</a>` }, { t: '类型', c: x => ({ contract: '合同', delivery: '送货单' })[x.type] || '' }, { t: '日期', c: x => esc(x.date) }, { t: '状态', c: x => (x.status === 'void' ? label('已作废') : label('有效', 'green')) }, { t: '开单', c: x => esc(x.user) },
    ], p && p.rows, { none: empty('还没有单据', '', '', { size: 'pf-m-sm' }) }));
  },
};

/* ---------- 改状态、改进度 ---------- */
function orderTurn(to) {
  const o = ORD.one; if (!o) return;
  const left = o.steps.filter(s => s.status !== 'done').length, unsent = o.lines.filter(l => l.sent < l.qty).length, send = async note => { try { await call('/api/order/status', { id: o.id, from: o.status, to, note }); } finally { orderAgain(o.id); } };
  if (to === 'cancel') return formModal('取消这张订单？', `<p>取消后不能再更新进度。订单和记录都还在，以后也能重新打开。</p>${field('note', '原因', { need: 1, attrs: 'maxlength="300" autocomplete="off"' })}`, '取消订单', async (v, f, L) => { await send(v.note); DONE(L, '订单已取消'); }, { kind: 'warning', okKind: 'danger' });
  if (to === 'open') return confirmBox('重新打开这张订单？', '打开后回到“进行中”，可以接着更新进度和修改。', '重新打开', async () => { await send(''); toast('success', '订单重新打开了'); }, 'info');
  const warn = [left && `还有 ${left} 道工序没做完`, unsent && `还有 ${unsent} 种零件没送完`].filter(Boolean);
  confirmBox('标成已完成？', warn.length ? `${warn.join('，')}。确定这张订单已经结束了吗？` : '工序都做完了，货也都送了。', '标成已完成', async () => { await send(''); toast('success', '订单已完成'); }, warn.length ? 'warning' : 'success');
}
async function orderStep(b) {
  const o = ORD.one, d = b.dataset; busy(b, true);
  try { await call('/api/order/step', { id: Number(d.id), from: d.from, to: d.to }); await loadOrder(o.id); loadOrders(); } catch (e) { if (!e.net) await loadOrder(o.id); throw e; } finally { if (b.isConnected) busy(b, false); }
}
async function orderSteps() {
  const r = await call('/api/order/steps');
  formModal('改常用工序', (r.sample ? alertBox('info', '现在这些是例子', '不是公司的真实工序，请按实际改。') : '') + field('steps', '工序', { need: 1, area: 1, value: r.steps.join('\n'), attrs: 'rows="10"', help: '一行一道，按先后顺序写。只影响以后新建的订单，已有的不变。' }), '保存', async (v, f, L) => {
    await call('/api/order/steps', { steps: v.steps.split('\n').map(s => s.trim()).filter(Boolean) }); DONE(L, '常用工序改好了');
    const W = top1()?.order; if (W && !W.id) { W.sample = false; W.steps = v.steps.split('\n').map(s => s.trim()).filter(Boolean).map(name => ({ name })); drawOrder(top1()); }
  });
}

/* ---------- 新建、修改：分四步填 ---------- */
const ORDER_STEPS = ['基本信息', '零件明细', '工序', '核对'];
const orderLine = () => ({ name: '', drawing: '', item: '', qty: '', unit: '件', price: '' });
async function orderNew(pre = {}) { if (can('crm')) await orderForm(null, pre || {}); }
async function orderForm(o, pre) {
  const [c, s] = await Promise.all([call('/api/customers'), o ? { steps: [] } : call('/api/order/steps')]), list = c.rows.filter(x => !x.off || x.id === o?.customer);
  if (!list.length) { modal('先建客户', '<p>订单要选一个客户。现在还没有客户，请先到“客户”里新建。</p>', `${pageOf('customers') ? btn('去建客户', 'order-to-customers', { kind: 'primary' }) : ''}${btn('关闭', 'close', { kind: 'link' })}`); return; }
  const W = o ? { id: o.id, rev: o.rev, no: o.no, customer: o.customer, enquiry: o.enquiry, title: o.title, ref: o.ref, date: o.date, due: o.due, note: o.note, lines: o.lines.map(l => ({ ...l, item: l.item || '', price: l.price ?? '' })), steps: o.steps.map(x => ({ id: x.id, name: x.name, status: x.status })) }
    : { customer: pre.customer || '', enquiry: pre.enquiry || null, title: pre.title || '', ref: '', date: D.today, due: '', note: '', lines: [orderLine()], steps: s.steps.map(name => ({ name })), sample: s.sample };
  const L = openLayer(`<div class="pf-v6-c-modal-box pf-m-lg" role="dialog" aria-modal="true" aria-label="${o ? '修改订单' : '新建订单'}"><div class="pf-v6-c-wizard"></div></div>`, { order: Object.assign(W, { key: newKey(), step: 0, customers: list }) });
  L.submit = () => orderGo(L); drawOrder(L);
}
const orderCustomer = W => W.customers.find(c => c.id === Number(W.customer))?.name || '';
const orderCellSelect = (options, value, attrs, title) => `<div>${selectBox(options, value, `${attrs} aria-label="${esc(title)}"`)}</div>`;
const ORDER_BODY = [
  W => `<form class="pf-v6-c-form" novalidate>${grid([
    field('customer', '客户', { need: 1, options: [['', '请选择'], ...W.customers.map(c => [c.id, c.name])], value: W.customer }),
    field('ref', '客户订单号', { value: W.ref, attrs: 'maxlength="60" autocomplete="off"', help: '客户给的订单号，没有就不填。' }),
    [field('title', '订单名称', { need: 1, value: W.title, attrs: 'maxlength="100" autocomplete="off"', help: '写一个大家一看就懂的名字。' }), 'pf-m-12-col'],
    field('date', '下单日期', { need: 1, type: 'date', value: W.date, attrs: `max="${D.today}"` }), field('due', '交期', { need: 1, type: 'date', value: W.due }),
    [field('note', '备注', { value: W.note, attrs: 'maxlength="500" autocomplete="off"', help: '能看订单的人都看得到，不要写价格。' }), 'pf-m-12-col'],
  ])}</form>`,
  W => {
    const items = [['', '不对应'], ...active().map(i => [i.id, [i.name, i.spec, i.code].filter(Boolean).join(' · ')])], at = l => W.lines.indexOf(l);
    for (const l of W.lines) if (l.item && !items.some(x => String(x[0]) === String(l.item))) items.push([l.item, item(l.item)?.name || '已停用的物料']);
    const inp = (l, k, t, more = '') => cellInput(`data-ol="${at(l)}" data-k="${k}" ${more}`, l[k], `第 ${at(l) + 1} 行 ${t}`);
    return stack('对应到库存物料后，开送货单时可以同时减库存。不对应也能建订单。', table('零件明细', [
      { t: '零件名称', mod: 'pf-m-width-20', c: l => inp(l, 'name', '零件名称', 'maxlength="80"') }, { t: '图号', c: l => inp(l, 'drawing', '图号', 'maxlength="60"') },
      { t: '库存物料', mod: 'pf-m-width-20', c: l => orderCellSelect(items, l.item, `data-ol="${at(l)}" data-k="item"`, `第 ${at(l) + 1} 行 库存物料`) },
      { t: '数量', c: l => inp(l, 'qty', '数量', 'inputmode="decimal"') }, { t: '单位', mod: 'pf-m-width-10', c: l => inp(l, 'unit', '单位', `maxlength="10" ${l.item || l.sent ? 'readonly' : ''}`) },
      ...(can('money') ? [{ t: '单价（元）', c: l => inp(l, 'price', '单价', 'inputmode="decimal"') }] : []),
      { say: '操作', td: 'pf-m-nowrap', c: l => iconBtn('close', 'order-line-del', `删掉第 ${at(l) + 1} 行`, { data: { i: at(l) }, attrs: W.lines.length < 2 || l.sent ? 'disabled' : '' }) },
    ], W.lines, { grid: 'lg' }), btn('加一行', 'order-line-add', { kind: 'link' }));
  },
  W => stack(W.sample ? alertBox('info', '现在这些工序是例子', '不是公司的真实工序，请按这张订单实际要做的改。', can('admin') ? link('改常用工序', 'order-steps') : '') : '', table('工序', [
    { t: '工序', mod: 'pf-m-width-60', c: s => { const i = W.steps.indexOf(s); return cellInput(`data-os="${i}" maxlength="20"`, s.name, `第 ${i + 1} 道工序`) + (s.status && s.status !== 'todo' ? small(s.status === 'done' ? '做完了，不能去掉' : '正在做，不能去掉') : ''); } },
    { say: '操作', td: 'pf-m-nowrap', c: s => { const i = W.steps.indexOf(s), n = s.name || `第 ${i + 1} 道`; return actions([iconBtn('up', 'order-step-up', `${n} 往前移`, { data: { i }, attrs: i ? '' : 'disabled' }), iconBtn('down', 'order-step-down', `${n} 往后移`, { data: { i }, attrs: i < W.steps.length - 1 ? '' : 'disabled' }), iconBtn('close', 'order-step-del', `去掉 ${n}`, { data: { i }, attrs: W.steps.length < 2 || (s.status && s.status !== 'todo') ? 'disabled' : '' })]); } },
  ], W.steps), btn('加一道工序', 'order-step-add', { kind: 'link' })),
  W => stack(describe([['客户', esc(orderCustomer(W))], ['订单名称', esc(W.title)], ['客户订单号', esc(W.ref)], ['下单日期', esc(W.date)], ['交期', esc(W.due)], ['备注', esc(W.note)]], 'pf-m-2-col pf-m-3-col-on-lg'),
    table('核对明细', [{ t: '零件', c: l => `${esc(l.name)}${l.drawing ? small('图号 ' + esc(l.drawing)) : ''}` }, { t: '库存物料', c: l => esc(l.item ? item(l.item)?.name || '' : '不对应') }, { t: '数量', td: 'pf-m-nowrap', c: l => amount(num(l.qty), l.unit) }, ...(can('money') ? [{ t: '单价', td: 'pf-m-nowrap', c: l => (l.price === '' ? '没填' : orderYuan(num(l.price))) }] : [])], W.lines, { grid: 'md' }),
    can('money') ? `<p>${orderTotal(W.lines.map(l => ({ qty: num(l.qty), price: l.price === '' ? '' : num(l.price) })))}</p>` : '', describe([['工序', esc(W.steps.map((s, i) => `${i + 1}. ${s.name}`).join('，'))]], '')),
];
function drawOrder(L) {
  const W = L.order, X = 'pf-v6-c-wizard', last = W.step === 3, lock = W.locked ? 'disabled' : '', title = W.id ? `修改订单 ${W.no}` : '新建订单';
  $('.' + X, L.el).innerHTML = `<div class="${X}__header"><div class="${X}__close">${iconBtn('close', 'close', '关闭')}</div><div class="${X}__title"><h1 class="${X}__title-text">${esc(title)}</h1></div></div>
    <button type="button" class="${X}__toggle" data-act="wiz-nav" aria-expanded="false" aria-label="步骤"><span class="${X}__toggle-list"><span class="${X}__toggle-list-item"><span class="${X}__toggle-num">${W.step + 1}</span>${ORDER_STEPS[W.step]}</span></span><span class="${X}__toggle-icon">${icon('caret')}</span></button>
    <div class="${X}__outer-wrap"><div class="${X}__inner-wrap"><nav class="${X}__nav" aria-label="步骤"><ol class="${X}__nav-list" role="list">${ORDER_STEPS.map((s, i) => `<li class="${X}__nav-item"><button type="button" class="${X}__nav-link ${i === W.step ? 'pf-m-current' : ''}" ${i === W.step ? 'aria-current="step"' : ''} data-act="order-go" data-i="${i}" ${i > W.step || (W.locked && i < W.step) ? 'disabled' : ''}><span class="${X}__nav-link-main"><span class="${X}__nav-link-text">${s}</span></span></button></li>`).join('')}</ol></nav>
    <main class="${X}__main" tabindex="-1"><div class="${X}__main-body"><div class="pf-v6-l-stack pf-m-gutter"><div class="pf-v6-l-stack__item" data-err aria-live="polite" hidden></div><div class="pf-v6-l-stack__item">${ORDER_BODY[W.step](W)}</div></div></div></main></div>
    <footer class="${X}__footer">${actions([W.step ? btn('上一步', 'order-back', { attrs: lock }) : '', btn(last ? (W.id ? '保存修改' : '建好订单') : '下一步', 'order-next', { kind: 'primary' })].filter(Boolean), [btn('取消', 'close', { kind: 'link' })])}</footer></div>`;
  (W.step === 0 ? $('form select', L.el) : $('main', L.el)).focus({ preventScroll: true });
}
const orderLineError = l => ({ name: !l.name.trim() && '请填写', qty: !isQty(l.qty) ? '要填大于 0 的数' : l.sent && milli(num(l.qty)) < milli(l.sent) ? `已经送了 ${fmt(l.sent)}` : '', unit: !l.unit.trim() && '请填写', price: String(l.price).trim() !== '' && !/^\d{1,10}(\.\d{1,2})?$/.test(num(l.price)) && '最多两位小数' });
function orderCheck(L) {
  const W = L.order; let ok = true; const mark = (el, m) => { if (el && setError(el, m)) { if (ok) el.focus(); ok = false; } };
  if (W.step === 0) return validate($('form', L.el), v => ({ date: v.date > D.today && '不能晚于今天', due: v.due && v.due < v.date && '不能早于下单日期' }));
  if (W.step === 1) W.lines.forEach((l, i) => { for (const [k, m] of Object.entries(orderLineError(l))) if (m) mark($(`[data-ol="${i}"][data-k="${k}"]`, L.el), m); });
  if (W.step === 2) W.steps.forEach((s, i) => { if (!s.name.trim()) mark($(`[data-os="${i}"]`, L.el), '请填写，或者去掉这一道'); });
  return ok;
}
function orderGo(L) { const W = L.order; if (L.busy || !orderCheck(L)) return; if (W.step < 3) { W.step++; drawOrder(L); } else orderSave(L); }
const orderSave = L => run(L, async () => {
  const W = L.order;
  try {
    const r = await call('/api/order', { key: W.key, ...(W.id ? { id: W.id, rev: W.rev } : { enquiry: W.enquiry }), customer: Number(W.customer), title: W.title, ref: W.ref, date: W.date, due: W.due, note: W.note,
      lines: W.lines.map(l => ({ ...(l.id ? { id: l.id } : {}), name: l.name, drawing: l.drawing, item: Number(l.item) || null, qty: num(l.qty), unit: l.unit, ...(can('money') ? { price: num(l.price) } : {}) })), steps: W.steps.map(s => ({ ...(s.id ? { id: s.id } : {}), name: s.name })) });
    DONE(L, W.id ? '订单改好了' : `订单建好了，单号 ${r.no}`); ORD.at = 0; ORD.oneAt = 0;
    if (W.id) orderAgain(W.id); else if (location.hash === '#orders/' + r.id) draw(); else location.hash = 'orders/' + r.id;
  } catch (e) {
    // 网断了，不知道有没有存上：锁住内容，只能原样再点一次，靠编号防止建两张
    if (e.unsure && !W.locked) { W.locked = true; lockOrder(L); } else if (!e.unsure && e.status !== 401 && W.locked) { W.locked = false; lockOrder(L); }
    if (e.unsure) e.message = `网络断了，不确定有没有存上。请再点一次“${W.id ? '保存修改' : '建好订单'}”，不会重复。`;
    const at = { customer: 0, title: 0, ref: 0, date: 0, due: 0, note: 0, lines: 1, steps: 2 }[e.field]; if (at !== undefined && !e.unsure) { W.step = at; drawOrder(L); }
    throw e;
  }
});
function lockOrder(L) { const W = L.order; $$('[data-act="order-back"]', L.el).forEach(b => { b.disabled = W.locked; }); $$('[data-act="order-go"]', L.el).forEach((b, i) => { b.disabled = i > W.step || (W.locked && i < W.step); }); }
const orderMove = (b, by) => { const L = top1(), s = L.order.steps, i = Number(b.dataset.i); [s[i], s[i + by]] = [s[i + by], s[i]]; L.dirty = true; drawOrder(L); ($(`[data-act="${b.dataset.act}"][data-i="${i + by}"]:enabled`, L.el) || $(`[data-os="${i + by}"]`, L.el)).focus(); };
document.addEventListener('input', e => {
  const W = top1()?.order, t = e.target, d = t.dataset; if (!W || !top1().el.contains(t)) return;
  if (d.os !== undefined) W.steps[d.os].name = t.value;
  else if (d.ol !== undefined) {
    const l = W.lines[d.ol]; l[d.k] = t.value; if (d.k !== 'item') return;
    // 选了物料：单位跟着物料走，名称空着就一起填上
    const i = item(t.value), u = $(`[data-ol="${d.ol}"][data-k="unit"]`), n = $(`[data-ol="${d.ol}"][data-k="name"]`);
    if (i && !l.sent) { l.unit = u.value = i.unit; clearError(u); } if (i && !l.name.trim()) { l.name = n.value = i.name; clearError(n); } u.readOnly = !!i || !!l.sent;
  } else if (t.name) W[t.name] = t.value;
});

// 列表往下滚过的话，回到抽屉顶上。只上下滚，不然滑进来的时候整块会被带歪
function orderSideTop() { const m = $('#main'), box = $('[data-side]'), up = m && box ? m.getBoundingClientRect().top - box.getBoundingClientRect().top : 0; if (up > 0) (m.scrollHeight > m.clientHeight ? m : m.parentElement).scrollTop -= up; }

/* ---------- 点按 ---------- */
Object.assign(ACT, {
  'orders-tab'(b) { LIST.orders.tab = b.dataset.tab; LIST.orders.page = 1; draw(); },
  'orders-more': () => loadOrders(true), 'orders-retry': () => { ORD.err = ''; ORD.rows = null; ORD.at = 0; draw(); },
  // 宽屏在右边打开，手机上直接开整页
  'order-open'(b) {
    const id = Number(b.dataset.id); if (!matchMedia('(min-width: 48rem)').matches) { location.hash = 'orders/' + id; return; }
    ORD.side = id; ORD.sideFrom = id; if (ORD.one?.id !== id) ORD.oneErr = ''; drawOrderSide(); loadOrder(id); const t = $('[data-side-title]'); t.focus({ preventScroll: true }); orderSideTop();
  },
  'order-side-close'() { const id = ORD.side; ORD.side = 0; drawOrderSide(); $(`[data-act="order-open"][data-id="${id}"]`)?.focus(); },
  'order-tab'(b) { ORD.tab = b.dataset.tab; if (ORD.tab === 'papers') ORD.papers = null; if (ORD.tab === 'holds') QT.holds = null; draw(); },
  'order-stage': orderStage, 'order-stage-del': () => top1().stageDel(), 'order-step': orderStep, 'order-turn': b => orderTurn(b.dataset.to), 'order-steps': orderSteps,
  'order-new': () => orderNew(), 'order-edit': () => orderForm(ORD.one), 'order-to-customers'() { close(); location.hash = 'customers'; },
  'order-paper': b => paperNew(b.dataset.type, { order: ORD.one.id, customer: ORD.one.customer }),
  'orders-demo': async b => { busy(b, true); try { await call('/api/orders/demo', {}); await loadOrders(); } finally { if (b.isConnected) busy(b, false); } },
  'orders-demo-clear': () => confirmBox('清掉示例订单？', '只删示例订单和它们的记录。给示例客户开的订单也算示例，会一起删。', '清掉', async () => { await call('/api/orders/demo/clear', {}); ORD.side = 0; ORD.one = null; await loadOrders(); toast('success', '示例订单清掉了'); }, 'danger'),
  'order-go'(b) { const L = top1(), i = Number(b.dataset.i); if (L.busy || i === L.order.step) return; L.order.step = i; drawOrder(L); },
  'order-back'() { const L = top1(); if (L.busy) return; L.order.step--; drawOrder(L); }, 'order-next': () => orderGo(top1()),
  'order-line-add'() { const L = top1(), n = L.order.lines.length; if (n >= 100) return toast('warning', '一张订单最多 100 行'); L.order.lines.push(orderLine()); L.dirty = true; drawOrder(L); $(`[data-ol="${n}"]`, L.el).focus(); },
  'order-line-del'(b) { const L = top1(); L.order.lines.splice(b.dataset.i, 1); L.dirty = true; drawOrder(L); },
  'order-step-add'() { const L = top1(), n = L.order.steps.length; if (n >= 30) return toast('warning', '最多 30 道工序'); L.order.steps.push({ name: '' }); L.dirty = true; drawOrder(L); $(`[data-os="${n}"]`, L.el).focus(); },
  'order-step-del'(b) { const L = top1(); L.order.steps.splice(b.dataset.i, 1); L.dirty = true; drawOrder(L); },
  'order-step-up': b => orderMove(b, -1), 'order-step-down': b => orderMove(b, 1),
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && ORD.side && page === 'orders' && !layers.length && $('[data-side-panel]')?.contains(document.activeElement)) ACT['order-side-close'](); });
// 抽屉滑进来时，浏览器有时会为了露出按钮把整块往左卷，这里马上卷回去
document.addEventListener('scroll', e => { const t = e.target; if (t.scrollLeft && t.matches?.('[data-side], [data-side] > .pf-v6-c-drawer__main')) t.scrollLeft = 0; }, true);
