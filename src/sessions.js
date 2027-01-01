// SPDX-License-Identifier: AGPL-3.0-only
// 在线设备：谁在哪里登录着，按设备或按网络踢下线，还可以暂时不让一个网络登录
import { aiOf } from './mcp.js';
import { Bad, audit, has, intId } from './lib.js';
import { address, alive, network } from './auth.js';
import { leaving } from './roots.js';

const HOURS = [0, 24, 168, 720];
// 同一个网络：IPv4 看整个地址，IPv6 看前 64 位（一家宽带一般就是一段）
const nets = s => [s.ip4, s.ip6].filter(Boolean).map(network);
// 封之前查所有管理员在哪些网络，浏览器查到的那个也算，免得把自己或别的管理员锁在外面
const admins = async d => { const now = Date.now(); return (await d.all(`SELECT u.name, s.rowid id, s.ip4, s.ip6, s.say4, s.say6 FROM sessions s JOIN users u ON u.id=s.user WHERE u.role='admin' AND u.off=0 AND s.exp>? AND ${alive(now)}`, now)).map(s => ({ id: s.id, name: s.name, nets: [...nets(s), ...nets({ ip4: s.say4, ip6: s.say6 })] })); };
const isV6 = v => { if (!/^[0-9a-f:]+$/i.test(v) || /:::/.test(v)) return false; const p = v.split('::'), n = v.split(':').filter(Boolean); return p.length <= 2 && n.every(h => h.length <= 4) && (p.length === 2 ? n.length < 8 : n.length === 8 && !/^:|:$/.test(v)); };
const isIp = v => typeof v === 'string' && v.length <= 45 && (/^((25[0-5]|2[0-4]\d|1?\d?\d)(\.(?!$)|$)){4}$/.test(v) || isV6(v));

// 只踢下线不用申请，封网络要。存下当时的网络地址，批准以后那台退出了也照样能封
async function askBlock({ d, b, approved }) {
  const hours = Number(b.hours || 0); if (!b.net || !hours || !HOURS.includes(hours)) return null; if (approved) return { say: b.say }; const id = intId(b.id), made = Number(b.made), s = await d.one('SELECT u.name, s.ip4, s.ip6 FROM sessions s JOIN users u ON u.id=s.user WHERE s.rowid=? AND s.made=?', id, made), at = s ? nets(s) : []; if (!at.length) return null;
  const say = `封网络 ${at.join('，')}，${hours / 24} 天内不能登录（${s.name}用过的网络）`; return { say, b: { id, made, net: true, hours, at, say } };
}

export const routes = {
  'GET /api/sessions': ['admin', async ({ d, me }) => {
    const now = Date.now(), [a, b] = await d.batch([d.q(`SELECT s.rowid id, u.name, u.role, s.ip4, s.ip6, s.say4, s.say6, s.place, s.agent, s.seen, s.made FROM sessions s JOIN users u ON u.id=s.user WHERE s.exp>?1 AND u.off=0 AND ${alive(now)} ORDER BY s.seen DESC LIMIT 500`, now), d.q('SELECT net, until, by, made FROM blocks WHERE until>? ORDER BY made DESC', now)]);
    return { sessions: a.results.map(s => ({ ...s, me: s.id === me.sid })), blocks: b.results };
  }],
  // 一次连接只看得到一种地址，另一种由浏览器自己去查了报上来。能作假，所以单独存，只显示，不拿来踢人、封网络
  'POST /api/session/addr': ['stock', async ({ d, b, me }) => {
    if (!Array.isArray(b.ips) || b.ips.length > 2 || !b.ips.every(isIp)) throw new Bad('网络地址不对'); const a = b.ips.map(address), ip4 = a.find(x => x.ip4)?.ip4 || '', ip6 = a.find(x => x.ip6)?.ip6 || '';
    await d.run('UPDATE sessions SET say4=?2, say6=?3 WHERE rowid=?1 AND (say4<>?2 OR say6<>?3)', me.sid, ip4, ip6); return {};
  }],
  'POST /api/session/kick': ['admin', async ({ d, b, me, by, approved }) => {
    // 一台：只踢它。net：它用过的两种地址（服务器看到的）一起踢、一起封，只封一种的话，换另一种马上又能登录
    const id = intId(b.id), hours = Number(b.hours || 0), now = Date.now(); if (!HOURS.includes(hours)) throw new Bad('网络地址不对，请刷新页面'); if (id === me.sid && !b.net) throw new Bad('这是您正在用的这台，请点右上角退出登录', 409);
    const root = has(me, 'root'), s = await d.one('SELECT u.id user, u.name, u.role, s.ip4, s.ip6 FROM sessions s JOIN users u ON u.id=s.user WHERE s.rowid=? AND s.made=?', id, Number(b.made)) || (approved && { name: '', role: '', ip4: b.at[0] || '', ip6: b.at[1] || '' }); if (!s) throw new Bad('这台已经退出了', 404);
    if (!root && s.role === 'admin' && s.user !== me.id) throw new Bad('管理员只能由 root 踢下线', 403);
    const wait = await leaving(d), WAITING = '正在等一位 root 回应要不要去掉，这段时间不能踢对方下线，也不能封网络。急的话请先取消那件事'; if (wait && wait !== me.id && (hours || s.user === wait)) throw new Bad(WAITING, 409);
    if (!b.net) { await d.batch([d.q('UPDATE devices SET otp=0 WHERE user=(SELECT user FROM sessions WHERE rowid=? AND made=?)', id, Number(b.made)), d.q('DELETE FROM sessions WHERE rowid=? AND made=?', id, Number(b.made)), audit(d, by, '踢下线', `${s.name}，${s.ip4 || s.ip6}`)]); return { n: 1, ai: await aiOf(d, [s.user]) }; }
    const at = approved ? b.at : nets(s); if (!at.length) throw new Bad('还不知道这台的网络地址，只能踢这一台', 409);
    if (hours) { const x = (await admins(d)).filter(a => a.nets.some(n => at.includes(n))), own = x.some(a => a.id === me.sid); if (x.length) throw new Bad(`${own ? '您自己' : `管理员${x[0].name}`}也在这个网络里，封了会把${own ? '自己' : '这位管理员'}锁在外面。可以只踢下线`, 409); }
    const hit = (await d.all('SELECT s.rowid id, s.user, u.role, s.ip4, s.ip6 FROM sessions s JOIN users u ON u.id=s.user WHERE s.exp>?', now)).filter(s => s.id !== me.sid && nets(s).some(n => at.includes(n))), ids = hit.map(s => s.id);
    if (!root && hit.some(s => s.role === 'admin' && s.user !== me.id)) throw new Bad('这个网络里还有别的管理员，只能由 root 来踢', 409); if (wait && wait !== me.id && hit.some(s => s.user === wait)) throw new Bad(WAITING, 409);
    await d.batch([d.q('UPDATE devices SET otp=0 WHERE user IN (SELECT user FROM sessions WHERE rowid IN (SELECT value FROM json_each(?)))', JSON.stringify(ids)), d.q('DELETE FROM sessions WHERE rowid IN (SELECT value FROM json_each(?))', JSON.stringify(ids)), ...(hours ? at.map(net => d.q('INSERT INTO blocks(net,until,by,made) VALUES(?,?,?,?) ON CONFLICT(net) DO UPDATE SET until=excluded.until, by=excluded.by, made=excluded.made', net, now + hours * 3600e3, me.name, now)) : []), audit(d, by, hours ? '封网络' : '按网络踢下线', `${at.join('，')}，踢了 ${ids.length} 台${hours ? `，${hours / 24} 天内不能登录` : ''}`)]);
    return { n: ids.length, ai: await aiOf(d, hit.map(s => s.user)) };
  }, { sure: true, ask: askBlock }],
  'POST /api/block/del': ['admin', async ({ d, b, by }) => {
    const net = String(b.net ?? ''), r = await d.run('DELETE FROM blocks WHERE net=?', net); if (!r.meta.changes) throw new Bad('已经解开了', 404); await audit(d, by, '解封网络', net).run(); return {};
  }, { sure: true }],
};
