// SPDX-License-Identifier: AGPL-3.0-only
// 说明（PatternFly Tooltip）：鼠标停一下、键盘走到、手机上点问号，就显示
// 两种来源：只有图标的按钮，用它给读屏软件的名字；写了 data-tip 的，用 data-tip
'use strict';
const TIP = { el: null, on: null, timer: 0 };
const tipTarget = n => { const t = n?.closest?.('[data-tip], button[aria-label], a[aria-label]'); return t && (t.dataset.tip || !t.innerText.trim()) && t.getAttribute('aria-expanded') !== 'true' ? t : null; };
function tipHide() {
  clearTimeout(TIP.timer); TIP.el?.remove(); if (TIP.on?.getAttribute('aria-describedby') === 'tip') TIP.on.removeAttribute('aria-describedby'); TIP.el = TIP.on = null;
}
function tipShow(t) {
  tipHide(); if (!t.isConnected || t.closest('[inert]')) return; const text = t.dataset.tip || t.getAttribute('aria-label'), el = document.createElement('div'); if (!text) return;
  el.className = 'pf-v6-c-tooltip pf-m-top tip'; el.id = 'tip'; el.setAttribute('role', 'tooltip'); el.innerHTML = `<div class="pf-v6-c-tooltip__arrow"></div><div class="pf-v6-c-tooltip__content">${esc(text)}</div>`; document.body.append(el);
  // 放在上面，上面放不下就放下面；左右不出屏幕，箭头还指着按钮
  const r = t.getBoundingClientRect(), W = document.documentElement.clientWidth, w = el.offsetWidth, h = el.offsetHeight, up = r.top > h + 16, x = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, W - w - 8));
  if (!up) { el.classList.replace('pf-m-top', 'pf-m-bottom'); }
  el.style.left = x + 'px'; el.style.top = (up ? r.top - h - 12 : r.bottom + 12) + 'px'; $('.pf-v6-c-tooltip__arrow', el).style.left = r.left + r.width / 2 - x + 'px';
  if (t.dataset.tip) t.setAttribute('aria-describedby', 'tip'); TIP.el = el; TIP.on = t;
}
document.addEventListener('pointerover', e => {
  if (e.pointerType === 'touch') return; const t = tipTarget(e.target); if (t === TIP.on) return; const quick = !!TIP.el; tipHide();
  if (t) { TIP.on = t; TIP.timer = setTimeout(() => tipShow(t), quick ? 60 : 400); }
});
document.addEventListener('focusin', e => { const t = tipTarget(e.target); if (t && t.matches(':focus-visible') && !t.closest('.pf-v6-c-modal-box__close')) tipShow(t); });
document.addEventListener('focusout', tipHide); document.addEventListener('scroll', () => TIP.el && tipHide(), true); addEventListener('resize', tipHide); document.addEventListener('keydown', e => { if (e.key === 'Escape') tipHide(); });
document.addEventListener('pointerdown', () => { clearTimeout(TIP.timer); });
document.addEventListener('click', e => { const t = e.target.closest('[data-tip]'), same = t && TIP.el && TIP.on === t; if (t?.hasAttribute('data-tip-tap')) { if (!same) tipShow(t); } else tipHide(); });
// 标题旁边的小问号，手机上也能点
const tipMark = text => `<button class="pf-v6-c-button pf-m-no-padding pf-m-plain" type="button" aria-label="说明" data-tip="${esc(text)}" data-tip-tap><span class="pf-v6-c-button__icon">${icon('help')}</span></button>`;
