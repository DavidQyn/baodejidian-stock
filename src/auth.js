// SPDX-License-Identifier: GPL-2.0-only
// 账号、登录、动态码、安全记录
import { Bad, CAPS, audit, has, intId, isErr, text } from './lib.js';
import { goodPepper, mac, makeVault, openOtp, openVault, rand, recode, rewrap, sealOtp, withCode } from './vault.js';

const ITER = 600000, WAIT = 15 * 60e3, HOUR = 3600e3;
const enc = new TextEncoder();
const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
export const ready = env => goodPepper(env.PEPPER);
const setupReady = env => String(env.SETUP_CODE || '').length >= 12; // 只有建第一个管理员时要，建好后可以删掉

const sha = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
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
async function hit(d, k) {
  const now = Date.now(), old = now - WAIT;
  const r = await d.one(`INSERT INTO fails(k,n,t) VALUES(?1,1,?2) ON CONFLICT(k) DO UPDATE SET n=CASE WHEN t<?3 THEN 1 ELSE n+1 END, t=CASE WHEN t<?3 THEN ?2 ELSE t END RETURNING n`, await sha(k), now, old);
  return r.n;
}
async function limit(d, pairs) {
  const n = await Promise.all(pairs.map(([k]) => hit(d, k)));
  if (n.some((x, i) => x > pairs[i][1])) throw new Bad('输错次数太多，请 15 分钟后再试', 429);
}
async function clear(d, zero, back = []) {
  await d.batch([...(await Promise.all(zero.map(sha))).map(k => d.q('DELETE FROM fails WHERE k=?', k)), ...(await Promise.all(back.map(sha))).map(k => d.q('UPDATE fails SET n=max(n-1,0) WHERE k=?', k))]);
}

/* ---------- 登录状态 ---------- */
const COOKIE = '__Host-kucun';
const setCookie = (v, age) => `${COOKIE}=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
const tokenOf = req => (new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]{43})(?:;|$)`).exec(req.headers.get('Cookie') || '') || [])[1];
async function begin(c, user) {
  const token = b64u(rand(32)), age = user.role === 'admin' ? 12 * HOUR : 14 * 24 * HOUR;
  await c.d.batch([
    c.d.q('DELETE FROM sessions WHERE exp<?', Date.now()),
    c.d.q('INSERT INTO sessions(hash,user,exp) VALUES(?,?,?)', await sha(token), user.id, Date.now() + age),
  ]);
  c.headers.append('Set-Cookie', setCookie(token, age / 1000));
}
export async function whoQuery(req, d) {
  const t = tokenOf(req);
  return d.q('SELECT u.id,u.name,u.role,u.otp IS NOT NULL otp FROM sessions s JOIN users u ON u.id=s.user WHERE s.hash=? AND s.exp>? AND u.off=0', await sha(t || ''), Date.now());
}
export const whoOf = u => u && { ...u, otp: !!u.otp, caps: CAPS[u.role] || [] };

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

async function checkMine({ keys, d, me }, key, field = 'pass') {
  await limit(d, [[`c|${me.id}`, 8]]);
  const u = await d.one('SELECT pass FROM users WHERE id=?', me.id);
  if (!same(await stored(keys, me.name, passKey(key, field)), u.pass)) throw new Bad('现在的密码不对', 400, { field });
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
]]];

// [需要的权限, 处理函数]；null = 不用登录，'' = 登录就行
export const routes = {
  // setup：还没有管理员；locked：主密钥不对，要用恢复码
  'GET /api/status': [null, async ({ env, d, keys, raw }) => { const setup = !raw && !await d.one('SELECT 1 x FROM users LIMIT 1'); return { ready: !setup || setupReady(env), setup, locked: !!raw && !keys, old: !raw && !setup }; }],
  // 没有这个人也回一样格式的盐，外人看不出有没有这个账号
  'POST /api/salt': [null, async ({ keys, d, b }) => { const n = norm(b.name).slice(0, 60), u = await d.one('SELECT salt, iter FROM users WHERE norm=?', n); return u || { salt: hex((await mac(keys.salt, n)).slice(0, 16)), iter: ITER }; }],
  // 建第一个管理员，同时生成根密钥和恢复码。恢复码只在这里给一次
  'POST /api/setup': [null, async c => {
    const { env, d, b, ip } = c; if (await d.one('SELECT 1 x FROM users LIMIT 1')) throw new Bad('已经有管理员了，请直接登录', 409); if (!setupReady(env)) throw new Bad('部署还没完成，安装码没有设好', 503);
    await limit(d, [['setup|' + ip, 10], ['setup', 60]]);
    if (!same(String(b.code ?? ''), String(env.SETUP_CODE))) throw new Bad('安装码不对', 403, { field: 'code' });
    const name = userName(b.name), { code, raw } = await makeVault(env), pass = await newPass(await openVault(env, raw), name, b.pass);
    try {
      const r = await d.batch([d.guard('NOT EXISTS(SELECT 1 FROM users)'), d.q("INSERT INTO meta(k,v) VALUES('vault',?)", raw), d.q("INSERT INTO users(name,norm,pass,salt,iter,role) VALUES(?,?,?,?,?,'admin')", name, norm(name), ...pass), audit(d, { name, ip }, '建立第一个管理员')]);
      await begin(c, { id: r[2].meta.last_row_id, role: 'admin' });
    } catch (e) { if (isErr(e, 'guard_ok') || isErr(e, 'UNIQUE')) throw new Bad('已经有管理员了，请直接登录', 409); throw e; }
    return { recovery: code };
  }],
  // 恢复码的两种用法：主密钥不对时重新接上；主密钥没问题时，给忘了密码或丢了手机的管理员重设
  'POST /api/recover': [null, async ({ env, d, b, ip, raw, keys }) => {
    if (!keys) {
      const now = await rewrap(env, raw, b.recovery); await d.batch([d.q("UPDATE meta SET v=? WHERE k='vault' AND v=?", now, raw), audit(d, { name: '', ip }, '用恢复码换主密钥')]); return {};
    }
    await withCode(JSON.parse(raw), b.recovery);
    const u = await d.one("SELECT id, name FROM users WHERE norm=? AND role='admin' AND off=0", norm(b.name).slice(0, 60)); if (!u) throw new Bad('没有这个管理员账号，或者已经停用', 404, { field: 'name' });
    await d.batch([d.q('UPDATE users SET pass=?, salt=?, iter=?, otp=NULL, otp_new=NULL WHERE id=?', ...await newPass(keys, u.name, b.pass), u.id), d.q('DELETE FROM sessions WHERE user=?', u.id), audit(d, { name: u.name, ip }, '用恢复码重设密码')]); return {};
  }],
  'POST /api/recovery/new': ['admin', async c => {
    const { env, d, b, raw } = c; await checkMine(c, b.pass); const v = await recode(env, raw);
    await d.batch([d.guard("EXISTS(SELECT 1 FROM meta WHERE k='vault' AND v=?)", raw), d.q("UPDATE meta SET v=? WHERE k='vault'", v.raw), d.q("DELETE FROM meta WHERE k='recovery_ok'"), audit(d, c.by, '重新生成恢复码')]); return { recovery: v.code };
  }],
  'POST /api/recovery/ok': ['admin', async ({ d, by }) => { await d.batch([d.q("INSERT INTO meta(k,v) VALUES('recovery_ok','1') ON CONFLICT(k) DO NOTHING"), audit(d, by, '确认抄好了恢复码')]); return {}; }],
  'POST /api/login': [null, async c => {
    const { env, keys, d, b, ip } = c, n = norm(b.name).slice(0, 60), key = passKey(b.pass), door = b.as === 'admin' ? 'admin' : 'staff';
    const a = [`p|${ip}|${n}`, `i|${ip}`, `u|${n}`];
    await limit(d, [[a[0], 8], [a[1], 60], [a[2], 100]]);
    const u = await d.one('SELECT * FROM users WHERE norm=? AND off=0', n), ok = same(await stored(keys, n, key), u ? u.pass : '0'.repeat(64));
    if (!u || !ok) { await audit(d, { name: text(b.name, '用户名', 60), ip }, '登录失败', '用户名或密码不对').run(); throw new Bad('用户名或密码不对', 401); }
    if ((u.role === 'admin') !== (door === 'admin')) throw new Bad(door === 'admin' ? '这不是管理员账号，请从员工入口登录' : '管理员请从管理员入口登录', 403);
    if (u.otp) {
      if (b.otp == null || b.otp === '') { await clear(d, [], a); throw new Bad('请填动态码', 401, { otp: true }); }
      await limit(d, [['o|' + u.id, 10]]);
      const step = /^\d{6}$/.test(String(b.otp)) ? await matchStep(await openOtp(env, u.id, u.otp), String(b.otp)) : 0;
      // 每个动态码只能用一次
      const used = step && (await d.run('UPDATE users SET otp_step=? WHERE id=? AND otp_step<?', step, u.id, step)).meta.changes;
      if (!used) { await audit(d, { name: u.name, ip }, '登录失败', '动态码不对').run(); throw new Bad('动态码不对，请等下一个再试', 401, { otp: true, field: 'otp' }); }
    }
    await clear(d, [a[0], 'o|' + u.id], a.slice(1)); await begin(c, u); await audit(d, { name: u.name, ip }, '登录', door === 'admin' ? '管理员入口' : '员工入口').run(); return {};
  }],
  'POST /api/logout': ['', async ({ req, d, headers }) => { await d.run('DELETE FROM sessions WHERE hash=?', await sha(tokenOf(req))); headers.append('Set-Cookie', setCookie('', 0)); return {}; }],
  'POST /api/password': ['', async c => {
    const { keys, d, b, me } = c; await checkMine(c, b.old, 'old'); const h = await newPass(keys, me.name, b.pass);
    await d.batch([d.q('UPDATE users SET pass=?, salt=?, iter=? WHERE id=?', ...h, me.id), d.q('DELETE FROM sessions WHERE user=?', me.id), audit(d, c.by, '改密码')]);
    await begin(c, me); return {};
  }],
  'POST /api/otp/new': ['', async c => {
    const { env, d, b, me } = c; await checkMine(c, b.pass); const raw = rand(20), secret = base32(raw);
    await d.run('UPDATE users SET otp_new=? WHERE id=?', await sealOtp(env, me.id, raw), me.id);
    return { secret, uri: `otpauth://totp/${encodeURIComponent('宝德机电:' + me.name)}?secret=${secret}&issuer=${encodeURIComponent('宝德机电')}` };
  }],
  'POST /api/otp/on': ['', async c => {
    const { env, d, b, me, req } = c, code = codeOf(b.code); await limit(d, [['n|' + me.id, 10]]);
    const u = await d.one('SELECT otp_new FROM users WHERE id=?', me.id); if (!u.otp_new) throw new Bad('请重新开始设置动态码', 409);
    const step = await matchStep(await openOtp(env, me.id, u.otp_new), code); if (!step) throw new Bad('动态码不对，请看手机时间准不准', 400, { field: 'code' });
    await d.batch([d.q('UPDATE users SET otp=otp_new,otp_new=NULL,otp_step=? WHERE id=?', step, me.id), d.q('DELETE FROM sessions WHERE user=? AND hash<>?', me.id, await sha(tokenOf(req))), audit(d, c.by, '开启动态码')]); return {};
  }],
  'POST /api/otp/off': ['', async c => { await checkMine(c, c.b.pass); await c.d.batch([c.d.q('UPDATE users SET otp=NULL,otp_new=NULL WHERE id=?', c.me.id), audit(c.d, c.by, '关闭动态码')]); return {}; }],
  'GET /api/users': ['admin', async ({ d }) => ({ users: (await d.all('SELECT id,name,role,off,otp IS NOT NULL otp FROM users ORDER BY id')).map(u => ({ ...u, off: !!u.off, otp: !!u.otp })) })],
  'POST /api/user': ['admin', async c => {
    const { keys, d, b, me } = c, role = String(b.role); if (!Object.hasOwn(CAPS, role)) throw new Bad('请选择权限', 400, { field: 'role' });
    if (b.id == null) {
      const name = userName(b.name), h = await newPass(keys, name, b.pass);
      try { await d.batch([d.q('INSERT INTO users(name,norm,pass,salt,iter,role) VALUES(?,?,?,?,?,?)', name, norm(name), ...h, role), audit(d, c.by, '新增账号', `${name}，${role}`)]); }
      catch (e) { if (isErr(e, 'users.norm')) throw new Bad('这个用户名已经有了', 409, { field: 'name' }); throw e; }
      return {};
    }
    const id = intId(b.id), u = await d.one('SELECT * FROM users WHERE id=?', id), off = b.off ? 1 : 0; if (!u) throw new Bad('找不到这个账号', 404);
    if (id === me.id && (role !== 'admin' || off)) throw new Bad('不能停用自己，也不能取消自己的管理员权限');
    if (id === me.id && (b.pass || b.otpReset)) throw new Bad('自己的密码和动态码请到“我的账号”里改');
    const h = b.pass ? await newPass(keys, u.name, b.pass) : [], what = [role !== u.role && `权限 ${u.role} 改成 ${role}`, off !== u.off && (off ? '停用' : '启用'), b.pass && '重设密码', b.otpReset && '清除动态码'].filter(Boolean);
    if (!what.length) return {};
    await d.batch([d.q(`UPDATE users SET role=?,off=?${b.pass ? ',pass=?,salt=?,iter=?' : ''}${b.otpReset ? ',otp=NULL,otp_new=NULL' : ''} WHERE id=?`, role, off, ...h, id), ...(id === me.id ? [] : [d.q('DELETE FROM sessions WHERE user=?', id)]), audit(d, c.by, '修改账号', `${u.name}：${what.join('，')}`)]);
    return {};
  }],
  'GET /api/audit': ['admin', async ({ d }) => ({ rows: await d.all('SELECT ts,user,ip,act,detail FROM audit ORDER BY id DESC LIMIT 200') })],
};

export async function notices(d, me) {
  if (!has(me, 'admin') || await d.one("SELECT 1 x FROM meta WHERE k='recovery_ok'")) return [];
  return [{ id: 'recovery', level: 'danger', title: '恢复码还没抄好', text: '主密钥丢了、忘了密码，都要靠它。请到“我的账号”里重新生成一个，抄下来收好。', hash: '#me' }];
}
