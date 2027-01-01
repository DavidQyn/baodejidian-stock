// SPDX-License-Identifier: AGPL-3.0-only
// 账号、登录、动态码、安全记录
import { Bad, CAPS, alarm, audit, has, intId, isErr, like, text } from './lib.js';
import { dropAsks } from './asks.js';
import { b64u, bytes, challenge, enroll, verify } from './webauthn.js';
import { goodPepper, mac, makeVault, openOtp, openVault, rand, recode, rewrap, sealOtp, withCode } from './vault.js';

const ITER = 600000, WAIT = 15 * 60e3, HOUR = 3600e3, DAY = 24 * HOUR;
const enc = new TextEncoder();
const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
export const ready = env => goodPepper(env.PEPPER);
const setupReady = env => String(env.SETUP_CODE || '').length >= 12; // 只有建第一个管理员时要，建好后可以删掉

export const sha = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
function same(a, b) { // 比较时间不随内容变
  a = enc.encode(a); b = enc.encode(b); let d = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i % (b.length || 1)];
  return d === 0;
}
export const norm = v => String(v ?? '').normalize('NFKC').trim().toLowerCase();
const userName = v => { const n = text(v, '用户名', 20, true, 'name').normalize('NFKC'); if (/[\s"'<>\\/]/.test(n)) throw new Bad('用户名里不能有空格和特殊符号', 400, { field: 'name' }); return n; };
const passKey = (v, field = 'pass') => { if (typeof v !== 'string' || !/^[\w-]{43}$/.test(v)) throw new Bad('密码格式不对，请刷新页面再试', 400, { field }); return v; };
// 浏览器已经把密码算了 60 万次，这里再用登录密钥算一次。数据库被人拿走，没有密钥也没法试密码
const stored = async (keys, name, key) => hex(await mac(keys.login, `pw|${norm(name)}|${key}`));
// 设新密码时浏览器交来“次数.盐.结果”。盐每次随机，跟着账号存
const newPass = async (keys, name, v) => {
  const [, iter, salt, key] = /^(\d{6,8})\.([0-9a-f]{32})\.([\w-]{43})$/.exec(typeof v === 'string' ? v : '') || [];
  if (!key || iter < ITER || iter > 1e7) throw new Bad('密码格式不对，请刷新页面再试', 400, { field: 'pass' }); return [await stored(keys, name, key), salt, Number(iter)];
};

/* ---------- 限制试密码 ---------- */
// 先只读一次：已经锁住的直接拒绝，一行都不写，免得被人拿来耗光当天的写入额度。没锁的再原子加一，很多请求同时来也不会一起漏过去
// who 有值时，刚被锁的那一次记进安全记录。返回每一项现在是第几次
export async function limit(d, pairs, who, wait = WAIT, say = '输错次数太多，请 15 分钟后再试') {
  const now = Date.now(), old = now - wait, k = await Promise.all(pairs.map(p => sha(p[0]))), max = new Map(k.map((x, i) => [x, pairs[i][1]])), json = JSON.stringify(k), stop = () => new Bad(say, 429);
  if ((await d.all('SELECT k, n FROM tries WHERE k IN (SELECT value FROM json_each(?)) AND t>=?', json, old)).some(r => r.n > max.get(r.k))) throw stop();
  const rows = await d.all(`INSERT INTO tries(k,n,t) SELECT value,1,?2 FROM json_each(?1) WHERE 1 ON CONFLICT(k) DO UPDATE SET n=CASE WHEN t<?3 THEN 1 ELSE n+1 END, t=CASE WHEN t<?3 THEN ?2 ELSE t END RETURNING k, n`, json, now, old), n = new Map(rows.map(r => [r.k, r.n]));
  if (rows.some(r => r.n > max.get(r.k))) { if (who && rows.some(r => r.n === max.get(r.k) + 1)) await audit(d, who, `试太多次，锁 ${wait < HOUR ? '15 分钟' : '24 小时'}`).run(); throw stop(); }
  return k.map(x => n.get(x));
}
async function clear(d, zero, back = []) {
  const j = async l => JSON.stringify(await Promise.all(l.map(sha)));
  await d.batch([d.q('DELETE FROM tries WHERE k IN (SELECT value FROM json_each(?)) OR t<?', await j(zero), Date.now() - DAY), ...(back.length ? [d.q('UPDATE tries SET n=max(n-1,0) WHERE k IN (SELECT value FROM json_each(?))', await j(back))] : [])]);
}
// 家用宽带一般有一整段 IPv6 地址，按前 64 位算同一个来源；IPv4 按整个地址
export function network(ip) {
  const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip); if (v4 || !ip.includes(':')) return v4 ? v4[1] : ip;
  const [a, b] = ip.toLowerCase().split('::'), x = a ? a.split(':') : [], y = b ? b.split(':') : [];
  return [...x, ...(b === undefined ? [] : Array(Math.max(0, 8 - x.length - y.length)).fill('0')), ...y].slice(0, 4).map(h => h.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

/* ---------- 登录状态 ---------- */
const COOKIE = '__Host-kucun';
const setCookie = (v, age) => `${COOKIE}=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
const cookieOf = (req, name) => (new RegExp(`(?:^|;\\s*)${name}=([\\w-]{43})(?:;|$)`).exec(req.headers.get('Cookie') || '') || [])[1], tokenOf = req => cookieOf(req, COOKIE);
// 登录成功过的设备留一个记号。有记号的只按自己的次数算，别人乱试您的用户名，锁不住您常用的设备
const DEVICE = '__Host-kucun-dev', DEVICE_AGE = 90 * 24 * HOUR;
// 登录规矩：管理员在“安全管理”里改，存在 meta 里，单位是小时。stay 登录最长多久，idle 多久没动要重新登录，otp 同一台设备多久问一次动态码（0 是每次都问）
const SURE = 10 * 60e3, RULES = { staff: { stay: 336, idle: 0, otp: 24 }, admin: { stay: 12, idle: .5, otp: 24 } }; // idle 0：业务 8 小时，别的员工不限
const CHOICES = { staff: { stay: [12, 24, 72, 168, 336, 720], idle: [0, 1, 4, 8, 24], otp: [0, 8, 24, 72, 168] }, admin: { stay: [4, 8, 12, 24], idle: [.5, 1, 2, 4, 8], otp: [0, 8, 12, 24] } };
// 读不到、读坏了、不在选项里的，都按默认的算
const rule = (who, k) => `COALESCE((SELECT x FROM (SELECT CASE WHEN json_valid(v) THEN v->>'$.${who}.${k}' END x FROM meta WHERE k='login_rules') WHERE x IN (${CHOICES[who][k].join()})),${RULES[who][k]})*3600000`;
const rulesOf = async d => {
  let x = null; try { x = JSON.parse((await d.one("SELECT v FROM meta WHERE k='login_rules'")).v); } catch { /* 没设过 */ }
  return Object.fromEntries(Object.entries(CHOICES).map(([w, ks]) => [w, Object.fromEntries(Object.entries(ks).map(([k, list]) => [k, list.includes(x?.[w]?.[k]) ? x[w][k] : RULES[w][k]]))]));
};
const kindOf = role => (role === 'admin' ? 'admin' : 'staff');
// sure：上次确认过是本人的时间。从别的登录换来的要照抄，不能算刚确认过
async function begin(c, user, sure = Date.now()) {
  const a = address(c.ip), token = b64u(rand(32)), age = (await rulesOf(c.d))[kindOf(user.role)].stay * HOUR;
  await c.d.batch([
    c.d.q('DELETE FROM sessions WHERE exp<?', Date.now()),
    c.d.q('INSERT INTO sessions(hash,user,exp,sure,seen,made,ip4,ip6,place,agent) VALUES(?,?,?,?,?,?,?,?,?,?)', await sha(token), user.id, Date.now() + age, sure, Date.now(), Date.now(), a.ip4, a.ip6, c.by.place || '', c.by.agent || ''),
  ]);
  c.headers.append('Set-Cookie', setCookie(token, age / 1000));
}
// 还算登录着：没超过最长时间，也不是太久没动。每次都按现在的规矩算，所以改短以后，已经登录的也跟着变
export const alive = now => `CASE WHEN u.role='admin' THEN s.made>${now}-${rule('admin', 'stay')} AND s.seen>${now}-${rule('admin', 'idle')} ELSE s.made>${now}-${rule('staff', 'stay')} AND s.seen>${now}-COALESCE(NULLIF(${rule('staff', 'idle')},0),CASE u.role WHEN 'sales' THEN ${8 * HOUR} ELSE ${now} END) END`;
// 这次连接用的是哪种地址
const ipOf = req => req.headers.get('CF-Connecting-IP') || '本机', address = ip => { const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip); return { ip4: v4 ? v4[1] : '', ip6: !v4 && ip.includes(':') ? ip.toLowerCase() : '' }; };
export { address };
// 管理员封了的网络不能登录
const notBlocked = async c => { if (await c.d.one('SELECT 1 x FROM blocks WHERE net=? AND until>?', network(c.ip), Date.now())) { throw new Bad('这个网络暂时不能登录，请找管理员。管理员请换手机流量登录，再到“在线设备”里解封', 403); } };
export async function whoQuery(req, d) {
  const t = tokenOf(req), now = Date.now();
  return d.q(`SELECT u.id,u.name,u.role,u.root,u.otp IS NOT NULL otp,u.must,s.sure,s.seen,s.rowid sid,s.ip4,s.ip6,EXISTS(SELECT 1 FROM passkeys WHERE user=u.id AND host=?3) passkey FROM sessions s JOIN users u ON u.id=s.user WHERE s.hash=?1 AND s.exp>?2 AND u.off=0 AND ${alive(now)} AND NOT EXISTS(SELECT 1 FROM blocks WHERE net=?4 AND until>?2)`, await sha(t || ''), now, new URL(req.url).hostname, network(ipOf(req)));
}
export const whoOf = u => u && { ...u, otp: !!u.otp, must: !!u.must, passkey: !!u.passkey, root: has(u, 'root'), caps: [...(CAPS[u.role] || []), ...(has(u, 'root') ? ['root'] : [])] };
// 登录以后、做事以前再查一遍。cap 是空的那些接口（改密码、动态码、退出）不受影响
export async function gate(req, d, me, cap, opt) {
  // 一次连接只有一种地址，两种都用过就两种都记着
  const a = address(ipOf(req)); if ((a.ip4 && a.ip4 !== me.ip4) || (a.ip6 && a.ip6 !== me.ip6)) await d.run('UPDATE sessions SET ip4=?, ip6=?, place=? WHERE rowid=?', a.ip4 || me.ip4, a.ip6 || me.ip6, req.cf?.country || '', me.sid);
  if (cap) {
    if (me.must) throw new Bad('请先换掉初始密码', 403, { need: 'pass' });
    if (me.role === 'admin' && !me.otp) throw new Bad('管理员要先开启动态码', 403, { need: 'otp' });
  }
  if (opt?.sure && me.sure < Date.now() - SURE) throw new Bad('请先确认是您本人', 403, { need: 'sure' });
  // 页面自己定时刷新的不算在用
  if (me.seen < Date.now() - 5 * 60e3 && !req.headers.get('X-Auto')) await d.run('UPDATE sessions SET seen=? WHERE hash=?', Date.now(), await sha(tokenOf(req)));
}

/* ---------- 动态码（RFC 6238） ---------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const base32 = b => { let bits = '', s = ''; for (const x of b) bits += x.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) s += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return s; };
async function codeAt(raw, step) {
  const m = new Uint8Array(8); new DataView(m.buffer).setUint32(4, step);
  const k = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', k, m)), o = h[19] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0');
}
async function matchStep(raw, code) { // 前后各放宽 30 秒
  const now = Math.floor(Date.now() / 30000); let found = 0;
  for (const s of [now - 1, now, now + 1]) if (same(await codeAt(raw, s), code)) found = s;
  return found;
}
const codeOf = v => { const c = String(v ?? '').trim(); if (!/^\d{6}$/.test(c)) throw new Bad('动态码是 6 位数字', 400, { field: 'code' }); return c; };

// 每个动态码只能用一次
async function useCode(env, d, u, code) {
  const step = /^\d{6}$/.test(String(code)) ? await matchStep(await openOtp(env, u.id, u.otp), String(code)) : 0;
  return !!step && !!(await d.run('UPDATE users SET otp_step=? WHERE id=? AND otp_step<?', step, u.id, step)).meta.changes;
}

async function checkMine({ env, keys, d, me, by }, key, field = 'pass', code) {
  await limit(d, [[`c|${me.id}`, 8]], by);
  const u = await d.one('SELECT id, pass, otp FROM users WHERE id=?', me.id);
  if (!same(await stored(keys, me.name, passKey(key, field)), u.pass)) throw new Bad('现在的密码不对', 400, { field });
  if (code !== undefined && u.otp) { codeOf(code); if (!await useCode(env, d, u, code)) throw new Bad('动态码不对，请等下一个再试', 400, { field: 'code' }); }
  await clear(d, [`c|${me.id}`]);
}

export const schema = [['auth-1', [
  `CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, norm TEXT UNIQUE NOT NULL, pass TEXT NOT NULL, role TEXT NOT NULL, off INTEGER NOT NULL DEFAULT 0, otp TEXT, otp_new TEXT, otp_step INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE sessions(hash TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users(id), exp INTEGER NOT NULL)`,
  `CREATE INDEX sessions_user ON sessions(user)`,
  `CREATE TABLE fails(k TEXT PRIMARY KEY, n INTEGER NOT NULL, t INTEGER NOT NULL)`,
  `CREATE TABLE audit(id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, user TEXT NOT NULL, ip TEXT NOT NULL, act TEXT NOT NULL, detail TEXT NOT NULL)`,
]], ['auth-2', [
  `ALTER TABLE users ADD COLUMN salt TEXT NOT NULL DEFAULT ''`, `ALTER TABLE users ADD COLUMN iter INTEGER NOT NULL DEFAULT ${ITER}`,
]], ['auth-3', [
  // 输错次数。没有另外的行号索引，每次少写一行。原来的 fails 表不再用
  `CREATE TABLE tries(k TEXT PRIMARY KEY, n INTEGER NOT NULL, t INTEGER NOT NULL) WITHOUT ROWID`,
  `CREATE TABLE devices(hash TEXT NOT NULL, user INTEGER NOT NULL REFERENCES users(id), exp INTEGER NOT NULL, PRIMARY KEY(hash, user)) WITHOUT ROWID`,
  `ALTER TABLE users ADD COLUMN must INTEGER NOT NULL DEFAULT 0`, // 初始密码，本人要换掉
  ...['last_ts INTEGER NOT NULL DEFAULT 0', `last_at TEXT NOT NULL DEFAULT ''`, 'prev_ts INTEGER NOT NULL DEFAULT 0', `prev_at TEXT NOT NULL DEFAULT ''`].map(c => 'ALTER TABLE users ADD COLUMN ' + c),
  `ALTER TABLE sessions ADD COLUMN sure INTEGER NOT NULL DEFAULT 0`, `ALTER TABLE sessions ADD COLUMN seen INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE audit ADD COLUMN place TEXT NOT NULL DEFAULT ''`,
]], ['auth-4', [`CREATE TABLE alerts(kind TEXT NOT NULL, user INTEGER NOT NULL, day TEXT NOT NULL, ts INTEGER NOT NULL, name TEXT NOT NULL, note TEXT NOT NULL, PRIMARY KEY(kind, user, day)) WITHOUT ROWID`]], ['auth-5', [
  // 通行密钥。host 是登记时的网址，换了网址就用不了；used_tests 是用过的考题，每道只能用一次
  `CREATE TABLE passkeys(id TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users(id), host TEXT NOT NULL, alg INTEGER NOT NULL, pub TEXT NOT NULL, count INTEGER NOT NULL, name TEXT NOT NULL, made INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID`,
  `CREATE INDEX passkeys_user ON passkeys(user)`,
  `CREATE TABLE used_tests(hash TEXT PRIMARY KEY, exp INTEGER NOT NULL) WITHOUT ROWID`,
]], ['auth-6', [`ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT ''`]], ['auth-7', [
  // 在线设备：两种地址、国家、浏览器报的名字；blocks 是暂时不让登录的网络
  ...['ip4', 'ip6', 'place', 'agent'].map(k => `ALTER TABLE sessions ADD COLUMN ${k} TEXT NOT NULL DEFAULT ''`), 'ALTER TABLE sessions ADD COLUMN made INTEGER NOT NULL DEFAULT 0',
  `CREATE TABLE blocks(net TEXT PRIMARY KEY, until INTEGER NOT NULL, by TEXT NOT NULL, made INTEGER NOT NULL) WITHOUT ROWID`,
]], ['auth-8', [`ALTER TABLE audit ADD COLUMN agent TEXT NOT NULL DEFAULT ''`]], ['auth-9', ['say4', 'say6'].map(k => `ALTER TABLE sessions ADD COLUMN ${k} TEXT NOT NULL DEFAULT ''`)], ['auth-10', [`UPDATE users SET avatar='' WHERE avatar LIKE 'data:%' AND avatar NOT LIKE 'data:image/jpeg;%'`]], ['auth-11', [
  'ALTER TABLE devices ADD COLUMN otp INTEGER NOT NULL DEFAULT 0', `ALTER TABLE devices ADD COLUMN tag TEXT NOT NULL DEFAULT ''`, // 这台设备上次填对动态码的时间；tag 是第一次的记号，换了记号也不变，输错的次数按它算
]], ['auth-12', [
  // root：第一个建的账号就是。以前装好的，是最早那个还在用的管理员
  'ALTER TABLE users ADD COLUMN root INTEGER NOT NULL DEFAULT 0', `UPDATE users SET root=1 WHERE id=(SELECT min(id) FROM users WHERE role='admin' AND off=0)`,
]]];

// 头像只收四种：空的（自动）、g:图案的种子、t:颜色:一两个字、缩小过的小图。小图只收 JPEG，宽高从文件里读，不信页面说的
const AV_MAX = 512, AV_COLOR = ['gray', 'red', 'orangered', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple'];
function jpegSize(b) {
  let p = 2, size = null; if (b[0] !== 255 || b[1] !== 216) return null;
  while (p + 9 < b.length) {
    if (b[p] !== 255) return null; const m = b[p + 1]; if (m === 255) { p++; continue; } if (m === 0xda) return size;
    const n = (b[p + 2] << 8) | b[p + 3]; if (n < 2 || (m >= 0xd0 && m <= 0xd9) || m < 2) return null;
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) { if (size) return null; size = [(b[p + 5] << 8) | b[p + 6], (b[p + 7] << 8) | b[p + 8]]; }
    p += 2 + n;
  } return null;
}
function avatarOf(v) {
  if (v === '') return v; const bad = () => new Bad('这个头像用不了，请换一个'); if (typeof v !== 'string' || v.length > 16000) throw bad();
  if (/^g:[a-z0-9]{1,12}$/.test(v)) return v;
  const t = /^t:([a-z]+):(.+)$/u.exec(v); if (t) { if (!AV_COLOR.includes(t[1]) || [...t[2]].length > 2 || text(t[2], '文字', 8) !== t[2]) throw bad(); return v; }
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(v); if (!m) throw bad(); let b; try { b = Uint8Array.fromBase64(m[1]); } catch { throw bad(); }
  const s = jpegSize(b); if (!s || s.some(x => x < 1 || x > AV_MAX)) throw bad(); return v;
}

// 退出所有设备，常用设备的记号和通行密钥也收回
const kick = (d, id) => [d.q('DELETE FROM passkeys WHERE user=?', id), d.q('DELETE FROM sessions WHERE user=?', id), d.q('DELETE FROM devices WHERE user=?', id)];
// 换了密码，“有人知道密码”的提醒就过去了
// 动态码的次数也从头算
const calm = async (d, id) => [d.q("DELETE FROM alerts WHERE kind IN ('code') AND user=?", id), d.q('DELETE FROM tries WHERE k IN (?,?)', await sha('o|' + id), await sha('od|' + id))];
// 给这台设备留记号。填对动态码时换一个新的，以前被抄走的就作废；同一个浏览器里别的账号跟着换
async function remember(c, id, mark, otp = 0) {
  const now = Date.now(), t = mark && !otp ? mark : b64u(rand(32)); c.headers.append('Set-Cookie', `${DEVICE}=${t}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${DEVICE_AGE / 1000}`);
  return [c.d.q('DELETE FROM devices WHERE exp<?', now), ...(mark && t !== mark ? [c.d.q("UPDATE devices SET hash=?, tag=CASE WHEN tag='' THEN hash ELSE tag END WHERE hash=?", await sha(t), await sha(mark))] : []), c.d.q('INSERT INTO devices(hash,user,exp,otp) VALUES(?,?,?,?) ON CONFLICT(hash,user) DO UPDATE SET exp=excluded.exp, otp=CASE WHEN excluded.otp>0 THEN excluded.otp ELSE otp END', await sha(t), id, now + DEVICE_AGE, otp)];
}
// 让这个人的所有设备下次登录都要填动态码。凡是让人退出的地方都要带上它（本人退出和清理过期的除外）
export const askOtp = (d, id) => d.q('UPDATE devices SET otp=0 WHERE user=?', id);
// 都核对过了，正式登录。dev 是这台设备以前的记号，没有就是新设备
async function enter(c, u, who, dev, mark, how = '', sure, otp = 0) {
  const { d, by, ip } = c, now = Date.now(), at = [by.place, ip].filter(Boolean).join(' '); await begin(c, u, sure);
  const st = [d.q('UPDATE users SET prev_ts=last_ts, prev_at=last_at, last_ts=?, last_at=? WHERE id=?', now, at, u.id), audit(d, who, '登录', [how, dev ? '' : '新设备'].filter(Boolean).join('，'))];
  if (!dev || otp || dev.exp < now + DEVICE_AGE / 2) st.push(...await remember(c, u.id, mark, otp), d.q('DELETE FROM alerts WHERE ts<?', now - 30 * DAY));
  if (!dev && u.last_ts) st.push(alarm(d, 'new:' + now, u.id, u.name, [countryName(by.place), deviceName(by.agent)].filter(Boolean).join('，'))); // 告诉本人。新账号第一次登录不用
  await d.batch(st);
}
const deviceOf = async (d, mark, id) => (mark ? d.one("SELECT exp, otp, COALESCE(NULLIF(tag,''),hash) id FROM devices WHERE hash=? AND user=? AND exp>?", await sha(mark), id, Date.now()) : null);

// 提醒里写的设备：只用下面这几个词。浏览器报的名字谁都能乱写，不能原样放进去
function deviceName(ua) {
  const on = [[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, '安卓设备'], [/Windows/, 'Windows 电脑'], [/Macintosh/, 'Mac'], [/Linux/, 'Linux 电脑']].find(x => x[0].test(ua))?.[1], app = [[/BaodejidianWrapper\//, '桌面版'], [/MicroMessenger/, '微信'], [/Edg(A|iOS)?\//, 'Edge'], [/Firefox\/|FxiOS/, 'Firefox'], [/Chrome\/|CriOS/, 'Chrome'], [/Safari\//, 'Safari']].find(x => x[0].test(ua))?.[1];
  return on && app ? `${on}上的${/^[A-Z]/.test(app) ? ' ' : ''}${app}` : '不认识的设备';
}
const countryName = c => { if (!/^[A-Z]{2}$/.test(c)) return ''; try { return new Intl.DisplayNames('zh-CN', { type: 'region' }).of(c); } catch { return ''; } };

// 给别的登录方式用（桌面版）：来源没被封，就照平常一样登录、记录
export async function enterAs(c, u, how, sure) { await notBlocked(c); const mark = cookieOf(c.req, DEVICE); await enter(c, u, { ...c.by, name: u.name }, await deviceOf(c.d, mark, u.id), mark, how, sure); }
export { SURE };
export const sessionOf = req => sha(tokenOf(req) || '');

/* ---------- 通行密钥 ---------- */
const MAX_KEYS = 10, handle = async (keys, id) => b64u(await mac(keys.pk, 'user|' + id)); // 交给认证器存的账号代号，看不出是谁
// 每道考题只能用一次。放在核对签名之后，没有真钥匙的人写不进来
async function spend(d, r) {
  const now = Date.now(); try { await d.batch([d.q('DELETE FROM used_tests WHERE exp<?', now), d.q('INSERT INTO used_tests(hash,exp) VALUES(?,?)', await sha(r.used), Math.ceil(r.exp))]); }
  catch (e) { if (isErr(e, 'UNIQUE')) throw new Bad('这次已经用过了，请再试一次', 409); throw e; }
}
// 核对交来的通行密钥，返回它的主人。编号不对、没登记过的直接拒绝，不写数据库；登记过的才按那一把算次数
async function byKey({ keys, d, url, b }, who) {
  const no = () => new Bad('这把通行密钥没有登记过，或者已经删掉了。请用密码登录', 401); let id; try { id = b64u(bytes(b.id, 1023, 16)); } catch { throw no(); }
  const k = await d.one('SELECT id, user, alg, pub, count FROM passkeys WHERE id=? AND host=?', id, url.hostname); if (!k) throw no();
  const lock = 'k|' + k.id, [n] = await limit(d, [[lock, 30]], who); let ok = false;
  try { const u = await signer({ keys, d, url, b }, who, k, no); ok = true; return u; } catch (e) { if (n === 1 && e instanceof Bad && e.code === 400) await audit(d, who, '登录失败', '通行密钥没有核对上').run(); throw e; } finally { if (ok) await clear(d, [lock]); }
}
async function signer({ keys, d, url, b }, who, k, no) {
  const u = await d.one('SELECT * FROM users WHERE id=? AND off=0', k.user); if (!u || (b.user && b.user !== await handle(keys, u.id))) throw no();
  const r = await verify(keys.pk, 'get', url, b, k); await spend(d, r);
  // 次数往回走，说明这把钥匙可能被复制过。同步到云端的钥匙一直是 0，不查
  if ((r.count || k.count) && r.count <= k.count) { await audit(d, { ...who, name: u.name }, '登录失败', '通行密钥的使用次数不对，可能被复制过').run(); throw new Bad('这把通行密钥可能被复制过，不能用了。请用密码登录，把它删掉重新加', 403); }
  await d.run('UPDATE passkeys SET count=max(count,?), used=? WHERE id=?', r.count, Date.now(), k.id); return u;
}
const myOtp = b => (b.code === undefined ? '' : b.code);

// 安全记录的筛选。条件都写死在这里，不拼人填的字
const acts = (...a) => `act IN (${a.map(x => `'${x}'`).join(',')})`;
const ACTS = {
  login: acts('登录', '允许桌面版登录'), fail: "(act IN ('登录失败','登录没完成') OR act LIKE '%锁 15 分钟%')",
  key: acts('改密码', '开启动态码', '关闭动态码', '加通行密钥', '删通行密钥', '用恢复码重设密码', '用恢复码换主密钥', '重新生成恢复码', '确认抄好了恢复码'),
  ai: "act LIKE '%AI %'",
  user: acts('建立第一个管理员', '新增账号', '修改账号', '踢下线', '按网络踢下线', '封网络', '解封网络', '删掉安全提醒', '改登录规矩', '发起 root 变动', '取消 root 变动', 'root 变动'),
  ask: acts('提出申请', '批准申请', '拒绝申请', '撤回申请', '收回批准', '执行申请'),
  data: "(act LIKE '%备份%' OR act LIKE '导入%' OR act LIKE '导出%' OR act IN ('撤回导入','下载图纸','读取全部客户联系方式'))",
};
const DEVICES = { iPhone: "agent LIKE '%iPhone%'", iPad: "agent LIKE '%iPad%'", Android: "agent LIKE '%Android%'", Windows: "agent LIKE '%Windows%'", Mac: "agent LIKE '%Macintosh%'", app: "agent LIKE '%BaodejidianWrapper/%'", none: "agent=''" };

// 管理员改员工的权限、停用、启用，要 root 批准；新建员工账号、重设密码不用
const ROLE = { staff: '仓管', sales: '业务', viewer: '只看', admin: '管理员' };
async function askUser({ d, b }) {
  if (b.id == null) return null; const id = intId(b.id), role = String(b.role), off = b.off ? 1 : 0, u = await d.one('SELECT name, role, off FROM users WHERE id=?', id); if (!u || u.role === 'admin' || role === 'admin' || !Object.hasOwn(ROLE, role)) return null; // 这几种后面会直接拒绝
  const what = [role !== u.role && `权限从${ROLE[u.role]}改成${ROLE[role]}`, off !== u.off && (off ? '停用' : '重新启用')].filter(Boolean); return what.length ? { say: `账号“${u.name}”${what.join('，')}`, b: { id, role, off: !!off } } : null;
}

// [需要的权限, 处理函数, 选项]；权限 null = 不用登录，'' = 登录就行。选项 { sure: true } = 10 分钟内要确认过是本人
export const routes = {
  // setup：还没有管理员；locked：主密钥不对，要用恢复码
  'GET /api/status': [null, async ({ env, d, keys, raw }) => { const setup = !raw && !await d.one('SELECT 1 x FROM users LIMIT 1'); return { ready: !setup || setupReady(env), setup, locked: !!raw && !keys, old: !raw && !setup }; }],
  // 没有这个人也回一样格式的盐，外人看不出有没有这个账号
  'POST /api/salt': [null, async ({ keys, d, b }) => { const n = norm(b.name).slice(0, 60), u = await d.one('SELECT salt, iter FROM users WHERE norm=?', n); return u || { salt: hex((await mac(keys.salt, n)).slice(0, 16)), iter: ITER }; }],
  // 建第一个管理员，同时生成根密钥和恢复码。恢复码只在这里给一次
  'POST /api/setup': [null, async c => {
    const { env, d, b, ip, by } = c; if (await d.one('SELECT 1 x FROM users LIMIT 1')) throw new Bad('已经有管理员了，请直接登录', 409); if (!setupReady(env)) throw new Bad('部署还没完成，安装码没有设好', 503);
    await limit(d, [['setup|' + network(ip), 10], ['setup', 60]]);
    if (!same(String(b.code ?? ''), String(env.SETUP_CODE))) throw new Bad('安装码不对', 403, { field: 'code' });
    const name = userName(b.name), { code, raw } = await makeVault(env), pass = await newPass(await openVault(env, raw), name, b.pass);
    try {
      const r = await d.batch([d.guard('NOT EXISTS(SELECT 1 FROM users)'), d.q("INSERT INTO meta(k,v) VALUES('vault',?)", raw), d.q("INSERT INTO users(name,norm,pass,salt,iter,role,root) VALUES(?,?,?,?,?,'admin',1)", name, norm(name), ...pass), audit(d, { ...by, name }, '建立第一个管理员')]);
      const id = r[2].meta.last_row_id; await begin(c, { id, role: 'admin' }); await d.batch(await remember(c, id));
    } catch (e) { if (isErr(e, 'guard_ok') || isErr(e, 'UNIQUE')) throw new Bad('已经有管理员了，请直接登录', 409); throw e; }
    return { recovery: code };
  }],
  // 恢复码的两种用法：主密钥不对时重新接上；主密钥没问题时，给忘了密码或丢了手机的 root 重设。一个 root 都没有了，就让这个管理员当
  'POST /api/recover': [null, async c => {
    const { env, d, b, by, raw, keys, req } = c;
    if (!keys) {
      const now = await rewrap(env, raw, b.recovery); await d.batch([d.q("UPDATE meta SET v=? WHERE k='vault' AND v=?", now, raw), d.q("DELETE FROM meta WHERE k='recovery_ok'"), audit(d, by, '用恢复码换主密钥'), alarm(d, 'rewrap', 0)]); return {};
    }
    await withCode(JSON.parse(raw), b.recovery);
    // 有 root 自己走了、还没换新码的那段时间，走的人可能还留着旧码，不能再拿来改密码。主密钥不对的时候（上面那种用法）照样能用
    if (await d.one("SELECT 1 x FROM meta WHERE k='recovery_stop'")) throw new Bad('这个恢复码已经停用了，因为有一位 root 刚刚退出。请让现在的 root 登录，重新生成一个', 403, { field: 'recovery' });
    const can = "role='admin' AND off=0 AND (root=1 OR NOT EXISTS(SELECT 1 FROM users WHERE root=1 AND role='admin' AND off=0))", u = await d.one(`SELECT id, name FROM users WHERE norm=? AND ${can}`, norm(b.name).slice(0, 60)); if (!u) throw new Bad('没有这个 root 账户，或者已经停用。别的管理员忘了密码，请 root 重设', 404, { field: 'name' });
    // 从读到写之间，恢复码换了、停用了，或者这个人不再是 root，就整个不算
    const same = [d.guard("EXISTS(SELECT 1 FROM meta WHERE k='vault' AND v=?) AND NOT EXISTS(SELECT 1 FROM meta WHERE k='recovery_stop')", raw), d.guard(`EXISTS(SELECT 1 FROM users WHERE id=? AND ${can})`, u.id)];
    try { await d.batch([...same, d.q('UPDATE users SET pass=?, salt=?, iter=?, otp=NULL, otp_new=NULL, must=0, root=1 WHERE id=?', ...await newPass(keys, u.name, b.pass), u.id), ...kick(d, u.id), ...await remember(c, u.id, cookieOf(req, DEVICE)), ...await calm(d, u.id), d.q("DELETE FROM meta WHERE k='recovery_ok'"), d.q('DELETE FROM blocks'), d.q("DELETE FROM meta WHERE k='root_ask'"), alarm(d, 'recover', u.id, u.name), audit(d, { ...by, name: u.name }, '用恢复码重设密码')]); }
    catch (e) { if (isErr(e, 'guard_ok')) throw new Bad('root 或者恢复码刚刚变了，请重新试一次', 409); throw e; }
    return {};
  }],
  'POST /api/recovery/new': ['root', async c => {
    const { env, d, raw } = c, v = await recode(env, raw);
    await d.batch([d.guard("EXISTS(SELECT 1 FROM meta WHERE k='vault' AND v=?)", raw), d.q("UPDATE meta SET v=? WHERE k='vault'", v.raw), d.q("DELETE FROM meta WHERE k IN ('recovery_ok','recovery_stop')"), audit(d, c.by, '重新生成恢复码'), alarm(d, 'root:' + Date.now(), c.me.id, c.me.name, `${c.me.name}重新生成了恢复码，以前抄下的那张作废了`)]); return { recovery: v.code };
  }, { sure: true }],
  'POST /api/recovery/ok': ['', async ({ d, by, me }) => { if (!has(me, 'root')) throw new Bad('您的账号没有这个权限', 403); await d.batch([d.q("INSERT INTO meta(k,v) SELECT 'recovery_ok','1' WHERE NOT EXISTS(SELECT 1 FROM meta WHERE k='recovery_stop') ON CONFLICT(k) DO NOTHING"), audit(d, by, '确认抄好了恢复码')]); return {}; }],
  // 员工和管理员同一个入口。密码没对以前，答的话都一样，看不出谁是管理员
  'POST /api/login': [null, async c => {
    await notBlocked(c);
    const { env, keys, d, b, by, req, ip } = c, n = norm(b.name).slice(0, 60), key = passKey(b.pass), net = network(ip), mark = cookieOf(req, DEVICE), who = { ...by, name: text(b.name, '用户名', 60) };
    const u = await d.one('SELECT * FROM users WHERE norm=? AND off=0', n), dev = await deviceOf(d, mark, u?.id ?? 0); // 没有这个人也照样查一次，快慢一样
    // 用过的设备自己算；没用过的，按来源加用户名、来源、用户名、全站四样一起限
    const a = dev ? [[`d|${dev.id}|${u.id}`, 10]] : [[`p|${net}|${n}`, 8], [`i|${net}`, 30], [`u|${n}`, 30], ['all', 60]], times = await limit(d, a, who), undo = a.slice(1).map(x => x[0]);
    // 同一个来源乱试时只记第一次，后面被锁再记一次，免得把真正的事挤掉
    const wrong = async why => { if (times[dev ? 0 : 1] === 1) await audit(d, who, '登录失败', why).run(); };
    const ok = same(await stored(keys, n, key), u ? u.pass : '0'.repeat(64));
    if (!u || !ok) { await wrong('用户名或密码不对'); throw new Bad('用户名或密码不对', 401); }
    // 动态码也分设备算。没用过的设备另外有一天的上限
    const once = dev ? `o|${u.id}|${dev.id}` : 'o|' + u.id, daily = 'od|' + u.id;
    // 这台设备刚填过的，先不问。填过的时间比现在还晚不算数。这样登录的不算“刚确认过是本人”，做要紧的事还要再确认
    const ago = Date.now() - (dev?.otp || 0), skip = !!u.otp && !b.otp && !!dev && ago >= 0 && ago < (await rulesOf(d))[kindOf(u.role)].otp * HOUR;
    if (u.otp && !skip) {
      if (b.otp == null || b.otp === '') { const [k] = await limit(d, [['q|' + u.id, 1e9]]); if (k <= 10) await clear(d, [], a.map(x => x[0]));
        if (!dev && (await alarm(d, 'half', u.id, u.name).run()).meta.changes) await audit(d, who, '登录没完成', '密码正确，没有填动态码').run(); // 一天记一条
        throw new Bad('请填动态码', 401, { otp: true }); }
      const [m] = await limit(d, [[once, 10]], who); if (!dev) await limit(d, [[daily, 30]], who, DAY, '今天试动态码的次数太多了。请用以前登录过的设备，或者明天再试');
      if (!await useCode(env, d, u, b.otp)) { if (m === 1) await d.batch([audit(d, who, '登录失败', '密码正确，动态码不对'), ...(dev ? [] : [alarm(d, 'code', u.id, u.name)])]); throw new Bad('动态码不对，请等下一个再试', 401, { otp: true, field: 'otp' }); }
    }
    await clear(d, skip ? [a[0][0]] : [a[0][0], once], dev || !u.otp ? undo : [...undo, daily]); await enter(c, u, who, dev, mark, skip ? `${(await rulesOf(d))[kindOf(u.role)].otp} 小时内填过动态码，没再问` : '', skip ? 0 : undefined, u.otp && !skip ? Date.now() : 0); return {};
  }],
  // 通行密钥：先要一道考题，认证器签好名再交回来。它自己要指纹、人脸或 PIN，等于两步，所以不再问动态码
  'POST /api/passkey/start': [null, async ({ keys, url }) => ({ challenge: await challenge(keys.pk, 'get'), host: url.hostname })],
  'POST /api/passkey/login': [null, async c => {
    await notBlocked(c);
    const { d, b, by, req } = c, mark = cookieOf(req, DEVICE), who = { ...by, name: '' }, u = await byKey(c, who); who.name = u.name;
    if (b.name != null && norm(b.name) !== u.norm) throw new Bad(`这是${u.name}的通行密钥，请用自己的`, 403); // 登录过期后就地重新登录，不能换成别人
    await enter(c, u, who, await deviceOf(d, mark, u.id), mark, '通行密钥'); return {};
  }],
  'POST /api/passkey/confirm': ['', async c => {
    await limit(c.d, [[`c|${c.me.id}`, 8]], c.by); const u = await byKey(c, c.by); if (u.id !== c.me.id) throw new Bad('这不是您的通行密钥', 403);
    await clear(c.d, [`c|${u.id}`]); await c.d.run('UPDATE sessions SET sure=? WHERE hash=?', Date.now(), await sha(tokenOf(c.req))); return {};
  }],
  'GET /api/passkeys': ['', async ({ d, me, url }) => ({ host: url.hostname, keys: await d.all('SELECT id, name, host, made, used FROM passkeys WHERE user=? ORDER BY made', me.id) })],
  // 权限写 stock（每种账号都有），是为了让还没换初始密码、没开动态码的先去做完
  'POST /api/passkey/new': ['stock', async ({ keys, d, me, url }) => {
    const have = await d.all('SELECT id FROM passkeys WHERE user=? AND host=?', me.id, url.hostname); if (have.length >= MAX_KEYS) throw new Bad(`最多 ${MAX_KEYS} 把，请先删掉不用的`, 409);
    return { challenge: await challenge(keys.pk, 'new|' + me.id), host: url.hostname, user: await handle(keys, me.id), have: have.map(k => k.id) };
  }, { sure: true }],
  'POST /api/passkey/add': ['stock', async c => {
    const { keys, d, b, me, url } = c, name = text(b.name, '名字', 30, true, 'name'), k = await enroll(keys.pk, 'new|' + me.id, url, b); await spend(d, k);
    try { await d.batch([d.guard('(SELECT count(*) FROM passkeys WHERE user=? AND host=?)<?', me.id, url.hostname, MAX_KEYS), d.q('INSERT INTO passkeys(id,user,host,alg,pub,count,name,made) VALUES(?,?,?,?,?,?,?,?)', k.id, me.id, url.hostname, k.alg, k.pub, k.count, name, Date.now()), audit(d, c.by, '加通行密钥', name), alarm(d, 'key:' + (await sha(k.id)).slice(0, 24), me.id, me.name, name)]); }
    catch (e) { if (isErr(e, 'UNIQUE')) throw new Bad('这把通行密钥已经登记过了', 409); if (isErr(e, 'guard_ok')) throw new Bad(`最多 ${MAX_KEYS} 把，请先删掉不用的`, 409); throw e; } return {};
  }, { sure: true }],
  'POST /api/passkey/del': ['', async ({ d, b, me, by }) => {
    const k = await d.one('SELECT id, name FROM passkeys WHERE id=? AND user=?', String(b.id ?? ''), me.id); if (!k) throw new Bad('这把通行密钥已经删掉了', 404);
    await d.batch([d.q('DELETE FROM passkeys WHERE id=? AND user=?', k.id, me.id), audit(d, by, '删通行密钥', k.name)]); return {};
  }, { sure: true }],
  // 没换初始密码、没开动态码时，别的接口都不给，页面靠这个知道该做哪一步
  'GET /api/me': ['', async ({ d, me }) => { const u = await d.one('SELECT prev_ts, prev_at FROM users WHERE id=?', me.id); return { id: me.id, name: me.name, role: me.role, root: me.root, otp: me.otp, must: me.must, last: u.prev_ts ? { ts: u.prev_ts, at: u.prev_at } : null }; }],
  'POST /api/avatar': ['stock', async ({ d, b, me }) => { await d.run('UPDATE users SET avatar=? WHERE id=?', avatarOf(b.avatar), me.id); return {}; }],
  // 做要紧的事以前确认是本人，10 分钟内有效。刚登录的不用再确认
  'POST /api/confirm': ['', async c => { await checkMine(c, c.b.pass, 'pass', myOtp(c.b)); await c.d.run('UPDATE sessions SET sure=? WHERE hash=?', Date.now(), await sha(tokenOf(c.req))); return {}; }],
  // forget：忘掉这台设备，下次登录要填动态码
  'POST /api/logout': ['', async ({ req, d, b, headers }) => { const mark = cookieOf(req, DEVICE); await d.batch([d.q('DELETE FROM sessions WHERE hash=?', await sha(tokenOf(req))), ...(b?.forget === true && mark ? [d.q('UPDATE devices SET otp=0 WHERE hash=?', await sha(mark))] : [])]); headers.append('Set-Cookie', setCookie('', 0)); return {}; }],
  // keep：留下哪几把通行密钥。没说要留的一起删，免得别人加的还能登录
  'POST /api/password': ['', async c => {
    const { keys, d, b, me } = c; if (me.otp && me.sure < Date.now() - SURE) throw new Bad('请先确认是您本人', 403, { need: 'sure' }); // 开了动态码的，只凭旧密码不能改
    await checkMine(c, b.old, 'old'); const h = await newPass(keys, me.name, b.pass);
    await d.batch([d.q('UPDATE users SET pass=?, salt=?, iter=?, must=0 WHERE id=?', ...h, me.id), d.q('DELETE FROM sessions WHERE user=?', me.id), d.q('DELETE FROM passkeys WHERE user=? AND id NOT IN (SELECT value FROM json_each(?))', me.id, JSON.stringify(Array.isArray(b.keep) ? b.keep.slice(0, 50).map(String) : [])), ...await calm(d, me.id), askOtp(d, me.id), audit(d, c.by, '改密码')]);
    await begin(c, me, me.otp ? me.sure : undefined); return {};
  }],
  'POST /api/otp/new': ['', async c => {
    const { env, d, b, me } = c; await checkMine(c, b.pass, 'pass', myOtp(b)); const raw = rand(20), secret = base32(raw);
    await d.run('UPDATE users SET otp_new=? WHERE id=?', await sealOtp(env, me.id, raw), me.id);
    return { secret, uri: `otpauth://totp/${encodeURIComponent('宝德机电:' + me.name)}?secret=${secret}&issuer=${encodeURIComponent('宝德机电')}` };
  }],
  'POST /api/otp/on': ['', async c => {
    const { env, d, b, me, req } = c, code = codeOf(b.code); await limit(d, [['n|' + me.id, 10]]);
    const u = await d.one('SELECT otp_new FROM users WHERE id=?', me.id); if (!u.otp_new) throw new Bad('请重新开始设置动态码', 409);
    const step = await matchStep(await openOtp(env, me.id, u.otp_new), code); if (!step) throw new Bad('动态码不对，请看手机时间准不准', 400, { field: 'code' });
    await d.batch([d.q('UPDATE users SET otp=otp_new,otp_new=NULL,otp_step=? WHERE id=?', step, me.id), d.q('DELETE FROM sessions WHERE user=? AND hash<>?', me.id, await sha(tokenOf(req))), askOtp(d, me.id), audit(d, c.by, '开启动态码')]); return {};
  }],
  'POST /api/otp/off': ['', async c => { if (c.me.role === 'admin') throw new Bad('管理员不能关掉动态码。换手机请点“换手机”', 409); await checkMine(c, c.b.pass, 'pass', myOtp(c.b)); await c.d.batch([c.d.q('UPDATE users SET otp=NULL,otp_new=NULL WHERE id=?', c.me.id), askOtp(c.d, c.me.id), audit(c.d, c.by, '关闭动态码')]); return {}; }],
  'GET /api/users': ['admin', async ({ d }) => ({ users: (await d.all('SELECT id,name,role,root,off,otp IS NOT NULL otp,avatar FROM users ORDER BY id')).map(u => ({ ...u, root: has(u, 'root'), off: !!u.off, otp: !!u.otp })) })],
  'POST /api/user': ['admin', async c => {
    const { keys, d, b, me } = c, role = String(b.role), root = has(me, 'root'); if (!Object.hasOwn(CAPS, role)) throw new Bad('请选择权限', 400, { field: 'role' }); if (role === 'admin' && !root) throw new Bad('管理员只能由 root 来加', 403, { field: 'role' });
    if (b.id == null) {
      const name = userName(b.name), h = await newPass(keys, name, b.pass);
      try { await d.batch([d.q('INSERT INTO users(name,norm,pass,salt,iter,role,must) VALUES(?,?,?,?,?,?,1)', name, norm(name), ...h, role), audit(d, c.by, '新增账号', `${name}，${role}`)]); }
      catch (e) { if (isErr(e, 'users.norm')) throw new Bad('这个用户名已经有了', 409, { field: 'name' }); throw e; }
      return {};
    }
    const id = intId(b.id), u = await d.one('SELECT * FROM users WHERE id=?', id), off = b.off ? 1 : 0; if (!u) throw new Bad('找不到这个账号', 404);
    if (id === me.id && (role !== 'admin' || off)) throw new Bad('不能停用自己，也不能取消自己的管理员权限');
    if (id === me.id && (b.pass || b.otpReset)) throw new Bad('自己的密码和动态码请到“我的账号”里改');
    if (u.role === 'admin' && !root) throw new Bad('管理员的账号只能由 root 来改', 403); if (u.root && id !== me.id) throw new Bad('另一位 root 的账号不能直接改。要去掉 root，请在“账号管理”下面发起', 403);
    if (!root && !c.approved && (role !== u.role || off !== u.off)) throw new Bad('这个账号刚被别人改过，请刷新页面再改', 409); // 前面查的时候还不用申请，说明刚刚变了
    const h = b.pass ? await newPass(keys, u.name, b.pass) : [], what = [role !== u.role && `权限 ${u.role} 改成 ${role}`, off !== u.off && (off ? '停用' : '启用'), b.pass && '重设密码', b.otpReset && '清除动态码'].filter(Boolean);
    if (!what.length) return {};
    try { await d.batch([d.guard('EXISTS(SELECT 1 FROM users WHERE id=? AND role=? AND off=? AND root=?)', id, u.role, u.off, u.root), ...(u.role === 'admin' || role === 'admin' ? [d.guard('EXISTS(SELECT 1 FROM users WHERE id=? AND root=1)', me.id)] : []), ...(role !== u.role || off !== u.off ? [dropAsks(d, id), d.q("UPDATE asks SET state='off' WHERE route='POST /api/user' AND state IN ('wait','ok') AND args->>'$.b.id'=?", id)] : []), d.q(`UPDATE users SET role=?,off=?${b.pass ? ',pass=?,salt=?,iter=?,must=1' : ''}${b.otpReset ? ',otp=NULL,otp_new=NULL' : ''} WHERE id=?`, role, off, ...h, id), ...(id === me.id ? [] : b.pass || b.otpReset || off ? [...kick(d, id), ...(b.pass ? await calm(d, id) : [])] : [d.q('DELETE FROM sessions WHERE user=?', id), askOtp(d, id)]), d.guard("EXISTS(SELECT 1 FROM users WHERE root=1 AND role='admin' AND off=0)"), audit(d, c.by, '修改账号', `${u.name}：${what.join('，')}`)]); }
    catch (e) { if (isErr(e, 'guard_ok')) throw new Bad('这个账号刚被别人改过，请刷新页面再改', 409); throw e; }
    return {};
  }, { sure: true, ask: askUser }],
  // 登录规矩：只能从给的几个里选。改短以后，已经登录的也按新的算
  'GET /api/rules': ['admin', async ({ d }) => ({ rules: await rulesOf(d), choices: CHOICES })],
  'POST /api/rules': ['root', async ({ d, b, by }) => {
    const old = await rulesOf(d), now = {}, say = [], WHO = { staff: '员工', admin: '管理员' }, WHAT = { stay: '登录保持', idle: '没动退出', otp: '动态码' };
    for (const w of Object.keys(CHOICES)) { now[w] = {}; for (const k of Object.keys(CHOICES[w])) { const v = b[w]?.[k]; if (!CHOICES[w][k].includes(v)) throw new Bad('请从给的选项里选'); now[w][k] = v; if (v !== old[w][k]) say.push(`${WHO[w]}${WHAT[k]}从 ${old[w][k]} 小时改成 ${v} 小时`); } }
    // 改之前、改之后各清一次到时间的，免得以后改长了又活过来
    const sweep = () => d.q(`DELETE FROM sessions WHERE rowid IN (SELECT s.rowid FROM sessions s JOIN users u ON u.id=s.user WHERE NOT (${alive(Date.now())}))`);
    if (say.length) await d.batch([sweep(), d.q("INSERT INTO meta(k,v) VALUES('login_rules',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", JSON.stringify(now)), sweep(), audit(d, by, '改登录规矩', say.join('，')), alarm(d, 'rules', 0, '', by.name)]); return { rules: now };
  }, { sure: true }],
  'GET /api/audit': ['admin', async ({ d, url }) => {
    const p = url.searchParams, get = k => (p.get(k) || '').trim(), q = get('q'), act = get('act'), dev = get('dev'), w = ['id<?1'], v = [get('before') ? intId(get('before')) : Number.MAX_SAFE_INTEGER];
    const on = (sql, x) => { v.push(x); w.push(sql.replaceAll('#', `?${v.length}`)); };
    if (q) on('(' + ['user', 'act', 'detail', 'ip', 'agent'].map(k => k + " LIKE # ESCAPE '\\'").join(' OR ') + ')', like(q));
    for (const [k, op] of [['from', '>='], ['to', '<']]) if (get(k)) { const n = Number(get(k)); if (!Number.isSafeInteger(n)) throw new Bad('日期不对'); on(`ts${op}#`, n); }
    if (get('who')) on('user=#', get('who'));
    if (act) { if (act !== 'other' && !Object.hasOwn(ACTS, act)) throw new Bad('没有这个筛选'); w.push(act === 'other' ? `NOT (${Object.values(ACTS).join(' OR ')})` : ACTS[act]); }
    if (dev) { if (!Object.hasOwn(DEVICES, dev)) throw new Bad('没有这个筛选'); w.push(DEVICES[dev]); }
    const rows = await d.all(`SELECT id,ts,user,ip,place,agent,act,detail FROM audit WHERE ${w.join(' AND ')} ORDER BY id DESC LIMIT 101`, ...v);
    return { rows: rows.slice(0, 100), more: rows.length > 100 };
  }],
};

const ALERT = {
  code: n => ['danger', `有人知道${n}的密码`, '密码填对了，动态码不对。如果不是本人填错，请马上改密码。'],
  new: (n, where, ts) => ['info', '您的账号在新设备上登录了', `${new Date(ts + 8 * HOUR).toISOString().slice(11, 16)}（北京时间），${where}。如果不是您，请马上到“我的账号”改密码，别的设备会一起退出。`],
  recover: n => ['danger', `有人用恢复码重设了${n}的密码`, '不是您的话，请马上改密码，并重新生成恢复码。'],
  rewrap: () => ['danger', '有人用恢复码换了主密钥', '不是您安排的话，请马上查一下 Cloudflare 账号。'],
  key: (n, name) => ['warning', `${n}的账号加了一把通行密钥`, `名字是“${name}”，用它登录不用填密码。如果不是本人加的，请马上到“我的账号”里删掉它，再改密码。`],
  company: (n, by) => ['warning', '公司资料被改过', `${by}改的。请核对合同上印的开户行和账号。`],
  root: (n, note) => ['danger', 'root 账户有变动', `${note}。不是您知道的事，请马上查“安全记录”。`],
  rules: (n, by) => ['warning', '登录规矩被改过', `${by}改的。请到“安全管理”里看一下对不对。`],
};
export async function notices(d, me) {
  const admin = has(me, 'admin'), rows = await d.all(`SELECT * FROM alerts WHERE ts>?1 AND (kind LIKE 'key:%' OR kind LIKE 'new:%' OR kind LIKE 'root:%' OR kind IN (SELECT value FROM json_each(?2))) AND (user=?3 AND (kind LIKE 'key:%' OR kind LIKE 'new:%' OR kind='code') OR ?4 AND kind NOT LIKE 'new:%') ORDER BY kind LIKE 'new:%', ts DESC LIMIT 30`, Date.now() - 7 * DAY, JSON.stringify(Object.keys(ALERT)), me.id, +admin); // 新设备的提醒只给本人看
  const out = rows.map(r => { const [level, title, text] = ALERT[r.kind.split(':')[0]](r.name, r.note, r.ts); return { id: `alert:${r.kind}:${r.user}:${r.day}`, level, title, text: `${r.day.slice(5).replace('-', ' 月 ')} 日。${text}`, hash: admin ? '#audit' : '#me' }; });
  if (has(me, 'root') && !await d.one("SELECT 1 x FROM meta WHERE k='recovery_ok'")) out.unshift({ id: 'recovery', level: 'danger', title: '请换一个新的恢复码', text: '现在的恢复码没有确认抄好、已经用过了，或者因为有一位 root 退出停用了。请到“我的账号”里重新生成一个，抄下来收好。', hash: '#me' });
  return out;
}
