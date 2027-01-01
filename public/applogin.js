// SPDX-License-Identifier: AGPL-3.0-only
// 桌面版点“快速登录”会打开这里，网址带着 ?app=。登录好了就问一句，点“允许”回到桌面版
'use strict';
// 手机上不问：手机里别的应用可以登记同样的网址，把登录骗走。iPad 的网页自称是 Mac，所以也看触摸屏
const APP_PHONE = /iPhone|iPad|Android|Mobile/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
let appProof = /^[0-9a-f]{64}$/.exec(new URLSearchParams(location.search).get('app') || '')?.[0] || '';
ON_LOAD.push(() => {
  if (!appProof || APP_PHONE || layers.length) return; const proof = appProof; appProof = ''; history.replaceState(null, '', location.pathname + location.hash); // 免得刷新又问
  formModal('让桌面版登录？', `<p>这台电脑上的桌面版会用<strong>${esc(D.me.name)}</strong>的身份登录。</p><p>刚才不是您自己点的“快速登录”，就不要允许。</p>`, '允许', async (v, f, L) => {
    const url = 'baodejidian://login?code=' + (await call('/api/app/allow', { proof })).code;
    DONE(L, '好了，请看桌面版'); location.href = url;
  });
});
