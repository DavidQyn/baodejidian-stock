// SPDX-License-Identifier: AGPL-3.0-only
// 通行密钥（WebAuthn）：只管核对浏览器交来的东西对不对，不碰数据库
import { Bad } from './lib.js';
import { mac, rand } from './vault.js';

const enc = new TextEncoder(), LIFE = 5 * 60e3;
export const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
// 浏览器交来的都是 base64url。先看长度和字符，再解开
export const bytes = (v, max, min = 1) => {
  if (typeof v !== 'string' || !/^[\w-]+$/.test(v) || v.length > Math.ceil(max * 4 / 3) || v.length % 4 === 1) throw bad();
  const b = Uint8Array.from(atob(v.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0)); if (b.length < min || b.length > max) throw bad(); return b;
};
const bad = () => new Bad('通行密钥没有核对上，请再试一次', 400);
const sha = async b => new Uint8Array(await crypto.subtle.digest('SHA-256', b));
const eq = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i % (b.length || 1)]; return d === 0; };

/* ---------- 考题：时间、随机数、我们自己的签名，所以发出去时不用存 ---------- */
// kind 里写明是登录用还是给哪个账号登记用，不能混着用
const sign = async (key, kind, head) => (await mac(key, `${kind}|${b64u(head)}`)).slice(0, 16);
export async function challenge(key, kind) {
  const head = new Uint8Array(24); new DataView(head.buffer).setFloat64(0, Date.now() + LIFE); head.set(rand(16), 8);
  return b64u([...head, ...await sign(key, kind, head)]);
}

// 两种用法都要核对的部分。返回考题（调用的人要记下它用过了）和认证器数据
async function common({ key, kind, type, url, client, auth }) {
  let c; try { c = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(client)); } catch { throw bad(); }
  if (c?.type !== type || c.origin !== url.origin || c.crossOrigin === true) throw bad();
  const q = bytes(c.challenge, 40, 40), head = q.slice(0, 24), exp = new DataView(head.buffer).getFloat64(0);
  if (!eq(q.slice(24), await sign(key, kind, head))) throw bad();
  if (!(exp > Date.now())) throw new Bad('等太久了，请再试一次', 400);
  if (auth.length < 37 || !eq(auth.slice(0, 32), await sha(enc.encode(url.hostname)))) throw bad();
  if (!(auth[32] & 1)) throw bad();
  if (!(auth[32] & 4)) throw new Bad('这把通行密钥没有用指纹、人脸或 PIN 确认，不能用来登录', 400); // 确认过本人的才能代替密码加动态码
  return { used: c.challenge, exp, count: new DataView(auth.buffer, auth.byteOffset).getUint32(33) };
}

const ALG = { '-7': { name: 'ECDSA', namedCurve: 'P-256' }, '-257': { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } }; // ES256 手机和多数电脑用，RS256 是 Windows Hello
async function importKey(pub, alg) {
  if (!Object.hasOwn(ALG, alg)) throw new Bad('这种通行密钥不支持，请换一个', 400);
  let k; try { k = await crypto.subtle.importKey('spki', pub, ALG[alg], false, ['verify']); } catch { throw bad(); }
  if (String(alg) === '-257' && !(k.algorithm.modulusLength >= 2048 && k.algorithm.modulusLength <= 4096)) throw bad(); return k;
}

// 登记一把新的。不查是什么牌子的认证器（attestation: none），本人已经用密码和动态码确认过
export async function enroll(key, kind, url, b) {
  const id = bytes(b.id, 1023, 16), auth = bytes(b.auth, 4096, 55), pub = bytes(b.pub, 1024, 32), alg = Number(b.alg);
  const r = await common({ key, kind, type: 'webauthn.create', url, client: bytes(b.client, 4096), auth });
  const n = auth[53] << 8 | auth[54]; if (!(auth[32] & 64) || !eq(auth.slice(55, 55 + n), id)) throw bad();
  await importKey(pub, alg); return { ...r, id: b64u(id), pub: b64u(pub), alg };
}

// ECDSA 签名送来时是 DER 格式，WebCrypto 要两个 32 字节拼起来
function raw(der) {
  let i = 2; const out = new Uint8Array(64); if (der[0] !== 48 || der[1] !== der.length - 2) throw bad();
  for (const at of [32, 64]) {
    const n = der[i + 1]; if (der[i] !== 2 || !n || n > 33 || i + 2 + n > der.length) throw bad();
    let v = der.slice(i + 2, i + 2 + n); i += 2 + n; if (v.length === 33) { if (v[0]) throw bad(); v = v.slice(1); } out.set(v, at - v.length);
  }
  if (i !== der.length) throw bad(); return out;
}
// 用登记过的钥匙核对签名。saved = 数据库里那一行
export async function verify(key, kind, url, b, saved) {
  const client = bytes(b.client, 4096), auth = bytes(b.auth, 4096, 37), sig = bytes(b.sig, 1024, 8);
  const r = await common({ key, kind, type: 'webauthn.get', url, client, auth }), k = await importKey(bytes(saved.pub, 1024), saved.alg);
  const ok = await crypto.subtle.verify(saved.alg === -7 ? { name: 'ECDSA', hash: 'SHA-256' } : 'RSASSA-PKCS1-v1_5', k, saved.alg === -7 ? raw(sig) : sig, new Uint8Array([...auth, ...await sha(client)]));
  if (!ok) throw bad(); return r;
}
