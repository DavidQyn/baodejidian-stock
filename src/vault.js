// SPDX-License-Identifier: GPL-2.0-only
// 敏感内容（联系方式、合同内容、图纸）先加密再存进数据库。钥匙由部署时设的 PEPPER 推出来，不在数据库里
// 用法：await seal(env, 'customers.phone', '值')；await open(env, 'customers.phone', 密文)。第二个参数写“表.列”，换个地方就解不开
const enc = new TextEncoder(), dec = new TextDecoder();
const cache = new WeakMap();
function keyFor(env) {
  if (!cache.has(env)) cache.set(env, (async () => {
    const root = await crypto.subtle.importKey('raw', enc.encode(env.PEPPER), 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('baodejidian-stock'), info: enc.encode('field-v1') }, root, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  })());
  return cache.get(env);
}
const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
// 二进制：前 12 字节是随机数，后面是密文
export async function sealBytes(env, where, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(where) }, await keyFor(env), bytes));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out;
}
export async function openBytes(env, where, data) {
  const u = new Uint8Array(data); return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: enc.encode(where) }, await keyFor(env), u.subarray(12)));
}
export const seal = async (env, where, text) => (text ? 'v1:' + b64(await sealBytes(env, where, enc.encode(text))) : '');
export async function open(env, where, s) {
  if (!s) return ''; if (!s.startsWith('v1:')) throw new Error('密文格式不对 ' + where);
  return dec.decode(await openBytes(env, where, unb64(s.slice(3))));
}
