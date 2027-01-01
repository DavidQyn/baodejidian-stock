// SPDX-License-Identifier: AGPL-3.0-only
// 在线设备：谁在哪里登录着，按设备或按网络踢下线，还可以暂时不让一个网络登录
import { Bad, audit, intId } from './lib.js';
import { address, alive, network } from './auth.js';

const HOURS = [0, 24, 168, 720];
// 同一个网络：IPv4 看整个地址，IPv6 看前 64 位（一家宽带一般就是一段）
const nets = s => [s.ip4, s.ip6].filter(Boolean).map(network);
// 封之前查自己在哪些网络，浏览器查到的那个也算，免得锁住自己
const mine = async (d, me) => { const s = await d.one('SELECT ip4, ip6, say4, say6 FROM sessions WHERE rowid=?', me.sid); return [...nets(s), ...nets({ ip4: s.say4, ip6: s.say6 })]; };
const isIp = v => typeof v === 'string' && v.length <= 45 && (/^(\d{1,3}\.){3}\d{1,3}$/.test(v) || (/^[0-9a-f:.]+$/i.test(v) && v.includes(':')));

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
  'POST /api/session/kick': ['admin', async ({ d, b, me, by }) => {
    if (b.ip == null) {
      const id = intId(b.id); if (id === me.sid) throw new Bad('这是您正在用的这台，请点右上角退出登录', 409);
      const s = await d.one('SELECT u.name, s.ip4, s.ip6 FROM sessions s JOIN users u ON u.id=s.user WHERE s.rowid=? AND s.made=?', id, Number(b.made)); if (!s) throw new Bad('这台已经退出了', 404);
      await d.batch([d.q('DELETE FROM sessions WHERE rowid=? AND made=?', id, Number(b.made)), audit(d, by, '踢下线', `${s.name}，${s.ip4 || s.ip6}`)]); return { n: 1 };
    }
    const hours = Number(b.hours || 0); if (!isIp(b.ip) || !HOURS.includes(hours)) throw new Bad('网络地址不对，请刷新页面');
    const net = network(b.ip), now = Date.now(); if (hours && (await mine(d, me)).includes(net)) throw new Bad('您自己也在这个网络里，封了会把自己锁在外面。可以只踢下线', 409);
    const ids = (await d.all('SELECT rowid id, ip4, ip6 FROM sessions WHERE exp>?', now)).filter(s => s.id !== me.sid && nets(s).includes(net)).map(s => s.id);
    await d.batch([d.q('DELETE FROM sessions WHERE rowid IN (SELECT value FROM json_each(?))', JSON.stringify(ids)), ...(hours ? [d.q('INSERT INTO blocks(net,until,by,made) VALUES(?,?,?,?) ON CONFLICT(net) DO UPDATE SET until=excluded.until, by=excluded.by, made=excluded.made', net, now + hours * 3600e3, me.name, now)] : []), audit(d, by, hours ? '封网络' : '按网络踢下线', `${net}，踢了 ${ids.length} 台${hours ? `，${hours / 24} 天内不能登录` : ''}`)]);
    return { n: ids.length };
  }, { sure: true }],
  'POST /api/block/del': ['admin', async ({ d, b, by }) => {
    const net = String(b.net ?? ''), r = await d.run('DELETE FROM blocks WHERE net=?', net); if (!r.meta.changes) throw new Bad('已经解开了', 404); await audit(d, by, '解封网络', net).run(); return {};
  }, { sure: true }],
};
