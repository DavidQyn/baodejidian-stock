// SPDX-License-Identifier: AGPL-3.0-only
// 管理员做要紧的事，先向 root 申请。批准只对这个人、这件事有效，24 小时内用一次
// 哪些接口要申请，写在那个接口自己的选项里：{ ask: c => null 不用申请，或者 { say 给人看的话, b 要存的内容, q 网址参数 } }
import { Bad, audit, has, intId, isErr, text } from './lib.js';
import { openBytes, sealBytes } from './vault.js';

const HOUR = 3600e3, WAIT = 72 * HOUR, GOOD = 24 * HOUR, PASS = 20 * 60e3, MOST = 20;
const enc = new TextEncoder(), dec = new TextDecoder();
export const schema = [['asks-1', [
  // state：wait 等批准，ok 批准了还没用，no 拒绝，off 自己撤回或者作废，used 用掉了。args 是 root 看到、批准的内容，执行时只用它
  `CREATE TABLE asks(id INTEGER PRIMARY KEY, user INTEGER NOT NULL REFERENCES users(id), name TEXT NOT NULL, route TEXT NOT NULL, args TEXT NOT NULL, say TEXT NOT NULL, why TEXT NOT NULL, ts INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'wait', by TEXT NOT NULL DEFAULT '', reply TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0)`,
  'CREATE INDEX asks_state ON asks(state, ts)', 'CREATE INDEX asks_user ON asks(user, ts)',
]]];
const LIVE = '(state=\'wait\' AND ts>?2 OR state=\'ok\' AND at>?3)';
const stateOf = (r, now = Date.now()) => (r.state === 'wait' && r.ts <= now - WAIT || r.state === 'ok' && r.at <= now - GOOD ? 'late' : r.state);
// 这个账号变了权限、停用了、成了 root，以前的申请都作废
export const dropAsks = (d, id) => d.q("UPDATE asks SET state='off' WHERE user=? AND state IN ('wait','ok')", id);

// 批的人不再是 root 了，他批过、还没用的一起作废。by 存的是名字，名字建好后不能改
export const dropGiven = (d, name) => d.q("UPDATE asks SET state='off' WHERE state='ok' AND by=?", name);

// 直接调用要申请的接口时，在这里拦下来。root 不用申请
export async function needAsk(c, route) {
  if (!route[2]?.ask || has(c.me, 'root')) return; const a = await route[2].ask(c); if (a) throw new Bad('这件事要 root 批准', 403, { need: 'ask', say: a.say });
}
// 下载要分很多次请求，执行第一次时发一张 20 分钟的通行条，后面几次凭它
const passKey = c => `ask-pass|${c.me.id}`;
export async function passed(c, what) { const p = c.url.searchParams.get('pass'); if (!p) return false; try { const x = JSON.parse(dec.decode(await openBytes(c.env, passKey(c), Uint8Array.fromBase64(p)))); return x.what === what && x.exp > Date.now(); } catch { return false; } }
export const passFor = async (c, what) => (await sealBytes(c.env, passKey(c), enc.encode(JSON.stringify({ what, exp: Date.now() + PASS })))).toBase64();

const routeOf = (c, id) => { const r = Object.hasOwn(c.routes, id) ? c.routes[id] : null; if (!r?.[2]?.ask || !has(c.me, r[0])) throw new Bad('这件事不用申请'); return r; };
const at = (c, q) => { const u = new URL(c.url); u.search = new URLSearchParams(q || {}); return u; };

export const routes = {
  'GET /api/asks': ['admin', async ({ d, me }) => {
    const now = Date.now(), rows = await d.all('SELECT id, user, name, say, why, ts, state, by, reply, at FROM asks WHERE ?1 OR user=?2 ORDER BY state IN (\'wait\',\'ok\') DESC, id DESC LIMIT 100', +has(me, 'root'), me.id);
    return { rows: rows.map(({ user, ...r }) => ({ ...r, mine: user === me.id, state: stateOf(r, now), until: r.state === 'ok' ? r.at + GOOD : r.state === 'wait' ? r.ts + WAIT : 0 })) };
  }],
  'POST /api/asks': ['admin', async c => {
    const { d, me, by } = c, b = c.b, why = text(b.why, '原因', 200, true, 'why'), route = String(b.route ?? ''), r = routeOf(c, route), obj = x => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
    if (has(me, 'root')) throw new Bad('您是 root，不用申请');
    const a = await r[2].ask({ ...c, b: obj(b.b), url: at(c, obj(b.q)) }); if (!a) throw new Bad('这件事不用申请');
    const args = JSON.stringify({ b: a.b || {}, q: a.q || {} }), now = Date.now(), old = await d.all(`SELECT state, route, args FROM asks WHERE user=?1 AND ${LIVE}`, me.id, now - WAIT, now - GOOD), same = old.find(x => x.route === route && x.args === args);
    if (same) throw new Bad(same.state === 'ok' ? 'root 已经批准了，请到“申请和批准”里点“执行”' : '这件事已经申请过了，正在等 root 批准', 409); if (old.length >= MOST) throw new Bad('没办完的申请太多了，请先撤回一些', 409);
    await d.batch([d.q('INSERT INTO asks(user,name,route,args,say,why,ts) VALUES(?,?,?,?,?,?,?)', me.id, me.name, route, args, a.say, why, now), audit(d, by, '提出申请', `${a.say}。原因：${why}`)]); return { say: a.say };
  }, { sure: true }],
  'POST /api/asks/decide': ['root', async ({ d, b, me, by }) => {
    const id = intId(b.id), ok = b.ok === true, reply = text(b.reply, '说明', 200), now = Date.now(), r = await d.one('SELECT user, name, say FROM asks WHERE id=?', id); if (!r) throw new Bad('没有这个申请', 404); if (r.user === me.id) throw new Bad('不能批准自己的申请', 403);
    // 状态和记录在同一批里，少一样都不算
    try { await d.batch([d.guard("EXISTS(SELECT 1 FROM asks a JOIN users u ON u.id=a.user WHERE a.id=? AND a.state='wait' AND a.ts>? AND a.user<>? AND u.role='admin' AND u.off=0) AND EXISTS(SELECT 1 FROM users WHERE id=? AND root=1 AND role='admin' AND off=0)", id, now - WAIT, me.id, me.id), d.q('UPDATE asks SET state=?, by=?, reply=?, at=? WHERE id=?', ok ? 'ok' : 'no', me.name, reply, now, id), audit(d, by, ok ? '批准申请' : '拒绝申请', `${r.name}：${r.say}${reply ? `。说明：${reply}` : ''}`)]); }
    catch (e) { if (isErr(e, 'guard_ok')) throw new Bad('这个申请已经处理过、撤回或者过期了', 409); throw e; } return {};
  }, { sure: true }],
  'POST /api/asks/cancel': ['admin', async ({ d, b, me, by }) => {
    // 本人能撤回自己的；root 能收回已经批准、还没用掉的，谁批的都行
    const id = intId(b.id), mine = "user=? AND state IN ('wait','ok')", r = await d.one(`SELECT user, name, say FROM asks WHERE id=? AND (${mine} OR state='ok' AND ?)`, id, me.id, +has(me, 'root')), back = r && r.user !== me.id; if (!r) throw new Bad('这个申请已经处理过了', 409);
    try { await d.batch([d.guard(`EXISTS(SELECT 1 FROM asks WHERE id=? AND (${mine} OR state='ok' AND EXISTS(SELECT 1 FROM users WHERE id=? AND root=1 AND role='admin' AND off=0)))`, id, me.id, me.id), d.q("UPDATE asks SET state='off' WHERE id=?", id), audit(d, by, back ? '收回批准' : '撤回申请', back ? `${r.name}：${r.say}` : r.say)]); }
    catch (e) { if (isErr(e, 'guard_ok')) throw new Bad('这个申请已经处理过了', 409); throw e; } return {};
  }],
  // 执行：内容全部用当时存下来的，页面只交一个编号。再查一遍情况有没有变，变了就不做
  'POST /api/asks/run': ['admin', async c => {
    const { d, b, me, by } = c, id = intId(b.id), now = Date.now(), x = await d.one("SELECT route, args, say, by FROM asks WHERE id=? AND user=? AND state='ok' AND at>?", id, me.id, now - GOOD); if (!x) throw new Bad('没有批准，或者已经用过、过期了', 409);
    const r = routeOf(c, x.route), { b: body, q } = JSON.parse(x.args), cc = { ...c, b: body, url: at(c, q), approved: true }, a = await r[2].ask(cc); if (!a || a.say !== x.say) throw new Bad('申请以后情况变了，请重新申请', 409);
    if (!(await d.run("UPDATE asks SET state='used' WHERE id=? AND user=? AND state='ok' AND at>?", id, me.id, now - GOOD)).meta.changes) throw new Bad('没有批准，或者已经用过、过期了', 409);
    let out; try { out = await r[1]({ ...cc, by: { ...by, ok: x.by } }); } catch (e) { if (e instanceof Bad) await d.run("UPDATE asks SET state='ok' WHERE id=? AND state='used' AND EXISTS(SELECT 1 FROM users WHERE id=asks.user AND role='admin' AND off=0) AND EXISTS(SELECT 1 FROM users WHERE name=asks.by AND root=1)", id); throw e; } // 明确没做成的，批准还在（申请的人还是管理员、批的人还是 root 才还）；说不清的不还
    await audit(d, by, '执行申请', `${x.say}，${x.by}批准`).run(); if (x.route.startsWith('POST') && !c.quiet.has(x.route)) c.loud(); return { ...out, route: x.route, q, ...(a.what ? { pass: await passFor(c, a.what) } : {}) };
  }, { sure: true }],
};

export async function notices(d, me) {
  if (!has(me, 'admin')) return []; const now = Date.now();
  if (has(me, 'root')) return (await d.all("SELECT id, name, say, why FROM asks WHERE state='wait' AND ts>? AND user<>? ORDER BY id DESC LIMIT 30", now - WAIT, me.id)).map(r => ({ id: `ask:${r.id}`, level: 'warning', title: `${r.name}申请：${r.say}`, text: `原因：${r.why}。等您批准或拒绝。`, hash: '#asks' }));
  return (await d.all("SELECT id, say, state, by, reply FROM asks WHERE user=? AND state IN ('ok','no') AND at>? ORDER BY id DESC LIMIT 30", me.id, now - GOOD)).map(r => ({ id: `ask:${r.id}:${r.state}`, level: r.state === 'ok' ? 'info' : 'warning', title: `${r.by}${r.state === 'ok' ? '批准了' : '拒绝了'}：${r.say}`, text: `${r.reply ? `说明：${r.reply}。` : ''}${r.state === 'ok' ? '24 小时内到“申请和批准”里执行，只能用一次。' : ''}`, hash: '#asks' }));
}
