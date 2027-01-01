// SPDX-License-Identifier: AGPL-3.0-only
// 新密码的规矩。提示、提交前检查、自动生成都用 passRules 这一处。后台收不到原始密码，只能在这里查
'use strict';
const PASS_COMMON = ['password', 'passw0rd', 'p@ssw0rd', 'iloveyou', 'welcome', 'sunshine', 'princess', 'football', 'baseball', 'superman', 'letmein', 'administrator', 'admin', 'login', 'master', 'dragon', 'monkey', 'woaini', 'woaiwojia', 'nihao', 'mima', 'zhongguo', 'changeme', 'abc', '5201314', '1314520', '147258', '159357', '1q2w3e', 'q1w2e3', '1qaz2wsx', 'qazwsx'];
const PASS_ROWS = ['01234567890', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const passClean = s => String(s ?? '').normalize('NFKC').toLowerCase();
// 四个连着的（正着或倒着）或者一样的
function passRun(s) {
  const c = [...s];
  for (let i = 0; i + 4 <= c.length; i++) {
    const w = c.slice(i, i + 4), t = w.join(''), back = w.slice().reverse().join('');
    if (w.every(x => x === w[0]) || PASS_ROWS.some(r => r.includes(t) || r.includes(back))) return true;
  }
  return /(.{2,5})\1\1/u.test(s); // 一小段来回抄，比如 ababab
}
// 返回 [{text, bad, ok}]：bad 是没通过时怎么说
function passRules(pass, name) {
  const s = passClean(pass), who = passClean(name).trim(), chars = [...String(pass ?? '').normalize('NFKC')].length;
  // 去掉常见的那几个词，剩下太短，就还是常见密码
  const left = PASS_COMMON.slice().sort((a, b) => b.length - a.length).reduce((t, w) => t.replaceAll(w, ''), s);
  const common = /^\d*$/.test(s) || new Set(s).size < 5 || (left !== s && [...left.replace(/[^\p{L}\p{N}]/gu, '')].length < 6);
  const mine = (who.length >= (/^[\x00-\x7f]*$/.test(who) ? 3 : 2) && s.includes(who)) || s.includes('宝德') || /baode/.test(s.replace(/[^a-z]/g, ''));
  return [
    { text: '至少 10 个字符', bad: '至少要 10 个字符', ok: chars >= 10 },
    { text: '不是纯数字，也不是常见密码', bad: '这个密码太常见，或者全是数字', ok: !common },
    { text: '没有连着或重复的 4 个字符，比如 1234、aaaa', bad: '不要用连着或重复的 4 个字符', ok: !passRun(s) },
    { text: '不包含用户名、宝德或 baode', bad: '不要包含用户名、宝德或 baode', ok: !mine },
  ];
}
// 都符合以后，再看有多难猜
function passLevel(pass) {
  const s = String(pass).normalize('NFKC'), pool = (/[a-z]/.test(s) ? 26 : 0) + (/[A-Z]/.test(s) ? 26 : 0) + (/\d/.test(s) ? 10 : 0) + (/[\x20-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/.test(s) ? 20 : 0) + (/[^\x00-\x7f]/.test(s) ? 500 : 0);
  const bits = [...s].length * Math.log2(pool || 1) * Math.min(1, new Set(s).size / 8);
  return bits < 55 ? ['弱', 'warning'] : bits < 72 ? ['中等', 'success'] : ['强', 'success'];
}
// 四段、每段四个，去掉容易看错的 0 O 1 l I。用系统的安全随机数，超出范围的丢掉，免得有的字出现得多
function passMake(name) {
  const set = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789', top = 256 - 256 % set.length;
  for (;;) {
    let s = ''; while (s.length < 16) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < top && s.length < 16) s += set[b % set.length];
    const p = s.match(/.{4}/g).join('-'); if (passRules(p, name).every(r => r.ok)) return p;
  }
}

/* ---------- 页面上的部分，照官方的密码强度示例 ---------- */
const passItem = (r, state) => `<div class="pf-v6-c-helper-text__item pf-m-${state} pf-m-dynamic" data-state="${state}"><span class="pf-v6-c-helper-text__item-icon">${icon({ indeterminate: 'dash', success: 'success', error: 'danger' }[state])}</span><span class="pf-v6-c-helper-text__item-text"><span class="pf-v6-screen-reader">${{ indeterminate: '要求：', success: '已符合：', error: '还不符合：' }[state]}</span>${esc(r.text)}</span></div>`;
// name：给谁设的密码。表单里有“用户名”那一项时，以那一项为准
function newPassFields(title = '密码', name = '') {
  const id = newId(), at = 'autocomplete="new-password" maxlength="200" autocapitalize="off" spellcheck="false"', star = '&nbsp;<span class="pf-v6-c-form__label-required" aria-hidden="true">*</span>';
  return `<div class="pf-v6-c-form__group"><div class="pf-v6-c-form__group-label pf-m-info"><div class="pf-v6-c-form__group-label-main"><label class="pf-v6-c-form__label" for="${id}"><span class="pf-v6-c-form__label-text">${esc(title)}</span>${star}</label></div><div class="pf-v6-c-form__group-label-info" data-pass-level aria-live="polite"></div></div><div class="pf-v6-c-form__group-control"><div class="pf-v6-c-input-group"><div class="pf-v6-c-input-group__item pf-m-fill"><span class="pf-v6-c-form-control pf-m-required"><input type="password" id="${id}" name="pass" required ${at} data-new-pass="${esc(name)}" aria-describedby="${id}-h"></span></div><div class="pf-v6-c-input-group__item">${iconBtn('eye', 'eye', '显示密码', { kind: 'control' })}</div><div class="pf-v6-c-input-group__item">${btn('生成一个', 'pass-make', { kind: 'control' })}</div></div><div class="pf-v6-c-form__helper-text" id="${id}-h" data-keep aria-live="polite"><div class="pf-v6-c-helper-text">${passRules('').map(r => passItem(r, 'indeterminate')).join('')}</div></div></div></div>`
    + field('pass2', '再填一次', { need: 1, type: 'password', attrs: at + ' data-miss="请把密码再填一次"' });
}
const passFor = el => { const n = $('input[name="name"]', el.form); return n ? n.value : el.dataset.newPass; };
function passLive(el) {
  const v = el.value, rules = passRules(v, passFor(el)), box = $('.pf-v6-c-helper-text', el.closest('.pf-v6-c-form__group-control'));
  rules.forEach((r, i) => { const state = !v ? 'indeterminate' : r.ok ? 'success' : 'error', now = box.children[i]; if (now.dataset.state !== state) now.outerHTML = passItem(r, state); }); // 变了的才换，读屏软件不会每个字都念一遍
  const lv = $('[data-pass-level]', el.closest('.pf-v6-c-form__group')), [t, k] = v && rules.every(r => r.ok) ? passLevel(v) : ['', ''];
  if (lv.dataset.t !== t) { lv.dataset.t = t; lv.innerHTML = t ? `<div class="pf-v6-c-helper-text"><div class="pf-v6-c-helper-text__item pf-m-${k}"><span class="pf-v6-c-helper-text__item-icon">${icon(k)}</span><span class="pf-v6-c-helper-text__item-text"><span class="pf-v6-screen-reader">密码强度：</span>${t}</span></div></div>` : ''; }
}
// 提交前检查，和上面的提示用同一份规矩
const checkNewPass = name => v => ({
  pass: passRules(v.pass, v.name ?? name).find(r => !r.ok)?.bad,
  pass2: v.pass !== v.pass2 && '两次填的不一样',
});
