// SPDX-License-Identifier: GPL-2.0-only
// 总览。版式照 PatternFly 官方 Dashboard 示例：最上面一张大卡片，下面三栏
'use strict';
const HOME = { data: null, at: null, err: '', days: 14, open: true, table: false };
const HOME_ENQ = { new: '新询价', quoting: '报价中', quoted: '已报价' };

const homeIcon = kind => `<span class="pf-v6-c-icon"><span class="pf-v6-c-icon__content pf-m-${kind}">${icon(kind)}</span></span>`;
const homeCard = (title, body, foot = '', acts = '') => `<div class="pf-v6-c-card">${acts ? `<div class="pf-v6-c-card__header"><div class="pf-v6-c-card__actions pf-m-no-offset">${acts}</div><div class="pf-v6-c-card__title"><h2 class="pf-v6-c-title pf-m-xl">${title}</h2></div></div>` : `<div class="pf-v6-c-card__title"><h2 class="pf-v6-c-title pf-m-xl">${title}</h2></div>`}${body}${foot ? `<div class="pf-v6-c-card__footer">${foot}</div>` : ''}</div>`;
const homeBody = html => `<div class="pf-v6-c-card__body">${html}</div>`;
const homeGo = (to, text, set) => `<a href="#${to}"${set !== undefined ? ` data-act="jump" data-set="${set}"` : ''}>${esc(text)}</a>`;
const homeWait = () => `<div class="pf-v6-c-skeleton pf-m-text-lg"><span class="pf-v6-screen-reader">正在读取</span></div>`;
// 官方 Inventory 那种清单：左边名称，右边数字
const homeCount = (name, rows) => `<ul class="pf-v6-c-data-list pf-m-grid-none" role="list" aria-label="${name}">${rows.map(([t, n, kind, to]) => `<li class="pf-v6-c-data-list__item"><div class="pf-v6-c-data-list__item-row"><div class="pf-v6-c-data-list__item-content"><div class="pf-v6-c-data-list__cell">${esc(t)}</div><div class="pf-v6-c-data-list__cell pf-m-no-fill pf-m-align-right"><a href="#${to}" aria-label="${esc(t)} ${n}"><span class="pf-v6-l-flex pf-m-space-items-sm"><span class="pf-v6-l-flex__item">${fmt(n)}</span>${kind && n ? `<span class="pf-v6-l-flex__item">${homeIcon(kind)}</span>` : ''}</span></a></div></div></div></li>`).join('')}</ul>`;

/* ---------- 最上面：要处理的事 ---------- */
function homeTodo(on, h) {
  const n = k => on.filter(i => stOf(i) === k).length, low = n('low'), out = n('out'), o = h?.orders, e = h?.enquiries, parts = [];
  parts.push(['库存', homeGo('items', `${on.length} 种在用`, ''), out ? 'danger' : low ? 'warning' : 'success', out || low ? [out && `${out} 种没有了`, low && `${low} 种低于安全库存`].filter(Boolean).join('，') : '现在都够用', out || low ? homeGo('items', '看要补的物料', out ? 'out' : 'low') : homeGo('items', '看库存', '')]);
  if (can('order')) parts.push(['订单', o ? homeGo('orders', `${o.open} 个进行中`) : '', !o ? '' : o.overdue ? 'danger' : o.soon ? 'warning' : 'success', !o ? '' : o.overdue || o.soon ? [o.overdue && `${o.overdue} 个过了交期`, o.soon && `${o.soon} 个 7 天内要交`].filter(Boolean).join('，') : o.open ? '7 天内没有要交的' : '现在没有进行中的订单', homeGo('orders', '看订单进度')]);
  if (can('crm')) { const all = e ? e.new + e.quoting + e.quoted : 0; parts.push(['询价', e ? homeGo('enquiries', `${all} 个还没结果`) : '', !e ? '' : e.new ? 'warning' : 'success', !e ? '' : e.new ? `${e.new} 个新询价还没报价` : '没有等着报价的', homeGo('enquiries', '看询价')]); }
  const part = ([t, link, kind, say, foot]) => `<div class="pf-v6-l-flex pf-m-flex-1 pf-m-align-self-stretch pf-m-align-items-stretch"><div class="pf-v6-c-card pf-m-plain"><div class="pf-v6-c-card__body"><div class="pf-v6-l-flex pf-m-column pf-m-space-items-sm"><div class="pf-v6-l-flex pf-m-space-items-sm"><span class="pf-v6-c-label pf-m-outline pf-m-blue"><span class="pf-v6-c-label__content"><span class="pf-v6-c-label__text">${t}</span></span></span>${link}</div>${kind ? `<div class="pf-v6-l-flex pf-m-space-items-sm pf-m-align-items-center pf-m-nowrap">${homeIcon(kind)}<p>${say}</p></div>` : homeWait()}</div></div><div class="pf-v6-c-card__footer">${foot}</div></div></div>`;
  return `<div class="pf-v6-c-card ${HOME.open ? 'pf-m-expanded' : ''}"><div class="pf-v6-c-card__header"><div class="pf-v6-c-card__header-toggle"><button class="${B} pf-m-plain" type="button" id="todo-t" data-act="home-todo" aria-expanded="${HOME.open}" aria-label="展开或收起" aria-labelledby="todo-h todo-t"><span class="${B}__icon pf-m-start"><span class="pf-v6-c-card__header-toggle-icon">${icon('toggle')}</span></span></button></div><div class="pf-v6-c-card__title" id="todo-h"><h2 class="pf-v6-c-title pf-m-xl">要处理的事</h2></div></div>${HOME.open ? `<div class="pf-v6-c-card__expandable-content"><div class="pf-v6-l-flex pf-m-column pf-m-row-on-md">${parts.map(part).join(`<hr class="pf-v6-c-divider pf-m-vertical-on-md pf-m-inset-3xl">`)}</div></div>` : ''}</div>`;
}

/* ---------- 每天的出入库单：分组柱形图 ---------- */
const homeDays = () => (HOME.data?.days || []).slice(-HOME.days);
const homeDay = d => `${Number(d.slice(5, 7))} 月 ${Number(d.slice(8))} 日`;
function homeChartCard() {
  const days = homeDays(), sum = k => days.reduce((n, x) => n + x[k], 0), any = days.some(x => x.in || x.out);
  const key = (k, t) => `<li class="pf-v6-c-list__item"><span class="pf-v6-c-list__item-icon"><svg class="pf-v6-svg" viewBox="0 0 12 12" width="1em" height="1em" aria-hidden="true"><rect class="chart-${k}" width="12" height="12" rx="2"/></svg></span><span class="pf-v6-c-list__item-text">${t} ${sum(k)} 张</span></li>`;
  const plot = !HOME.data ? (HOME.err ? homeFail() : homeWait()) : !any ? empty('还没有出入库', `最近 ${HOME.days} 天没有记过单。`, '', { size: 'pf-m-xs' })
    : `<div class="pf-v6-l-flex pf-m-column"><ul class="pf-v6-c-list pf-m-plain pf-m-inline" role="list" aria-label="图例和合计">${key('in', '入库')}${key('out', '出库')}</ul><div class="pf-v6-l-flex__item pf-m-align-self-stretch"><div class="chart" data-chart tabindex="0" role="group" aria-roledescription="图表" aria-label="最近 ${HOME.days} 天每天的入库单和出库单，左右方向键逐天看"></div><div class="pf-v6-screen-reader" data-chart-say aria-live="polite"></div></div></div>`;
  const group = any ? `<div class="pf-v6-c-card pf-m-plain ${HOME.table ? 'pf-m-expanded' : ''}"><div class="pf-v6-c-card__header pf-m-toggle-right"><div class="pf-v6-c-card__header-toggle"><button class="${B} pf-m-plain" type="button" id="days-t" data-act="home-table" aria-expanded="${HOME.table}" aria-label="展开或收起" aria-labelledby="days-h days-t"><span class="${B}__icon pf-m-start"><span class="pf-v6-c-card__header-toggle-icon">${icon('toggle')}</span></span></button></div><div class="pf-v6-c-card__title"><h3 class="pf-v6-c-card__title-text" id="days-h">按天看数字</h3></div></div>${HOME.table ? `<div class="pf-v6-c-card__expandable-content"><div class="pf-v6-c-card__body">${table('每天的出入库单', [{ t: '日期', c: x => x.date }, { t: '入库', c: x => digits(x.in) }, { t: '出库', c: x => digits(x.out) }], days.filter(x => x.in || x.out).reverse(), { grid: 'none' })}${small('没有单的日子不列。')}</div></div>` : ''}</div>` : '';
  return homeCard('每天的出入库单', homeBody(plot) + group, '', menuToggle(`最近 ${HOME.days} 天`, 'home-days', { mod: 'pf-m-text pf-m-plain' }));
}
const homeFail = () => alertBox('warning', '这部分没有读出来', esc(HOME.err), btn('再试一次', 'home-again', { kind: 'link inline' }));
function homeChart(now = -1) {
  const box = $('[data-chart]'); if (!box) return; const days = homeDays(), W = Math.floor(box.clientWidth); if (W < 80) return;
  const H = 200, L = 28, T = 8, BM = 24, top = Math.max(1, ...days.flatMap(x => [x.in, x.out])), step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 5000].find(s => top / s <= 4) || top, max = Math.ceil(top / step) * step;
  const slot = (W - L) / days.length, w = Math.max(2, Math.min(24, (slot * 0.7 - 2) / 2)), y = v => T + (H - T - BM) * (1 - v / max), base = y(0), num1 = n => Math.round(n * 100) / 100;
  const bar = (k, v, x) => { if (!v) return ''; const h = base - y(v), r = Math.min(4, w / 2, h); return `<path class="chart-${k}" d="M${num1(x)} ${base}v${num1(-(h - r))}q0 ${-r} ${r} ${-r}h${num1(w - 2 * r)}q${r} 0 ${r} ${r}v${num1(h - r)}z"/>`; };
  let g = ''; for (let v = 0; v <= max; v += step) g += `<line class="chart-grid" x1="${L}" x2="${W}" y1="${num1(y(v))}" y2="${num1(y(v))}"/><text class="chart-text" x="${L - 8}" y="${num1(y(v))}" text-anchor="end" dominant-baseline="middle">${v}</text>`;
  const every = Math.max(1, Math.ceil(44 / slot)), last = days.length - 1; // 日期排不下就隔几天写一个，从今天往前数
  const bars = days.map((d, i) => { const x = L + slot * i + slot / 2; return `${i === now ? `<rect class="chart-on" x="${num1(L + slot * i)}" y="${T}" width="${num1(slot)}" height="${base - T}"/>` : ''}${bar('in', d.in, x - w - 1)}${bar('out', d.out, x + 1)}${(last - i) % every ? '' : `<text class="chart-text" x="${num1(Math.min(x, W - 14))}" y="${H - 6}" text-anchor="middle">${Number(d.date.slice(5, 7))}/${Number(d.date.slice(8))}</text>`}`; }).join('');
  let svg = $('svg.chart-svg', box); if (!svg) { box.innerHTML = '<svg class="chart-svg" aria-hidden="true"></svg><div class="chart-tip" hidden></div>'; svg = $('svg', box); }
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('width', W); svg.setAttribute('height', H); svg.innerHTML = g + bars;
  const tip = $('.chart-tip', box), d = days[now]; tip.hidden = !d; box.dataset.now = now; if (!d) return;
  tip.innerHTML = `<div class="pf-v6-c-tooltip pf-m-top" role="tooltip"><div class="pf-v6-c-tooltip__content pf-m-text-align-left"><div>${homeDay(d.date)}</div><div><b>${d.in}</b> 张入库</div><div><b>${d.out}</b> 张出库</div></div></div>`;
  const x = L + slot * now + slot / 2, tw = tip.offsetWidth, th = tip.offsetHeight; tip.style.left = Math.max(0, Math.min(x - tw / 2, W - tw)) + 'px'; tip.style.top = Math.min(y(Math.max(d.in, d.out)), base) - th - 8 + 'px';
  if (document.activeElement === box) $('[data-chart-say]').textContent = `${homeDay(d.date)}，入库 ${d.in} 张，出库 ${d.out} 张`;
}
const homeAt = e => { const box = e.target.closest?.('[data-chart]'); if (!box) return -1; const n = homeDays().length, r = box.getBoundingClientRect(), i = Math.floor((e.clientX - r.left - 28) / ((r.width - 28) / n)); return i < 0 || i >= n ? -1 : i; };
document.addEventListener('pointermove', e => { const box = $('[data-chart]'); if (!box || !box.contains(e.target)) return; const i = homeAt(e); if (i !== Number(box.dataset.now)) homeChart(i); });
document.addEventListener('pointerdown', e => { const box = $('[data-chart]'); if (box?.dataset.now >= 0 || box?.contains(e.target)) homeChart(box.contains(e.target) ? homeAt(e) : -1); });
document.addEventListener('pointerout', e => { const box = $('[data-chart]'); if (e.pointerType === 'mouse' && box?.contains(e.target) && !box.contains(e.relatedTarget)) homeChart(-1); });
document.addEventListener('keydown', e => {
  if (!e.target.matches?.('[data-chart]')) return; const n = homeDays().length, i = Number(e.target.dataset.now ?? -1);
  if (e.key === 'Escape' && i >= 0) { e.preventDefault(); return homeChart(-1); }
  const to = { ArrowLeft: i < 0 ? n - 1 : i - 1, ArrowRight: i < 0 ? n - 1 : i + 1, Home: 0, End: n - 1 }[e.key]; if (to !== undefined) { e.preventDefault(); homeChart(Math.max(0, Math.min(n - 1, to))); }
}, true);
document.addEventListener('focusout', e => { if (e.target.matches?.('[data-chart]') && e.target.isConnected) homeChart(-1); });
const homeSize = new ResizeObserver(() => homeChart());

/* ---------- 三栏里的其他卡片 ---------- */
function homeNext(o) { // 最先要交的几个订单
  const late = x => (x.due < D.today ? status('过了交期', 'danger') : x.due === D.today ? status('今天要交', 'warning') : '');
  return homeCard('最先要交的订单', o.next.length ? table('最先要交的订单', [
    { t: '订单', c: x => `<a href="#orders/${x.id}">${esc(x.title)}</a>${small(esc(`${x.customer_name} · ${x.no}`))}` }, { t: '交期', td: 'pf-m-nowrap', c: x => `${esc(x.due)}${late(x) ? `<br>${late(x)}` : ''}` }, { t: '工序', td: 'pf-m-nowrap', c: x => (x.steps ? `做完 ${x.done} / ${x.steps}` : '没有排') },
  ], o.next) : homeBody('现在没有进行中的订单。'), o.next.length ? homeGo('orders', '看全部订单') : '');
}
function homeLow(on) {
  const l = on.filter(i => i.min > 0 && i.qty < i.min).sort((a, b) => a.qty / a.min - b.qty / b.min);
  return homeCard('要补的物料', l.length ? table('要补的物料', [{ t: '物料', c: i => nameBrief(i.id, i) }, { t: '现有和安全库存', c: i => `${stLabel(i)}${small(`${fmt(i.qty)} / ${fmt(i.min)} ${esc(i.unit)}`)}` }], l.slice(0, 5)) : homeBody(on.some(i => i.min > 0) ? '都够用。' : '给物料填上“安全库存”，低了就会列在这里。'), l.length > 5 ? homeGo('items', `还有 ${l.length - 5} 种，去库存里看`, 'low') : '');
}
const HOME_MOVE = { in: 'success', out: 'info', count: 'info', void: 'warning' };
function homeEvents() { // 一张单有几种物料时只列一次
  const docs = [...new Map(D.recent.map(m => [m.no, m])).values()].slice(0, 5);
  return homeCard('最近出入库', homeBody(docs.length ? `<dl class="pf-v6-c-description-list pf-m-compact" aria-label="最近出入库">${docs.map(m => { const all = D.recent.filter(x => x.no === m.no); return `<div class="pf-v6-c-description-list__group"><dt class="pf-v6-c-description-list__term"><div class="pf-v6-l-flex pf-m-nowrap"><div class="pf-v6-l-flex__item pf-m-spacer-sm">${homeIcon(HOME_MOVE[m.type])}</div><div class="pf-v6-l-flex__item">${btn(m.kind, 'doc', { kind: 'link inline', data: { no: m.no }, attrs: `aria-label="${esc(m.kind)}，单号 ${esc(m.no)}"` })}</div></div></dt><dd class="pf-v6-c-description-list__description"><div class="pf-v6-c-description-list__text">${esc(m.name)} ${signed(m.qty)}&nbsp;${esc(m.unit)}${all.length > 1 ? '，还有别的物料' : ''}</div></dd><dd class="pf-v6-c-description-list__description"><div class="pf-v6-c-description-list__text"><time class="pf-v6-u-text-color-subtle pf-v6-u-font-size-sm">${stamp(m.ts)}，${esc(m.user)}</time></div></dd></div>`; }).join('')}</dl>` : '还没有记录。'), docs.length ? homeGo('moves', '看全部记录') : '');
}
const homeState = () => `<div class="pf-v6-c-card"><div class="pf-v6-c-card__title"><h2 class="pf-v6-c-title pf-m-xl">库存状态</h2></div><div class="pf-v6-c-card__body"><div class="pf-v6-l-gallery pf-m-gutter home-states">${Object.entries(ITEM_ST).map(([k, [t, kind]]) => { const n = D.items.filter(i => stOf(i) === k).length; return `<div class="pf-v6-l-flex pf-m-space-items-sm pf-m-nowrap"><div class="pf-v6-l-flex__item">${n && kind ? homeIcon(kind) : `<span class="pf-v6-c-icon"><span class="pf-v6-c-icon__content">${icon(k === 'off' ? 'dash' : 'success')}</span></span>`}</div><div class="pf-v6-l-flex pf-m-column pf-m-space-items-none"><div class="pf-v6-l-flex__item">${homeGo('items', t, k)}</div><div class="pf-v6-l-flex__item"><span class="pf-v6-u-text-color-subtle">${n} 种</span></div></div></div>`; }).join('')}</div></div></div>`;
function homeToday(on, h) {
  const m = h?.money;
  return homeCard('今天', homeBody(describe([
    ['入库', homeGo('moves', `${D.inToday} 张单`, 'in')], ['出库', homeGo('moves', `${D.outToday} 张单`, 'out')], ['在用物料', `${on.length} 种`],
    ['进行中订单的金额', m && m.blank < m.lines ? `${m.sum.toLocaleString('zh-CN', { style: 'currency', currency: 'CNY' })}${m.blank ? small(`有 ${m.blank} 行没填单价，没算进去`) : ''}` : ''],
  ], '')));
}

VIEW.home = () => {
  if (HOME.at !== D.at) queueMicrotask(homeLoad); // 库存数据更新了，这里也跟着读一次
  const on = active(), h = HOME.data, none = !D.items.length; queueMicrotask(homeDrawn);
  if (none && !(h?.orders?.open || h?.enquiries && Object.values(h.enquiries).some(Boolean))) return head(updated(), '') + firstUse();
  const cols = (cls, parts) => `<div class="pf-v6-l-grid__item ${cls}"><div class="pf-v6-l-flex pf-m-column pf-m-align-items-stretch">${parts.filter(Boolean).join('')}</div></div>`;
  return head(updated(), actions(inOut())) + demoNote() + section(`<div class="pf-v6-l-grid pf-m-gutter"><div class="pf-v6-l-grid__item">${homeTodo(on, h)}</div>${
    cols('pf-m-4-col-on-lg pf-m-6-col-on-2xl home-mid', [homeState(), homeChartCard(), h?.orders && homeNext(h.orders)])}${
    cols('pf-m-4-col-on-lg pf-m-3-col-on-2xl home-first', [homeToday(on, h),
      h?.orders && homeCard('订单', homeCount('订单', [['进行中', h.orders.open, '', 'orders'], ['过了交期', h.orders.overdue, 'danger', 'orders'], ['7 天内要交', h.orders.soon, 'warning', 'orders']])),
      h?.enquiries && homeCard('询价', homeCount('询价', Object.entries(HOME_ENQ).map(([k, t]) => [t, h.enquiries[k], k === 'new' ? 'warning' : '', 'enquiries'])))])}${
    cols('pf-m-4-col-on-lg pf-m-3-col-on-2xl home-last', [homeLow(on), homeEvents()])}</div>`);
};
function homeDrawn() { homeSize.disconnect(); const box = $('[data-chart]'); if (box) { homeChart(); homeSize.observe(box); } }
async function homeLoad() {
  if (!D || HOME.at === D.at) return; const at = HOME.at = D.at;
  try { const r = await call('/api/home'); if (!D || HOME.at !== at) return; HOME.data = r; HOME.err = ''; } catch (e) { if (!D || HOME.at !== at) return; HOME.err = e.message; }
  if (page === 'home') draw();
}
MENUS['home-days'] = () => [[14, 30].map(n => ({ t: `最近 ${n} 天`, on: HOME.days === n, act: 'home-days', data: { n } })), true];
Object.assign(ACT, {
  'home-days'(b) { HOME.days = Number(b.dataset.n); draw(); }, 'home-todo'() { HOME.open = !HOME.open; draw(); }, 'home-table'() { HOME.table = !HOME.table; draw(); },
  'home-again'() { HOME.at = null; homeLoad(); },
});
ON_LOGOUT.push(() => { HOME.data = HOME.at = null; HOME.err = ''; });
