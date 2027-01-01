// SPDX-License-Identifier: AGPL-3.0-only
// 右上角的通知。后台把各模块的通知汇总好，这里负责显示、标已读、来了新的提醒一声
'use strict';
const NOTE_KIND = { items: '库存', moves: '出入库', count: '盘点', orders: '订单', customers: '客户', enquiries: '询价', papers: '合同和送货单', me: '我的账号', users: '账号', cats: '类别', audit: '安全', backup: '备份', versions: '版本' };
// rows：null 表示还没读到；known：见过的编号，用来认出新来的；done：刚标过已读、后台可能还没记上的；shut：收起来的分组
const NOTE = { rows: null, failed: false, known: null, done: new Set(), shut: new Set(), seq: 0 };
const NOTE_SAY = { danger: '要紧：', warning: '注意：', info: '提示：' }; // 给读屏软件听的
const noteNew = () => (NOTE.rows || []).filter(r => !r.read);

function bell() {
  const list = noteNew(), n = list.length, open = !!$('#notices.pf-m-expanded');
  return `<button type="button" class="${B} ${!n ? 'pf-m-plain' : `pf-m-stateful ${list.some(r => r.level === 'danger') ? 'pf-m-attention' : 'pf-m-unread'}`} ${open ? 'pf-m-clicked' : ''}" data-act="notes" aria-expanded="${open}" aria-label="${n ? `通知，${n} 条没看` : '通知'}"><span class="${B}__icon ${n ? 'pf-m-start' : ''}">${icon('bell')}</span>${n ? `<span class="${B}__text">${n > 99 ? '99+' : n}</span>` : ''}</button>`;
}
function noteItem(r) {
  return `<li class="pf-v6-c-notification-drawer__list-item pf-m-hoverable pf-m-${r.level} ${r.read ? 'pf-m-read' : ''}" tabindex="0" data-act="note" data-id="${esc(r.id)}"><div class="pf-v6-c-notification-drawer__list-item-header"><span class="pf-v6-c-notification-drawer__list-item-header-icon">${icon(r.level)}</span><h2 class="pf-v6-c-notification-drawer__list-item-header-title"><span class="pf-v6-screen-reader">${r.read ? '已看过，' : '没看过，'}${NOTE_SAY[r.level]}</span>${esc(r.title)}</h2></div><div class="pf-v6-c-notification-drawer__list-item-action">${r.read ? '' : iconBtn('check', 'note-read', `把“${r.title}”标为已读`, { data: { id: r.id, tip: '标为已读' } })}${r.stays ? '' : iconBtn('trash', 'note-del', `删除“${r.title}”`, { data: { id: r.id, tip: '删除' } })}</div><div class="pf-v6-c-notification-drawer__list-item-description">${esc(r.text)}</div></li>`;
}
function noteDrawer() {
  const X = 'pf-v6-c-notification-drawer', n = noteNew().length, kinds = [...new Set((NOTE.rows || []).map(r => r.kind))].sort((a, b) => Object.keys(NOTE_KIND).indexOf(a) - Object.keys(NOTE_KIND).indexOf(b));
  const body = NOTE.rows === null ? (NOTE.failed ? empty('通知没有读出来', '请稍后再试。', btn('再试一次', 'notes-again', { kind: 'link' }), { size: 'pf-m-sm', icon: 'warning', kind: 'warning' }) : `<div class="pf-v6-l-bullseye">${spinner('lg')}</div>`)
    : (NOTE.failed ? alertBox('warning', '有一部分通知没有读出来', '过一会儿会自动再试。') : '') + (!kinds.length ? empty('没有通知', '库存不足、订单快到期这些事，会列在这里。', '', { size: 'pf-m-sm', icon: 'bell' })
      : `<div class="${X}__group-list">${kinds.map(k => { const rows = NOTE.rows.filter(r => r.kind === k).sort((a, b) => a.read - b.read), c = rows.filter(r => !r.read).length, open = !NOTE.shut.has(k); return `<section class="${X}__group ${open ? 'pf-m-expanded' : ''}"><h1><button type="button" class="${X}__group-toggle" aria-expanded="${open}" data-act="notes-group" data-kind="${k}"><span class="${X}__group-toggle-title">${NOTE_KIND[k] || '其他'}</span><span class="${X}__group-toggle-count"><span class="pf-v6-c-badge ${c ? 'pf-m-unread' : 'pf-m-read'}">${c}<span class="pf-v6-screen-reader"> 条没看</span></span></span><span class="${X}__group-toggle-icon">${icon('toggle')}</span></button></h1><ul class="${X}__list" role="list" ${open ? '' : 'hidden'}>${rows.map(noteItem).join('')}</ul></section>`; }).join('')}</div>`);
  return `<div class="${X}__header"><h1 class="${X}__header-title" id="notes-title" tabindex="-1">通知</h1><span class="${X}__header-status">${n ? `${n} 条没看` : ''}</span><div class="${X}__header-action">${kebab('notes', '通知的操作')}<div class="${X}__header-action-close">${iconBtn('close', 'notes-close', '关闭通知')}</div></div></div><div class="${X}__body">${body}</div>`;
}
function noteDraw() {
  const b = $('[data-bell]'), box = $('[data-notices]'); if (!b || popup && (b.contains(popup.toggle) || box.contains(popup.toggle))) return;
  const at = $('.pf-v6-c-notification-drawer__body', box)?.scrollTop || 0;
  keepFocus(() => { b.innerHTML = bell(); box.innerHTML = noteDrawer(); }); $('.pf-v6-c-notification-drawer__body', box).scrollTop = at;
}
function noteOpen(on) {
  const d = $('#notices'); if (!d) return; const p = $('.pf-v6-c-drawer__panel', d); clearTimeout(noteOpen.t);
  // 先显示出来再滑进来；滑出去以后再藏，藏了读屏软件和 Tab 键才不会走进去
  if (on) { p.hidden = false; void p.offsetWidth; } else noteOpen.t = setTimeout(() => { p.hidden = true; }, 400); p.inert = !on; d.classList.toggle('pf-m-expanded', on); noteDraw();
  if (on) { $('#notes-title').focus({ preventScroll: true }); noteLoad(); } else $('[data-act="notes"]').focus();
}
async function noteLoad() {
  if (!D) return; const n = ++NOTE.seq; let r;
  try { r = await call('/api/notices', undefined, true, true); } catch { if (n === NOTE.seq && D) { NOTE.failed = true; noteDraw(); } return; }
  if (n !== NOTE.seq || !D) return;
  const ids = new Set(r.rows.map(x => x.id)); for (const id of NOTE.done) if (!ids.has(id)) NOTE.done.delete(id);
  NOTE.rows = r.rows.map(x => ({ ...x, read: x.read || NOTE.done.has(x.id) })); NOTE.failed = r.failed;
  if (NOTE.known) { // 开着页面时新来的才弹出来，刚打开时已有的不弹
    const fresh = NOTE.rows.filter(x => !x.read && !NOTE.known.has(x.id));
    if (fresh.length > 2) toast(fresh.some(x => x.level === 'danger') ? 'danger' : 'warning', `来了 ${fresh.length} 条新通知，点右上角的铃铛看`, ''); else fresh.forEach(x => toast(x.level, x.title, NOTE_SAY[x.level]));
  }
  if (!r.failed || !NOTE.known) NOTE.known = ids; else ids.forEach(x => NOTE.known.add(x)); // 有模块没读出来时，别把它的通知当成新的
  noteDraw();
}
async function noteRead(ids) {
  ids = ids.filter(id => NOTE.rows.some(r => r.id === id && !r.read)); if (!ids.length) return;
  for (const r of NOTE.rows) if (ids.includes(r.id)) { r.read = true; NOTE.done.add(r.id); } noteDraw();
  try { await call('/api/notices/read', { ids }, true); } catch (e) { for (const r of NOTE.rows) if (ids.includes(r.id)) r.read = false; ids.forEach(id => NOTE.done.delete(id)); noteDraw(); throw e; }
}
// 删除：只从自己的列表里拿掉。事情解决以后又出现的，会再来一条
async function noteDel(ids) {
  ids = ids.filter(id => NOTE.rows.some(r => r.id === id)); if (!ids.length) return; const old = NOTE.rows, at = old.findIndex(r => r.id === ids[0]);
  NOTE.seq++; NOTE.rows = old.filter(r => !ids.includes(r.id)); noteDraw();
  // 焦点交给补上来的那一条，用键盘可以接着删
  const next = NOTE.rows[Math.min(at, NOTE.rows.length - 1)], b = next && $$('[data-act="note-del"]').find(x => x.dataset.id === next.id); (b && b.offsetParent ? b : $('#notes-title')).focus({ preventScroll: true });
  try { await call('/api/notices/read', { ids, gone: true }, true); } catch (e) { NOTE.rows = old; noteDraw(); throw e; }
}
MENUS.notes = () => [[{ t: '全部标为已读', act: 'notes-read', off: !noteNew().length }, { t: '删除看过的', act: 'notes-del', off: !(NOTE.rows || []).some(r => r.read && !r.stays) }]];
Object.assign(ACT, {
  notes: () => noteOpen(!$('#notices.pf-m-expanded')), 'notes-close': () => noteOpen(false), 'notes-again': noteLoad,
  'notes-read': () => noteRead(noteNew().map(r => r.id)), 'note-read': b => noteRead([b.dataset.id]), 'note-del': b => noteDel([b.dataset.id]), 'notes-del': () => noteDel(NOTE.rows.filter(r => r.read && !r.stays).map(r => r.id)),
  'notes-group'(b) { const k = b.dataset.kind; if (NOTE.shut.has(k)) NOTE.shut.delete(k); else NOTE.shut.add(k); noteDraw(); },
  note(b) { // 点一条：标成已读，再去那一页。手机上抽屉占满屏，顺手关掉
    const r = NOTE.rows.find(x => x.id === b.dataset.id); if (!r) return; const p = noteRead([r.id]);
    if (matchMedia('(max-width: 47.99rem)').matches) noteOpen(false);
    if (location.hash === r.hash) route(); else location.hash = r.hash; return p;
  },
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches?.('[data-act="note"]')) { e.preventDefault(); e.target.click(); }
  else if (e.key === 'Escape' && !e.defaultPrevented && !layers.length && $('#notices.pf-m-expanded')) noteOpen(false);
});
ON_LOAD.push(noteLoad); ON_LOGOUT.push(() => { Object.assign(NOTE, { rows: null, failed: false, known: null, done: new Set(), shut: new Set() }); NOTE.seq++; });
setInterval(() => { if (D && !document.hidden) noteLoad(); }, 300000);
