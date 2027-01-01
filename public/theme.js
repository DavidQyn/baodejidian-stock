// SPDX-License-Identifier: GPL-2.0-only
// 跟随系统深浅色，选过就记住。放在 head 里先跑，避免打开时闪一下
'use strict';
(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  let saved = null;
  try { saved = localStorage.theme; } catch { /* 无痕模式可能不让存 */ }
  const isDark = () => (saved ? saved === 'dark' : system.matches);
  const apply = () => {
    document.documentElement.classList.toggle('pf-v6-theme-dark', isDark());
    document.dispatchEvent(new Event('themechange'));
  };
  apply();
  system.addEventListener('change', apply);
  window.isDark = isDark;
  window.themeNow = () => saved || '';
  // light、dark，空的就是跟随系统
  window.setTheme = v => {
    saved = v || null;
    try { if (v) localStorage.theme = v; else localStorage.removeItem('theme'); } catch { /* 同上 */ }
    apply();
  };
})();
