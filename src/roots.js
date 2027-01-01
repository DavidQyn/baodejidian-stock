// SPDX-License-Identifier: AGPL-3.0-only
// root：最少一个，最多两个。加第二个、移交，都要对方本人答应；去掉另一个，对方答应马上生效，不回应就等 24 小时
import { Bad, alarm, audit, has, intId, isErr } from './lib.js';
import { recode } from './vault.js';
import { dropAsks, dropGiven } from './asks.js';
import { askOtp } from './auth.js';

const HOUR = 3600e3, DAY = 24 * HOUR, KINDS = ['add', 'give', 'drop'];
const ROOTS = "(SELECT count(*) FROM users WHERE root=1 AND role='admin' AND off=0)", FIT = "id=? AND role='admin' AND off=0 AND otp IS NOT NULL AND must=0";
// 同一时间只有一件。add、give 一天没答应就作废；drop 一天后可以生效，再过六天没办就作废
const endOf = x => x.ts + (x.kind === 'drop' ? 7 * DAY : DAY);
const readAsk = async d => { const r = await d.one("SELECT v FROM meta WHERE k='root_ask'"); if (!r) return null; try { const x = JSON.parse(r.v); return endOf(x) > Date.now() ? { ...x, v: r.v } : null; } catch { return null; } };
const nameOf = async (d, id) => (await d.one('SELECT name FROM users WHERE id=?', id))?.name || '';
const done = (c, note, act = 'root 变动') => [c.d.q("DELETE FROM meta WHERE k='root_ask'"), audit(c.d, c.by, act, note), alarm(c.d, 'root:' + Date.now(), c.me.id, c.me.name, note)];
const go = async (c, st) => { try { await c.d.batch(st); } catch (e) { if (isErr(e, 'guard_ok') || isErr(e, 'UNIQUE')) throw new Bad('情况刚刚变了，请刷新页面再看一下', 409); throw e; } };
// 换一个恢复码，旧的马上作废。只在留下来的那位 root 自己操作时用，新的当场给他看
async function fresh(c) { const v = await recode(c.env, c.raw); return { code: v.code, st: [c.d.guard("EXISTS(SELECT 1 FROM meta WHERE k='vault' AND v=?)", c.raw), c.d.q("UPDATE meta SET v=? WHERE k='vault'", v.raw), c.d.q("DELETE FROM meta WHERE k IN ('recovery_ok','recovery_stop')")] }; }
// 走的人自己操作、不该看到新码的时候：旧码马上停用，留下的 root 会一直收到提醒，生成了新的才算完
const stop = d => [d.q("DELETE FROM meta WHERE k='recovery_ok'"), d.q("INSERT INTO meta(k,v) VALUES('recovery_stop','1') ON CONFLICT(k) DO NOTHING")];
// 正在等谁回应“去掉 root”。这段时间别人不能踢他下线，免得他来不及拒绝
export const leaving = async d => { const x = await readAsk(d); return x?.kind === 'drop' ? x.to : 0; };
const held = (d, x) => d.guard("EXISTS(SELECT 1 FROM meta WHERE k='root_ask' AND v=?)", x.v), isRoot = (d, id) => d.guard("EXISTS(SELECT 1 FROM users WHERE id=? AND root=1 AND role='admin' AND off=0)", id), range = d => d.guard(`${ROOTS} BETWEEN 1 AND 2`);

export const routes = {
  'GET /api/root': ['admin', async ({ d, me }) => {
    const [us, x] = await Promise.all([d.all("SELECT id, name, root, otp IS NOT NULL AND must=0 fit FROM users WHERE role='admin' AND off=0 ORDER BY id"), readAsk(d)]), n = id => us.find(u => u.id === id)?.name || '';
    return { roots: us.filter(u => u.root).map(u => ({ id: u.id, name: u.name })), fit: us.filter(u => !u.root).map(u => ({ id: u.id, name: u.name, fit: !!u.fit })), ask: x && { kind: x.kind, from: n(x.from), to: n(x.to), mine: x.from === me.id, me: x.to === me.id, ready: x.ts + DAY, until: endOf(x) } };
  }],
  'POST /api/root/ask': ['root', async c => {
    const { d, b, me, by } = c, kind = String(b.kind), to = intId(b.to); if (!KINDS.includes(kind)) throw new Bad('请求内容不对'); if (to === me.id) throw new Bad('不能选自己'); if (await readAsk(d)) throw new Bad('还有一件 root 变动没办完，请先取消它', 409);
    const u = await d.one(kind === 'drop' ? "SELECT name FROM users WHERE id=? AND root=1 AND role='admin' AND off=0" : `SELECT name FROM users WHERE ${FIT} AND root=0`, to); if (!u) throw new Bad(kind === 'drop' ? '对方已经不是 root 了' : '只能选在用、已经开了动态码的管理员', 409, { field: 'to' });
    if (kind === 'add' && (await d.one(`SELECT ${ROOTS} n`)).n >= 2) throw new Bad('最多两个 root', 409);
    const old = await d.one("SELECT v FROM meta WHERE k='root_ask'"), v = JSON.stringify({ kind, from: me.id, to, ts: Date.now() });
    await go(c, [isRoot(d, me.id), d.q("DELETE FROM meta WHERE k='root_ask' AND v=?", old?.v ?? ''), d.q("INSERT INTO meta(k,v) VALUES('root_ask',?)", v), audit(d, by, '发起 root 变动', { add: `请${u.name}做第二个 root`, give: `把 root 移交给${u.name}`, drop: `去掉${u.name}的 root` }[kind])]); return {};
  }, { sure: true }],
  // 被选中的人自己答应或者不答应
  'POST /api/root/answer': ['admin', async c => {
    const { d, b, me } = c, x = await readAsk(d); if (!x || x.to !== me.id) throw new Bad('这件事已经取消或者过期了', 404); const from = await nameOf(d, x.from);
    if (b.ok !== true) { await go(c, [held(d, x), ...done(c, `${me.name}没有答应${from}的 root ${{ add: '邀请', give: '移交', drop: '去除请求' }[x.kind]}`)]); return {}; }
    if (x.kind === 'drop') { await go(c, [held(d, x), isRoot(d, x.from), isRoot(d, me.id), d.q('UPDATE users SET root=0 WHERE id=?', me.id), range(d), ...stop(d), dropGiven(d, me.name), ...done(c, `${me.name}答应了，不再是 root，现在 root 是${from}。旧的恢复码停用了，要重新生成`)]); return {}; }
    const fit = d.guard(`EXISTS(SELECT 1 FROM users WHERE ${FIT} AND root=0)`, me.id), up = [d.q('UPDATE users SET root=1 WHERE id=?', me.id), dropAsks(d, me.id), d.q('DELETE FROM sessions WHERE user=? AND rowid<>?', me.id, me.sid), askOtp(d, me.id)]; // 权限变大了，别处的登录都退出
    if (x.kind === 'add') { await go(c, [held(d, x), isRoot(d, x.from), fit, ...up, range(d), ...done(c, `${me.name}做了第二个 root，是${from}请的`)]); return {}; }
    const f = await fresh(c); await go(c, [held(d, x), isRoot(d, x.from), fit, ...f.st, d.q('UPDATE users SET root=0 WHERE id=?', x.from), dropGiven(d, from), ...up, range(d), ...done(c, `${from}把 root 移交给了${me.name}，恢复码也换了，以前抄下的作废`)]); return { recovery: f.code };
  }, { sure: true }],
  // 不答应不用再确认本人：手机不在手边也要能拒绝
  'POST /api/root/refuse': ['admin', c => routes['POST /api/root/answer'][1]({ ...c, b: { ok: false } })],
  'POST /api/root/cancel': ['root', async c => { const x = await readAsk(c.d); if (!x) throw new Bad('已经取消或者过期了', 404); await go(c, [held(c.d, x), isRoot(c.d, c.me.id), c.d.q("DELETE FROM meta WHERE k='root_ask'"), audit(c.d, c.by, '取消 root 变动', `对象是${await nameOf(c.d, x.to)}`)]); return {}; }],
  // 对方一天没回应，发起的人来办完
  'POST /api/root/drop': ['root', async c => {
    const { d, me } = c, x = await readAsk(d); if (!x || x.kind !== 'drop' || x.from !== me.id) throw new Bad('这件事已经取消或者过期了', 404); if (x.ts + DAY > Date.now()) throw new Bad('要等满 24 小时，给对方时间看到', 409);
    const f = await fresh(c), to = await nameOf(d, x.to); await go(c, [held(d, x), isRoot(d, me.id), ...f.st, d.q('UPDATE users SET root=0 WHERE id=?', x.to), range(d), dropGiven(d, to), ...done(c, `${to}一天没有回应，${me.name}去掉了对方的 root，恢复码也换了，以前抄下的作废`)]); return { recovery: f.code };
  }, { sure: true }],
  'POST /api/root/quit': ['root', async c => {
    const { d, me } = c; if ((await d.one(`SELECT ${ROOTS} n`)).n < 2) throw new Bad('您是最后一个 root，不能退出。可以先移交', 409);
    await go(c, [isRoot(d, me.id), d.q('UPDATE users SET root=0 WHERE id=?', me.id), range(d), ...stop(d), dropGiven(d, me.name), ...done(c, `${me.name}自己退出了 root。旧的恢复码停用了，要重新生成`)]); return {};
  }, { sure: true }],
};
export async function notices(d, me) {
  if (!has(me, 'admin')) return []; const x = await readAsk(d); if (!x || (x.to !== me.id && !(x.kind === 'drop' && x.from === me.id && x.ts + DAY < Date.now()))) return []; const from = await nameOf(d, x.from);
  if (x.to !== me.id) return [{ id: `rootask:${x.ts}:due`, level: 'warning', title: '去掉另一位 root，可以办完了', text: '对方 24 小时没有回应。请到“账号管理”里办完。', hash: '#users' }];
  return [{ id: `rootask:${x.ts}`, level: 'danger', ...{ add: { title: `${from}请您做第二个 root`, text: '24 小时内到“账号管理”里答应或者不答应。' }, give: { title: `${from}要把 root 移交给您`, text: '24 小时内到“账号管理”里答应或者不答应。' }, drop: { title: `${from}要去掉您的 root`, text: '不同意请在 24 小时内到“账号管理”里拒绝，不回应就会生效。' } }[x.kind], hash: '#users' }];
}
