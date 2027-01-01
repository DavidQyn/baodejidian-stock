// SPDX-License-Identifier: AGPL-3.0-only
// 动画：换页、页签、列表增删排序时，新旧两份一起动，合成一个动作；慢、快、慢。只动透明度、位移和缩放，随时可以接着点
'use strict';
const MOVE = { calm: matchMedia('(prefers-reduced-motion: reduce)'), ease: 'cubic-bezier(.45, 0, .15, 1)', ms: 360 };
const canMove = () => !MOVE.calm.matches && !document.hidden;
const play = (el, frames, o = {}) => el.animate(frames, { duration: MOVE.ms, easing: MOVE.ease, ...o });
const boxOf = el => el.getBoundingClientRect();

/* ---------- 换页：旧的退下去，新的同时上来 ---------- */
// dir：1 往后一页（新的从下面来），-1 往前一页
function turnTo(main, dir, paint) {
  if (!canMove() || !main) { paint(); return; }
  const at = boxOf(main), top = main.scrollTop, old = [...main.children].filter(x => !x.matches('.foot, .pf-m-sticky-bottom')), ghost = document.createElement('div'); ghost.className = 'pf-v6-c-page__main ghost'; ghost.inert = true; ghost.setAttribute('aria-hidden', 'true');
  ghost.append(...old); paint(); $$('.ghost').forEach(x => x.remove()); // 连着点菜单时，只留最后一份
  for (const x of $$('[id], [data-act], [name]', ghost)) for (const a of ['id', 'data-act', 'name']) x.removeAttribute(a);
  Object.assign(ghost.style, { left: at.left + 'px', top: at.top + 'px', width: at.width + 'px', height: at.height + 'px' }); (main.closest('.pf-v6-c-page') || document.body).append(ghost); ghost.scrollTop = top;
  play(ghost, [{ opacity: 1, translate: '0 0' }, { opacity: 0, offset: .5 }, { opacity: 0, translate: `0 ${-20 * dir}px` }]).finished.finally(() => ghost.remove());
  turning = { at: performance.now(), dir }; comeIn(main, dir); grow(main);
}
// 新的一页上来。数据比页面晚到一点、中途又画了一次时，接着原来的进度往下播，不从头来
let turning = { at: -1e9, dir: 1 };
function comeIn(main, dir, from = 0) { for (const x of main.children) if (!x.matches('.foot, .pf-m-sticky-bottom')) play(x, [{ opacity: 0, translate: `0 ${28 * dir}px` }, { opacity: 0, offset: .2 }, { opacity: 1, translate: '0 0' }]).currentTime = from; }
// 图表的柱子、进度条：换到这一页时长出来
function grow(box) {
  for (const x of $$('.pf-v6-c-progress__indicator', box).slice(0, 40)) play(x, [{ transform: 'scaleX(0)', transformOrigin: 'left' }, { transform: 'scaleX(1)', transformOrigin: 'left' }], { duration: 600 });
  $$('.chart-svg [data-bar]', box).forEach((x, i) => play(x, [{ transform: 'scaleY(0)', transformOrigin: 'bottom', transformBox: 'fill-box' }, { transform: 'scaleY(1)', transformOrigin: 'bottom', transformBox: 'fill-box' }], { duration: 480, delay: Math.min(i * 12, 240), fill: 'backwards' }));
}
// 登录以后：登录框淡出，页头、菜单、正文同时就位
function arrive(login) {
  if (!canMove()) return;
  if (login) { login.inert = true; login.classList.add('ghost', 'ghost-all'); for (const x of $$('[id], [data-act], [data-auth], [name]', login)) for (const a of ['id', 'data-act', 'data-auth', 'name']) x.removeAttribute(a); document.body.append(login); play(login, [{ opacity: 1, scale: 1 }, { opacity: 0, scale: 1.02 }]).finished.finally(() => login.remove()); }
  const go = (s, from) => { const x = $(s); if (x) play(x, [{ opacity: 0, translate: from }, { opacity: 1, translate: '0 0' }], { duration: 480 }); };
  go('.pf-v6-c-masthead', '0 -16px'); go('.pf-v6-c-page__sidebar-main', '-16px 0'); go('.pf-v6-c-page__main-container', '0 28px');
}

/* ---------- 同一页里重画：行、页签、数字从原来的位置变过去 ---------- */
const rowsOf = () => $$('#main tbody > tr, #main .pf-v6-c-data-list__item').slice(0, 120);
function keyed(list) { const seen = new Map(); return list.map(x => { const t = (x.querySelector('[data-id], [data-no]')?.outerHTML.match(/data-(?:id|no)="[^"]*"/)?.[0] || x.textContent.slice(0, 60)), n = (seen.get(t) || 0) + 1; seen.set(t, n); return [t + '#' + n, x]; }); }
const numsOf = x => $$('.pf-v6-m-tabular-nums', x);
// 数字滚到新的数
function roll(el, from) {
  const text = el.textContent, to = Number(text.replaceAll(',', '')); from = Number(from.replaceAll(',', '')); if (!Number.isFinite(to) || !Number.isFinite(from) || to === from) return; const t0 = performance.now(), whole = Number.isInteger(to) && Number.isInteger(from);
  const step = t => { const p = Math.min(1, (t - t0) / 500), e = p < .5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2, v = from + (to - from) * e; if (!el.isConnected) return; if (p >= 1) { el.textContent = text; return; } el.textContent = fmt(whole ? Math.round(v) : Math.round(v * 100) / 100); requestAnimationFrame(step); }; requestAnimationFrame(step);
}
function shift(paint) {
  if (!canMove() || !$('#main')) { paint(); return; }
  const gone = performance.now() - turning.at; if (gone < MOVE.ms) { paint(); comeIn($('#main'), turning.dir, gone); grow($('#main')); return; }
  const H = innerHeight, near = b => b.bottom > -200 && b.top < H + 200, old = new Map(keyed(rowsOf()).map(([k, x]) => [k, [boxOf(x), numsOf(x).map(n => n.textContent)]])), tabs = $$('#main .pf-v6-c-tabs__item.pf-m-current .pf-v6-c-tabs__link').map(boxOf), cards = new Map($$('#main .pf-v6-c-card').map(c => [$('h2, h3', c)?.textContent, numsOf(c).map(n => n.textContent)]));
  paint(); const now = keyed(rowsOf()), all = now.map(([k, x]) => [x, boxOf(x), old.get(k)]), same = all.filter(a => a[2]).length;
  // 一行都对不上（翻页、换了筛选）：整块轻轻换过去，不一行一行飞
  for (const [x, b, o] of all) {
    if (!near(b)) continue;
    if (!o) { if (old.size) play(x, [{ opacity: 0, ...(same ? { translate: '0 -8px' } : {}) }, { opacity: 1, translate: '0 0' }], { duration: same ? MOVE.ms : 200 }); continue; }
    const d = Math.max(-240, Math.min(240, o[0].top - b.top)); if (Math.abs(d) > 1) { const backgroundColor = 'var(--pf-t--global--background--color--primary--default)'; play(x, [{ translate: `0 ${d}px`, backgroundColor }, { translate: '0 0', backgroundColor }]); } // 有底色，交错时字不会叠在一起
    numsOf(x).forEach((n, i) => o[1][i] !== undefined && o[1][i] !== n.textContent && roll(n, o[1][i]));
  }
  for (const c of $$('#main .pf-v6-c-card')) { const o = cards.get($('h2, h3', c)?.textContent); if (o) numsOf(c).forEach((n, i) => o[i] !== undefined && o[i] !== n.textContent && roll(n, o[i])); }
  $$('#main .pf-v6-c-tabs__item.pf-m-current .pf-v6-c-tabs__link').forEach((x, i) => tabFrom(x, tabs[i]));
}
// 页签下面那条线，从上一个滑到这一个
function tabFrom(x, from) {
  const b = boxOf(x); if (!from || !b.width || Math.abs(from.top - b.top) > 4 || Math.abs(from.left - b.left) < 1 || !canMove()) return;
  play(x, [{ transform: `translateX(${from.left - b.left}px) scaleX(${from.width / b.width})`, transformOrigin: 'left' }, { transform: 'none', transformOrigin: 'left' }], { pseudoElement: '::after' });
}
// 左边菜单的白底，从上一项滑到这一项
function navFrom(paint) {
  const old = $('.pf-v6-c-nav__link.pf-m-current'), from = old && boxOf(old), bar = $('.pf-v6-c-nav'); bar?.classList.add('sliding'); paint(); const x = $('.pf-v6-c-nav__link.pf-m-current'); if (!from?.width || !x || x === old || !canMove()) { if (!$('.nav-slide')) bar?.classList.remove('sliding'); return; }
  const nav = x.closest('.pf-v6-c-nav'), look = getComputedStyle(x), n = boxOf(nav), b = boxOf(x); $$('.nav-slide', nav).forEach(e => e.remove()); const s = document.createElement('span'); s.className = 'nav-slide'; Object.assign(s.style, { left: b.left - n.left + 'px', top: b.top - n.top + 'px', width: b.width + 'px', height: b.height + 'px', borderRadius: look.borderRadius }); nav.prepend(s);
  const li = x.closest('.pf-v6-c-nav__item'); if (li) li.animate([{ transform: `translateY(${from.top - b.top}px)` }, { transform: 'none' }], { duration: MOVE.ms, easing: MOVE.ease, pseudoElement: '::before' });
  play(s, [{ translate: `0 ${from.top - b.top}px` }, { translate: '0 0' }]).finished.finally(() => { s.remove(); if (!$('.nav-slide', nav)) nav.classList.remove('sliding'); });
}
// 分步填写：下一步从右边来，上一步从左边来
function stepIn(L, step) { const was = L.at; L.at = step; if (was === undefined || was === step || !canMove()) return; const x = $('.pf-v6-c-wizard__main-body', L.el); if (x) play(x, [{ opacity: 0, translate: `${step > was ? 32 : -32}px 0` }, { opacity: 1, translate: '0 0' }]); }

/* ---------- 按下去有反应 ---------- */
document.addEventListener('pointerdown', e => {
  const b = e.target.closest?.('.pf-v6-c-button:not(.pf-m-inline), .pf-v6-c-menu-toggle, .pf-v6-c-data-list__item.pf-m-clickable'); if (!b || b.disabled || !canMove()) return; const small = b.matches('.pf-v6-c-data-list__item') ? .985 : .96;
  const a = b.animate([{ scale: small }], { duration: 90, easing: 'ease-out', fill: 'forwards' }), up = () => { removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true); a.cancel(); if (b.isConnected) b.animate([{ scale: small }, { scale: 1 }], { duration: 220, easing: 'cubic-bezier(.2, 0, 0, 1)' }); };
  addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
}, { passive: true });
