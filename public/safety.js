// SPDX-License-Identifier: AGPL-3.0-only
// 安全管理：登录保持多久，多久没动要重新登录，动态码多久问一次。员工和管理员分开设
'use strict';
PAGES.at(-1)[1].splice(3, 0, ['safety', '安全管理', 3]);
const SAFE = { rules: null, choices: null };
const loadSafe = fetchInto('/api/rules', r => { SAFE.rules = r.rules || {}; SAFE.choices = r.choices || null; }, 'safety');
ON_LOGOUT.push(() => { SAFE.rules = SAFE.choices = null; });
const hoursSay = h => (h < 1 ? `${h * 60} 分钟` : h > 24 ? `${h / 24} 天` : `${h} 小时`);
const SAFE_ROWS = {
  stay: ['登录保持多久', '从登录那一刻算，到时间要重新登录。', hoursSay],
  idle: ['多久没用就退出', '一直没点过，到时间要重新登录。', h => (h ? hoursSay(h) : '业务 8 小时，别的不限')],
  otp: ['动态码多久问一次', '同一台设备填对过，这段时间里再登录只要密码。换设备、改密码、被踢下线后，还是要填。', h => (h ? hoursSay(h) : '每次都问')],
};
VIEW.safety = () => {
  if (!SAFE.rules) { queueMicrotask(loadSafe); return head('正在读取', '') + section(`<div class="pf-v6-l-bullseye">${spinner('lg')}</div>`); }
  if (!SAFE.choices) return head('', '') + section(empty('没有读出来', '请稍后刷新页面再试。', '', { size: 'pf-m-sm' }));
  const rows = who => Object.entries(SAFE_ROWS).map(([k, [t, text, say]]) => setRow(t, text, selectBox(SAFE.choices[who][k].map(h => [h, say(h)]), SAFE.rules[who][k], `name="${who}.${k}" ${can('root') ? '' : 'disabled'} aria-label="${who === 'admin' ? '管理员' : '员工'}，${t}"`)));
  return head(can('root') ? '改短马上生效，已经登录的也算。改长从下次登录开始算。' : '只有 root 能改，您可以看。', '') + section(`<form data-safety novalidate>${stack(two(setList('员工', rows('staff')), setList('管理员', rows('admin')), true), can('root') ? actions([btn('保存', 'safety-save', { kind: 'primary' })]) : '')}</form>`);
};
Object.assign(ACT, {
  async 'safety-save'(b) {
    const out = { staff: {}, admin: {} }; for (const s of $$('select', b.closest('form'))) { const [w, k] = s.name.split('.'); out[w][k] = Number(s.value); }
    busy(b, true); try { SAFE.rules = (await call('/api/rules', out)).rules; toast('success', '保存好了'); } finally { if (b.isConnected) busy(b, false); }
  },
});
