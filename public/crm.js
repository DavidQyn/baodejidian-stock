// SPDX-License-Identifier: AGPL-3.0-only
// 客户、询价、图纸的页面。接口见 docs/crm.md
'use strict';
Object.assign(ICON, {
  upload: ['0 0 32 32', 'M11.293 6.707a.999.999 0 0 1 0-1.414l3.646-3.646a1.501 1.501 0 0 1 2.121 0l3.646 3.646a.999.999 0 1 1-1.414 1.414l-2.293-2.293V12a1 1 0 0 1-2 0V4.414l-2.293 2.293a.999.999 0 0 1-1.414 0ZM31 17.5v11c0 .827-.673 1.5-1.5 1.5h-27c-.827 0-1.5-.673-1.5-1.5v-11c0-.827.673-1.5 1.5-1.5h27c.827 0 1.5.673 1.5 1.5ZM14.125 23c0-.621-.504-1.125-1.125-1.125H8a1.125 1.125 0 0 0 0 2.25h5c.621 0 1.125-.504 1.125-1.125Zm10.755.016a1.874 1.874 0 1 0-3.749-.001 1.874 1.874 0 0 0 3.749.001Z'],
  file: ['0 0 32 32', 'M4.275 8.875a.738.738 0 0 1 .195-.405l7-7a.738.738 0 0 1 .405-.195v7.6h-7.6ZM26.5 1.25H14.125V9.5c0 .896-.729 1.625-1.625 1.625H4.25V29.5c0 .689.561 1.25 1.25 1.25h21c.689 0 1.25-.561 1.25-1.25v-27c0-.689-.561-1.25-1.25-1.25Z'],
  current: ['0 0 32 32', 'M16 1C7.729 1 1 7.729 1 16s6.729 15 15 15 15-6.729 15-15S24.271 1 16 1Zm0 28C8.832 29 3 23.168 3 16S8.832 3 16 3s13 5.832 13 13-5.832 13-13 13Zm10-13c0 5.523-4.477 10-10 10S6 21.523 6 16 10.477 6 16 6s10 4.477 10 10Z'],
});

/* ---------- 状态 ---------- */
const CRM_ST = { new: ['新询价', 'blue'], quoting: ['报价中', 'purple'], quoted: ['已报价', 'orange'], won: ['已成交', 'green'], lost: ['未成交', ''] };
const crmOpen = s => s === 'new' || s === 'quoting' || s === 'quoted';
const crmBlank = () => ({ customers: null, contacts: new Map(), enquiries: null, more: false, one: null, orders: null, peek: null, err: '', errAt: '' });
let K = crmBlank(); // one：正在看的那个客户或那条询价；peek：客户名单右边打开的预览
Object.assign(LIST, {
  customers: { q: '', st: '', sort: 'name', dir: 1, page: 1, per: 20, unit: '个', reset: { st: '' } },
  enquiries: { q: '', tab: '', cust: '', who: '', next: '', sort: 'id', dir: -1, page: 1, per: 20, unit: '条', reset: { cust: '', who: '', next: '' } },
});
PAGES.splice(PAGES.findIndex(p => p[0] === '设置'), 0, ['客户', [['customers', '客户', 'crm'], ['enquiries', '询价', 'crm']]]);
ON_LOGOUT.push(() => { K = crmBlank(); Object.assign(LIST.customers, { q: '', st: '', page: 1 }); Object.assign(LIST.enquiries, { q: '', tab: '', cust: '', who: '', next: '', page: 1 }); });

const crmOn = () => D && (page === 'customers' || page === 'enquiries') && can('crm');
let crmSeq = 0;
// 先显示手上有的，再从后台读新的
async function crmLoad() {
  if (!crmOn()) return; const n = ++crmSeq, at = page + '/' + subId, same = () => n === crmSeq && crmOn() && at === page + '/' + subId;
  try {
    if (subId) {
      const id = encodeURIComponent(subId), [one, orders] = await Promise.all([call(`/api/${page === 'customers' ? 'customer' : 'enquiry'}?id=${id}`), page === 'customers' ? call('/api/orders?customer=' + id).then(r => r.rows, () => null) : null]);
      if (!same()) return; K.one = { at, ...one }; K.orders = orders; K.errAt = '';
    } else if (page === 'customers') {
      const r = await call('/api/customers'); if (!same()) return; K.customers = r.rows; K.errAt = ''; crmLoadContacts();
    } else {
      const r = await call('/api/enquiries'); if (!same()) return; K.enquiries = r.rows; K.more = r.more; K.errAt = '';
    }
  } catch (e) { if (!D || !same()) return; if (e.status !== 404 && (subId ? K.one?.at === at : K[page])) return toast('danger', e.message); K.err = e.message; K.errAt = at; if (e.status === 404) K.one = null; }
  if (typing() && $('#list') && K[page]) redraw(page); else draw();
}
// 联系人和电话要解密，一次只读 100 个客户的，读到了再补进名单
async function crmLoadContacts() {
  try { for (let after = 0, more = true; more && D;) { const r = await call('/api/contacts?after=' + after); for (const c of r.rows) K.contacts.set(c.id, c); more = r.more; after = r.rows.at(-1)?.id || 0; } } catch { return; }
  if (page === 'customers' && !subId && K.customers) redraw('customers');
}
ON_LOAD.push(crmLoad); addEventListener('hashchange', () => { K.peek = null; if (K.peekAt !== page) K.peekAt = page; crmLoad(); });

/* ---------- 小零件 ---------- */
const crmLabel = s => label(...CRM_ST[s]);
const crmYuan = n => (n == null ? '' : `<span class="pf-v6-m-tabular-nums">¥${Number(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>`);
const crmLines = s => esc(s).replace(/\n/g, '<br>');
// 一格里写了几个电话也能分别点
const crmTel = s => esc(s).replace(/\+?\d[\d -]{4,}\d/g, m => `<a href="tel:${m.replace(/[^\d+]/g, '')}">${m}</a>`);
const crmMail = s => (/^[^\s@<>"']+@[^\s@<>"']+$/.test(s) ? `<a href="mailto:${encodeURIComponent(s).replace('%40', '@')}">${esc(s)}</a>` : esc(s));
const crmSize = n => (n >= 1048576 ? `${fmt(Math.round(n / 104857.6) / 10)} MB` : `${Math.ceil(n / 1024)} KB`);
const crmNext = e => (!e.next ? '' : `${esc(e.next)}${crmOpen(e.status || 'new') && e.next < D.today ? ' ' + status('过期', 'danger') : e.next === D.today ? ' ' + status('今天', 'warning') : ''}`);
const crmLink = (kind, id, text) => `<a href="#${kind}/${id}">${esc(text)}</a>`;
const crmNote = () => (page === 'customers' ? K.customers : K.enquiries)?.some(x => x.demo) ? section(alertBox('info', '现在有示例数据', '名称带“示例”的都不是真的，只用来试操作。正式用之前请清掉。', can('admin') ? link('清掉示例数据', 'crm-demo-clear') : '')) : '';
// 详情页的头：面包屑、名称、状态、按钮
function crmHead(title, tags, sub, acts) {
  const list = pageOf(page)[1];
  return `<section class="pf-v6-c-page__main-breadcrumb"><div class="pf-v6-c-page__main-body"><nav class="pf-v6-c-breadcrumb" aria-label="当前位置"><ol class="pf-v6-c-breadcrumb__list" role="list"><li class="pf-v6-c-breadcrumb__item"><a href="#${page}" class="pf-v6-c-breadcrumb__link">${list}</a></li><li class="pf-v6-c-breadcrumb__item"><span class="pf-v6-c-breadcrumb__item-divider">${icon('next')}</span><span class="pf-v6-c-breadcrumb__link pf-m-current" aria-current="page">${esc(title)}</span></li></ol></nav></div></section>
    <section class="pf-v6-c-page__main-section" aria-labelledby="page-title"><div class="pf-v6-c-page__main-body"><div class="pf-v6-l-flex pf-m-row-gap-md pf-m-justify-content-space-between pf-m-align-items-center"><div class="pf-v6-l-flex__item"><div class="pf-v6-l-flex pf-m-align-items-center pf-m-space-items-sm"><div class="pf-v6-l-flex__item"><h1 class="pf-v6-c-content--h1 pf-m-page-title" id="page-title">${esc(title)}</h1></div>${tags ? `<div class="pf-v6-l-flex__item">${tags}</div>` : ''}</div>${sub ? `<p class="pf-v6-c-content--p">${sub}</p>` : ''}</div>${acts ? `<div class="pf-v6-l-flex__item">${acts}</div>` : ''}</div></div></section>`;
}
const crmWait = () => {
  const list = pageOf(page)[1]; if (K.errAt === page + '/' + subId) return head('', '') + section(empty('打不开', esc(K.err), `${btn(`回到${list}`, 'go', { kind: 'primary', data: { to: page } })}${btn('再试一次', 'crm-reload', { kind: 'link' })}`, { kind: 'warning', icon: 'warning' }));
  return subId ? head('', '') + section(empty('正在读取', '', '', { icon: 'spin' })) : '';
};
const crmDemoBtn = () => (can('admin') ? btn('先放示例数据试试', 'crm-demo', { kind: 'link' }) : '');

/* ---------- 客户名单 ---------- */
const crmNorm = s => String(s ?? '').normalize('NFKC').toLowerCase();
const crmHit = (q, ...v) => { const all = crmNorm(v.join(' ')), flat = all.replace(/[\s-]/g, ''); return crmNorm(q).trim().split(/\s+/).every(w => all.includes(w) || (/^[\d+-]+$/.test(w) && flat.includes(w.replace(/-/g, '')))); };
FILTERS.customers = () => [{ key: 'st', t: '状态', options: [['', '在用的'], ['open', '有询价没结束的'], ['off', '已停用']] }, { key: 'order', t: '排序', options: [['name', '按名称'], ['next', '按下次跟进'], ['-open', '没结束的询价从多到少'], ['-id', '最新的在前']] }];
ROWS.customers = () => { const s = LIST.customers; return sorted((K.customers || []).filter(c => (s.st === 'off' ? c.off : !c.off) && (s.st !== 'open' || c.open) && crmHit(s.q, c.name, K.contacts.get(c.id)?.contact, K.contacts.get(c.id)?.phone)), s); };
TABLE.customers = () => {
  const r = ROWS.customers(), s = LIST.customers;
  return table('客户', [
    { t: '名称', sort: 'name', mod: 'pf-m-width-30', c: c => `${link(c.name, 'crm-peek', { id: c.id })}${c.off ? ' ' + label('已停用') : ''}` },
    { t: '联系人', td: 'pf-m-nowrap', c: c => esc(K.contacts.get(c.id)?.contact) }, { t: '电话', td: 'pf-m-nowrap', c: c => crmTel(K.contacts.get(c.id)?.phone) },
    { t: '没结束的询价', sort: 'open', c: c => (c.open ? `${c.open} 条` : '') }, { t: '下次跟进', sort: 'next', td: 'pf-m-nowrap', c: crmNext },
    { say: '操作', td: 'pf-v6-c-table__action', c: c => kebab(`crmcust:${c.id}`, `${c.name} 的操作`) },
  ], K.customers && slice(r, s), { list: 'customers', state: s, none: noMatch('customers') }) + (K.customers ? pager('customers', s, r.length, true) : '');
};
// 名单右边的预览
function crmPeek() {
  const p = K.peek; if (!p) return '';
  const c = p.data?.customer, open = p.data?.enquiries.filter(e => crmOpen(e.status)) || [];
  return `<div class="pf-v6-c-drawer__head"><div class="pf-v6-c-drawer__actions"><div class="pf-v6-c-drawer__close">${iconBtn('close', 'crm-peek-close', '关掉预览')}</div></div><h2 class="pf-v6-c-title pf-m-lg" id="crm-peek" tabindex="-1">${esc(p.name)}</h2></div><div class="pf-v6-c-drawer__body">${p.err ? alertBox('danger', p.err) : !c ? spinner('lg')
    : stack(actions([`<a class="${B} pf-m-primary" href="#customers/${c.id}"><span class="${B}__text">打开客户页</span></a>`, c.off ? '' : btn('新增询价', 'crm-enq-new', { data: { customer: c.id } })].filter(Boolean)),
      describe([['联系人', esc(c.contact)], ['电话', crmTel(c.phone)], ['邮箱', crmMail(c.email)], ['地址', esc(c.address)], ['备注', crmLines(c.note)]], ''),
      `<h3 class="pf-v6-c-title pf-m-md">没结束的询价</h3>`, open.length ? `<ul class="pf-v6-c-list pf-m-plain" role="list">${open.slice(0, 5).map(e => `<li>${crmLink('enquiries', e.id, e.title)} ${crmLabel(e.status)}</li>`).join('')}</ul>` : '<p>没有。</p>')}</div>`;
}
const crmDrawPeek = () => { const d = $('#crm-drawer'); if (!d) return; d.classList.toggle('pf-m-expanded', !!K.peek); const x = $('.pf-v6-c-drawer__panel', d); x.hidden = !K.peek; x.innerHTML = crmPeek(); };

const crmCustomers = () => {
  if (K.customers && !K.customers.length) return head('', '') + section(empty('还没有客户', '先加一个客户，再记他的询价和图纸。', `${btn('新增客户', 'crm-cust-new', { kind: 'primary' })}${crmDemoBtn()}`));
  if (!K.customers && K.errAt) return crmWait();
  const on = (K.customers || []).filter(c => !c.off);
  return head(K.customers ? `${on.length} 个客户，${on.filter(c => c.open).length} 个有询价没结束。` : '正在读取', actions([btn('新增客户', 'crm-cust-new', { kind: 'primary' })])) + crmNote()
    + section(`<div class="pf-v6-c-drawer pf-m-inline ${K.peek ? 'pf-m-expanded' : ''}" id="crm-drawer"><div class="pf-v6-c-drawer__section">${listBar('customers', '搜名称、联系人、电话')}</div><div class="pf-v6-c-drawer__main"><div class="pf-v6-c-drawer__content"><div class="pf-v6-c-drawer__body"><div id="list">${TABLE.customers()}</div></div></div><div class="pf-v6-c-drawer__panel" aria-labelledby="crm-peek" ${K.peek ? '' : 'hidden'}>${crmPeek()}</div></div></div>`);
};
VIEW.customers = () => (subId ? crmCustomer() : crmCustomers());

/* ---------- 客户页 ---------- */
const crmTab = () => $('[data-crm-tabs] [aria-selected="true"]')?.id.split('-').pop();
const CRM_ORDER = { open: ['进行中', 'blue'], done: ['已完成', 'green'], cancel: ['已取消', ''] };
const crmCanOrder = () => typeof orderNew === 'function' && can('order.w');
function crmCustomer() {
  const k = K.one; if (k?.at !== page + '/' + subId) return crmWait();
  const c = k.customer, tabs = [
    ['info', '资料', describe([['联系人', esc(c.contact)], ['电话', crmTel(c.phone)], ['邮箱', crmMail(c.email)], ['地址', esc(c.address)], ['备注', crmLines(c.note)], ['录入', `${esc(c.user)}，${stamp(c.ts)}`]])],
    ['enq', `询价 ${k.enquiries.length}`, stack(c.off ? '' : btn('新增询价', 'crm-enq-new', { data: { customer: c.id } }), k.enquiries.length ? table('询价', crmEnqCols(true), k.enquiries, { grid: 'lg' }) : empty('还没有询价', '', '', { size: 'pf-m-sm' }))],
    ['draw', `图纸 ${k.drawings.length}`, crmDrawings(k)],
    ['follow', '跟进', crmFollows(k)],
  ];
  if (K.orders) tabs.push(['order', `订单 ${K.orders.length}`, stack(crmCanOrder() && !c.off ? btn('新增订单', 'crm-order', { data: { customer: c.id } }) : '', K.orders.length ? table('订单', [{ t: '单号', td: 'pf-m-nowrap', c: o => `<a href="#orders/${o.id}">${esc(o.no)}</a>` }, { t: '内容', c: o => esc(o.title) }, { t: '交期', td: 'pf-m-nowrap', c: o => `${esc(o.due)}${o.status === 'open' && o.due < D.today ? ' ' + status('过期', 'danger') : ''}` }, { t: '状态', c: o => label(...(CRM_ORDER[o.status] || [o.status])) }], K.orders) : empty('还没有订单', '', '', { size: 'pf-m-sm' }))]);
  const now = crmTab();
  return crmHead(c.name, c.off ? label('已停用') : '', c.demo ? '这是示例数据，不是真的客户。' : '', actions([btn('修改', 'crm-cust-edit', { kind: 'primary' }), menuToggle('更多操作', `crmcust:${c.id}:page`)]))
    + section(`<div data-crm-tabs>${tabset(c.name, tabs, tabs.some(t => t[0] === now) ? now : 'info')}</div>`);
}

/* ---------- 询价 ---------- */
const crmEnqCols = brief => [
  { t: '单号', td: 'pf-m-nowrap', c: e => `${crmLink('enquiries', e.id, e.no)}${small(stamp(e.ts).slice(0, 10))}` },
  { t: '询价内容', mod: brief ? '' : 'pf-m-width-30', c: e => esc(e.title) + (brief ? '' : small(crmLink('customers', e.customer, e.customer_name))) },
  { t: '状态', c: e => crmLabel(e.status) }, { t: '负责人', td: 'pf-m-nowrap', c: e => (e.owner ? esc(e.owner) : crmOpen(e.status) ? label('没人接手', 'orange') : '') }, { t: '下次跟进', td: 'pf-m-nowrap', c: crmNext },
  { t: '报价期限', td: 'pf-m-nowrap', c: e => `${esc(e.due)}${(e.status === 'new' || e.status === 'quoting') && e.due && e.due < D.today ? ' ' + status('过期', 'danger') : ''}` },
  ...(can('money') ? [{ t: '报价金额', td: 'pf-m-nowrap', c: e => crmYuan(e.amount) }] : []),
];
FILTERS.enquiries = () => [{ key: 'cust', t: '客户', options: [['', '全部客户'], ...new Map((K.enquiries || []).map(e => [String(e.customer), e.customer_name]))].sort((a, b) => (a[0] ? b[0] ? collator.compare(a[1], b[1]) : 1 : -1)) },
  { key: 'who', t: '负责人', options: [['', '全部'], ['me', '我负责的'], ['none', '没人接手的']] }, { key: 'next', t: '跟进', options: [['', '全部'], ['due', '今天和过期的'], ['none', '没定下次跟进']] }, { key: 'order', t: '排序', options: [['-id', '最新的在前'], ['next', '按下次跟进'], ['due', '按报价期限']] }];
const crmEnqRows = () => { const s = LIST.enquiries; return (K.enquiries || []).filter(e => (!s.cust || String(e.customer) === s.cust) && (!s.who || (s.who === 'me' ? e.owner === D.me.name : !e.owner && crmOpen(e.status))) && (!s.next || (crmOpen(e.status) && (s.next === 'none' ? !e.next : e.next && e.next <= D.today))) && crmHit(s.q, e.no, e.title, e.customer_name)); };
ROWS.enquiries = () => { const s = LIST.enquiries; return sorted(crmEnqRows().filter(e => !s.tab || e.status === s.tab), s); };
const crmEnqTabs = () => {
  const rows = crmEnqRows(), now = LIST.enquiries.tab, tabs = [['', '全部'], ...Object.entries(CRM_ST).map(([k, v]) => [k, v[0]])];
  return `<div class="pf-v6-c-tabs" role="region" aria-label="按状态看"><ul class="pf-v6-c-tabs__list" role="tablist" aria-label="按状态看">${tabs.map(([k, t]) => `<li class="pf-v6-c-tabs__item ${k === now ? 'pf-m-current' : ''}" role="presentation"><button type="button" class="pf-v6-c-tabs__link" role="tab" aria-selected="${k === now}" aria-controls="crm-enq" ${k === now ? '' : 'tabindex="-1"'} data-act="crm-tab" data-k="${k}"><span class="pf-v6-c-tabs__item-text">${t}</span><span class="pf-v6-c-badge ${k === now ? 'pf-m-unread' : 'pf-m-read'}">${(k ? rows.filter(e => e.status === k) : rows).length}</span></button></li>`).join('')}</ul></div>`;
};
TABLE.enquiries = () => {
  const r = ROWS.enquiries(), s = LIST.enquiries, tabs = $('#crm-tabs'); if (tabs) crmKeepTabs(tabs);
  return table('询价', crmEnqCols(), K.enquiries && slice(r, s), { grid: 'lg', none: s.q || s.cust || s.who || s.next ? noMatch('enquiries') : empty('这里还没有询价', s.tab ? '换个状态看看。' : '', '', { size: 'pf-m-sm' }) }) + (K.enquiries ? pager('enquiries', s, r.length, true) : '') + (K.more ? small('询价很多，这里只列没结束的和最近的 1000 条。') : '');
};
const crmKeepTabs = el => { const x = $('ul', el)?.scrollLeft; el.innerHTML = crmEnqTabs(); if (x) $('ul', el).scrollLeft = x; };
const crmEnquiries = () => {
  if (K.enquiries && !K.enquiries.length) return head('', '') + webInbox() + section(empty('还没有询价', '客户来问价时记在这里，到了跟进的日子会提醒。', `${btn('新增询价', 'crm-enq-new', { kind: 'primary' })}${K.customers && !K.customers.length ? crmDemoBtn() : ''}`));
  if (!K.enquiries && K.errAt) return crmWait();
  const open = (K.enquiries || []).filter(e => crmOpen(e.status)), due = open.filter(e => e.next && e.next <= D.today).length;
  return head(K.enquiries ? `${open.length} 条没结束${due ? `，${due} 条该跟进了` : ''}。` : '正在读取', actions([btn('新增询价', 'crm-enq-new', { kind: 'primary' }), can('admin') ? btn('提醒时间', 'crm-late') : ''].filter(Boolean))) + webInbox() + crmNote()
    + section(stack(`<div id="crm-tabs">${crmEnqTabs()}</div>`, `<div id="crm-enq" role="tabpanel" aria-label="询价">${listBar('enquiries', '搜单号、内容、客户')}<div id="list">${TABLE.enquiries()}</div></div>`));
};
VIEW.enquiries = () => (subId ? crmEnquiry() : crmEnquiries());

const crmSteps = s => {
  const flow = ['new', 'quoting', 'quoted', s === 'lost' ? 'lost' : 'won'], at = flow.indexOf(s), X = 'pf-v6-c-progress-stepper';
  return `<ol class="${X} pf-m-vertical pf-m-horizontal-on-md" role="list" aria-label="询价进度">${flow.map((k, i) => {
    const kind = i < at || s === 'won' ? 'success' : i > at ? 'pending' : s === 'lost' ? 'danger' : 'info pf-m-current', ic = kind === 'success' ? 'success' : kind === 'danger' ? 'danger' : kind === 'pending' ? '' : 'current';
    return `<li class="${X}__step pf-m-${kind}" role="listitem" aria-label="${CRM_ST[k][0]}，${i < at || s === 'won' ? '做完了' : i > at ? '还没到' : '现在在这一步'}" ${i === at ? 'aria-current="step"' : ''}><div class="${X}__step-connector"><span class="${X}__step-icon">${ic ? icon(ic) : ''}</span></div><div class="${X}__step-main"><div class="${X}__step-title">${CRM_ST[k][0]}</div></div></li>`;
  }).join('')}</ol>`;
};
const crmSpan = ms => { const m = Math.max(0, Math.floor(ms / 60000)); return m < 60 ? `${m} 分钟` : m < 2880 ? `${Math.floor(m / 60)} 小时` : `${Math.floor(m / 1440)} 天`; };
function crmEnquiry() {
  const e = K.one; if (e?.at !== page + '/' + subId) return crmWait();
  const st = (t, s, kind) => btn(t, 'crm-status', { kind, data: { s } }), order = crmCanOrder() && !e.customer_off ? btn('转成订单', 'crm-to-order', { kind: e.status === 'won' && !e.orders.length ? 'primary' : 'secondary' }) : '';
  const make = can('money') && !e.customer_off ? btn('做报价', 'crm-quote', { kind: 'primary' }) : '', acts = { new: [make || st('开始报价', 'quoting', 'primary'), st('记报价', 'quoted')], quoting: [make, st('记报价', 'quoted', make ? 'secondary' : 'primary')], quoted: [st('成交了', 'won', 'primary'), order], won: [order], lost: [st('重新报价', 'quoting')] }[e.status];
  return crmHead(e.no, crmLabel(e.status), esc(e.title), actions([!e.owner && crmOpen(e.status) ? btn('接手', 'crm-own', { data: { to: D.me.name } }) : '', ...acts, menuToggle('更多操作', 'crmenq')].filter(Boolean)))
    + (e.orders.length && e.status !== 'won' ? section(alertBox('info', '这条询价已经有订单了', `单号 ${e.orders.map(o => esc(o.no)).join('、')}。要是谈成了，可以把状态改成“已成交”。`, link('改成已成交', 'crm-status', { s: 'won' }))) : '')
    + section(stack(`<div class="pf-v6-c-card"><div class="pf-v6-c-card__body">${crmSteps(e.status)}</div></div>`, grid([
      [card('资料', stack(describe([['客户', crmLink('customers', e.customer, e.customer_name)], ['联系人', esc(e.contact)], ['电话', crmTel(e.phone)], ['下次跟进', crmNext(e)], ['报价期限', esc(e.due)], ['报价金额', crmYuan(e.amount)], ['报价单', e.quotes.map(q => `<a href="#quotes/${q.id}">${esc(q.no)}</a> ${quoteLabel(q)}`).join('<br>')], ['订单', e.orders.map(o => `<a href="#orders/${o.id}">${esc(o.no)}</a>`).join('<br>')], ['负责人', e.owner ? `${esc(e.owner)}${e.giver ? small(`${esc(e.giver)}转来的`) : ''}` : crmOpen(e.status) ? label('没人接手', 'orange') : ''], ['收到', e.web ? `官网，${stamp(e.got)}` : stamp(e.got)], ['第一次回复', e.replied ? `${esc(e.replier)}，${stamp(e.replied)}${small(`收到后 ${crmSpan(e.replied - e.got)}`)}` : crmOpen(e.status) && e.took ? '还没回复' : ''], ['录入', `${esc(e.user)}，${stamp(e.ts)}`]]), e.detail ? describe([['详细要求', crmLines(e.detail)]], '') : '')), 'pf-m-7-col-on-xl'],
      [card('跟进记录', crmFollows(e)), 'pf-m-5-col-on-xl'],
      card('图纸', crmDrawings(e)),
    ], 'pf-m-all-12-col')));
}

/* ---------- 跟进记录 ---------- */
function crmFollows(k) {
  const cust = !!k.customer?.id, X = 'pf-v6-c-data-list';
  return stack(btn('写跟进', 'crm-follow'), k.follows.length ? `<ul class="${X}" role="list" aria-label="跟进记录">${k.follows.map(f => `<li class="${X}__item"><div class="${X}__item-row"><div class="${X}__item-content"><div class="${X}__cell"><p>${crmLines(f.text)}</p>${small(`${esc(f.user)}，${stamp(f.ts)}${cust && f.enquiry ? `，${crmLink('enquiries', f.enquiry, f.enquiry_no)}` : ''}`)}</div></div></div></li>`).join('')}</ul>` : '<p>还没有记录。打过电话、发过报价，都可以记一笔。</p>', k.more ? btn('看更早的', 'crm-follow-more', { kind: 'link' }) : '');
}
const crmTick = (name, text, help, on) => { const id = newId(); return `<div class="pf-v6-c-check"><input class="pf-v6-c-check__input" type="checkbox" id="${id}" name="${name}" value="1" ${on ? 'checked' : ''} aria-describedby="${id}-d"><label class="pf-v6-c-check__label" for="${id}">${esc(text)}</label><span class="pf-v6-c-check__description" id="${id}-d">${esc(help)}</span></div>`; };
function crmFollowForm() {
  const k = K.one, enq = page === 'enquiries', key = newKey();
  formModal('写跟进', field('text', '说了什么、做了什么', { need: 1, area: 1, attrs: 'maxlength="1000" rows="4"' }) + (enq && crmOpen(k.status) ? field('next', '下次跟进', { type: 'date', value: k.next > D.today ? k.next : '', attrs: `min="${D.today}"`, help: '到那天会提醒。不填就不提醒。' }) : '') + (enq ? crmTick('replied', '这次已经回复客户', '勾上会记下谁在什么时候回复的。', !k.replied) : ''), '保存', async (v, f, L) => {
    await call('/api/follow', { key, text: v.text, ...(enq ? { enquiry: k.id, replied: !!v.replied } : { customer: k.customer.id }), ...(v.next === undefined ? {} : { next: v.next }) }); DONE(L, '记下了'); crmLoad();
  });
}

/* ---------- 客户和询价的表单 ---------- */
function crmCustForm(c, after) {
  const key = newKey(), n = c || {};
  formModal(c ? '修改客户' : '新增客户', grid([
    [field('name', '客户名称', { need: 1, value: n.name, attrs: 'maxlength="60" autocomplete="off"' }), 'pf-m-12-col'],
    field('contact', '联系人', { value: n.contact, attrs: 'maxlength="40" autocomplete="off"' }), field('phone', '电话', { value: n.phone, attrs: 'maxlength="60" autocomplete="off" inputmode="tel"' }),
    [field('email', '邮箱', { value: n.email, attrs: 'maxlength="100" autocomplete="off" inputmode="email"' }), 'pf-m-12-col'], [field('address', '地址', { value: n.address, attrs: 'maxlength="200" autocomplete="off"', help: '送货单会用到。' }), 'pf-m-12-col'],
    [field('note', '备注', { value: n.note, area: 1, attrs: 'maxlength="1000" rows="3"' }), 'pf-m-12-col'],
  ]), '保存', async (v, f, L) => {
    const r = await call('/api/customer', { ...v, ...(c ? { id: c.id, rev: c.rev } : { key }) }); K.customers = null; DONE(L, c ? '已保存' : '客户加好了');
    if (after) after(r.id); else if (c) crmLoad(); else location.hash = 'customers/' + r.id;
  }, { size: 'pf-m-md', desc: '除了名称，其他内容都会加密保存，只有能管客户的人看得到。', check: v => ({ email: v.email.trim() && !/^\S+@\S+$/.test(v.email.trim()) && '邮箱写得不对' }) });
}
async function crmEnqForm(e, customer) {
  if (!e && !K.customers) K.customers = (await call('/api/customers')).rows;
  const list = (K.customers || []).filter(c => !c.off).sort((a, b) => collator.compare(a.name, b.name)), key = newKey(), n = e || { customer };
  if (!e && !list.length) { toast('info', '先加一个客户，再记询价'); return crmCustForm(null, id => { K.customers = null; crmEnqForm(null, id); }); }
  formModal(e ? '修改询价' : '新增询价', grid([
    e ? '' : [field('customer', '客户', { need: 1, value: n.customer, options: [['', '请选择'], ...list.map(c => [c.id, c.name])], help: '名单里没有？先到“客户”里加。' }), 'pf-m-12-col'],
    [field('title', '询价内容', { need: 1, value: n.title, attrs: 'maxlength="100" autocomplete="off"', help: '一句话，比如：铝合金外框 50 件。' }), 'pf-m-12-col'],
    [field('detail', '详细要求', { value: n.detail, area: 1, attrs: 'maxlength="3000" rows="5"', help: '材料、数量、表面处理、交期等。图纸保存后再传。' }), 'pf-m-12-col'],
    field('due', '报价期限', { type: 'date', value: n.due, help: '客户要我们哪天前报价。' }), e && !crmOpen(e.status) ? '' : field('next', '下次跟进', { type: 'date', value: n.next, help: '到那天会提醒。' }),
    can('money') ? field('amount', '报价金额（元）', { value: n.amount ?? '', attrs: 'inputmode="decimal" autocomplete="off"', help: '还没报价就不填。' }) : '',
  ]), '保存', async (v, f, L) => {
    const r = await call('/api/enquiry', { ...v, ...(v.amount === undefined ? {} : { amount: num(v.amount) }), ...(e ? { id: e.id, rev: e.rev } : { key, customer: Number(v.customer) }) }); DONE(L, e ? '已保存' : `记下了，单号 ${r.no}`);
    if (e) crmLoad(); else location.hash = 'enquiries/' + r.id;
  }, { size: 'pf-m-md', check: v => ({ amount: crmBadMoney(v.amount) }) });
}
const crmBadMoney = v => v !== undefined && num(v) && !/^\d{1,10}(\.\d{1,2})?$/.test(num(v)) && '要填金额，最多两位小数';
function crmStatusForm(s) {
  const e = K.one, from = e.status, over = !crmOpen(s), t = { quoting: '开始报价', quoted: '记报价', won: '成交了', lost: '改成未成交', new: '改回新询价' }[s];
  formModal(t, (s === 'quoted' && can('money') ? field('amount', '报价金额（元）', { value: e.amount ?? '', attrs: 'inputmode="decimal" autocomplete="off"', help: '还没定可以先不填。' }) : '')
    + (over ? '' : field('next', '下次跟进', { type: 'date', value: e.next > D.today ? e.next : '', attrs: `min="${D.today}"`, help: '到那天会提醒。不填就不提醒。' })) + field('note', s === 'lost' ? '为什么没成' : '说明', { area: 1, attrs: 'maxlength="1000" rows="3"', help: '会记进跟进记录，可以不填。' }), '保存', async (v, f, L) => {
    await call('/api/enquiry/status', { id: e.id, from, status: s, ...v, ...(v.amount === undefined ? {} : { amount: num(v.amount) }) }); DONE(L, `已改成“${CRM_ST[s][0]}”`); crmLoad();
  }, { desc: `从“${CRM_ST[from][0]}”改成“${CRM_ST[s][0]}”`, check: v => ({ amount: crmBadMoney(v.amount) }) });
}

/* ---------- 图纸 ---------- */
const crmVer = (f, i) => `${label('版本 ' + f.ver, i ? '' : 'green')} ${i ? '旧版' : '当前版本'}`;
const crmGet = (w, f) => (f.ok ? btn('下载', 'crm-get', { kind: 'link inline', data: { id: f.id, parts: f.parts }, attrs: `aria-label="下载 ${esc(w.no)} 版本 ${f.ver}"` }) : status('没有文件', 'warning'));
const crmSpace = k => small(`全部图纸已用 ${crmSize(k.space.used)}，最多 ${crmSize(k.space.max)}。备份文件里不包含图纸，请自己另外留一份。`);
function crmDrawings(k) {
  const enq = page === 'enquiries', off = enq ? k.customer_off : k.customer.off;
  return stack(off ? '' : btn('上传图纸', 'crm-up'), k.drawings.some(w => w.files.some(f => !f.ok)) ? alertBox('warning', '有的图纸只有记录，没有文件', '备份里不包含图纸文件，所以恢复备份后要重新上传。请点“传新版”把文件补上。') : '',
    k.drawings.length ? table('图纸', [
      { t: '图号', c: w => `${link(w.no, 'crm-draw', { id: w.id })}${w.title ? small(esc(w.title)) : ''}` }, { t: '版本', c: w => `${crmVer(w.files[0], 0)}${w.files.length > 1 ? small(`还有 ${w.files.length - 1} 个旧版`) : ''}` },
      ...(enq ? [] : [{ t: '询价', c: w => (w.enquiry ? crmLink('enquiries', w.enquiry, w.enquiry_no) : '') }]),
      { t: '文件', td: 'pf-m-nowrap', c: w => `${esc(w.files[0].ext.toUpperCase())}，${crmSize(w.files[0].size)}` }, { t: '上传', td: 'pf-m-nowrap', c: w => byCell(w.files[0]) }, { t: '下载', td: 'pf-m-nowrap', c: w => crmGet(w, w.files[0]) },
      { say: '操作', td: 'pf-v6-c-table__action', c: w => kebab(`crmdraw:${w.id}`, `${w.no} 的操作`) },
    ], k.drawings.filter(w => w.files.length), { grid: 'lg' }) : '<p>还没有图纸。能传 PDF、DWG、DXF、STEP、IGES、图片和 ZIP，一个文件最大 10 MB。</p>', crmSpace(k));
}
const crmDraw = id => K.one?.drawings.find(w => w.id === Number(id));
function crmDrawView(w) {
  modal(w.no, stack(describe([['图名', esc(w.title)], ['询价', w.enquiry ? esc(w.enquiry_no) : '']]), table('全部版本', [
    { t: '版本', td: 'pf-m-nowrap', c: f => crmVer(f, w.files.indexOf(f)) }, { t: '说明', c: f => esc(f.note) }, { t: '文件', td: 'pf-m-nowrap', c: f => `${esc(f.ext.toUpperCase())}，${crmSize(f.size)}` }, { t: '上传', td: 'pf-m-nowrap', c: byCell }, { t: '下载', td: 'pf-m-nowrap', c: f => crmGet(w, f) },
  ], w.files)), `${btn('传新版', 'crm-up', { kind: 'primary', data: { id: w.id } })}${btn('关闭', 'close', { kind: 'link' })}`, { size: 'pf-m-lg' });
}
function crmDrawForm(w) {
  const k = K.one, list = page === 'enquiries' ? null : k.enquiries;
  formModal('修改图纸', field('no', '图号', { need: 1, value: w.no, attrs: 'maxlength="60" autocomplete="off"' }) + field('title', '图名', { value: w.title, attrs: 'maxlength="100" autocomplete="off"' }) + (list ? field('enquiry', '属于哪条询价', { value: w.enquiry ?? '', options: [['', '不属于某条询价'], ...list.map(e => [e.id, `${e.no} ${e.title}`])] }) : ''), '保存', async (v, f, L) => {
    await call('/api/drawing', { id: w.id, no: v.no, title: v.title, enquiry: v.enquiry === undefined ? w.enquiry : v.enquiry }); DONE(L, '已保存'); crmLoad();
  });
}
// 一块一块下载，浏览器里拼成一个文件再存
async function crmDownload(b) {
  const parts = Number(b.dataset.parts), got = []; let name = '图纸'; busy(b, true, '正在下载');
  try {
    for (let n = 0; n < parts; n++) {
      let r; try { r = await fetch(`/api/drawing/file?id=${b.dataset.id}&n=${n}`); } catch { throw new Error('网络断了，没有下载完，请再点一次。'); }
      if (!r.ok) { const o = await r.json().catch(() => ({})); if (r.status === 401) sessionGone(); throw new Error(o.error || '没有下载成功，请稍后再试。'); }
      name = decodeURIComponent(/filename\*=UTF-8''([^;]+)/i.exec(r.headers.get('content-disposition') || '')?.[1] || name); got.push(await r.arrayBuffer());
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(got, { type: 'application/octet-stream' })); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } finally { if (b.isConnected) busy(b, false); }
}

/* ---------- 上传图纸：先选文件、填图号，再一起传 ---------- */
const CRM_EXT = ['pdf', 'dwg', 'dxf', 'step', 'stp', 'igs', 'iges', 'png', 'jpg', 'jpeg', 'zip'], CRM_MAX = 10 * 1024 * 1024, CRM_PART = 512 * 1024;
function crmUpload(w) {
  const k = K.one, enq = page === 'enquiries', U = { w, files: [], going: false, stop: false, customer: enq ? k.customer : k.customer.id, enquiry: enq ? k.id : null, known: k.drawings, enq };
  const X = 'pf-v6-c-multiple-file-upload';
  const L = modal(w ? `${w.no} 传新版` : '上传图纸', `<div class="pf-v6-l-stack pf-m-gutter"><div class="pf-v6-l-stack__item" data-err aria-live="polite" hidden></div><div class="pf-v6-l-stack__item" data-pick><div class="${X}" data-drop><div class="${X}__main"><div class="${X}__title"><div class="${X}__title-icon">${icon('upload')}</div><div class="${X}__title-text">把文件拖到这里<div class="${X}__title-text-separator">或者</div></div></div><div class="${X}__upload">${btn('选文件', 'crm-file')}</div><div class="${X}__info">能传 PDF、DWG、DXF、STEP、IGES、PNG、JPG、ZIP，一个最大 10 MB</div></div></div><input type="file" hidden ${w ? '' : 'multiple'} accept="${CRM_EXT.map(x => '.' + x).join(',')}" data-crm-file></div><div class="pf-v6-l-stack__item" data-files aria-live="polite"></div></div>`,
    `${btn('上传', 'crm-send', { kind: 'primary', attrs: 'disabled' })}${btn('取消', 'close', { kind: 'link' })}`, { size: 'pf-m-lg', desc: w ? '原来的版本会留着，标成旧版。' : '', U, onclose: () => { U.stop = true; crmLoad(); } });
  const drop = $('[data-drop]', L.el), over = on => e => { e.preventDefault(); drop.classList.toggle('pf-m-drag-over', on); };
  drop.addEventListener('dragover', over(true)); drop.addEventListener('dragleave', over(false)); drop.addEventListener('drop', e => { over(false)(e); crmAdd(L, [...e.dataTransfer.files]); });
}
function crmAdd(L, files) {
  const U = L.U, bad = []; if (!files.length) return;
  for (const f of U.w ? files.slice(0, 1) : files) {
    const ext = (/\.([a-z0-9]+)$/i.exec(f.name)?.[1] || '').toLowerCase(), why = !CRM_EXT.includes(ext) ? '格式不能传' : !f.size ? '是空文件' : f.size > CRM_MAX ? '超过 10 MB' : U.files.length >= 20 && !U.w ? '一次最多 20 个' : '';
    if (why) { bad.push(`${f.name} ${why}`); continue; } if (U.w) U.files = [];
    if (!U.files.some(x => x.f.name === f.name && x.f.size === f.size && x.f.lastModified === f.lastModified)) U.files.push({ f, key: newKey(), no: f.name.replace(/\.[^.]*$/, '').slice(0, 60), title: '', note: '', done: 0, st: '' });
  }
  L.dirty = U.files.length > 0; crmFiles(L); const d = $('[data-err]', L.el); d.hidden = !bad.length; d.innerHTML = bad.length ? alertBox('warning', '有文件没加进来', bad.map(esc).join('<br>')) : '';
}
const crmSame = (U, no) => U.known.find(w => w.no.toLowerCase() === no.trim().toLowerCase());
const crmNextVer = w => { let n = 0; for (const c of w.files[0].ver) n = n * 26 + c.charCodeAt(0) - 64; n++; let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
const crmHint = (U, x) => { const w = U.w || crmSame(U, x.no); return w?.files.length ? `存成版本 ${crmNextVer(w)}` : x.no.trim() ? '新图纸，版本 A' : ''; };
// 上传前是一张可以改图号的表，开始传以后换成进度
function crmFiles(L) {
  const U = L.U, X = 'pf-v6-c-multiple-file-upload', E = 'pf-v6-c-expandable-section', box = $('[data-files]', L.el), send = $('[data-act="crm-send"]', L.el);
  if (!U.going) {
    const at = x => U.files.indexOf(x), cell = (k, x, t, max) => cellInput(`maxlength="${max}" data-crm-up="${k}" data-i="${at(x)}"`, x[k], `${x.f.name} 的${t}`);
    box.innerHTML = U.files.length ? table('要上传的文件', [{ t: '文件', c: x => `<span class="pf-v6-u-text-break-word">${esc(x.f.name)}</span>${small(`${crmSize(x.f.size)}<span data-hint="${at(x)}">，${crmHint(U, x)}</span>`)}` },
      ...(U.w ? [] : [{ t: '图号', mod: 'pf-m-width-25', c: x => cell('no', x, '图号', 60) }, { t: '图名', mod: 'pf-m-width-20', c: x => cell('title', x, '图名', 100) }]), { t: '版本说明', mod: 'pf-m-width-20', c: x => cell('note', x, '版本说明', 200) },
      { say: '去掉', td: 'pf-v6-c-table__action', c: x => iconBtn('close', 'crm-drop', `去掉 ${x.f.name}`, { data: { i: at(x) } }) }], U.files) : '';
    send.disabled = !U.files.length; return;
  }
  const n = U.files.filter(x => x.st === 'success').length, id = newId();
  if (!$('.' + X + '__status', box)) {
    box.innerHTML = `<div class="${X}"><div class="${X}__status"><div class="${E} pf-m-expanded"><div class="${E}__toggle"><button class="${B} pf-m-link" type="button" id="${id}" aria-expanded="true" aria-controls="${id}-c" data-act="crm-fold"><span class="${B}__icon pf-m-start"><span class="${E}__toggle-icon">${icon('toggle')}</span></span><span class="${B}__text"><span class="${X}__status-progress"><span class="${X}__status-progress-text" data-n></span></span></span></button></div><div class="${E}__content" id="${id}-c" role="region" aria-labelledby="${id}"><ul class="${X}__status-list" role="list">${U.files.map((x, i) => `<li class="${X}__status-item" data-up="${i}"><div class="${X}__status-item-icon">${icon('file')}</div><div class="${X}__status-item-main"></div></li>`).join('')}</ul></div></div></div></div>`;
  }
  $('[data-n]', box).textContent = `${U.files.length} 个文件，传好 ${n} 个`; U.files.forEach((x, i) => crmBar(L, i));
}
function crmBar(L, i) {
  const x = L.U.files[i], el = $(`[data-up="${i}"] .pf-v6-c-multiple-file-upload__status-item-main`, L.el), P = 'pf-v6-c-progress', S = 'pf-v6-c-multiple-file-upload__status-item-progress', pc = x.st === 'success' ? 100 : Math.floor(x.done / x.f.size * 100), id = newId(); if (!el) return;
  el.innerHTML = `<div class="${P} ${x.st ? 'pf-m-' + x.st : ''}"><div class="${P}__description" id="${id}"><span class="${S}"><span class="${S}-text">${esc(x.f.name)}</span><span class="${S}-size">${crmSize(x.f.size)}</span></span></div><div class="${P}__status" aria-hidden="true"><span class="${P}__measure">${pc}%</span>${x.st ? `<span class="${P}__status-icon">${icon(x.st)}</span>` : ''}</div><div class="${P}__bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pc}" aria-labelledby="${id}"><div class="${P}__indicator"></div></div>${x.msg ? `<div class="${P}__helper-text" aria-live="polite"><div class="pf-v6-c-helper-text">${helperItem(esc(x.msg), x.st === 'danger' ? 'error' : '')}</div></div>` : ''}</div>`;
  $(`.${P}__indicator`, el).style.width = pc + '%';
}
const crmHash = async buf => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)), b => b.toString(16).padStart(2, '0')).join('');
async function crmPart(key, n, buf) {
  for (let i = 0; ; i++) {
    let r = null; try { r = await fetch(`/api/drawing/part?key=${key}&n=${n}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: buf, signal: AbortSignal.timeout(120000) }); } catch { /* 下面再试 */ }
    if (r?.ok) return; if (r && r.status < 500 && r.status !== 409) { const o = await r.json().catch(() => ({})); if (r.status === 401) sessionGone(); throw Object.assign(new Error(o.error || '没有传上去'), { status: r.status }); }
    if (i >= 2) throw new Error(r ? (await r.json().catch(() => ({}))).error || '服务器正忙，请再试一次' : '网络断了，请再试一次。传过的部分不会丢。'); await new Promise(f => setTimeout(f, 800 * (i + 1)));
  }
}
async function crmOne(L, x, i) {
  const U = L.U, w = U.w || crmSame(U, x.no); x.st = ''; x.msg = '正在核对文件'; crmBar(L, i);
  const cut = n => x.f.slice(n * CRM_PART, (n + 1) * CRM_PART).arrayBuffer().catch(() => { throw new Error('这个文件读不了，可能被移走或改过，请重新选'); }), parts = Math.ceil(x.f.size / CRM_PART), hashes = []; for (let n = 0; n < parts; n++) hashes.push(await crmHash(await cut(n)));
  const r = await call('/api/drawing/start', { key: x.key, customer: U.customer, enquiry: U.enquiry, ...(w ? { drawing: w.id } : { no: x.no, title: x.title }), note: x.note, name: x.f.name, size: x.f.size, hashes }); if (r.part !== CRM_PART) throw new Error('网页版本旧了，请刷新后再试');
  x.msg = '';
  for (let n = 0; n < parts; n++) { if (U.stop) { await call('/api/drawing/cancel', { key: x.key }).catch(() => {}); throw new Error('已停止'); } await crmPart(x.key, n, await cut(n)); x.done = Math.min(x.f.size, (n + 1) * CRM_PART); crmBar(L, i); }
  const f = await call('/api/drawing/finish', { key: x.key }); x.st = 'success'; x.msg = `存好了，版本 ${f.ver}`; crmBar(L, i);
}
async function crmSend(L) {
  const U = L.U; if (L.busy) return;
  if (!U.going) {
    if (!U.w) { const seen = new Map(); let bad = null; $$('[data-crm-up="no"]', L.el).forEach(el => { const no = el.value.trim().toLowerCase(), m = !no ? '请填写图号' : seen.has(no) ? '和上面的图号重复了' : ''; seen.set(no, 1); if (m) { setError(el, m); bad ??= el; } }); if (bad) return bad.focus(); }
    U.going = true; $('[data-pick]', L.el).hidden = true; $('[data-err]', L.el).hidden = true;
  }
  U.stop = false; L.busy = true; crmFiles(L); const b = $('[data-act="crm-send"]', L.el), no = $('footer [data-act="close"], footer [data-act="crm-stop"]', L.el); busy(b, true, '正在上传'); no.dataset.act = 'crm-stop'; no.firstElementChild.textContent = '停止';
  for (const [i, x] of U.files.entries()) {
    if (x.st === 'success' || U.stop) continue;
    try { await crmOne(L, x, i); } catch (e) { x.st = 'danger'; x.msg = e.message; if (e.status && e.status < 500 || U.stop) { x.key = newKey(); x.done = 0; } crmBar(L, i); if (e.status === 401) break; }
    if (!L.el.isConnected) return; crmFiles(L);
  }
  L.busy = false; busy(b, false); no.dataset.act = 'close'; no.firstElementChild.textContent = '关闭'; const left = U.files.filter(x => x.st !== 'success').length; L.dirty = false;
  if (!left) { close(L); toast('success', U.files.length > 1 ? `${U.files.length} 个文件都传好了` : '传好了'); } else $('.' + B + '__text', b).textContent = `重传没成功的 ${left} 个`;
}
document.addEventListener('change', e => { if (e.target.matches('[data-crm-file]')) { const L = top1(); crmAdd(L, [...e.target.files]); e.target.value = ''; } });
document.addEventListener('input', e => { const t = e.target, k = t.dataset?.crmUp; if (!k) return; const U = top1().U, x = U.files[t.dataset.i]; x[k] = t.value; if (k === 'no') $(`[data-hint="${t.dataset.i}"]`).textContent = crmHint(U, x) ? '，' + crmHint(U, x) : ''; });
document.addEventListener('keydown', e => {
  if (!e.target.matches?.('[data-act="crm-tab"]')) return; const all = $$('[data-act="crm-tab"]'), i = all.indexOf(e.target), to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
  if (to !== undefined) { e.preventDefault(); all[(to + all.length) % all.length].click(); $('[data-act="crm-tab"][aria-selected="true"]').focus(); }
});

/* ---------- 菜单和点按 ---------- */
const crmCust = id => (K.one?.customer?.id === Number(id) ? { ...K.one.customer, open: 0 } : K.customers?.find(c => c.id === Number(id)));
MENUS.crmcust = (id, here) => { const c = crmCust(id); return [[here ? null : { t: '打开客户页', act: 'go', data: { to: 'customers/' + id } }, !c.off && { t: '新增询价', act: 'crm-enq-new', data: { customer: id } }, crmCanOrder() && !c.off && { t: '新增订单', act: 'crm-order', data: { customer: id } }, '-', { t: c.off ? '重新启用' : '停用', act: 'crm-cust-off', data: { id }, sub: c.off ? '' : '停用后不能再选它，记录都留着' }, { t: '删除', act: 'crm-cust-del', data: { id }, danger: true }]]; };
MENUS.crmenq = () => { const e = K.one, mine = e.owner === D.me.name, boss = can('admin'); return [[{ t: '修改', act: 'crm-enq-edit' }, (boss || mine) && { t: e.owner ? '转给同事' : '交给同事', act: 'crm-give' }, (boss || mine) && e.owner && crmOpen(e.status) && { t: '放回去，等人接手', act: 'crm-own', data: { to: '' } }, '-', ...Object.keys(CRM_ST).filter(s => s !== e.status).map(s => ({ t: `改成${CRM_ST[s][0]}`, act: 'crm-status', data: { s } })), '-', { t: '删除', act: 'crm-enq-del', danger: true }]]; };
MENUS.crmdraw = id => [[{ t: '看全部版本', act: 'crm-draw', data: { id } }, { t: '传新版', act: 'crm-up', data: { id } }, { t: '修改图号和图名', act: 'crm-draw-edit', data: { id } }, ...(can('admin') ? ['-', { t: '删除', act: 'crm-draw-del', data: { id }, danger: true }] : [])]];
Object.assign(ACT, {
  'crm-reload': () => { K.errAt = ''; draw(); return crmLoad(); },
  async 'crm-peek'(b) {
    const id = Number(b.dataset.id), p = K.peek = { id, name: crmCust(id).name }; crmDrawPeek(); $('#crm-peek').focus({ preventScroll: true });
    try { p.data = await call('/api/customer?id=' + id); } catch (e) { p.err = e.message; } if (K.peek === p) crmDrawPeek();
  },
  'crm-peek-close': () => { const id = K.peek?.id; K.peek = null; crmDrawPeek(); $(`[data-act="crm-peek"][data-id="${id}"]`)?.focus(); },
  'crm-tab'(b) { LIST.enquiries.tab = b.dataset.k; changed('enquiries'); $('[data-act="crm-tab"][aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); },
  'crm-cust-new': () => crmCustForm(), 'crm-cust-edit': () => crmCustForm(K.one.customer),
  async 'crm-cust-off'(b) { const c = crmCust(b.dataset.id); await call('/api/customer/off', { id: c.id, off: !c.off }); K.customers &&= null; toast('success', c.off ? '已重新启用' : '已停用，在“状态”里选“已停用”能找到'); await crmLoad(); },
  'crm-cust-del'(b) { const c = crmCust(b.dataset.id); confirmBox(`删除 ${c.name}？`, '只有没任何记录的客户才能删。删掉就没有了。', '删除', async () => { await call('/api/customer/delete', { id: c.id }); K.customers = K.peek = null; toast('success', '已删除'); if (subId) location.hash = 'customers'; else crmLoad(); }, 'danger'); },
  'crm-enq-new': b => crmEnqForm(null, b.dataset.customer), 'crm-enq-edit': () => crmEnqForm(K.one),
  'crm-enq-del': () => confirmBox(`删除 ${K.one.no}？`, '有跟进、图纸或订单的不能删，可以改成“未成交”。', '删除', async () => { await call('/api/enquiry/delete', { id: K.one.id }); K.enquiries = null; toast('success', '已删除'); location.hash = 'enquiries'; }, 'danger'),
  'crm-status': b => crmStatusForm(b.dataset.s), 'crm-follow': crmFollowForm,
  async 'crm-follow-more'() { const k = K.one, r = await call(`/api/follows?${page === 'enquiries' ? 'enquiry=' + k.id : 'customer=' + k.customer.id}&before=${k.follows.at(-1).id}`); k.follows.push(...r.rows); k.more = r.more; draw(); },
  // 别人在办的，先提醒一句，免得两个人同时报价
  'crm-quote'() { const e = K.one, go = () => quoteNew({ customer: e.customer, enquiry: e.id, title: e.title }); if (e.owner && e.owner !== D.me.name) confirmBox(`${e.owner}正在办这条询价`, '可能已经在报价了，先问一下，免得客户收到两份。', '还是我来做', async () => { setTimeout(go, 350); }); else go(); },
  async 'crm-own'(b) { const e = K.one, to = b.dataset.to; try { await call('/api/enquiry/owner', { id: e.id, from: e.owner, to }); toast('success', to ? '您接手了，别人会看到' : '放回去了，会提醒大家接手'); } finally { K.enquiries = null; crmLoad(); } },
  async 'crm-give'() {
    const e = K.one, { names } = await call('/api/enquiry/people'), others = names.filter(n => n !== e.owner); if (!others.length) return toast('info', '没有别的同事能管询价，请先在账号管理里加');
    formModal('转给同事', field('to', '转给谁', { need: 1, options: [['', '请选择'], ...others.map(n => [n, n])], help: '对方会收到通知，“安全记录”里也会记下来。' }), '转交', async (v, f, L) => { await call('/api/enquiry/owner', { id: e.id, from: e.owner, to: v.to }); DONE(L, `已转给${v.to}`); K.enquiries = null; crmLoad(); });
  },
  async 'crm-late'() { const { late } = await call('/api/web/list'); formModal('没人接手时再提醒', field('hours', '过几小时再提醒', { need: 1, value: late, attrs: 'inputmode="numeric" autocomplete="off" maxlength="2"', help: '新询价一来就通知所有能管询价的人。过了这个时间还没人接手，再提醒一次。' }), '保存', async (v, f, L) => { await call('/api/enquiry/late', { hours: Number(num(v.hours)) }); DONE(L, '改好了'); }, { check: v => ({ hours: !/^([1-9]|[1-6]\d|7[0-2])$/.test(num(v.hours)) && '请填 1 到 72 的整数' }) }); },
  'crm-order': b => orderNew({ customer: Number(b.dataset.customer) }), 'crm-to-order': () => orderNew({ customer: K.one.customer, enquiry: K.one.id, title: K.one.title }),
  'crm-draw': b => crmDrawView(crmDraw(b.dataset.id)), 'crm-draw-edit': b => crmDrawForm(crmDraw(b.dataset.id)), 'crm-get': crmDownload,
  'crm-draw-del'(b) { const w = crmDraw(b.dataset.id); confirmBox(`删除 ${w.no}？`, `会连同全部 ${w.files.length} 个版本一起删掉，找不回来。`, '删除', async () => { await call('/api/drawing/delete', { id: w.id }); toast('success', '已删除'); crmLoad(); }, 'danger'); },
  'crm-up'(b) { closeIf(b); crmUpload(b.dataset.id ? crmDraw(b.dataset.id) : null); }, 'crm-file': b => $('[data-crm-file]', b.closest('.pf-v6-c-backdrop')).click(),
  'crm-drop'(b) { const L = top1(); L.U.files.splice(Number(b.dataset.i), 1); L.dirty = !!L.U.files.length; crmFiles(L); }, 'crm-send': () => crmSend(top1()), 'crm-stop'(b) { top1().U.stop = true; b.firstElementChild.textContent = '正在停止'; },
  'crm-fold'(b) { const on = b.getAttribute('aria-expanded') !== 'true'; b.setAttribute('aria-expanded', on); b.closest('.pf-v6-c-expandable-section').classList.toggle('pf-m-expanded', on); document.getElementById(b.getAttribute('aria-controls')).hidden = !on; },
  async 'crm-demo'(b) { busy(b, true); try { await call('/api/crm/demo', {}); await crmLoad(); } finally { if (b.isConnected) busy(b, false); } },
  'crm-demo-clear': () => confirmBox('清掉示例数据？', '只删示例客户和示例询价，您自己录的会留着。', '清掉', async () => { await call('/api/crm/demo/clear', {}); K.customers = K.enquiries = K.peek = null; toast('success', '示例数据清掉了'); crmLoad(); }, 'danger'),
});
