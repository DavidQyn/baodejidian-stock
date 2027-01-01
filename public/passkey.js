// SPDX-License-Identifier: AGPL-3.0-only
// 通行密钥：用指纹、人脸或 PIN 登录。钥匙存在手机、电脑或密码管理器里，网站只有能核对签名的那一半
'use strict';
const HAS_KEY = !!(globalThis.PublicKeyCredential && navigator.credentials);
let passkeys = null;
ON_LOGOUT.push(() => { passkeys = null; });
const loadKeys = fetchInto('/api/passkeys', r => { passkeys = r.keys ? r : { host: '', keys: [] }; }, 'me');
const unb64 = s => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
// 弹窗里的那个按钮。这个网址没登记过通行密钥的，不显示
const keyButton = text => (HAS_KEY && D.me.passkey ? `<div class="pf-v6-c-form__group">${btn(text, 'passkey-modal', { kind: 'secondary block' })}</div>` : '');

// 浏览器的报错是英文，换成能看懂的
const NOT_DONE = { get: '没有完成。可能是取消了，也可能是这里没有这个网站的通行密钥', here: '没有完成，可能是取消了，或者等得太久了。请再点一次“下一步”', away: '扫码没有成功。请用下面的办法，直接在手机上加' };
async function ask(fn, kind = 'get') {
  const from = Date.now(); try { return await fn(); } catch (e) {
    console.warn('通行密钥', e.name, e.message);
    throw new Error(({ NotAllowedError: NOT_DONE[kind], AbortError: '没有完成，请再试一次', InvalidStateError: '这台设备已经加过通行密钥了', NotSupportedError: '这台设备不支持，请换手机试试', ConstraintError: '这台设备没有设指纹、人脸或 PIN，请先设好' }[e.name] || '这台设备没有回应，请再试一次') + (kind === 'away' ? `（${e.name}，等了 ${Math.round((Date.now() - from) / 1000)} 秒）` : ''));
  }
}
// 让设备签一道考题，返回要交给后台的内容
async function signKey() {
  const t = await call('/api/passkey/start', {}, true), k = await ask(() => navigator.credentials.get({ publicKey: { challenge: unb64(t.challenge), rpId: t.host, userVerification: 'required', timeout: 240000 } })), r = k.response;
  return { id: b64url(k.rawId), client: b64url(r.clientDataJSON), auth: b64url(r.authenticatorData), sig: b64url(r.signature), ...(r.userHandle?.byteLength ? { user: b64url(r.userHandle) } : {}) };
}
async function keyLogin(b) {
  if (authBusy) return; authBusy = true; $('form[data-auth] [data-err]').hidden = true; busy(b, true, '请按设备上的提示做');
  try {
    await call('/api/passkey/login', { ...await signKey(), as: isAdminDoor() ? 'admin' : 'staff' });
    authPage.hold = null; try { await load(); } catch (e) { if (!e.need) throw e; await step(e.need); }
  } catch (e) { if (b.isConnected) authError(e.message); } finally { authBusy = false; if (b.isConnected) busy(b, false); }
}
const deviceName = () => { const u = navigator.userAgent; return /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? '安卓手机' : /Windows/.test(u) ? 'Windows 电脑' : /Mac/.test(u) ? 'Mac' : '通行密钥'; };
let awayTry = 0; // 扫码失败过几次。单数次以后换宽松的写法（和 webauthn.io 的默认一样），好分清是不是要求太严
async function keyAdd() {
  // 这台设备自己能存的，就直接存这里，不让系统先弹二维码
  const here = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable?.().catch(() => false), mine = deviceName(), pc = /Windows|Mac/.test(mine);
  formModal('加通行密钥', `<p>点“下一步”后，按提示用指纹、人脸或 PIN 确认。公用的电脑上不要加。</p>${radios('place', '存在哪里', [['here', here ? `这台设备（${mine}）` : `这台设备（还用不了，${/Windows/.test(mine) ? '请先到“设置、账户、登录选项”里设好 PIN' : '请先设好指纹、人脸或 PIN'}）`], ['away', '别的手机或安全钥匙']], here ? 'here' : 'away')}
    ${pc ? `<div class="pf-v6-c-form__group" data-away><p><strong>更稳的办法：直接在手机上加。</strong>用手机相机扫这个码，打开本系统，登录后到“我的账号”里点“加一把”。</p><div class="qr-box">${qrSvg(location.origin + location.pathname + '#me', '用手机打开本系统')}</div><p>点“下一步”是让系统扫码，要做到这三条：</p><ul class="pf-v6-c-list" role="list"><li>电脑和手机都开着蓝牙，放在一起。电脑没有蓝牙就不能扫码。</li><li>用手机自带的相机扫，不要用微信扫。</li><li>iPhone 要打开 iCloud 里的“密码和钥匙串”。</li></ul></div>` : ''}${field('name', '名字', { need: 1, value: mine, help: '方便以后认出是哪一台。', attrs: 'maxlength="30" autocomplete="off"' })}`, '下一步', async (v, f, L) => {
    const at = v.place === 'away' ? 'away' : 'here', easy = at === 'away' && awayTry % 2 === 1, want = easy ? 'preferred' : 'required', t = await call('/api/passkey/new', {}), k = await ask(() => navigator.credentials.create({ publicKey: {
      challenge: unb64(t.challenge), rp: { id: t.host, name: '宝德机电 库存管理' }, user: { id: unb64(t.user), name: D.me.name, displayName: D.me.name },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], excludeCredentials: t.have.map(id => ({ type: 'public-key', id: unb64(id) })),
      authenticatorSelection: { ...(easy ? {} : { authenticatorAttachment: at === 'here' ? 'platform' : 'cross-platform' }), residentKey: want, requireResidentKey: !easy, userVerification: want }, ...(easy ? {} : { hints: at === 'here' ? ['client-device'] : ['hybrid', 'security-key'] }), extensions: { credProps: true }, attestation: 'none', timeout: 240000,
    } }), at).catch(e => { if (at === 'away') { awayTry++; e.message += easy ? '（宽松写法也不行）' : '。再点一次“下一步”，会换一种写法再试'; } throw e; }), r = k.response;
    // 没把账号存进去的安全钥匙，登录时认不出是谁，不能用
    if (k.getClientExtensionResults?.().credProps?.rk === false) throw new Error('这把钥匙存不了账号，请换手机或别的钥匙');
    await call('/api/passkey/add', { name: v.name.trim(), id: b64url(k.rawId), client: b64url(r.clientDataJSON), auth: b64url(r.getAuthenticatorData()), pub: b64url(r.getPublicKey()), alg: r.getPublicKeyAlgorithm() });
    passkeys = null; DONE(L, '加好了，下次可以用它登录'); await load();
  });
}
// “我的账号”里的卡片
function keyCard() {
  // PatternFly 的 Data list：名字和时间在左，删除在右
  const X = 'pf-v6-c-data-list', rows = passkeys?.keys.map(k => `<li class="${X}__item" aria-labelledby="key-${esc(k.id)}"><div class="${X}__item-row"><div class="${X}__item-content"><div class="${X}__cell"><strong id="key-${esc(k.id)}">${esc(k.name)}</strong>${k.host === passkeys.host ? '' : small(`只能在 ${esc(k.host)} 用`)}${small(`${stamp(k.made)} 加的`)}${small(k.used ? `上次用是 ${stamp(k.used)}` : '还没用过')}</div></div><div class="${X}__item-action"><div class="${X}__action">${btn('删除', 'passkey-del', { kind: 'link danger', data: { id: k.id } })}</div></div></div></li>`).join('');
  return card('通行密钥', stack('用指纹、人脸或 PIN 登录，不用填密码和动态码。密码照样能用。', rows ? `<ul class="pf-v6-c-data-list" role="list" aria-label="通行密钥">${rows}</ul>` : passkeys ? label('还没有加') : spinner('md')), HAS_KEY ? btn('加一把', 'passkey-add') : small('这个浏览器不支持通行密钥。'));
}
Object.assign(ACT, {
  'passkey-login': keyLogin, 'passkey-add': keyAdd, 'passkey-modal': () => { const L = top1(); return run(L, L.passkey); },
  'passkey-del'(b) { const k = passkeys.keys.find(x => x.id === b.dataset.id); confirmBox(`删除“${esc(k.name)}”？`, '删掉后，就不能用它登录了。手机或电脑里存的那一份，要到设备的设置里另外删。', '删除', async () => { await call('/api/passkey/del', { id: k.id }); passkeys = null; await load(); toast('success', '已删除'); }, 'danger'); },
});
