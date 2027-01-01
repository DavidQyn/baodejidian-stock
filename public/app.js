// SPDX-License-Identifier: AGPL-3.0-only
// 库存管理的页面逻辑。界面零件在 ui.js，接口约定在 API.md
'use strict';

/* ---------- 状态 ---------- */
let D = null;            // 后台给的数据，null 表示没登录
let page = 'home', subId = ''; // 地址 #orders/12 里，page 是 orders，subId 是 12
const LIST = {           // 各个列表的筛选、排序、翻页
  items: { q: '', cat: '', st: '', sort: 'code', dir: 1, page: 1, per: 20 },
  count: { q: '', cat: '', sort: 'code', dir: 1, page: 1, per: 50 },
  moves: { q: '', type: '', from: '', to: '', page: 1, per: 50 },
  audit: { q: '', when: '', who: '', act: '', dev: '', from: '', to: '', page: 1, per: 20 },
};
const M = { rows: null, more: false };          // 已经读到的出入库记录
const C = { vals: {}, err: {}, key: newKey(), sent: false }; // 盘点填的数：vals[物料] = {v 填的, book 填的时候账面是多少}
const ON_LOGOUT = [];     // 各个模块退出时要清掉的东西
const ON_LOAD = [];       // 数据更新后要跟着做的事
let mine = null, users = null, audit = null, pickedBackup = null;

const TYPES = { in: '入库', out: '出库', count: '盘点', void: '冲销' };
const COLOR = { in: 'green', out: 'blue', count: 'purple', void: 'orange' };
const ROLES = { staff: '仓管', sales: '业务', viewer: '只看', admin: '管理员' };
const ROLE_OPTIONS = [['staff', '仓管：能入库、出库、盘点，能更新订单进度'], ['sales', '业务：管订单、客户、报价、合同，能看价格'], ['viewer', '只看：不能改任何东西'], ['admin', '管理员：日常的都能做，要紧的事要 root 批准']];
const roleOptions = () => ROLE_OPTIONS.filter(x => x[0] !== 'admin' || can('root')), mayEdit = u => u.id === D.me.id || (can('root') ? !u.root : u.role !== 'admin');
const PARTY = { 采购入库: '供应商', 客户来料: '客户', 成品发货: '客户', 退客户料: '客户' };
const PAGES = [ // [地址, 名称, 至少要什么权限]
  ['仓库', [['home', '总览', 1], ['items', '库存', 1], ['moves', '出入库记录', 1], ['count', '盘点', 2]]],
  // 模块在自己的文件里往这里加，例如 PAGES.splice(1, 0, ['订单', [['orders', '订单进度', 'order']]])
  ['设置', [['me', '我的账号', 1], ['users', '账号管理', 3], ['cats', '物料类别', 3], ['audit', '安全记录', 3], ['backup', '备份和恢复', 3]]],
];
// 数字是老写法：1 能看，2 能改库存，3 管理员；也可以直接写权限名，见 src/lib.js 的 CAPS
const can = n => D.me.caps.includes({ 1: 'stock', 2: 'stock.w', 3: 'admin' }[n] || n);
const item = id => D.items.find(i => i.id === Number(id));
const low = i => !i.off && i.min > 0 && i.qty < i.min;
// 物料状态只有这四种，每种物料只算一种，各页都用它
const ITEM_ST = { ok: ['正常', 'success'], low: ['不足', 'warning'], out: ['没有了', 'danger'], off: ['已停用', ''] };
const stOf = i => (i.off ? 'off' : !i.qty ? 'out' : low(i) ? 'low' : 'ok');
const stLabel = i => { const [t, k] = ITEM_ST[stOf(i)]; return k ? status(t, k) : label(t); };
const active = () => D.items.filter(i => !i.off);

/* ---------- 和后台说话 ---------- */
const SITE = 'https://davidqyn.github.io/baodejidian-ws/'; // 公司官网，换域名只改这里
const NET = '连不上服务器，请检查网络后再点一次。填的内容还在，不会重复记。';
// own：密码、动态码这类接口，401 可能只是填错，不当作登录过期
async function call(url, body, own, auto) {
  let r;
  const o = { signal: AbortSignal.timeout(30000), headers: { Accept: 'application/json', ...(auto ? { 'X-Auto': '1' } : {}) } }; // auto：页面自己定时刷新的，不算有人在用
  if (body !== undefined) { o.method = 'POST'; o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); }
  try { r = await fetch(url, o); } catch { throw Object.assign(new Error(NET), { net: true, unsure: true }); }
  newVersion(r.headers.get('X-Version'));
  const out = await r.json().catch(() => null);
  if (r.ok && out) return out;
  if (out?.need === 'sure') { await askSure(); return call(url, body, own); }
  if (out?.need === 'ask') return askRoot(out.say, url, body); // 要 root 批准的
  const e = Object.assign(new Error(out?.error || '服务器没有正常回应，请稍后再点一次。填的内容还在，不会重复记。'), { field: out?.field, item: out?.item, otp: out?.otp, need: out?.need, status: r.status, unsure: r.status >= 500 });
  if (r.status === 401 && D && !own) { e.message = '登录过期了，请重新登录后再点一次。'; sessionGone(); }
  throw e;
}
// 后台换了新版本，页面还是旧的：提示点一下更新。关掉就不再提，等下一个新版本
let version = null;
function newVersion(v) {
  if (!v || v === version) return;
  if (version) { $('#new-version')?.remove(); stay('new-version', '有新版本', `${btn('更新', 'reload', { kind: 'link', cls: 'pf-m-inline' })}`); }
  version = v;
}
// 导出和备份：先读下来再存，出错时能说清楚原因
// 要紧的事，先确认是本人。确认过 10 分钟内不再问；关掉就当不做了
function askSure() {
  return new Promise((done, stop) => {
    const no = Object.assign(new Error('没有确认，所以没有做'), { status: 403 });
    const L0 = formModal('请确认是您本人', `<p>这件事比较要紧，先填一次密码。</p>${keyButton('用通行密钥确认')}${NOW_PASS('密码')}${D.me.otp ? field(...CODE_FIELD) : ''}`, '确认', async (v, f, L) => {
      await call('/api/confirm', { pass: await own(v.old), ...(D.me.otp ? { code: num(v.code) } : {}) }, true).catch(e => { throw Object.assign(e, { field: e.field === 'pass' ? 'old' : e.field }); }); L.onclose = done; close(L);
    }, { check: D.me.otp ? checkCode('code') : null, onclose: () => stop(no) });
    L0.passkey = async () => { await call('/api/passkey/confirm', await signKey(), true); L0.onclose = done; close(L0); };
  });
}
async function download(url, fallback) {
  let r; try { r = await fetch(url); } catch { throw new Error('连不上服务器，请检查网络后再试。'); }
  if (!r.ok) { const o = await r.json().catch(() => ({})); if (o.need === 'sure') { await askSure(); return download(url, fallback); } if (r.status === 401) sessionGone(); throw new Error(o.error || '没有下载成功，请稍后再试。'); }
  let blob; try { blob = await r.blob(); } catch { throw new Error('没有下载完整，请再点一次。'); }
  const name = /filename\*=UTF-8''([^;]+)/i.exec(r.headers.get('content-disposition') || ''); saveBlob(blob, name ? decodeURIComponent(name[1]) : fallback);
}
function saveBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

/* ---------- 密码：只在浏览器里算，原始密码不发出去，也不存 ---------- */
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const ITER = 600000; // 设新密码时算这么多次。以后可以调高，老密码按各自存的次数算
async function stretch(password, salt, iter) {
  if (!globalThis.crypto?.subtle) throw new Error('这个网址不安全，不能登录。请用 https 开头的网址打开。');
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  return b64url(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Uint8Array.from(salt.match(/../g), h => parseInt(h, 16)), iterations: iter }, k, 256));
}
// 登录、核对现在的密码用
async function deriveKey(name, password) {
  const { salt, iter } = await call('/api/salt', { name: name.trim() });
  if (!/^([0-9a-f]{2})+$/i.test(salt) || !(iter > 0)) throw new Error('服务器没有正常回应，请稍后再试');
  return stretch(password, salt, iter);
}
// 设新密码用：盐每次随机
async function freshKey(password) {
  const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join(''); return `${ITER}.${salt}.${await stretch(password, salt, ITER)}`;
}
const OTP_FIELD = ['otp', '动态码', { need: 1, help: '打开手机上的动态码 App，填现在显示的 6 位数字。', attrs: 'inputmode="numeric" autocomplete="one-time-code" maxlength="7"' }];
const CODE_FIELD = ['code', ...OTP_FIELD.slice(1)];
const checkCode = k => v => ({ [k]: !/^\d{6}$/.test(num(v[k])) && '要填 6 位数字' });

/* ---------- 打开、登录 ---------- */
async function load(auto) { D = await call('/api/data', undefined, false, auto); D.at = new Date(); draw(); ON_LOAD.forEach(f => f()); }
async function start() {
  closeAll(); $('#app').innerHTML = `<div class="pf-v6-l-bullseye">${spinner('xl')}</div>`;
  try { await load(); return; } catch (e) { if (e.net) return offline(); if (e.need) return step(e.need); }
  try {
    const s = await call('/api/status');
    if (!s.ready) notReady(); else if (s.old) offline('这个数据库是早期试用版建的，和现在的版本对不上。请在 Cloudflare 上换一个新的数据库。'); else authPage(s.locked ? 'unlock' : s.setup ? 'setup' : 'login');
  } catch (e) { offline(e.net ? '' : e.message); }
}
// 登录了但还不能用：先换初始密码，管理员再开动态码
async function step(need, hold) {
  D = null; try {
    hold ??= { name: (await call('/api/me')).name };
    if (need === 'pass') return authPage('newpass', hold);
    authPage(hold.key ? 'scan' : 'ask', hold.key ? { ...hold, ...await call('/api/otp/new', { pass: hold.key }) } : hold);
  } catch (e) { offline(e.message); }
}
const fullPage = html => { document.title = '库存管理 · 宝德机电'; $('#app').innerHTML = `<div class="pf-v6-l-bullseye">${html}</div>`; };
const offline = msg => fullPage(empty('打不开库存管理', esc(msg || '连不上服务器，请检查网络。'), btn('再试一次', 'reload', { kind: 'primary' }), { kind: 'warning', icon: 'warning' }));
// 只能看、能复制的一串字
const copyBox = (value, title, hide) => `<div class="pf-v6-c-clipboard-copy pf-m-readonly"><div class="pf-v6-c-clipboard-copy__group"><span class="pf-v6-c-form-control pf-m-readonly"><input readonly${hide ? ' type="password" autocomplete="off"' : ''} aria-label="${esc(title)}" value="${esc(value)}"></span>${iconBtn('copy', 'copy', '复制', { kind: 'control' })}</div></div>`;
const copyRow = (value, title, help, hide) => `<div class="pf-v6-c-form__group"><div class="pf-v6-c-form__group-label"><span class="pf-v6-c-form__label"><span class="pf-v6-c-form__label-text">${esc(title)}</span></span></div><div class="pf-v6-c-form__group-control">${copyBox(value, title, hide)}${help ? helper(newId(), help) : ''}</div></div>`;
// 密钥在浏览器里随机生成，不发出去。刷新就换一组。用圆点盖住，免得截图时带出去
function notReady() {
  const make = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
  loginShell('部署还没完成', '还差密钥。下面两串是刚刚在您的浏览器里随机生成的，请点右边的按钮，复制到 Cloudflare 的“变量和机密”里，类型选“机密”。', `<form class="pf-v6-c-form" novalidate>${copyRow(make(48), 'PEPPER', '主密钥。请同时存一份到密码管理器里，以后不要改。', true)}${copyRow(make(15), 'SETUP_CODE', '安装码，建管理员时要填一次。', true)}<div class="pf-v6-c-form__group pf-m-action">${btn('设好了，刷新', 'reload', { kind: 'primary block' })}</div></form>`, '', '这一页刷新后会换一组新的，请两串都存好再刷新。');
}

const brand = (size, plain) => `<span class="pf-v6-c-brand pf-v6-l-flex pf-m-align-items-center pf-m-space-items-sm pf-m-nowrap"><img class="pf-v6-l-flex__item" src="/favicon.svg" alt="" width="${size === 'lg' ? 28 : 40}" height="${size === 'lg' ? 28 : 40}"><span class="pf-v6-l-flex__item pf-v6-c-title pf-m-${size} pf-v6-u-text-nowrap">宝德机电${plain ? '' : ' 库存管理'}</span></span>`;
// 登录页的外框：标题、一句话、内容、下面的链接、页脚
function loginShell(title, desc, body, band, foot) {
  $('#app').innerHTML = `<div class="pf-v6-c-login"><div class="pf-v6-c-login__container"><header class="pf-v6-c-login__header"><div class="pf-v6-c-brand pf-v6-l-stack pf-m-gutter"><div class="pf-v6-l-stack__item"><img class="joint" src="/joint-row-light.svg" alt="宝德机电 × David Qiu"></div><div class="pf-v6-l-stack__item"><p class="pf-v6-c-title pf-m-4xl">库存管理系统</p></div></div></header>
    <main class="pf-v6-c-login__main"><div class="pf-v6-c-login__main-header"><h1 class="pf-v6-c-title pf-m-3xl">${title}</h1><p class="pf-v6-c-login__main-header-desc">${esc(desc)}</p></div>
    <div class="pf-v6-c-login__main-body">${body}</div>${band ? `<div class="pf-v6-c-login__main-footer"><div class="pf-v6-c-login__main-footer-band">${band.map(x => `<p class="pf-v6-c-login__main-footer-band-item">${x}</p>`).join('')}</div></div>` : ''}</main>
    <footer class="pf-v6-c-login__footer"><p>${foot}</p><ul class="pf-v6-c-list pf-m-inline" role="list"><li>${outLink(REPO, '源代码')}</li><li>${outLink(`${REPO}/blob/main/LICENSE`, 'AGPL-3.0')}</li><li>${outLink(SITE, '公司官网')}</li></ul></footer></div></div>`;
  document.title = title + ' · 宝德机电库存管理系统';
}
const RECOVERY_FIELD = help => field('recovery', '恢复码', { need: 1, help, attrs: 'autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="60"' });
/* 登录页。mode：login 登录，setup 建第一个管理员，otp 填动态码，code 抄恢复码，recover 用恢复码重设密码，unlock 主密钥不对时重新接上。hold 里是等动态码时暂存的钥匙 */
function authPage(mode, hold) {
  const [title, desc] = {
    login: ['登录', '员工和管理员都在这里登录。'],
    setup: ['建管理员账号', '第一次使用，先建一个管理员。其他人的账号，登录后再加。'],
    otp: ['填动态码', `${hold?.name || ''}开了动态码，还差这一步。`],
    code: ['抄下恢复码', '账号建好了。请把恢复码抄在纸上，或者存进密码管理器。它只显示这一次。'],
    recover: ['用恢复码重设', '管理员忘了密码、丢了手机时用。员工忘了密码，请找管理员。'],
    newpass: ['换掉初始密码', `${hold?.name || ''}，现在的密码是管理员设的，请换成只有您知道的。`],
    ask: ['开启动态码', '管理员什么都能改，所以必须开动态码。先填一次密码。'],
    scan: ['开启动态码', '管理员必须开。请在手机上装一个动态码 App，比如 Microsoft Authenticator。'],
    unlock: ['主密钥对不上', '这个数据库是用另一把主密钥（PEPPER）建的。为了保护数据，现在什么都不能改。'],
  }[mode];
  const body = {
    login: () => field('name', '用户名', { need: 1, value: hold?.name, attrs: 'autocomplete="username" maxlength="20" autocapitalize="off" spellcheck="false" autofocus' })
      + field('pass', '密码', { need: 1, type: 'password', attrs: 'autocomplete="current-password" maxlength="200"' }),
    setup: () => field('code', '安装码', { need: 1, help: '部署时设的 SETUP_CODE，用来确认是您本人。', attrs: 'autocomplete="off" autocapitalize="off" spellcheck="false" autofocus' })
      + field('name', '用户名', { need: 1, attrs: 'autocomplete="username" maxlength="20" autocapitalize="off" spellcheck="false"' }) + newPassFields(),
    otp: () => field(OTP_FIELD[0], OTP_FIELD[1], { ...OTP_FIELD[2], attrs: OTP_FIELD[2].attrs + ' autofocus' }),
    code: () => codeFields(hold.code),
    recover: () => field('name', 'root 用户名', { need: 1, attrs: 'autocomplete="username" maxlength="20" autocapitalize="off" spellcheck="false" autofocus' }) + RECOVERY_FIELD('建第一个账号时抄下的那 6 组字符。别的管理员忘了密码，请 root 重设。') + newPassFields('新密码'),
    newpass: () => (hold.key ? '' : NOW_PASS('现在的密码')) + newPassFields('新密码', hold.name),
    ask: () => NOW_PASS('密码'),
    scan: () => otpSteps(hold),
    unlock: () => `<div class="pf-v6-c-form__group"><p>如果 PEPPER 是不小心改的，在 Cloudflare 上改回原来的就好，不用填下面这个。原来的找不到了，再用恢复码。</p></div>` + RECOVERY_FIELD('填对后，数据会改用现在的 PEPPER，账号和密码都不变。'),
  }[mode]();
  const band = { login: ['忘了密码？请找管理员重设。', `管理员自己忘了？${btn('用恢复码重设', 'auth-recover', { kind: 'link inline' })}`], recover: [btn('回到登录', 'auth-back', { kind: 'link inline' })] }[mode];
  loginShell(title, desc, `<form class="pf-v6-c-form" novalidate data-auth="${mode}"><div class="pf-v6-c-form__helper-text" data-err aria-live="polite" hidden></div>${body}<div class="pf-v6-c-form__group pf-m-action">${btn({ setup: '建好账号', code: '抄好了，进入', recover: '重设密码', unlock: '用恢复码接上', newpass: '换好了，进入', ask: '下一步', scan: '确认开启' }[mode] || '登录', '', { kind: 'primary block', submit: 1 })}</div>${mode === 'login' && HAS_KEY ? `<div class="pf-v6-c-form__group">${btn('用通行密钥登录', 'passkey-login', { kind: 'secondary block' })}</div>` : ''}${mode === 'otp' ? `<div class="pf-v6-c-form__group">${btn('换个账号', 'auth-back', { kind: 'link block' })}</div>` : ['newpass', 'ask', 'scan'].includes(mode) ? `<div class="pf-v6-c-form__group">${btn('退出登录', 'logout', { kind: 'link block' })}</div>` : ''}</form>`, band,
    { setup: '密码只在您的浏览器里加密，不会原样发给服务器。请记牢，别人看不到。', code: '主密钥丢了、换系统恢复备份、管理员忘了密码，都要用它。不要拍照发给别人。', login: '查库存、记出入库、跟订单，都在这里。' }[mode] || '');
  authPage.hold = hold;
  ($('[autofocus]') || $('form input:not([readonly])'))?.focus();
  if (hold?.error) authError(hold.error);
}
// 显示恢复码，再让人把最后一组填回来，确认真的抄了
const codeFields = code => copyRow(code, '恢复码') + field('last', '填最后一组', { need: 1, help: '看着您抄下来的，填最后 5 个字符。', attrs: 'autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="5"' });
const checkLast = code => v => ({ last: v.last.trim().toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1') !== code.slice(-5) && '和恢复码的最后一组不一样' });
function authError(msg, name) {
  const f = $('form[data-auth]'), el = name && $(`[name="${name}"]`, f);
  if (el && setError(el, msg)) return el.focus();
  const d = $('[data-err]', f); d.hidden = false; d.innerHTML = `<div class="pf-v6-c-helper-text">${helperItem(esc(msg), 'error')}</div>`;
}
let authBusy = false;
async function authSubmit(f) {
  const mode = f.dataset.auth, v = Object.fromEntries(new FormData(f)), b = $('[type=submit]', f);
  if (authBusy || !validate(f, { login: () => ({}), setup: checkNewPass(), otp: checkCode('otp'), code: checkLast(authPage.hold?.code || ''), recover: checkNewPass(), unlock: () => ({}), newpass: checkNewPass(authPage.hold?.name), ask: () => ({}), scan: checkCode('code') }[mode])) return;
  $('[data-err]', f).hidden = true; authBusy = true; busy(b, true, { otp: '正在登录', code: '正在打开', unlock: '正在核对', scan: '正在核对', ask: '正在核对' }[mode] || '正在加密');
  const hold = authPage.hold; let me = hold?.key ? { name: hold.name, key: hold.key } : null; // 刚登录的，后面几步不用再填一次密码
  try {
    if (mode === 'setup') { const pass = await freshKey(v.pass), { recovery } = await call('/api/setup', { code: v.code.trim(), name: v.name.trim(), pass }); return authPage('code', { code: recovery, name: v.name.trim(), key: pass.split('.')[2] }); }
    if (mode === 'unlock') { await call('/api/recover', { recovery: v.recovery }); toast('success', '接上了，请登录'); return authPage('login'); }
    if (mode === 'recover') { await call('/api/recover', { name: v.name.trim(), recovery: v.recovery, pass: await freshKey(v.pass) }); toast('success', '密码重设好了，请登录'); return authPage('login', { name: v.name.trim() }); }
    if (mode === 'code') await call('/api/recovery/ok', {});
    else if (mode === 'ask') { me = { name: hold.name, key: await deriveKey(hold.name, v.old) }; return await step('otp', me); }
    else if (mode === 'scan') await call('/api/otp/on', { code: num(v.code) });
    else if (mode === 'newpass') { const pass = await freshKey(v.pass); await call('/api/password', { old: hold.key || await deriveKey(hold.name, v.old), pass }); me = { name: hold.name, key: pass.split('.')[2] }; }
    else if (mode === 'otp') await call('/api/login', { name: hold.name, pass: hold.key, otp: num(v.otp) });
    else {
      const name = v.name.trim(), key = await deriveKey(name, v.pass);
      me = { name, key }; try { await call('/api/login', { name, pass: key }); } catch (e) { if (e.otp) return authPage('otp', { name, key }); throw e; }
    }
    authPage.hold = null; try { await load(); } catch (e) { if (!e.need) throw e; await step(e.need, me); }
  } catch (e) { if (f.isConnected) authError(e.message, (e.field === 'pass' && mode === 'ask' ? 'old' : e.field) || (mode === 'otp' && e.otp ? 'otp' : '')); }
  finally { authBusy = false; if (b.isConnected) busy(b, false); }
}
// 登录过期：手上没有没存的东西就回登录页；有的话就地重新登录，填的内容不丢
function sessionGone() {
  if (layers.some(l => l.relogin)) return;
  if (!layers.length && !countDirty()) { D = null; start(); return; }
  const me = D.me;
  const L = formModal('请重新登录', `<p>登录过期了。填的内容还在，登录后接着做。</p>${keyButton('用通行密钥登录')}${field('name', '用户名', { value: me.name, attrs: 'readonly autocomplete="username"' })}${field('pass', '密码', { need: 1, type: 'password', attrs: 'autocomplete="current-password" autofocus' })}${me.otp ? field(...OTP_FIELD) : ''}`, '登录', async v => {
    try { await call('/api/login', { name: me.name, pass: await deriveKey(me.name, v.pass), ...(v.otp ? { otp: num(v.otp) } : {}) }, true); }
    catch (e) { if (e.otp && !me.otp) { me.otp = true; close(L); sessionGone(); return; } throw e.otp ? Object.assign(e, { field: 'otp' }) : e; }
    close(L); toast('success', '登录好了，请接着做'); if (!layers.length) await load();
  }, { relogin: true, check: me.otp ? checkCode('otp') : null });
  L.passkey = async () => { await call('/api/passkey/login', { ...await signKey(), name: me.name }, true); close(L); toast('success', '登录好了，请接着做'); if (!layers.length) await load(); };
}
async function logout(forget) {
  await call('/api/logout', { forget }); D = mine = null; $$('#toasts > :not(#new-version)').forEach(x => x.remove()); C.vals = {}; C.err = {}; M.rows = users = audit = pickedBackup = null; ON_LOGOUT.forEach(f => f()); location.hash = ''; start();
}

/* ---------- 页面外框 ---------- */
const wideNav = matchMedia('(min-width: 75rem)');
function setNav(open) {
  const s = $('.pf-v6-c-page__sidebar'); if (!s) return;
  s.classList.toggle('pf-m-expanded', open && !wideNav.matches); s.classList.toggle('pf-m-collapsed', !open && wideNav.matches);
  s.inert = !open; $('[data-act="menu"]').setAttribute('aria-expanded', open);
}
wideNav.addEventListener('change', () => setNav(wideNav.matches));
document.addEventListener('themechange', () => { const b = $('[data-menu="theme"]'); if (b) b.firstElementChild.innerHTML = icon(isDark() ? 'moon' : 'sun'); });
const whoKey = () => `${D.me.id}/${D.me.role}/${D.me.name}/${D.me.avatar}`; // 变了就重画外框
function shell() {
  const H = B + '--hamburger-icon', name = esc(D.me.name), first = !$('#main'), login = $('#app > .pf-v6-c-login');
  $('#app').innerHTML = `<div class="pf-v6-c-page"><div class="pf-v6-c-skip-to-content"><a class="${B} pf-m-primary" href="#main" data-act="skip"><span class="${B}__text">跳到正文</span></a></div>
    <header class="pf-v6-c-masthead"><div class="pf-v6-c-masthead__main"><span class="pf-v6-c-masthead__toggle"><button class="${B} pf-m-hamburger pf-m-plain" type="button" data-act="menu" aria-label="菜单" aria-expanded="false"><span class="${B}__icon"><svg viewBox="0 0 10 10" class="${H} pf-v6-svg" width="1em" height="1em" aria-hidden="true"><path class="${H}--top" d="M1,1 L9,1"/><path class="${H}--middle" d="M1,5 L9,5"/><path class="${H}--arrow" d="M1,5 L1,5 L1,5"/><path class="${H}--bottom" d="M9,9 L1,9"/></svg></span></button></span><div class="pf-v6-c-masthead__brand pf-v6-u-align-items-center"><a class="pf-v6-c-masthead__logo brand" href="#home">${brand('lg')}</a></div></div>
    <div class="pf-v6-c-masthead__content"><div class="pf-v6-c-toolbar pf-m-static"><div class="pf-v6-c-toolbar__content"><div class="pf-v6-c-toolbar__content-section pf-m-align-items-center"><div class="pf-v6-c-toolbar__item pf-m-align-end">${findButton()}</div><div class="pf-v6-c-toolbar__item" data-bell>${bell()}</div><div class="pf-v6-c-toolbar__item">${menuToggle('', 'theme', { icon: isDark() ? 'moon' : 'sun', caret: 1, title: '主题和深浅色' })}</div><div class="pf-v6-c-toolbar__item pf-m-hidden pf-m-visible-on-md">${menuToggle(D.me.name, 'user', { avatar: avatar(D.me) })}</div><div class="pf-v6-c-toolbar__item pf-m-hidden-on-md">${menuToggle('', 'user', { avatar: avatar(D.me), mod: 'pf-m-plain', title: `账号 ${name}` })}</div></div></div></div></div></header>
    <div class="pf-v6-c-page__sidebar"><div class="pf-v6-c-page__sidebar-main"><div class="pf-v6-c-page__sidebar-body"><nav class="pf-v6-c-nav" aria-label="主菜单">${PAGES.filter(x => x[1].some(p => can(p[2]))).map(([group, list], g) => `<section class="pf-v6-c-nav__section" aria-labelledby="nav-${g}"><h2 class="pf-v6-c-nav__section-title" id="nav-${g}">${group}</h2><ul class="pf-v6-c-nav__list" role="list">${list.filter(p => can(p[2])).map(([k, t]) => `<li class="pf-v6-c-nav__item"><a href="#${k}" class="pf-v6-c-nav__link" data-nav="${k}"><span class="pf-v6-c-nav__link-text">${t}</span></a></li>`).join('')}</ul></section>`).join('')}</nav></div></div></div>
    <div class="pf-v6-c-page__drawer"><div class="pf-v6-c-drawer" id="notices"><div class="pf-v6-c-drawer__main"><div class="pf-v6-c-drawer__content"><div class="pf-v6-c-page__main-container" tabindex="-1"><main class="pf-v6-c-page__main" id="main" tabindex="-1"></main></div></div><div class="pf-v6-c-drawer__panel pf-m-width-33" hidden><div class="pf-v6-c-drawer__body pf-m-no-padding"><div class="pf-v6-c-notification-drawer" data-notices></div></div></div></div></div></div></div>`;
  shell.who = whoKey(); setNav(wideNav.matches); if (first) arrive(login);
}
const pageOf = k => PAGES.flatMap(p => p[1]).find(p => p[0] === k);
const section = (html, mod = '') => `<section class="pf-v6-c-page__main-section ${mod}"><div class="pf-v6-c-page__main-body">${html}</div></section>`;
// 页头：标题、一句话说明、右边的按钮
const head = (sub, acts) => `<section class="pf-v6-c-page__main-section" aria-labelledby="page-title"><div class="pf-v6-c-page__main-body"><div class="pf-v6-l-flex pf-m-row-gap-md pf-m-justify-content-space-between pf-m-align-items-center"><div class="pf-v6-l-flex__item"><h1 class="pf-v6-c-content--h1 pf-m-page-title" id="page-title">${pageOf(page)[1]}</h1><p class="pf-v6-c-content--p">${sub}</p></div>${acts ? `<div class="pf-v6-l-flex__item">${acts}</div>` : ''}</div></div></section>`;
// 页脚：菜单再列一遍，最右边是公司
function footer() {
  const col = (title, body) => `<div class="pf-v6-l-grid__item pf-m-6-col pf-m-3-col-on-lg"><p class="foot-title">${title}</p>${body}</div>`, links = l => `<ul class="foot-list" role="list">${l.map(([to, t, out]) => `<li><a href="${to}"${out ? ' target="_blank" rel="noopener"' : ''}>${t}</a></li>`).join('')}</ul>`;
  const of = (title, names) => { const l = PAGES.filter(g => names.includes(g[0])).flatMap(g => g[1]).filter(p => can(p[2])); return l.length ? col(title, links(l.map(([k, t]) => ['#' + k, t]))) : ''; };
  return `<footer class="pf-v6-c-page__main-section pf-m-secondary foot"><div class="pf-v6-c-page__main-body"><div class="pf-v6-l-grid pf-m-gutter">${of('仓库', ['仓库'])}${of('订单和客户', ['订单', '客户', '报价', '单据'])}${of('设置', ['设置'])}${col('宝德机电', `<p>来图代工，长期做新能源汽车电池包的金属外框架。</p>${links([[SITE, '公司官网', 1], ['https://github.com/DavidQyn/baodejidian-stock', '源代码', 1]])}<ul class="foot-list" role="list"><li><a href="#" data-act="about">关于，版本 ${esc(myVersion())}</a></li></ul>`)}</div></div></footer>`;
}
const updated = () => `${D.at.getMonth() + 1} 月 ${D.at.getDate()} 日 ${clock(D.at)} 更新`;
const inOut = () => (can(2) ? [btn('入库', 'in', { kind: 'primary' }), btn('出库', 'out')] : []);
function draw() {
  if (!D) return;
  let hash = location.hash; if (!pageOf(page) || !can(pageOf(page)[2])) { page = 'home'; subId = ''; hash = '#home'; } // 没权限的页面回到总览
  if (location.hash !== hash) history.replaceState(null, '', location.pathname + hash);
  if (!$('#main') || shell.who !== whoKey()) shell();
  navFrom(() => { for (const a of $$('[data-nav]')) { const on = a.dataset.nav === page; a.classList.toggle('pf-m-current', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); } });
  document.title = pageOf(page)[1] + ' · 宝德机电库存管理';
  const bar = $('.pf-v6-c-toolbar__expandable-content.pf-m-expanded')?.id;
  if (page === 'items' && subId) { const id = subId; subId = ''; history.replaceState(null, '', location.pathname + '#items'); queueMicrotask(() => { if (!layers.length) itemView(item(id)); }); } // 从通知点进来的，直接打开那个物料
  const same = draw.page === page + '/' + subId; draw.page = page + '/' + subId;
  (same ? shift : f => f())(() => keepFocus(() => { $('#main').innerHTML = VIEW[page]() + footer(); placeFilters(); if (bar && $('#' + bar) && !wideBar.matches) openFilters($('#' + bar).closest('[data-bar]'), true); }));
}
// 重画列表时，光标还留在原来的按钮或输入框里
function keepFocus(fn) {
  const a = document.activeElement, tag = a && a !== document.body ? [...a.attributes].filter(x => x.name.startsWith('data-')).map(x => `[${x.name}="${CSS.escape(x.value)}"]`).join('') : '';
  let at = null; try { at = tag ? a.selectionStart : null; } catch { /* 数字框没有光标位置 */ }
  fn(); if (!tag || a.isConnected) return;
  const n = $(a.tagName + tag); if (!n || n.disabled) return $('#main')?.focus({ preventScroll: true });
  n.focus({ preventScroll: true }); if (at !== null) try { n.setSelectionRange(at, at); } catch { /* 同上 */ }
}

/* ---------- 列表：筛选、排序、翻页 ---------- */
const collator = new Intl.Collator('zh-CN', { numeric: true });
function sorted(rows, s) {
  const k = s.sort; return rows.slice().sort((a, b) => s.dir * (typeof a[k] === 'number' ? a[k] - b[k] : collator.compare(a[k] || '\uffff', b[k] || '\uffff')) || a.id - b.id);
}
const slice = (rows, s) => { s.page = Math.min(Math.max(1, s.page), Math.max(1, Math.ceil(rows.length / s.per))); return rows.slice((s.page - 1) * s.per, s.page * s.per); };
const hit = (i, q) => { q = q.normalize('NFKC').trim().toLowerCase(); return !q || q.split(/\s+/).every(w => [i.code, i.name, i.spec, i.cat, i.owner, i.loc].join(' ').normalize('NFKC').toLowerCase().includes(w)); };
const catOptions = () => [['', '全部类别'], ...[...new Set([...D.cats, ...D.items.map(i => i.cat)])].filter(Boolean).map(c => [c, c])];
const FILTERS = { // 每个列表有哪些筛选
  items: () => [{ key: 'cat', t: '类别', options: catOptions() }, { key: 'st', t: '状态', options: [['', '全部在用的'], ...Object.entries(ITEM_ST).map(([k, v]) => [k, v[0]])] },
    { key: 'order', t: '排序', options: [['code', '按编码'], ['name', '按名称'], ['loc', '按库位'], ['-qty', '数量从多到少'], ['qty', '数量从少到多']] }],
  count: () => [{ key: 'cat', t: '类别', options: catOptions() }, { key: 'order', t: '排序', options: [['code', '按编码'], ['name', '按名称'], ['loc', '按库位']] }],
  moves: () => [{ key: 'type', t: '类型', options: [['', '全部类型'], ...Object.entries(TYPES)] }],
  audit: () => [{ key: 'when', t: '时间', options: [['', '全部时间'], ['1', '今天'], ['7', '最近 7 天'], ['30', '最近 30 天']] },
    { key: 'who', t: '账号', options: [['', '全部账号'], ...(users || []).map(u => [u.name, u.name])] },
    { key: 'act', t: '做了什么', options: [['', '全部'], ['login', '登录'], ['fail', '登录失败'], ['key', '密码和通行密钥'], ['user', '账号和权限'], ['ask', '申请和批准'], ['ai', 'AI 连接和查询'], ['data', '备份、导入和导出'], ['other', '别的']] },
    { key: 'dev', t: '设备', options: [['', '全部设备'], ['iPhone', 'iPhone'], ['iPad', 'iPad'], ['Android', '安卓'], ['Windows', 'Windows'], ['Mac', 'Mac'], ['app', '桌面版'], ['none', '未记录']] }],
};
const orderOf = s => (s.dir < 0 ? '-' : '') + s.sort;
function chipsOf(list) {
  const s = LIST[list], on = FILTERS[list]().filter(f => f.key !== 'order' && s[f.key]).map(f => [f.t, f.options.find(o => o[0] === s[f.key])?.[1] || s[f.key], f.key]);
  if (s.from || s.to) on.push(['日期', s.from && s.to ? `${s.from} 到 ${s.to}` : s.from ? `${s.from} 以后` : `${s.to} 以前`, 'date']);
  return chips(list, on, on.length || s.q);
}
const ROWS = {
  items: () => sorted(D.items.filter(i => (LIST.items.st ? stOf(i) === LIST.items.st : !i.off) && (!LIST.items.cat || i.cat === LIST.items.cat) && hit(i, LIST.items.q)), LIST.items),
  count: () => sorted(active().filter(i => (!LIST.count.cat || i.cat === LIST.count.cat) && hit(i, LIST.count.q)), LIST.count),
};
const countOf = list => {
  if (list === 'moves') return M.rows === null ? '' : pager('moves', LIST.moves, M.rows.length, false, M.more) || `<span>共 ${M.rows.length} 条</span>`;
  if (list === 'audit') return audit ? pager('audit', LIST.audit, audit.length, false, auditMore) || `<span>共 ${audit.length} 条</span>` : '';
  const n = ROWS[list]().length; return pager(list, LIST[list], n) || `<span>共 ${n} ${LIST[list].unit || '种'}</span>`;
};
// 从哪天到哪天
const fromTo = list => [['from', '从'], ['to', '到']].map(([k, t]) => `<div class="pf-v6-c-toolbar__item"><div class="pf-v6-c-input-group"><div class="pf-v6-c-input-group__item pf-m-box"><span class="pf-v6-c-input-group__text">${t}</span></div><div class="pf-v6-c-input-group__item"><span class="pf-v6-c-form-control"><input type="date" data-date="${k}" data-list="${list}" aria-label="${t}哪天" max="${D.today}" value="${LIST[list][k]}"></span></div></div></div>`).join('');
const listBar = (list, find, extra) => toolbar(list, { find, q: LIST[list].q, filters: FILTERS[list](), extra, chips: chipsOf(list), count: countOf(list) });
// 只重画列表、条件和数量，搜索框不动，打拼音时不会断
function redraw(list) {
  if (!$('#list')) return;
  shift(() => keepFocus(() => { const c = $(`[data-chips="${list}"]`); c.innerHTML = chipsOf(list); c.hidden = !c.innerHTML; $('#list').innerHTML = TABLE[list](); $(`[data-count="${list}"]`).innerHTML = countOf(list); }));
}
function changed(list) { LIST[list].page = 1; if (list === 'moves') { LIST.moves.all = ''; loadMoves(); } else if (list === 'audit') loadAudit(); else redraw(list); }

/* ---------- 表格的列 ---------- */
const sub = i => [i.code, i.spec].filter(Boolean).join(' · ');
const nameCell = i => `${esc(i.name)}${small(esc(sub(i)))}`;
const nameLink = (id, i) => `${link(i.name, 'item', { id })}${small(esc(sub(i)))}`;
const nameBrief = (id, i) => `${link(i.name, 'item', { id })}${small(esc(i.code))}`; // 地方小的时候只带编码
const amount = (n, unit) => `${digits(n)}&nbsp;${esc(unit)}`; // 数和单位不拆成两行
// 被订单预留的，要让出库的人看到
const heldNote = i => (i.held ? small(`订单留了 ${fmt(i.held)}，能用 ${fmt(Math.max(0, minus(i.qty, i.held)))}`) : '');
const itemCols = () => [
  { t: '名称', sort: 'name', mod: 'pf-m-width-25', c: i => `${link(i.name, 'item', { id: i.id })}${i.spec ? small(esc(i.spec)) : ''}` },
  { t: '编码', sort: 'code', c: i => esc(i.code) },
  { t: '类别', td: 'pf-m-nowrap', c: i => esc(i.cat) },
  { t: '数量', sort: 'qty', td: 'pf-m-nowrap', c: i => amount(i.qty, i.unit) + heldNote(i) },
  { t: '状态', td: 'pf-m-nowrap', c: stLabel },
  { t: '安全库存', tip: '低于这个数会提醒要补货，在物料资料里改。', c: i => (i.min ? digits(i.min) : '') },
  { t: '库位', sort: 'loc', c: i => esc(i.loc) },
  { t: '所属客户', c: i => esc(i.owner) },
  ...(can(2) ? [{ say: '操作', td: 'pf-v6-c-table__action', c: i => kebab(`row:${i.id}`, `${i.name} 的操作`) }] : []),
];
// 手机上一种物料两行：名称和数量，状态和库位。别的点进去看
const phone = matchMedia('(max-width: 47.99rem)');
const itemList = rows => { const X = 'pf-v6-c-data-list', F = 'pf-v6-l-flex', two = (a, b) => `<div class="${F} pf-m-justify-content-space-between pf-m-align-items-center pf-m-nowrap pf-m-column-gap-md"><div class="${F}__item pf-m-flex-1 item-cut">${a}</div><div class="${F}__item pf-v6-u-text-nowrap">${b}</div></div>`;
  return `<ul class="${X} pf-m-compact item-list" role="list" aria-label="库存">${rows.map(i => `<li class="${X}__item pf-m-clickable" data-act="item" data-id="${i.id}"><div class="${X}__item-row"><div class="${X}__item-content"><div class="${X}__cell">${two(link(i.name, 'item', { id: i.id }), `<strong>${amount(i.qty, i.unit)}</strong>`)}${two(stLabel(i), i.loc ? `<span class="pf-v6-u-text-color-subtle">${esc(i.loc)}</span>` : '')}</div></div></div></li>`).join('')}</ul>`; };
const docCell = m => `<span class="${m.voided_by ? 'voided' : ''}">${btn(m.no, 'doc', { kind: 'link inline', cls: 'pf-v6-u-text-nowrap', data: { no: m.no } })}</span>${small(esc(m.date))}`;
const typeCell = m => `${label(m.kind, COLOR[m.type])}${m.voided_by ? ' ' + label('已冲销') : m.back && m.type !== 'count' ? ' ' + label('已撤回') : ''}`;
const about = m => esc([m.party, m.ref, m.batch && '批次 ' + m.batch, m.person, m.note, m.void_no && '冲销 ' + m.void_no].filter(Boolean).join('，'));
const byCell = m => `${esc(m.user)}${small(stamp(m.ts))}`;
const moveCols = {
  doc: { t: '单号', td: 'pf-m-nowrap', c: docCell }, type: { t: '类型', c: typeCell }, item: { t: '物料', mod: 'pf-m-width-20', c: m => nameLink(m.item, m) },
  qty: { t: '数量', td: 'pf-m-nowrap', c: m => `${signed(m.qty)}&nbsp;${esc(m.unit)}` }, after: { t: '结存', c: m => digits(m.after) }, about: { t: '说明', c: about }, by: { t: '录入', td: 'pf-m-nowrap', c: byCell },
};

/* ---------- 各个页面 ---------- */
const demoNote = () => (D.demo ? section(alertBox('info', '现在有示例数据', '名称带“示例”的都不是真的，只用来试操作。正式用之前请清掉。', can(3) ? link('清掉示例数据', 'demo-clear') : '')) : '');
const firstUse = () => section(empty('还没有物料', can(2) ? '先把仓库里有的东西录进来。可以一个一个加，也可以从 Excel 一次导入。' : '等仓管录入物料后，这里就能看到库存。',
  can(2) ? `${btn('新增物料', 'item-new', { kind: 'primary' })}${btn('从 Excel 导入', 'import')}${can(3) ? btn('先放示例数据试试', 'demo', { kind: 'link' }) : ''}` : ''));

const VIEW = {
  items() {
    if (!D.items.length) return head(updated(), '') + firstUse();
    const n = active().length, l = D.items.filter(i => stOf(i) === 'low').length, o = D.items.filter(i => stOf(i) === 'out').length, off = D.items.length - n;
    return head(`${n} 种物料在用${l ? `，${l} 种不足` : ''}${o ? `，${o} 种没有了` : ''}${off ? `，${off} 种已停用` : ''}。${updated()}`, actions([...inOut(), menuToggle('更多操作', 'more')]))
      + demoNote() + section(listBar('items', '搜名称、编码、规格、客户') + `<div id="list">${TABLE.items()}</div>`);
  },
  moves() {
    if (M.rows === null) queueMicrotask(loadMoves);
    return head(`每一笔入库、出库和盘点都在这里。${can(2) ? '记错了，点开单号可以冲销。' : ''}${updated()}`, actions([...inOut(), btn('导出表格', 'moves-csv')]))
      + section(listBar('moves', '搜单号、物料、客户、批次', fromTo('moves')) + `<div id="list">${TABLE.moves()}</div>`);
  },
  count() {
    if (!active().length) return head(updated(), '') + firstUse();
    return head('数一数实物，把数量填进“实盘”。没填的不算盘过，不会改动。', '') + section(listBar('count', '搜名称、编码、库位') + `<div id="list">${TABLE.count()}</div>`, 'pf-m-fill')
      + section(`<div id="count-foot">${countFoot()}</div>`, 'pf-m-sticky-bottom');
  },
  me() {
    const on = D.me.otp;
    if (!mine) queueMicrotask(loadMine); if (!passkeys) queueMicrotask(loadKeys);
    const facts = describe([['上次登录', mine?.last ? `${stamp(mine.last.ts)}${small('不是您的话，请马上改密码。')}` : mine ? '这是第一次' : spinner('md')], ['从哪里', mine?.last && `<span class="long">${esc(mine.last.at)}</span>`], ['在线设备', can('admin') && '<a href="#sessions">看哪些设备登录着</a>']], '');
    return head('头像、密码和登录方式都在这里改。', '') + (D.me.role === 'sales' && !on ? section(alertBox('warning', '建议开启动态码', '您能看到客户和价格。开了动态码，别人就算知道密码也登录不了。')) : '') + section(two(
      card('个人资料', stack(avatarRow(), facts)),
      setList('登录和安全', [
        setRow('密码', '改密码后，其他手机和电脑上会自动退出。', btn('改密码', 'pass')),
        setRow('动态码', '登录时除了密码，还要填手机上显示的 6 位数字。', on ? (D.me.role === 'admin' ? '' : btn('关闭', 'otp-off', { kind: 'link' }) + ' ') + btn('换手机', 'otp-on') : btn('开启', 'otp-on'), { state: on ? status('已开启', 'success') : label('没有开启') }),
        keyRow(),
        can('root') && setRow('恢复码', '主密钥丢了、换系统恢复备份、root 忘了密码时用。找不到了就重新生成，旧的会作废。', btn('重新生成', 'recovery-new')),
      ]),
    ));
  },
  users() {
    if (!users) queueMicrotask(loadUsers);
    return head('员工和管理员在同一个页面登录，登录后按权限显示菜单。', actions([btn('新增账号', 'user-new', { kind: 'primary' })])) + section(two(rootCard(), card('账号', table('账号', [
      { t: '用户名', c: u => `<div class="pf-v6-l-flex pf-m-align-items-center pf-m-space-items-sm pf-m-nowrap"><div class="pf-v6-l-flex__item">${avatar(u, 'md')}</div><div class="pf-v6-l-flex__item">${link(u.name, 'user', { id: u.id })}${u.id === D.me.id ? small('就是您') : ''}</div></div>` },
      { t: '权限', c: u => (u.root ? label('root', 'purple') : ROLES[u.role] || esc(u.role)) },
      { t: '动态码', tip: '登录时除了密码，还要填手机 App 上的 6 位数字。', c: u => (u.otp ? status('已开启', 'success') : '没有开启') },
      { t: '状态', c: u => (u.off ? label('已停用') : label('在用', 'green')) },
      { say: '操作', td: 'pf-v6-c-table__action', c: u => kebab(`acct:${u.id}`, `${u.name} 的操作`) },
    ], users))));
  },
  cats() {
    const n = c => D.items.filter(i => i.cat === c).length;
    return head(`${D.cats.length} 个类别，用来给物料分组和筛选。`, actions([btn('新增类别', 'cat-new', { kind: 'primary' })])) + section(table('物料类别', [{ t: '类别', c: c => esc(c) }, { t: '物料', c: c => (n(c) ? `<a href="#items" data-act="jump" data-cat="${esc(c)}">${n(c)} 种</a>` : '还没有') }, { say: '操作', c: c => btn('删除', 'cat-del', { kind: 'link inline danger', data: { cat: c } }) }], D.cats));
  },
  audit() {
    if (!audit) queueMicrotask(loadAudit); if (!users) queueMicrotask(loadUsers);
    return head('登录、改密码、改账号、下载备份这些事都记在这里。', '') + section(listBar('audit', '搜账号、事情、网络地址', fromTo('audit')) + `<div id="list">${TABLE.audit()}</div>`);
  },
};
const TABLE = {
  items() { const r = ROWS.items(), now = slice(r, LIST.items); return (phone.matches && r.length ? itemList(now) : table('库存', itemCols(), now, { list: 'items', state: LIST.items, grid: 'lg', none: noMatch('items') })) + pager('items', LIST.items, r.length, true); },
  count() {
    const r = ROWS.count(), s = { list: 'count', state: LIST.count, none: noMatch('count') };
    return table('盘点', [
      { t: '物料', sort: 'name', c: nameCell }, { t: '库位', sort: 'loc', c: i => esc(i.loc) }, { t: '账面', sort: 'qty', tip: '系统里按出入库记录算出来的数量。', c: i => amount(i.qty, i.unit) },
      { t: '实盘', mod: 'pf-m-width-20', c: i => cellInput(`inputmode="decimal" enterkeyhint="next" data-count-id="${i.id}"`, C.vals[i.id]?.v, `${i.name} 实盘`) },
      { t: '相差', tip: '实盘减去账面。提交后会把账改成实盘的数。', mod: 'pf-m-width-15', c: i => `<span data-diff="${i.id}">${diffText(i.id)}</span>` },
    ], slice(r, LIST.count), s) + pager('count', LIST.count, r.length, true);
  },
  moves() {
    const s = LIST.moves, rows = M.rows && slice(M.rows, s), any = s.q || s.type || s.from || s.to, c = moveCols;
    return table('出入库记录', [c.doc, c.type, c.item, c.qty, c.after, c.about, c.by], rows, { grid: 'lg', none: any ? noMatch('moves') : empty('还没有记录', '入库、出库、盘点之后，都会记在这里。', '', { size: 'pf-m-sm' }) })
      + (M.rows ? pager('moves', s, M.rows.length, true, M.more) + (M.near ? `<p>只搜了最近 3000 条记录。${btn('搜更早的', 'moves-all', { kind: 'link inline' })}</p>` : '') : '');
  },
  audit() {
    return table('安全记录', [{ t: '时间', c: a => stamp(a.ts) }, { t: '账号', c: a => esc(a.user) }, { t: '做了什么', c: a => esc(a.act) }, { t: '说明', c: a => esc(a.detail) }, { t: '网络地址', c: a => esc(a.place && a.place !== 'XX' ? `${a.ip}（${place(a.place)}）` : a.ip) }, { t: '设备', tip: AGENT_TIP, c: a => (a.agent ? esc(deviceOf(a.agent)) : a.ip ? '未记录' : '') }], audit && slice(audit, LIST.audit), { none: empty(chipsOf('audit') ? '没有找到' : '还没有记录', '', '', { size: 'pf-m-sm' }) })
      + (audit ? pager('audit', LIST.audit, audit.length, true) + (auditMore ? btn('再看更早的', 'audit-more', { kind: 'link' }) : '') : '');
  },
};

/* ---------- 从后台读列表 ---------- */
const moveQuery = () => new URLSearchParams(Object.entries({ q: LIST.moves.q.trim(), type: LIST.moves.type, from: LIST.moves.from, to: LIST.moves.to, all: LIST.moves.all }).filter(x => x[1]));
let seq = 0; // 只认最后一次查询的结果
async function loadMoves(more) {
  const n = ++seq, p = moveQuery(); if (more === true && M.rows?.length) p.set('before', M.rows.at(-1).id); else more = false;
  if (!more && M.rows) $('#list table')?.setAttribute('aria-busy', 'true');
  try {
    const r = await call('/api/moves?' + p); if (n !== seq) return;
    M.rows = more ? M.rows.concat(r.rows) : r.rows; M.more = r.more; M.near = r.near; if (page === 'moves' && D) redraw('moves');
  } catch (e) { if (D && n === seq) { M.rows ??= []; toast('danger', e.message); if (page === 'moves') redraw('moves'); } }
}
const fetchInto = (url, set, name) => async () => { try { set(await call(url)); if (page === name && D) draw(); } catch (e) { if (D) { set({ users: [], rows: [] }); toast('danger', e.message); if (page === name) draw(); } } };
const loadMine = fetchInto('/api/me', r => { mine = r.id ? r : {}; }, 'me');
const loadUsers = fetchInto('/api/users', r => { users = r.users; }, 'users');
let auditMore = false;
const place = c => { try { return new Intl.DisplayNames('zh-CN', { type: 'region' }).of(c); } catch { return c; } };
function auditQuery() {
  const s = LIST.audit, p = new URLSearchParams(), day = (d, n = 0) => { const x = new Date(d + 'T00:00'); x.setDate(x.getDate() + n); return x.getTime(); }, now = new Date(); now.setHours(0, 0, 0, 0);
  if (s.when) { now.setDate(now.getDate() - s.when + 1); p.set('from', now.getTime()); } if (s.from) p.set('from', day(s.from)); if (s.to) p.set('to', day(s.to, 1)); // 哪天算哪天，按看的人自己的时区
  for (const k of ['q', 'who', 'act', 'dev']) if (s[k].trim()) p.set(k, s[k].trim()); return p;
}
async function loadAudit(more) {
  const n = ++loadAudit.n, p = auditQuery(), had = more === true ? audit : []; if (had.length) p.set('before', had.at(-1).id); else if (audit) $('#list table')?.setAttribute('aria-busy', 'true');
  try { const r = await call('/api/audit?' + p); if (n !== loadAudit.n || !D) return; audit = [...had, ...r.rows]; auditMore = r.more; } catch (e) { if (!D || n !== loadAudit.n) return; audit ??= []; toast('danger', e.message); }
  if (page === 'audit') redraw('audit');
}
loadAudit.n = 0;

/* ---------- 物料 ---------- */
const DONE = (L, text) => { L.dirty = false; close(L); if (text) toast('success', text); };
function itemForm(i, after) {
  const n = i || {}, seen = k => [...new Set(D.items.map(x => x[k]))].filter(Boolean), dl = {};
  const hint = k => { dl[k] = newId(); return `list="${dl[k]}"`; };
  const body = grid([
    field('name', '名称', { need: 1, value: n.name, attrs: 'maxlength="80" autocomplete="off"' }),
    field('code', '编码', { need: 1, value: n.code, attrs: 'maxlength="40" autocomplete="off"', help: '每种物料一个，不能重复。' }),
    field('spec', '规格', { value: n.spec, attrs: 'maxlength="120" autocomplete="off"' }),
    field('unit', '单位', { need: 1, value: n.unit, attrs: `maxlength="10" autocomplete="off" ${hint('unit')}`, help: '件、张、根、kg 等。有了记录就不能改。' }),
    field('cat', '类别', { options: [['', '不分类'], ...new Set([...D.cats, n.cat].filter(Boolean))], value: n.cat }),
    field('min', '安全库存', { value: n.min || '', attrs: 'inputmode="decimal" autocomplete="off"', help: '低于这个数会提醒。不填就不提醒。' }),
    field('loc', '库位', { value: n.loc, attrs: `maxlength="40" autocomplete="off" ${hint('loc')}` }),
    field('owner', '所属客户', { value: n.owner, attrs: `maxlength="60" autocomplete="off" ${hint('owner')}`, help: '客户送来的料填这里，自己的不填。' }),
    [field('note', '备注', { value: n.note, attrs: 'maxlength="300" autocomplete="off"' }), 'pf-m-12-col'],
  ]) + Object.entries(dl).map(([k, id]) => `<datalist id="${id}">${seen(k).map(v => `<option value="${esc(v)}">`).join('')}</datalist>`).join('');
  formModal(i ? '修改物料' : '新增物料', body, '保存', async (v, f, L) => {
    const r = await call('/api/item', { ...v, min: num(v.min) || 0, ...(i ? { id: i.id } : {}) }); await load(); DONE(L, i ? '已保存' : '已新增'); after?.(r.id);
  }, { size: 'pf-m-md', desc: i ? '' : '这里不填数量。保存后做一次入库或盘点，数量就有了。', check: v => ({ min: v.min.trim() && !isQty(v.min, true) && '要填数字，最多三位小数' }) });
}
async function itemView(i) {
  if (!i) return toast('warning', '这个物料已经删掉了');
  const L = modal(i.name, tabset(i.name, [['info', '资料', describe([['现有', amount(i.qty, i.unit)], ['订单预留', i.held ? amount(i.held, i.unit) : ''], ['状态', stLabel(i)], ['安全库存', i.min ? amount(i.min, i.unit) : ''], ['编码', esc(i.code)], ['规格', esc(i.spec)], ['类别', esc(i.cat)], ['库位', esc(i.loc)], ['所属客户', esc(i.owner)], ['备注', esc(i.note)]], 'pf-m-2-col pf-m-3-col-on-lg')],
    ['moves', '出入库记录', `<div data-hist>${table('出入库记录', HIST(), null)}</div>`]]),
  can(2) ? `${btn('修改', 'item-edit', { kind: 'primary', data: { id: i.id } })}${i.off ? '' : btn('入库', 'in', { data: { id: i.id } }) + btn('出库', 'out', { data: { id: i.id } })}<span data-del hidden>${btn('删除', 'item-del', { kind: 'link danger', data: { id: i.id } })}</span>${btn('关闭', 'close', { kind: 'link' })}` : btn('关闭', 'close'), { size: 'pf-m-lg' });
  try {
    const r = await call('/api/moves?item=' + i.id); if (!L.el.isConnected) return;
    $('[data-hist]', L.el).innerHTML = table('出入库记录', HIST(), r.rows, { none: empty('还没有出入库', '', '', { size: 'pf-m-xs' }) }) + (r.more ? small('只列最近 100 条。更早的请到“出入库记录”里搜。') : '');
    if (!r.rows.length && $('[data-del]', L.el)) $('[data-del]', L.el).hidden = false;
  } catch (e) { if (L.el.isConnected) $('[data-hist]', L.el).innerHTML = alertBox('danger', e.message); }
}
const HIST = () => { const c = moveCols; return [c.doc, c.type, c.qty, c.after, c.about, c.by]; };
// 一张单的全部内容，可以在这里冲销
async function docView(no) {
  const L = modal(no, `<div data-doc>${spinner('lg')}</div>`, btn('关闭', 'close', { kind: 'link' }), { size: 'pf-m-md' });
  try {
    let rows = [], r; const p = new URLSearchParams({ q: no });
    do { r = await call('/api/moves?' + p); rows = rows.concat(r.rows.filter(m => m.no === no)); if (r.rows.length) p.set('before', r.rows.at(-1).id); } while (r.more && r.rows.at(-1)?.no === no);
    if (!L.el.isConnected) return; const m = rows[0]; if (!m) throw new Error('找不到这张单');
    $('[data-doc]', L.el).innerHTML = stack(m.back ? alertBox('warning', '这张单跟着导入一起撤回了', '数量已经减回去，不用再冲销。') : m.voided_by ? alertBox('warning', '这张单已经冲销', `冲销单号 ${esc(m.voided_by)}，数量已经退回去了。`) : '',
      describe([['类型', label(m.kind, COLOR[m.type])], ['日期', esc(m.date)], [PARTY[m.kind] || '供应商或客户', esc(m.party)], ['相关单号', esc(m.ref)], ['经手人', esc(m.person)], ['冲销的单', esc(m.void_no)], ['备注', esc(m.note)], ['录入', `${esc(m.user)}，${stamp(m.ts)}`]]),
      table('单据明细', [{ t: '物料', c: nameCell }, { t: '批次', c: x => esc(x.batch) }, moveCols.qty, moveCols.after], rows.reverse()));
    if (can(2) && m.type !== 'void' && !m.voided_by && !m.back) $('footer', L.el).insertAdjacentHTML('afterbegin', btn('冲销这张单', 'void', { kind: 'danger', data: { doc: m.doc, no: m.no } }));
  } catch (e) { if (L.el.isConnected) $('[data-doc]', L.el).innerHTML = alertBox('danger', e.message); }
}
function voidForm(doc, no) {
  const key = newKey(), parent = layers.at(-1);
  formModal(`冲销 ${no}？`, `<p>系统会开一张相反的单把它抵掉，库存退回原来的样子。原来的单还在，会标成“已冲销”。</p>${field('note', '原因', { need: 1, help: '比如：数量填错了。', attrs: 'maxlength="300" autocomplete="off"' })}`, '冲销', async (v, f, L) => {
    const r = await call('/api/void', { doc: Number(doc), note: v.note, key }); DONE(L, `已冲销，单号 ${r.no}`); close(parent); M.rows = null; await load();
  }, { kind: 'warning', okKind: 'danger' });
}

/* ---------- 从 Excel 导入 ---------- */
const HEADS = { 编码: 'code', 名称: 'name', 规格: 'spec', 类别: 'cat', 单位: 'unit', 数量: 'qty', 安全库存: 'min', 库位: 'loc', 所属客户: 'owner', 备注: 'note' };
function parseTable(s) { // Excel 复制出来是制表符分隔，CSV 是逗号；引号里可以有换行
  s = s.replace(/^\uFEFF/, ''); const sep = s.split(/\r?\n/, 1)[0].includes('\t') ? '\t' : ',', rows = []; let row = [], c = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) { if (ch !== '"') c += ch; else if (s[i + 1] === '"') { c += '"'; i++; } else quoted = false; }
    else if (ch === '"' && !c) quoted = true;
    else if (ch === sep) { row.push(c); c = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(c); rows.push(row); row = []; c = ''; }
    else c += ch;
  }
  row.push(c); rows.push(row); return rows.map(r => r.map(x => x.trim())).filter(r => r.some(Boolean));
}
function toItems(s) {
  const [h, ...rows] = parseTable(s); if (!h) throw new Error('还没有内容');
  const keys = h.map(x => HEADS[x.replace(/[\s*＊]/g, '')]), miss = ['编码', '名称', '单位'].filter(x => !keys.includes(HEADS[x]));
  if (miss.length) throw new Error(`第一行要是标题，还缺：${miss.join('、')}`); if (!rows.length) throw new Error('只有标题，没有内容');
  // 导出时为防止被当公式，前面加过单引号，导回来去掉
  return rows.map(r => { const o = {}; keys.forEach((k, i) => { if (k) o[k] = k === 'qty' || k === 'min' ? num(r[i]) : (r[i] || '').replace(/^'(?=[=+\-@])/, ''); }); return o; });
}
const filePick = (kind, accept, name, extra = '') => `<div class="pf-v6-c-file-upload"><div class="pf-v6-c-file-upload__file-select"><div class="pf-v6-c-input-group"><div class="pf-v6-c-input-group__item pf-m-fill"><span class="pf-v6-c-form-control pf-m-readonly"><input readonly aria-label="文件名" placeholder="还没有选文件" value="${esc(name)}" data-file-name></span></div><div class="pf-v6-c-input-group__item">${btn('选文件', 'file', { kind: 'control' })}</div><div class="pf-v6-c-input-group__item">${btn('清空', 'file-clear', { kind: 'control', data: { kind } })}</div></div></div>${extra}<input type="file" hidden accept="${accept}" data-file="${kind}"></div>`;
function importBox() {
  const key = newKey(), area = `<div class="pf-v6-c-file-upload__file-details"><span class="pf-v6-c-form-control pf-m-textarea pf-m-resize-vertical"><textarea class="paste" name="text" data-paste aria-label="把表格贴在这里" placeholder="编码	名称	规格	单位	数量"></textarea></span></div>`;
  formModal('从 Excel 导入', `<p>在 Excel 里选中表格，连标题一起复制，贴到下面。也可以选一个 CSV 文件。</p><div class="pf-v6-c-form__group"><div class="pf-v6-c-form__group-control">${filePick('csv', '.csv,.txt,text/csv,text/plain', '', area)}${helper(newId(), '标题要有：编码、名称、单位。可以再加：规格、类别、数量、安全库存、库位、所属客户、备注。')}</div></div>`, '导入', async (v, f, L) => {
    let rows; try { rows = toItems(v.text); } catch (e) { throw Object.assign(e, { field: 'text' }); }
    const r = await call('/api/import', { rows, key }); await load(); DONE(L, r.again ? '这些已经导入过了，没有重复记' : `已导入 ${r.n} 种物料`);
  }, { size: 'pf-m-md' });
}
// 贴进来马上告诉他认出了几行
function previewPaste(el) {
  clearError(el); const h = $('.pf-v6-c-form__helper-text', helpBox(el)); h.tip ??= h.firstElementChild.innerHTML;
  if (!el.value.trim()) { h.firstElementChild.innerHTML = h.tip; return; }
  try { const r = toItems(el.value); h.firstElementChild.innerHTML = helperItem(`认出 ${r.length} 种物料，点“导入”就存进去。`, 'success'); } catch (e) { h.firstElementChild.innerHTML = helperItem(esc(e.message), 'error'); }
}
// 只收一个文件的拖放区，PatternFly 的 Multiple file upload。选好以后换成一行：文件名，换一个，清空
function dropBox(kind, accept, info, name) {
  const X = 'pf-v6-c-multiple-file-upload', pick = `<input type="file" hidden accept="${accept}" data-file="${kind}">`, clear = btn('清空', 'file-clear', { kind: 'link', data: { kind } });
  if (name) return `<div class="pf-v6-l-flex pf-m-align-items-center" data-filebox><div class="pf-v6-l-flex__item pf-m-flex-1 picked"><strong>${esc(name)}</strong></div><div class="pf-v6-l-flex__item">${btn('换一个', 'file')} ${clear}</div>${pick}</div>`;
  return `<div class="${X}" data-filebox data-drop-kind="${kind}"><div class="${X}__main"><div class="${X}__title"><div class="${X}__title-icon">${icon('upload')}</div><div class="${X}__title-text">把文件拖到这里<div class="${X}__title-text-separator">或者</div></div></div><div class="${X}__upload">${btn('选文件', 'file')}</div><div class="${X}__info">${info}</div></div>${pick}</div>`;
}
for (const ev of ['dragover', 'dragleave', 'drop']) document.addEventListener(ev, e => {
  const box = e.target.closest?.('[data-drop-kind]'); if (!box) return; e.preventDefault(); box.classList.toggle('pf-m-drag-over', ev === 'dragover');
  if (ev === 'drop') { const fs = e.dataTransfer.files; if (fs.length > 1) toast('info', '一次只收一个文件'); else if (fs[0]) readFile($('[data-file]', box), fs[0]).catch(x => toast('danger', x.message)); }
});
async function readFile(input, f = input.files[0]) {
  const kind = input.dataset.file, box = input.closest('.pf-v6-c-file-upload'); input.value = ''; if (!f) return;
  if (f.size > (kind === 'csv' ? 3e6 : 3e7)) return toast('danger', '文件太大了');
  const buf = await f.arrayBuffer();
  if (kind === 'csv') {
    if (/\.xlsx?$/i.test(f.name)) return toast('danger', '这里只能选 CSV。Excel 文件请打开后复制表格，贴到框里。');
    let s; try { s = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { s = new TextDecoder('gb18030').decode(buf); } // 中文 Windows 的 Excel 存 CSV 用 GBK
    const t = $('[data-paste]', box); t.value = s; $('[data-file-name]', box).value = f.name; layers.at(-1).dirty = true; previewPaste(t); return;
  }
  if (kind === 'sheet') return sheetFile(f, buf);
  const t = new TextDecoder().decode(buf);
  if (t.startsWith('{"app":"baodejidian-stock"')) pickedBackup = { name: f.name, data: t }; else { pickedBackup = null; return toast('danger', '这不是备份文件，请重新选'); }
  close(); restoreBox(false);
}

/* ---------- 入库、出库：分三步填 ---------- */
const STEPS = ['基本信息', '选物料、填数量', '核对'];
function wizard(type, id) {
  if (!active().length) return itemForm(null, x => wizard(type, x));
  const W = { type, step: 0, key: newKey(), kind: D.kinds[type][0], date: D.today, party: '', ref: '', person: '', note: '', lines: {}, first: id ? [Number(id)] : [], q: '', locked: false };
  drawWizard(openLayer(`<div class="pf-v6-c-modal-box pf-m-lg" role="dialog" aria-modal="true" aria-label="${TYPES[type]}"><div class="pf-v6-c-wizard"></div></div>`, { W }), true);
}
const wizLines = W => Object.entries(W.lines).map(([id, l]) => ({ ...l, i: item(id) })).filter(l => l.i);
const partyName = W => PARTY[W.kind] || '供应商或客户';
const STEP_BODY = [
  W => `<form class="pf-v6-c-form" novalidate data-wiz>${radios('kind', TYPES[W.type] + '类型', D.kinds[W.type], W.kind)}${grid([
    field('date', '日期', { need: 1, type: 'date', value: W.date, attrs: `max="${D.today}"` }),
    field('party', partyName(W), { value: W.party, attrs: 'maxlength="60" autocomplete="off"' }),
    field('ref', '相关单号', { value: W.ref, attrs: 'maxlength="60" autocomplete="off"', help: '订单号、送货单号等，没有就不填。' }),
    field('person', W.type === 'in' ? '经手人' : '领料人或经手人', { value: W.person, attrs: 'maxlength="30" autocomplete="off"' }),
    [field('note', '备注', { value: W.note, attrs: 'maxlength="300" autocomplete="off"' }), 'pf-m-12-col'],
  ])}</form>`,
  W => stack(toolbar('pick', { mod: 'pf-m-no-padding', find: '搜名称、编码、规格、客户', q: W.q, left: W.type === 'in' ? `<div class="pf-v6-c-toolbar__item">${btn('新增物料', 'wiz-item', { kind: 'link' })}</div>` : '', count: pickCount(W) }), `<div id="pick">${pickList(W)}</div>`),
  W => stack(W.type === 'out' ? heldWarn(W) : '', describe([['类型', esc(W.kind)], ['日期', esc(W.date)], [partyName(W), esc(W.party)], ['相关单号', esc(W.ref)], ['经手人', esc(W.person)], ['备注', esc(W.note)]], 'pf-m-2-col pf-m-3-col-on-lg'),
    table('核对', [{ t: '物料', c: l => nameCell(l.i) }, { t: '批次', c: l => esc(l.batch) }, { t: '现有', c: l => amount(l.i.qty, l.i.unit) }, { t: TYPES[W.type], c: l => `<strong>${amount(num(l.qty), l.i.unit)}</strong>` }, { t: TYPES[W.type] + '后', c: l => amount(W.type === 'in' ? plus(l.i.qty, num(l.qty)) : minus(l.i.qty, num(l.qty)), l.i.unit) }], wizLines(W))),
];
const heldWarn = W => { const bad = wizLines(W).filter(l => l.i.held && milli(num(l.qty)) > milli(minus(l.i.qty, l.i.held))); return bad.length ? alertBox('warning', '会用到订单预留的料', `${bad.map(l => `${esc(l.i.name)}订单留了 ${fmt(l.i.held)} ${esc(l.i.unit)}`).join('，')}。给订单领料，请到那张订单的“材料”里点“领料”。`) : ''; };
function drawWizard(L, first) {
  const W = L.W, t = TYPES[W.type], X = 'pf-v6-c-wizard', lock = W.locked ? 'disabled' : '';
  $('.' + X, L.el).innerHTML = `<div class="${X}__header"><div class="${X}__close">${iconBtn('close', 'close', '关闭')}</div><div class="${X}__title"><h1 class="${X}__title-text">${t}</h1></div></div>
    <button type="button" class="${X}__toggle" data-act="wiz-nav" aria-expanded="false" aria-label="步骤"><span class="${X}__toggle-list"><span class="${X}__toggle-list-item"><span class="${X}__toggle-num">${W.step + 1}</span>${STEPS[W.step]}</span></span><span class="${X}__toggle-icon">${icon('caret')}</span></button>
    <div class="${X}__outer-wrap"><div class="${X}__inner-wrap"><nav class="${X}__nav" aria-label="步骤"><ol class="${X}__nav-list" role="list">${STEPS.map((s, i) => `<li class="${X}__nav-item"><button type="button" class="${X}__nav-link ${i === W.step ? 'pf-m-current' : ''}" ${i === W.step ? 'aria-current="step"' : ''} data-act="wiz-go" data-i="${i}" ${i > W.step || (W.locked && i < W.step) ? 'disabled' : ''}><span class="${X}__nav-link-main"><span class="${X}__nav-link-text">${s}</span></span></button></li>`).join('')}</ol></nav>
    <main class="${X}__main" tabindex="-1"><div class="${X}__main-body"><div class="pf-v6-l-stack pf-m-gutter"><div class="pf-v6-l-stack__item" data-err aria-live="polite" hidden></div><div class="pf-v6-l-stack__item">${STEP_BODY[W.step](W)}</div></div></div></main></div>
    <footer class="${X}__footer">${actions([W.step ? btn('上一步', 'wiz-back', { attrs: lock }) : '', W.step < 2 ? btn('下一步', 'wiz-next', { kind: 'primary' }) : btn('确认' + t, 'wiz-save', { kind: 'primary' })].filter(Boolean), [btn('取消', 'close', { kind: 'link' })])}</footer></div>`;
  const f = W.step === 0 ? $('input[type=radio]:checked', L.el) : W.step === 1 && W.first.length ? $(`[data-qty="${W.first.at(-1)}"]`, L.el) : null;
  stepIn(L, W.step); (f || (first ? $('.' + X + '__nav-link', L.el) : $('main', L.el))).focus({ preventScroll: !!f });
}
const PICK = 50;
function pickRows(W) { // 选过的排最前，其余按搜索结果
  const on = active(), top = i => W.lines[i.id] || W.first.includes(i.id), rest = on.filter(i => !top(i) && hit(i, W.q));
  return { sel: on.filter(top), rest };
}
const pickCount = W => `<span>已填 ${wizLines(W).length} 种</span>`;
function pickList(W) {
  const { sel, rest } = pickRows(W), t = TYPES[W.type];
  return table('选物料', [
    { t: '物料', c: nameCell }, { t: '现有', c: i => amount(i.qty, i.unit) + (W.type === 'out' ? heldNote(i) : '') },
    { t: t + '数量', mod: 'pf-m-width-20', c: i => cellInput(`inputmode="decimal" enterkeyhint="next" data-qty="${i.id}"`, W.lines[i.id]?.qty, `${i.name} ${t}数量`) },
    { t: '批次或炉号', mod: 'pf-m-width-20', c: i => cellInput(`maxlength="60" data-batch="${i.id}"`, W.lines[i.id]?.batch, `${i.name} 批次或炉号`) },
  ], [...sel, ...rest.slice(0, PICK)], { none: empty('没有找到', W.type === 'in' ? '换个词，或者点上面的“新增物料”。' : '换个词再试。', '', { size: 'pf-m-sm', icon: 'find' }) })
    + (rest.length > PICK ? small(`还有 ${rest.length - PICK} 种没列出来，请用上面的搜索。`) : '');
}
const qtyError = (W, i, qty) => (!isQty(qty) ? '要填大于 0 的数字，最多三位小数' : W.type === 'out' && milli(num(qty)) > milli(i.qty) ? `不够，现有 ${fmt(i.qty)} ${i.unit}` : '');
function wizCheck(L) { // 这一步填对了才往下走
  const W = L.W; if (W.step === 0) return validate($('form', L.el), v => ({ date: v.date > D.today && '不能晚于今天' }));
  const lines = wizLines(W); if (!lines.length) { fail(L, new Error('至少给一种物料填上数量')); return false; }
  const bad = lines.filter(l => l.i.off || qtyError(W, l.i, l.qty)); if (!bad.length) return true;
  if (W.step === 1 && bad.some(l => !$(`[data-qty="${l.i.id}"]`, L.el))) { W.q = ''; drawWizard(L); }
  for (const l of bad) { const el = $(`[data-qty="${l.i.id}"]`, L.el); if (el) setError(el, l.i.off ? '已停用，请清空' : qtyError(W, l.i, l.qty)); }
  $('[data-qty][aria-invalid]', L.el)?.focus(); return false;
}
function wizSave(L) {
  const W = L.W;
  return run(L, async () => {
    try {
      const r = await call('/api/doc', { key: W.key, type: W.type, kind: W.kind, date: W.date, party: W.party, ref: W.ref, person: W.person, note: W.note, lines: wizLines(W).map(l => ({ item: l.i.id, qty: num(l.qty), batch: l.batch.trim() })) });
      DONE(L, `${TYPES[W.type]}好了，单号 ${r.no}`); M.rows = null; await load();
    } catch (e) {
      // 网断了，不知道有没有记上：锁住内容，只能原样再点一次，靠编号防止记两次
      if (e.unsure && !W.locked) { W.locked = true; for (const b of $$('[data-act="wiz-back"], [data-act="wiz-go"]:not(.pf-m-current)', L.el)) b.disabled = true; }
      else if (!e.unsure && e.status !== 401 && W.locked) { W.locked = false; $$('[data-act="wiz-back"]', L.el).forEach(b => { b.disabled = false; }); $$('[data-act="wiz-go"]', L.el).forEach((b, i) => { b.disabled = i > W.step; }); }
      if (e.unsure) e.message = `网络断了，不确定有没有记上。请再点一次“确认${TYPES[W.type]}”，不会重复记。`;
      throw e;
    }
  });
}

/* ---------- 盘点 ---------- */
const countDirty = () => Object.values(C.vals).some(c => c.v.trim());
const counted = () => Object.entries(C.vals).filter(([id, c]) => c.v.trim() && item(id)).map(([id, c]) => ({ i: item(id), book: c.book, v: num(c.v) }));
function diffText(id) { const c = C.vals[id]; if (!c?.v.trim() || !isQty(c.v, true)) return ''; const d = minus(num(c.v), c.book); return d ? signed(d) : '一致'; }
function countFoot() {
  const e = counted(), ok = e.filter(c => isQty(c.v, true)), d = ok.filter(c => milli(c.v) !== milli(c.book)).length;
  return `<div class="pf-v6-l-flex pf-m-align-items-center">${[btn('核对并提交', 'count-check', { kind: 'primary' }), e.length ? btn('全部清空', 'count-clear', { kind: 'link' }) : '', `<span>${e.length ? `已填 ${e.length} 种，${d ? `${d} 种对不上` : '目前都一致'}` : '还没有填'}</span>`].filter(Boolean).map(x => `<div class="pf-v6-l-flex__item">${x}</div>`).join('')}</div>`;
}
function showCount(id) { // 跳到某个物料那一行
  const s = LIST.count, at = () => ROWS.count().findIndex(i => i.id === Number(id)); if (at() < 0) { s.q = s.cat = ''; }
  s.page = Math.floor(at() / s.per) + 1; draw(); const el = $(`[data-count-id="${id}"]`); if (el && C.err[id]) setError(el, C.err[id]); el?.focus();
}
function countCheck() {
  const e = counted(); if (!e.length) return toast('warning', '还没有填实盘数');
  const bad = e.filter(c => !isQty(c.v, true)); C.err = Object.fromEntries(bad.map(c => [c.i.id, '要填数字，最多三位小数'])); if (bad.length) return showCount(bad[0].i.id);
  const d = e.filter(c => milli(c.v) !== milli(c.book));
  const L = formModal('核对盘点', `<p>盘了 ${e.length} 种，${d.length ? `其中 ${d.length} 种对不上。提交后按实盘数改账。` : '全部一致，不用改账。'}</p>${d.length ? table('对不上的', [{ t: '物料', c: c => nameCell(c.i) }, { t: '账面', c: c => amount(c.book, c.i.unit) }, { t: '实盘', c: c => amount(c.v, c.i.unit) }, { t: '相差', c: c => signed(minus(c.v, c.book)) }], d) : ''}${grid([field('person', '盘点人', { attrs: 'maxlength="30" autocomplete="off"' }), field('note', '备注', { attrs: 'maxlength="300" autocomplete="off"' })])}`, '提交', async v => {
    C.sent = true;
    try {
      const r = await call('/api/count', { key: C.key, person: v.person, note: v.note, lines: e.map(c => ({ item: c.i.id, book: c.book, actual: c.v })) });
      Object.assign(C, { vals: {}, err: {}, key: newKey(), sent: false }); DONE(L, r.no ? `盘点已提交，单号 ${r.no}` : '盘点完成，全部一致'); M.rows = null; await load();
    } catch (x) { // 盘点时有人出入库：关掉弹窗，请他重数这一项
      if (!x.item || !item(x.item)) throw x;
      delete C.vals[x.item]; C.err = { [x.item]: x.message }; C.key = newKey(); DONE(L); await load(); showCount(x.item);
    }
  }, { size: 'pf-m-md' });
}
function countInput(el) {
  const i = item(el.dataset.countId); delete C.err[i.id];
  if (C.sent) { C.key = newKey(); C.sent = false; } // 提交过又改了数，就当新的一次；账面对不上后台会拦
  if (el.value.trim()) C.vals[i.id] = { v: el.value, book: C.vals[i.id]?.book ?? i.qty }; else delete C.vals[i.id];
  $(`[data-diff="${i.id}"]`).innerHTML = diffText(i.id); $('#count-foot').innerHTML = countFoot();
}

/* ---------- 账号和安全 ---------- */
const own = v => deriveKey(D.me.name, v);
const NOW_PASS = title => field('old', title, { need: 1, type: 'password', attrs: 'autocomplete="current-password" maxlength="200"' });
async function passForm() {
  const r = passkeys?.keys ? passkeys : await call('/api/passkeys'), ks = r.keys;
  formModal('改密码', NOW_PASS('现在的密码') + newPassFields('新密码', D.me.name) + (ks.length ? `<div class="pf-v6-c-form__group" role="group" aria-labelledby="pk-t"><div class="pf-v6-c-form__group-label" id="pk-t"><span class="pf-v6-c-form__label"><span class="pf-v6-c-form__label-text">一起删掉的通行密钥</span></span></div><div class="pf-v6-c-form__group-control pf-m-stack">${ks.map((k, i) => `<div class="pf-v6-c-check"><input class="pf-v6-c-check__input" type="checkbox" id="pk-${i}" data-pk="${esc(k.id)}" checked><label class="pf-v6-c-check__label" for="pk-${i}">${esc(k.name)}</label><span class="pf-v6-c-check__description">${stamp(k.made)} 加的</span></div>`).join('')}${helper(newId(), '怕别人知道密码才改的，请都删掉，以后再重新加。确定是自己的，可以去掉勾留下。')}</div></div>` : ''), '改好', async (v, f, L) => {
    const [old, pass] = [await own(v.old), await freshKey(v.pass)];
    await call('/api/password', { old, pass, keep: $$('[data-pk]', L.el).filter(x => !x.checked).map(x => x.dataset.pk) }, true); passkeys = null; DONE(L, '密码改好了，其他设备要重新登录'); await load(); draw();
  }, { check: v => ({ ...checkNewPass(D.me.name)(v), ...(v.pass && v.pass === v.old ? { pass: '新密码不能和现在的一样' } : {}) }) });
}
const CODE_IF = () => (D.me.otp ? field('code', '现在的动态码', { ...OTP_FIELD[2] }) : ''), checkIf = () => (D.me.otp ? checkCode('code') : null);
const passErr = e => { throw Object.assign(e, { field: e.field === 'pass' ? 'old' : e.field }); };
function otpStart() {
  const on = D.me.otp;
  formModal(on ? '换一部手机' : '开启动态码', `<p>先确认是您本人，再用${on ? '新' : ''}手机扫码。手机上要有动态码 App，比如 Microsoft Authenticator。${on ? '旧手机丢了的，员工请找管理员清除，管理员请退出后用恢复码重设。' : ''}</p>${NOW_PASS('现在的密码')}${CODE_IF()}`, '下一步', async (v, f, L) => {
    const r = await call('/api/otp/new', { pass: await own(v.old), code: num(v.code || '') }, true).catch(passErr); DONE(L); otpScan(r);
  }, { check: checkIf() });
}
function otpSteps({ secret, uri }) {
  const here = /^otpauth:\/\//.test(uri);
  return `<ol class="pf-v6-c-list" role="list"><li>打开手机上的动态码 App，扫下面的码。</li><li>扫好后，把 App 显示的 6 位数字填在最下面。</li></ol>${here ? `<div class="pf-v6-c-form__group">${qrSvg(uri, '动态码的二维码')}</div>` : ''}
    ${copyRow(secret.replace(/(.{4})(?=.)/g, '$1 '), '扫不了？手动填这串密钥', here ? `正在用手机看这一页？<a href="${esc(uri)}">直接加到 App 里</a>` : '')}${field('code', '6 位数字', { ...OTP_FIELD[2], help: '', attrs: OTP_FIELD[2].attrs + ' autofocus' })}`;
}
function otpScan(r) {
  formModal('用手机扫码', otpSteps(r), '确认开启', async (v, f, L) => {
    await call('/api/otp/on', { code: num(v.code) }, true).catch(e => { throw Object.assign(e, { field: e.field || 'code' }); });
    DONE(L, '动态码开好了，下次登录要用'); await load();
  }, { check: checkCode('code') }).dirty = true;
}
function recoveryNew() {
  formModal('重新生成恢复码？', `<p>生成后，旧的恢复码就不能用了。以前下载的备份，恢复到新系统时还是要用当时的恢复码。</p>`, '重新生成', async (v, f, L) => {
    const { recovery } = await call('/api/recovery/new', {}); DONE(L);
    formModal('抄下新的恢复码', `<p>请抄在纸上，或者存进密码管理器。它只显示这一次。</p>${codeFields(recovery)}`, '抄好了', async (w, g, M2) => { await call('/api/recovery/ok', {}); DONE(M2, '恢复码换好了'); noteLoad(); }, { check: checkLast(recovery) }).dirty = true;
  }, { kind: 'warning' });
}
function otpOff() {
  formModal('关闭动态码？', `<p>关掉后，只用密码就能登录，没那么安全。</p>${NOW_PASS('现在的密码')}${CODE_IF()}`, '关闭动态码', async (v, f, L) => { await call('/api/otp/off', { pass: await own(v.old), code: num(v.code || '') }, true).catch(passErr); DONE(L, '动态码关掉了'); await load(); }, { kind: 'warning', okKind: 'danger', check: checkIf() });
}
const saveUser = async (u, more) => { await call('/api/user', { id: u.id, name: u.name, role: u.role, off: u.off, ...more }); users = null; await load(); };
function userNew() {
  formModal('新增账号', field('name', '用户名', { need: 1, attrs: 'maxlength="20" autocomplete="off" autocapitalize="off" spellcheck="false"', help: '建好后不能改。' }) + field('role', '权限', { options: roleOptions(), value: 'staff' }) + newPassFields('初始密码') + '<p>本人第一次登录时，会要求换成自己的密码。</p>', '建好', async (v, f, L) => {
    await call('/api/user', { name: v.name.trim(), role: v.role, off: false, pass: await freshKey(v.pass) }); users = null;
    DONE(L, `建好了。请让${v.name.trim()}打开 ${location.origin} 登录`); await load();
  }, { check: checkNewPass() });
}
function userEdit(u) {
  const self = u.id === D.me.id; if (!mayEdit(u)) return toast('info', u.root ? 'root 的账号只有本人能改' : '管理员的账号只有 root 能改');
  formModal(`修改账号 ${u.name}`, self ? '<p>不能停用自己，也不能改自己的权限。请让 root 来改。root 自己要退，请在账号管理上面移交或者退出。</p>' : field('role', '权限', { options: roleOptions(), value: u.role }) + field('off', '状态', { options: [['', '在用'], ['1', '停用，不能再登录']], value: u.off ? '1' : '' }), self ? '知道了' : '保存', async (v, f, L) => {
    if (!self) await saveUser(u, { role: v.role, off: !!v.off }); DONE(L, self ? '' : '已保存');
  });
}
function userPass(u) {
  formModal(`重设${u.name}的密码`, `<p>重设后，这个账号在所有设备上都会退出。请当面把新密码告诉本人。</p>${newPassFields('新密码', u.name)}`, '重设', async (v, f, L) => { await saveUser(u, { pass: await freshKey(v.pass) }); DONE(L, '密码重设好了'); }, { check: checkNewPass(u.name) });
}

/* ---------- 菜单里有什么。名字:参数:参数 ---------- */
const MENUS = {
  user: () => [[{ t: '我的账号', act: 'go', data: { to: 'me' } }, { t: '关于', act: 'about' }, '-', { t: '退出登录', act: 'logout' }, ...(D.me.otp ? [{ t: '退出，并忘掉这台设备', act: 'logout', data: { forget: 1 } }] : [])]],
  theme: () => [[['look', '主题', [['', '默认'], ['felt', 'Project Felt']]], ['theme', '深浅色', [['', '跟随系统'], ['light', '浅色'], ['dark', '深色']]], ['contrast', '对比度', [['', '跟随系统'], ['normal', '默认'], ['high', '高对比度'], ['glass', '玻璃']]]].map(([k, t, l]) =>
    `<div class="pf-v6-c-menu__search"><p class="theme-title" id="theme-${k}">${t}</p>${toggles(l.map(([v, n]) => ({ t: n, on: v === themeNow(k), act: 'theme', data: { k, v } })), `aria-labelledby="theme-${k}"`)}</div>`).join('<hr class="pf-v6-c-divider">')],
  more: () => [[can(2) && { t: '新增物料', act: 'item-new' }, can(2) && { t: '从 Excel 导入', act: 'import' }, { t: '导出表格', act: 'items-csv' }]],
  row(id) { const i = item(id); return [[!i.off && { t: '入库', act: 'in', data: { id } }, !i.off && { t: '出库', act: 'out', data: { id }, off: !i.qty }, { t: '修改', act: 'item-edit', data: { id } }, '-', { t: i.off ? '重新启用' : '停用', act: 'item-off', data: { id }, sub: !i.off && i.qty ? '库存是 0 才能停用' : '', off: !i.off && !!i.qty }]]; },
  acct(id) { const u = users.find(x => x.id === Number(id)); if (!mayEdit(u)) return [[{ t: u.root ? 'root 的账号只有本人能改' : '管理员的账号只有 root 能改', act: 'close', off: true }]]; return [[{ t: '改权限和状态', act: 'user', data: { id } }, { t: '重设密码', act: 'user-pass', data: { id }, off: u.id === D.me.id, sub: u.id === D.me.id ? '请到“我的账号”里改' : '' }, u.otp && u.id !== D.me.id && { t: '清除动态码', act: 'user-otp', data: { id }, danger: true }]]; },
  f(list, key) { const s = LIST[list], f = FILTERS[list]().find(x => x.key === key), now = key === 'order' ? orderOf(s) : s[key]; return [f.options.map(([v, t]) => ({ t, on: v === now, act: 'filter', data: { list, key, v } })), true]; },
  per: list => [PER.map(n => ({ t: `每页 ${n} 条`, on: LIST[list].per === n, act: 'per', data: { list, v: n } })), true],
};

/* ---------- 点按 ---------- */
const top1 = () => layers.at(-1);
const user = b => users.find(u => u.id === Number(b.dataset.id));
const ACT = {
  reload: () => location.reload(), theme(b) { const go = () => { setTheme(b.dataset.k, b.dataset.v); pressed(b); }; if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(go); else go(); }, skip: () => $('#main').focus(),
  menu: () => setNav($('.pf-v6-c-page__sidebar').inert),
  go: b => { location.hash = b.dataset.to; },
  logout(b) { const go = () => logout(!!b.dataset.forget); return countDirty() ? confirmBox('退出登录？', '还没提交的盘点数字会丢掉。', '退出', go) : go(); },
  'auth-recover': () => authPage('recover'),
  'auth-back': () => authPage('login', { name: authPage.hold?.name }),
  eye(b) { const i = $('input', b.closest('.pf-v6-c-input-group')), show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.firstElementChild.innerHTML = icon(show ? 'eye-off' : 'eye'); b.setAttribute('aria-label', show ? '隐藏密码' : '显示密码'); },
  'pass-make'(b) { // 生成的密码直接显示出来，两格都填好
    const f = b.closest('form'), el = $('[data-new-pass]', f), p = passMake(passFor(el)), two = $('[name="pass2"]', f), eye = $('[data-act="eye"]', el.closest('.pf-v6-c-input-group'));
    if (el.type === 'password') ACT.eye(eye); for (const x of [el, two]) { clearError(x); x.value = p; } if (top1()?.el.contains(f)) top1().dirty = true; passLive(el); el.focus(); el.select();
    toast('info', '已经填好。请先把密码抄下来或存到密码管理器，再提交');
  },
  async copy(b) { const i = $('input', b.closest('.pf-v6-c-clipboard-copy')); try { await navigator.clipboard.writeText(i.value.replace(/\s/g, '')); toast('success', '已复制'); } catch { i.focus(); i.select(); toast('info', '已选中，请按 Ctrl+C 复制'); } },
  close: () => tryClose(), tab: b => pickTab(b),
  // 列表
  jump(b) { // 从总览的数字跳到筛好的列表
    const s = b.dataset.set, to = b.getAttribute('href').slice(1); if (LIST[to]) clearList(to);
    if (to === 'items') { LIST.items.st = Object.hasOwn(ITEM_ST, s || '') ? s : ''; LIST.items.cat = b.dataset.cat || ''; }
    if (to === 'moves') { LIST.moves.type = s || ''; LIST.moves.from = LIST.moves.to = D.today; M.rows = null; }
    location.hash = to;
  },
  sort(b) { const s = LIST[b.dataset.list], k = b.dataset.key; s.dir = s.sort === k ? -s.dir : 1; s.sort = k; changed(b.dataset.list); },
  filter(b) { const { list, key, v } = b.dataset, s = LIST[list]; if (key === 'order') { s.dir = v[0] === '-' ? -1 : 1; s.sort = v.replace('-', ''); } else s[key] = v; if (key === 'when' && v) { s.from = s.to = ''; $$('[data-date]').forEach(i => { i.value = ''; }); } changed(list); },
  unfilter(b) { const { list, key } = b.dataset, s = LIST[list]; if (key === 'date') { s.from = s.to = ''; $$('[data-date]').forEach(i => { i.value = ''; }); } else s[key] = ''; changed(list); },
  clear(b) { clearList(b.dataset.list); const i = $(`[data-find="${b.dataset.list}"]`); i.value = ''; findUi(i); $$('[data-date]').forEach(x => { x.value = ''; }); changed(b.dataset.list); if (wideBar.matches) i.focus(); },
  'find-clear'(b) { const i = $(`[data-find="${b.dataset.list}"]`); i.value = ''; i.focus(); find(i); },
  filters(b) { openFilters(b.closest('[data-bar]'), b.getAttribute('aria-expanded') !== 'true'); },
  page: b => turnPage(b.dataset.list, Number(b.dataset.page)),
  per(b) { const s = LIST[b.dataset.list]; s.page = Math.floor((s.page - 1) * s.per / b.dataset.v) + 1; s.per = Number(b.dataset.v); turnPage(b.dataset.list, s.page); },
  // 物料和单据
  in: b => { closeIf(b); wizard('in', b.dataset.id); }, out: b => { closeIf(b); wizard('out', b.dataset.id); },
  item: b => itemView(item(b.dataset.id)), 'item-new': () => itemForm(), import: importBox, doc: b => docView(b.dataset.no),
  'item-edit'(b) { closeIf(b); itemForm(item(b.dataset.id)); },
  async 'item-off'(b) { const i = item(b.dataset.id); await call('/api/item/off', { id: i.id, off: !i.off }); await load(); toast('success', i.off ? '已重新启用' : '已停用，在“状态”里选“已停用”能找到'); },
  'item-del'(b) { const L = top1(); confirmBox('删除这个物料？', '它还没有任何记录，删掉就没有了。', '删除', async () => { await call('/api/item/delete', { id: Number(b.dataset.id) }); close(L); await load(); toast('success', '已删除'); }, 'danger'); },
  'items-csv': () => download('/api/items.csv', '库存.csv'), 'moves-csv': () => download('/api/moves.csv?' + moveQuery(), '出入库记录.csv'),
  void: b => voidForm(b.dataset.doc, b.dataset.no),
  async demo(b) { busy(b, true); try { await call('/api/demo', {}); await load(); } finally { if (b.isConnected) busy(b, false); } },
  'demo-clear': () => confirmBox('清掉示例数据？', '只删示例物料和它们的记录，您自己录的会留着。', '清掉', async () => { await call('/api/demo/clear', {}); C.vals = {}; M.rows = null; await load(); toast('success', '示例数据清掉了'); }, 'danger'),
  'count-check': countCheck, 'count-clear': () => confirmBox('清空填的数？', '这次盘点填的数都会清掉。', '清空', async () => { C.vals = {}; C.err = {}; draw(); }),
  // 分步填写
  'wiz-nav'(b) { const on = b.classList.toggle('pf-m-expanded'); b.setAttribute('aria-expanded', on); $('.pf-v6-c-wizard__nav', b.parentElement).classList.toggle('pf-m-expanded', on); },
  'wiz-go'(b) { const L = top1(); if (L.busy || L.W.step === Number(b.dataset.i)) return; L.W.step = Number(b.dataset.i); drawWizard(L); },
  'wiz-back'() { const L = top1(); if (L.busy) return; L.W.step--; drawWizard(L); },
  'wiz-next'() { const L = top1(); if (wizCheck(L)) { L.W.step++; drawWizard(L); } },
  'wiz-item'() { const L = top1(); itemForm(null, id => { L.W.first.push(id); drawWizard(L); }); },
  'wiz-save': () => wizSave(top1()),
  // 设置
  pass: passForm, 'otp-on': otpStart, 'otp-off': otpOff, 'recovery-new': recoveryNew, 'moves-all': () => { LIST.moves.all = '1'; loadMoves(); }, 'audit-more': () => loadAudit(true), 'user-new': userNew, user: b => userEdit(user(b)), 'user-pass': b => userPass(user(b)),
  'user-otp'(b) { const u = user(b); confirmBox(`清除${u.name}的动态码？`, '换手机、丢手机时用。清除后只用密码就能登录，请提醒本人重新开启。', '清除', async () => { await saveUser(u, { otpReset: true }); toast('success', '动态码已清除'); }, 'danger'); },
  'cat-new': () => formModal('新增类别', field('cat', '类别名称', { need: 1, attrs: 'maxlength="20" autocomplete="off"' }), '新增', async (v, f, L) => {
    await call('/api/cats', { cats: [...D.cats, v.cat.trim()] }).catch(e => { throw Object.assign(e, { field: 'cat' }); }); await load(); DONE(L, '已新增');
  }, { check: v => ({ cat: D.cats.includes(v.cat.trim()) && '已经有这个类别了' }) }),
  'cat-del'(b) { const c = b.dataset.cat, n = D.items.filter(i => i.cat === c).length; if (D.cats.length < 2) return toast('warning', '至少留一个类别'); confirmBox(`删除类别“${c}”？`, n ? `有 ${n} 种物料在用这个类别。物料不会动，只是新增时选不到它了。` : '还没有物料用它。', '删除', async () => { await call('/api/cats', { cats: D.cats.filter(x => x !== c) }); await load(); toast('success', '已删除'); }, 'danger'); },
  backup: b => backupAll(b),
  file: b => $('[data-file]', b.closest('.pf-v6-c-file-upload, [data-filebox]')).click(),
  'file-clear'(b) { if (b.dataset.kind === 'sheet') return ACT['sheet-no'](); const box = b.closest('.pf-v6-c-file-upload'); $('[data-file-name]', box).value = ''; const t = $('[data-paste]', box); t.value = ''; previewPaste(t); t.focus(); },
  restore: () => modal('从备份恢复', stack('<p>选以前下载的备份文件。选好以后还会再问一次，才开始恢复。</p>', dropBox('json', '.kucun', '文件名以 .kucun 结尾')), btn('取消', 'close', { kind: 'link' })),
};
// 一段一段要，齐了才存成文件。first：root 批准以后执行时，第一段已经拿到了，后面凭 pass 接着要
async function backupAll(b, first) {
  const pass = first?.pass, say = t => { if (b) $(`.${B}__text`, b).textContent = t; }; if (b) busy(b, true, '正在准备'); try {
    let got, next, r;
    for (let i = 0; ; i++) {
      got = []; next = '';
      do { r = first || await call('/api/backup' + (next ? '?next=' + encodeURIComponent(next) : pass ? '?pass=' + encodeURIComponent(pass) : '')); first = null; got.push(r.part); next = r.next; say(`已下载 ${got.length} 段`); } while (next);
      if (!r.changed) break; if (i === 2) throw new Error('一直有人在改数据，请在没人用的时候再下载。');
    }
    saveBlob(new Blob(got), `库存备份-${D.today}.kucun`); toast('success', '备份已下载');
  } catch (e) { if (e.asked) throw e; throw new Error(`备份没有下载完，没有存成文件。${e.message}`); } finally { if (b?.isConnected) busy(b, false); }
}
// 别的系统的备份，要再填那个系统的恢复码
function restoreBox(code) {
  formModal('用这份备份恢复？', `<p>会把 ${esc(pickedBackup.name)} 里的内容放进来。</p>${code ? `<p>这份备份是另一个系统的。恢复后，这个系统也改用那个恢复码，现在的恢复码作废。</p>${RECOVERY_FIELD('下载这份备份时，那个系统的恢复码。')}` : ''}`, '恢复', async (v, f, L) => {
    try { await call('/api/restore', { backup: pickedBackup.data, recovery: v.recovery }); } catch (e) { if (e.need !== 'recovery' || code) throw e; close(L); restoreBox(true); return; }
    close(L); pickedBackup = users = audit = M.rows = null; await start(); toast('success', '恢复好了，请核对一下库存');
  }, { kind: 'warning' });
}
const closeIf = b => { const L = top1(); if (L && L.el.contains(b)) close(L); };
const clearList = list => Object.assign(LIST[list], { q: '', page: 1 }, list === 'moves' ? { type: '', from: '', to: '' } : list === 'audit' ? { when: '', who: '', act: '', dev: '', from: '', to: '' } : LIST[list].reset || { cat: '' }, list === 'items' ? { st: '' } : {});
async function turnPage(list, n) {
  const s = LIST[list]; if (list === 'moves') while (M.more && M.rows.length < n * s.per) { const had = M.rows.length; await loadMoves(true); if (M.rows.length === had) break; }
  s.page = n; redraw(list);
  if ($('#list').getBoundingClientRect().top < $('#main').getBoundingClientRect().top) $('#list').scrollIntoView(); // 从下面翻页的，回到表头开始看
}
// 关弹窗前，填过东西就先问一声
function tryClose() {
  const L = top1(); if (!L || L.busy) return;
  if (L.W?.locked) return confirmBox('先别走，还没确认', '这张单可能已经记上了。关掉的话，请到“出入库记录”里看一下，避免再记一次。', '还是关掉', async () => { close(L); M.rows = null; await load(); }, 'danger');
  if (L.dirty) confirmBox('不保存就关掉？', '刚才填的内容会丢掉。', '关掉', async () => close(L), 'danger'); else close(L);
}

document.addEventListener('click', async e => {
  const m = e.target.closest('[data-menu]');
  if (m) { if (popup?.toggle === m) return closeMenu(true); const [name, ...args] = m.dataset.menu.split(':'); return openMenu(m, ...MENUS[name](...args)); }
  if (popup && !popup.el.contains(e.target)) closeMenu();
  if (e.target.closest('[data-nav]') && !wideNav.matches) setNav(false);
  else if (!wideNav.matches && $('.pf-v6-c-page__sidebar.pf-m-expanded') && !e.target.closest('.pf-v6-c-page__sidebar, [data-act="menu"]')) setNav(false);
  const b = e.target.closest('[data-act]'), act = b && ACT[b.dataset.act]; if (!act || b.disabled || b.getAttribute('aria-disabled') === 'true') return;
  e.preventDefault(); if (popup?.el.contains(b) && !popup.stay) closeMenu(true);
  try { await act(b); } catch (x) { if (!x.asked && (D || !x.status)) toast('danger', x.message); }
});
document.addEventListener('submit', e => {
  e.preventDefault(); const f = e.target;
  if (f.dataset.auth) authSubmit(f); else if (f.hasAttribute('data-wiz')) ACT['wiz-next'](); else if (top1()?.submit) top1().submit();
});

/* ---------- 输入 ---------- */
let timer, composing = false;
const findUi = el => { $('.pf-v6-c-text-input-group__utilities', el.closest('.pf-v6-c-text-input-group')).hidden = !el.value; };
function find(el) {
  const list = el.dataset.find; findUi(el);
  if (list === 'pick') { const W = top1().W; W.q = el.value; $('#pick').innerHTML = pickList(W); return; }
  LIST[list].q = el.value; clearTimeout(timer); if (list === 'moves' || list === 'audit') timer = setTimeout(() => changed(list), 600); else changed(list);
}
document.addEventListener('compositionstart', () => { composing = true; });
document.addEventListener('compositionend', e => { composing = false; if (e.target.matches('[data-find]')) find(e.target); });
document.addEventListener('input', e => {
  const t = e.target, L = top1(), d = t.dataset;
  if (d.find) { if (!composing) find(t); return; }
  clearError(t); if (L && L.el.contains(t)) L.dirty = true;
  if (t.form && (d.newPass !== undefined || t.name === 'name')) { const p = $('[data-new-pass]', t.form); if (p) passLive(p); }
  if (d.countId) return countInput(t);
  if (d.paste !== undefined) return previewPaste(t);
  if (!L?.W) return;
  if (d.qty || d.batch) {
    const id = d.qty || d.batch, qty = $(`[data-qty="${id}"]`).value, batch = $(`[data-batch="${id}"]`).value;
    if (qty.trim() || batch.trim()) L.W.lines[id] = { qty, batch }; else delete L.W.lines[id];
    $('[data-count="pick"]', L.el).innerHTML = pickCount(L.W);
  } else if (t.name) { L.W[t.name] = t.value; if (t.name === 'kind') $('.pf-v6-c-form__label-text', $('[name="party"]', L.el).closest('.pf-v6-c-form__group')).textContent = partyName(L.W); }
});
document.addEventListener('change', e => {
  const t = e.target, d = t.dataset;
  if (d.date) { const s = LIST[d.list]; s[d.date] = t.value; if (t.value && s.when) s.when = ''; changed(d.list); }
  else if (d.page) turnPage(d.page, Math.min(Math.max(1, Math.round(Number(t.value)) || 1), Number(t.max)));
  else if (d.file) readFile(t).catch(() => toast('danger', '这个文件读不了'));
  else if (d.qty && t.value.trim() && top1()?.W) { const W = top1().W, msg = qtyError(W, item(d.qty), t.value); if (msg) setError(t, msg); }
  else if (d.countId && t.value.trim() && !isQty(t.value, true)) setError(t, '要填数字，最多三位小数');
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (layers.length) { e.preventDefault(); tryClose(); } else if (!wideNav.matches && $('.pf-v6-c-page__sidebar.pf-m-expanded')) { setNav(false); $('[data-act="menu"]').focus(); } }
  // 填数量时按回车跳到下一行
  if (e.key === 'Enter' && !e.isComposing && e.target.matches?.('[data-count-id], [data-qty], [data-batch]')) { e.preventDefault(); const a = e.target.dataset, k = a.countId ? '[data-count-id]' : a.qty ? '[data-qty]' : '[data-batch]', all = $$(k); all[all.indexOf(e.target) + 1]?.focus(); }
});
addEventListener('beforeunload', e => { if (layers.some(l => l.dirty && !l.relogin) || (D && countDirty())) e.preventDefault(); });

/* ---------- 地址和自动刷新 ---------- */
function route() {
  const [h, id = ''] = location.hash.slice(1).split('/'), to = pageOf(h) ? h : 'home'; if (!D) { page = to; subId = id; return; }
  if (layers.length) { // 弹窗开着时按了手机的返回键：没填东西就关掉，填过就留在这里先问
    if (layers.some(l => l.dirty || l.busy)) { history.pushState(null, '', '#' + page + (subId ? '/' + subId : '')); tryClose(); return; }
    closeAll();
  }
  if (to === page && id === subId) return; page = to; subId = id; if (to === 'moves') M.rows = null; if (to === 'users') users = null; if (to === 'audit') { audit = null; clearList('audit'); }
  const at = PAGES.flatMap(p => p[1]).findIndex(p => p[0] === page) + (subId ? .5 : 0), dir = at >= (route.at ?? at) ? 1 : -1; route.at = at; turnTo($('#main'), dir, () => { draw(); $('#main').scrollTop = 0; }); $('#main').focus({ preventScroll: true });
}
phone.addEventListener('change', () => { if (D && page === 'items') draw(); }); addEventListener('hashchange', route); addEventListener('popstate', () => { if (!D) start(); });
// 别人改了库存，这里也跟上。正在填东西、开着弹窗或菜单时不打断
const typing = () => /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName);
async function refresh() {
  if (!D || document.hidden || layers.length || popup || typing() || countDirty() || Date.now() - D.at < 20000) return;
  try { const d = await call('/api/data?v=' + encodeURIComponent(D.v), undefined, false, true); if (!D || layers.length || popup || typing()) return; if (d.same) { D.at = new Date(); return; } D = d; D.at = new Date(); if (page === 'moves' && LIST.moves.page === 1) loadMoves(); draw(); ON_LOAD.forEach(f => f()); } catch { /* 下一轮再试 */ }
}
document.addEventListener('visibilitychange', refresh); setInterval(refresh, 60000);
