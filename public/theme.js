// SPDX-License-Identifier: AGPL-3.0-only
// 主题、深浅色、对比度三样，都是 PatternFly 自带的。选过就记住，放在 head 里先跑，避免打开时闪一下
'use strict';
(() => {
  if (/Mac|iPhone|iPad|iPod/.test(navigator.userAgent)) document.documentElement.classList.add('apple'); // 字体用系统自带的
  const dark = matchMedia('(prefers-color-scheme: dark)'), more = matchMedia('(prefers-contrast: more)');
  // 空的是默认：主题用 PatternFly 原样，深浅色和对比度跟随系统
  const KEYS = { look: ['', 'felt'], theme: ['', 'light', 'dark'], contrast: ['', 'normal', 'high', 'glass'] }, now = {};
  for (const k in KEYS) { let v = ''; try { v = localStorage[k] || ''; } catch { /* 无痕模式可能不让存 */ } now[k] = KEYS[k].includes(v) ? v : ''; }
  const isDark = () => (now.theme ? now.theme === 'dark' : dark.matches);
  const apply = () => {
    const c = document.documentElement.classList;
    c.toggle('pf-v6-theme-dark', isDark()); c.toggle('pf-v6-theme-felt', now.look === 'felt');
    c.toggle('pf-v6-theme-high-contrast', now.contrast ? now.contrast === 'high' : more.matches); c.toggle('pf-v6-theme-glass', now.contrast === 'glass');
    document.dispatchEvent(new Event('themechange'));
  };
  apply(); dark.addEventListener('change', apply); more.addEventListener('change', apply);
  window.isDark = isDark;
  window.themeNow = k => now[k];
  window.setTheme = (k, v) => {
    if (!KEYS[k]?.includes(v)) return; now[k] = v;
    try { localStorage[k] = v; } catch { /* 同上 */ }
    apply();
  };
})();
