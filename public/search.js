// SPDX-License-Identifier: AGPL-3.0-only
// 顶栏的全站搜索。物料、页面在浏览器里找，别的问后台，后台按权限给
'use strict';
const FIND = { box: null, n: 0, q: '', server: null, wait: 0, err: '' };
const FIND_ALSO = { me: '改密码 头像 动态码 通行密钥 恢复码 我的', users: '权限 员工 管理员 root 移交 停用', safety: '登录保持 多久 安全设置', sessions: '踢下线 网络 IP', audit: '日志 登录记录', backup: '下载备份 恢复', versions: '更新 升级', sheets: 'Excel 导入 模板 纽维科', asks: '审批 申请 root', moves: '入库 出库 单据', cats: '分类' };
const FIND_NAME = { orders: '订单', customers: '客户', enquiries: '询价', drawings: '图纸', quotes: '报价', papers: '合同和送货单', docs: '出入库单' };
const findNorm = s => String(s ?? '').normalize('NFKC').toLowerCase(), findHit = (words, ...a) => { const s = findNorm(a.join(' ')); return words.every(w => s.includes(w)); };
const findButton = () => `<button class="find-open" type="button" data-act="find-open" aria-keyshortcuts="Control+K" aria-label="搜索">${icon('find')}<span class="find-say">搜索</span><kbd>${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd></button>`;
// 搜到的字加重
function findMark(text, words) {
  const s = String(text ?? ''), low = s.toLowerCase(); let at = -1, len = 0; for (const w of words) { const i = low.indexOf(w); if (i >= 0 && w.length > len) { at = i; len = w.length; } } return at < 0 ? esc(s) : `${esc(s.slice(0, at))}<mark>${esc(s.slice(at, at + len))}</mark>${esc(s.slice(at + len))}`;
}
function findGroups() {
  const words = findNorm(FIND.q).split(/\s+/).filter(Boolean), out = []; if (!words.length) return { words, out };
  const pages = PAGES.flatMap(([g, l]) => l.filter(p => can(p[2])).map(([k, t]) => ({ href: '#' + k, t, s: g, k }))).filter(p => findHit(words, p.t, p.s, FIND_ALSO[p.k])).slice(0, 5), items = D.items.filter(i => findHit(words, i.name, i.code, i.spec, i.owner, i.loc)), rank = i => (findNorm(i.code) === words.join(' ') ? 0 : findNorm(i.name).startsWith(words[0]) ? 1 : 2) + (i.off ? 3 : 0);
  if (items.length) out.push({ name: '物料', more: items.length > 6, rows: items.sort((a, b) => rank(a) - rank(b)).slice(0, 6).map(i => ({ act: 'find-item', id: i.id, t: i.name, s: [i.code, i.spec, i.owner, `库存 ${fmt(i.qty)} ${i.unit}`, i.off && '已停用'].filter(Boolean).join('，') })) });
  for (const g of FIND.server?.groups || []) out.push({ name: FIND_NAME[g.kind], more: g.more, rows: g.rows.map(r => ({ t: r.t, s: [r.s, r.n, r.st === 'void' && '已作废', r.st === 'cancel' && '已取消', r.st === 'off' && '已停用'].filter(Boolean).join('，'), ...(g.kind === 'docs' ? { act: 'find-doc', id: r.t } : { href: `#${g.kind === 'drawings' ? 'customers/' + r.go : `${g.kind}/${r.id}`}` }) })) });
  if (pages.length) out.push({ name: '页面和设置', rows: pages }); return { words, out };
}
function findDraw() {
  const box = FIND.box && $('[data-results]', FIND.box.el); if (!box) return; const { words, out } = findGroups(), M = 'pf-v6-c-menu', busyNow = FIND.wait && !FIND.server, n = out.reduce((a, g) => a + g.rows.length, 0), at = document.activeElement?.dataset?.found;
  const say = !words.length ? '物料、订单、客户、询价、单据、页面都能搜。编码和单号填一部分也行，几个词用空格隔开。' : n ? '' : busyNow ? '' : FIND.err || '没有找到。联系人和电话是加密的，请到“客户”里搜。';
  const row = (r, k) => { const main = `<span class="${M}__item-main"><span class="${M}__item-text">${findMark(r.t, words)}</span></span>${r.s ? `<span class="${M}__item-description">${findMark(r.s, words)}</span>` : ''}`, a = `class="${M}__item" data-found="${k}"`; return `<li class="${M}__list-item">${r.href ? `<a ${a} href="${esc(r.href)}" data-act="find-go">${main}</a>` : `<button ${a} type="button" data-act="${r.act}" data-id="${esc(r.id)}">${main}</button>`}</li>`; };
  box.innerHTML = (n ? `<div class="${M} pf-m-plain find-menu"><div class="${M}__content">${out.map(g => `<section class="${M}__group"><h2 class="${M}__group-title">${esc(g.name)}${g.more ? '（只列出前几条，再多填几个字）' : ''}</h2><ul class="${M}__list" role="list">${g.rows.map((r, i) => row(r, `${g.name}${i}`)).join('')}</ul></section>`).join('')}</div></div>` : '') + (say ? `<p class="find-none">${esc(say)}</p>` : '') + (busyNow ? `<div class="find-none">${spinner('md', '正在找')}</div>` : n && FIND.err ? `<p class="find-none">${esc(FIND.err)}</p>` : '');
  $('[data-found-say]', FIND.box.el).textContent = words.length && !busyNow ? (n ? `找到 ${n} 条` : '没有找到') : ''; if (at) $$('[data-found]', box).find(x => x.dataset.found === at)?.focus();
}
function findType(q) {
  FIND.q = q; FIND.err = ''; const n = ++FIND.n, s = q.trim(); clearTimeout(FIND.timer); FIND.wait = 0;
  if ([...s].length < 2 && !/[\u3400-\u9fff]/.test(s)) { FIND.server = null; return findDraw(); }
  // 停下来三分之一秒才问后台。等的时候先留着上一次的，不闪
  FIND.wait = 1; FIND.timer = setTimeout(async () => { try { const r = await call('/api/search?q=' + encodeURIComponent(s.slice(0, 60))); if (n === FIND.n) FIND.server = r; } catch (e) { if (n === FIND.n) { FIND.server = { groups: [] }; FIND.err = '订单、客户这些没有读出来，请稍后再试。'; } } finally { if (n === FIND.n) { FIND.wait = 0; findDraw(); } } }, 330); findDraw();
}
function findOpen() {
  if (!D || layers.length) return; Object.assign(FIND, { q: '', server: null, err: '', wait: 0 }); const T = 'pf-v6-c-text-input-group';
  FIND.box = openLayer(`<div class="pf-v6-c-modal-box pf-m-md pf-m-align-top find-box" role="dialog" aria-modal="true" aria-label="搜索"><div class="find-top"><div class="${T}"><div class="${T}__main pf-m-icon"><span class="${T}__text"><span class="${T}__icon">${icon('find')}</span><input class="${T}__text-input" type="text" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="60" data-find-all autofocus placeholder="搜物料、订单、客户、单号、页面" aria-label="搜索"></span></div></div>${iconBtn('close', 'close', '关闭')}</div><div class="pf-v6-screen-reader" aria-live="polite" data-found-say></div><div class="find-out" data-results></div></div>`, { onclose: () => { FIND.box = null; FIND.n++; clearTimeout(FIND.timer); } });
  Object.defineProperty(FIND.box, 'dirty', { get: () => false, set() {} }); findDraw(); // 搜的词不算没保存的内容
}
const findShut = () => { const L = FIND.box; if (L) { L.back = null; close(L); } };
Object.assign(ACT, {
  'find-open': findOpen,
  'find-go'(b) { const to = b.getAttribute('href'); findShut(); if (location.hash === to) route(); else location.hash = to; },
  'find-item'(b) { const i = item(b.dataset.id); findShut(); if (i) itemView(i); }, 'find-doc'(b) { const no = b.dataset.id; findShut(); docView(no); },
});
document.addEventListener('input', e => { if (e.target.matches?.('[data-find-all]') && !e.isComposing) findType(e.target.value); });
document.addEventListener('compositionend', e => { if (e.target.matches?.('[data-find-all]')) findType(e.target.value); });
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k' && D) { e.preventDefault(); if (FIND.box) $('[data-find-all]', FIND.box.el).focus(); else findOpen(); return; }
  if (!FIND.box || e.isComposing || layers.at(-1) !== FIND.box) return; const input = $('[data-find-all]', FIND.box.el), all = [input, ...$$('.find-menu [data-found]', FIND.box.el)], at = all.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(Math.max(at, 0) + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus(); } else if (e.key === 'Enter' && at === 0 && all[1]) { e.preventDefault(); all[1].click(); }
  else if (at > 0 && e.key.length === 1 && !e.ctrlKey && !e.metaKey) input.focus(); // 选着的时候接着打字，回到输入框
});
