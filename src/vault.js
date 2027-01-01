// SPDX-License-Identifier: AGPL-3.0-only
// 密钥和加密。
// 真正用来加密的是一把随机的根密钥（64 字节：前一半管登录，后一半管数据），存在 meta 表的 vault 里，用两把锁各包一份：
//   main 用部署时设的 PEPPER 包，平常用；spare 用恢复码包，PEPPER 丢了、换系统、管理员忘了密码时用
// 数据库被人拿走，没有 PEPPER 也没有恢复码，就打不开
// 用法：await seal(env, 'customers.phone', '值', 这一行的 key)；await open(env, 'customers.phone', 密文, 这一行的 key)。换一列、换一行都解不开
import { Bad } from './lib.js';

const enc = new TextEncoder(), dec = new TextDecoder();
export const rand = n => crypto.getRandomValues(new Uint8Array(n));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
// 主密钥要够长、够乱。随手编的容易被人猜出来
export const goodPepper = s => String(s || '').length >= 32 && new Set(String(s)).size >= 10;

const hkdf = async (secret, info) => crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('baodejidian-stock'), info: enc.encode(info) }, await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']), 256);
const aesKey = async (secret, info) => crypto.subtle.importKey('raw', await hkdf(secret, info), 'AES-GCM', false, ['encrypt', 'decrypt']);
const macKey = async (secret, info) => crypto.subtle.importKey('raw', await hkdf(secret, info), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
async function lock(key, aad, bytes) {
  const iv = rand(12), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, bytes)), out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12); return out;
}
const unlock = async (key, aad, u) => new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: enc.encode(aad) }, key, u.subarray(12)));

/* ---------- 恢复码：30 个字符，150 位随机。没有 I L O U，免得看错 ---------- */
const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const newCode = () => Array.from(rand(30), x => ALPHA[x & 31]).join('').match(/.{5}/g).join('-');
const cleanCode = v => {
  const s = String(v ?? '').slice(0, 200).normalize('NFKC').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (s.length !== 30 || [...s].some(c => !ALPHA.includes(c))) throw new Bad('恢复码一共 6 组，每组 5 个字符，请检查有没有抄漏', 400, { field: 'recovery' }); return s;
};

/* ---------- 根密钥 ---------- */
const WRAP = { main: 'wrap-v1', spare: 'recover-v1' };
const wrap = async (secret, kind, id, root) => (await lock(await aesKey(enc.encode(secret), WRAP[kind]), `vault|${kind}|${id}`, root)).toBase64();
const unwrap = async (secret, kind, id, text) => unlock(await aesKey(enc.encode(secret), WRAP[kind]), `vault|${kind}|${id}`, Uint8Array.fromBase64(text));
const pack = async (env, id, root, code) => JSON.stringify({ id, main: await wrap(env.PEPPER, 'main', id, root), spare: await wrap(cleanCode(code), 'spare', id, root) });
async function keysOf(id, root) {
  const a = root.slice(0, 32), b = root.slice(32), [login, pk, salt, otp, field] = await Promise.all([macKey(a, 'login-v1'), macKey(a, 'passkey-v1'), macKey(a, 'salt-v1'), aesKey(a, 'otp-v1'), aesKey(b, 'field-v1')]); return { id, login, pk, salt, otp, field };
}
export async function makeVault(env) { const code = newCode(); return { code, raw: await pack(env, rand(4).toHex(), rand(64), code) }; }
// 平常打开：同一把就用记着的，不重复算。PEPPER 不对返回 null
let last = {};
export async function openVault(env, raw) {
  if (last.raw === raw && last.pepper === env.PEPPER) return last.keys;
  const v = JSON.parse(raw); let root; try { root = await unwrap(env.PEPPER, 'main', v.id, v.main); } catch { return null; }
  const keys = await keysOf(v.id, root); last = { raw, pepper: env.PEPPER, keys }; return keys;
}
export async function withCode(v, code) { const c = cleanCode(code); try { return await unwrap(c, 'spare', v.id, v.spare); } catch { throw new Bad('恢复码不对。如果重新生成过，要用当时有效的那一个', 400, { field: 'recovery' }); } }
// 换了 PEPPER：用恢复码打开，再用新的 PEPPER 包一份
export async function rewrap(env, raw, code) { const v = JSON.parse(raw), root = await withCode(v, code); return JSON.stringify({ ...v, main: await wrap(env.PEPPER, 'main', v.id, root) }); }
// 换一个恢复码，旧的作废
export async function recode(env, raw) { const v = JSON.parse(raw), code = newCode(); return { code, raw: await pack(env, v.id, await unwrap(env.PEPPER, 'main', v.id, v.main), code) }; }
// 恢复别的系统的备份：登录那一半留着自己的，数据那一半换成备份的
export async function adopt(env, raw, from, code) {
  const old = await withCode(from, code), mine = JSON.parse(raw), root = await unwrap(env.PEPPER, 'main', mine.id, mine.main); root.set(old.subarray(32), 32);
  return { raw: await pack(env, from.id, root, code), keys: await keysOf(from.id, root) };
}

/* ---------- 加密内容 ---------- */
// 二进制：第 1 个字节是版本，后 4 个是钥匙编号，再是 12 字节随机数和密文
const HEAD = 5;
export async function sealBytes({ keys }, where, bytes) { const u = await lock(keys.field, where, bytes), out = new Uint8Array(HEAD + u.length); out[0] = 1; out.set(Uint8Array.fromHex(keys.id), 1); out.set(u, HEAD); return out; }
export async function openBytes({ keys }, where, data) {
  const u = new Uint8Array(data); if (u[0] !== 1 || !same(u.subarray(1, HEAD), Uint8Array.fromHex(keys.id))) throw new Error('这段内容不是用现在的密钥加密的 ' + where);
  return unlock(keys.field, where, u.subarray(HEAD));
}
export const seal = async ({ keys }, where, text, row) => (text ? `v1.${keys.id}:` + (await lock(keys.field, `${where}|${row}`, enc.encode(text))).toBase64() : '');
export async function open({ keys }, where, s, row) {
  if (!s) return ''; if (row == null) throw new Error('没有给行的 key ' + where); if (!s.startsWith(`v1.${keys.id}:`)) throw new Error('这段内容不是用现在的密钥加密的 ' + where);
  return dec.decode(await unlock(keys.field, `${where}|${row}`, Uint8Array.fromBase64(s.slice(s.indexOf(':') + 1))));
}
// 动态码的密钥用登录那一半，绑定账号
export const sealOtp = async ({ keys }, id, raw) => (await lock(keys.otp, 'user|' + id, raw)).toBase64();
export const openOtp = ({ keys }, id, s) => unlock(keys.otp, 'user|' + id, Uint8Array.fromBase64(s));
export const mac = async (key, msg) => new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
