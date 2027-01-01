// SPDX-License-Identifier: AGPL-3.0-only
// 通知：把各个模块的 notices() 汇总起来，按权限给
import { Bad, audit, has } from './lib.js';

export const schema = [['notices-1', [`CREATE TABLE notice_read(user INTEGER NOT NULL REFERENCES users(id), id TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY(user, id))`]], ['notices-2', [`ALTER TABLE notice_read ADD COLUMN gone INTEGER NOT NULL DEFAULT 0`]]];

// 点开后去哪一页，就按那一页要的权限来给。这里没写的页面一律不给
const NEED = { ai: 'stock', items: 'stock', moves: 'stock', count: 'stock', me: 'stock', orders: 'order', customers: 'crm', enquiries: 'crm', papers: 'paper', quotes: 'money', users: 'admin', cats: 'admin', audit: 'admin', backup: 'admin', asks: 'admin' };
const LEVELS = ['danger', 'warning', 'info'], MAX = 60; // 每个模块最多给这么多条
// 安全方面的也能从自己的列表里删，但要记进安全记录，免得别人登录以后把提醒悄悄删掉。恢复码那条没办好的话，7 天后再提醒
const SAFE = { code: '密码泄露', new: '新设备登录', key: '加通行密钥', recover: '用恢复码重设密码', rewrap: '换主密钥', company: '公司资料被改', rules: '登录规矩被改', root: 'root 变动', recovery: '换恢复码', ai: 'AI 连接' };
const safe = id => { const k = id === 'recovery' ? id : /^(?:alert:([a-z]+)|(ai):\d)/.exec(id)?.slice(1).find(Boolean); return k && Object.hasOwn(SAFE, k) ? SAFE[k] : ''; }, WEEK = 7 * 864e5;
const cut = (v, n) => String(v ?? '').slice(0, n);

export async function collect({ d, me, env, modules }) {
  const got = await Promise.allSettled(modules.filter(m => m.notices).map(async m => m.notices(d, me, env))); // 一个模块坏了，别的照样给
  const rows = [], seen = new Set(); let failed = false;
  for (const g of got) {
    if (g.status === 'rejected') { failed = true; console.error('通知读不出来', g.reason?.stack || g.reason); continue; }
    for (const x of (Array.isArray(g.value) ? g.value : []).slice(0, MAX)) {
      const id = String(x?.id ?? ''), kind = /^#([a-z]+)(\/[\w-]+)?$/.exec(x?.hash || '')?.[1];
      if (!id || id.length > 100 || seen.has(id) || !Object.hasOwn(NEED, kind || '')) { console.error('通知内容不对，跳过', id.slice(0, 100)); continue; }
      if (!has(me, NEED[kind])) continue;
      seen.add(id); rows.push({ id, kind, level: LEVELS.includes(x.level) ? x.level : 'info', title: cut(x.title, 120), text: cut(x.text, 300), hash: x.hash });
    }
  }
  return { rows, failed };
}

export const routes = {
  'GET /api/notices': ['stock', async c => {
    const { d, me } = c, [{ rows, failed }, marks] = await Promise.all([collect(c), d.all('SELECT id, gone, ts FROM notice_read WHERE user=?', me.id)]);
    const back = r => r.gone && r.id === 'recovery' && r.ts < Date.now() - WEEK, read = new Set(marks.filter(r => !back(r)).map(r => r.id)), gone = new Set(marks.filter(r => r.gone && !back(r)).map(r => r.id)), now = new Set(rows.map(r => r.id)), old = marks.filter(r => !now.has(r.id)).map(r => r.id);
    // 事情已经过去的，已读标记也清掉，以后再出现就算新的。有模块没读出来时先不清
    if (old.length && !failed) await d.run('DELETE FROM notice_read WHERE user=? AND id IN (SELECT value FROM json_each(?))', me.id, JSON.stringify(old));
    return { rows: rows.filter(r => !gone.has(r.id)).map(r => ({ ...r, read: read.has(r.id) })), failed };
  }],
  // gone：从自己的列表里删掉，别人的不受影响。已经删掉的，再标已读不会回来
  'POST /api/notices/read': ['stock', async ({ d, b, me, by }) => {
    if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > 500 || b.ids.some(x => typeof x !== 'string' || !x || x.length > 100)) throw new Bad('没有选中通知，请刷新页面');
    const lost = b.gone === true ? [...new Set(b.ids.map(safe).filter(Boolean))] : [];
    await d.batch([
      d.q('INSERT INTO notice_read(user,id,ts,gone) SELECT ?1, value, ?2, ?4 FROM json_each(?3) WHERE 1 ON CONFLICT(user,id) DO UPDATE SET gone=CASE WHEN id=\'recovery\' AND ts<?5 THEN excluded.gone ELSE max(gone, excluded.gone) END, ts=CASE WHEN excluded.gone OR gone AND id=\'recovery\' AND ts<?5 THEN excluded.ts ELSE ts END', me.id, Date.now(), JSON.stringify(b.ids), b.gone === true ? 1 : 0, Date.now() - WEEK),
      d.q('DELETE FROM notice_read WHERE user=?1 AND id NOT IN (SELECT id FROM notice_read WHERE user=?1 ORDER BY ts DESC LIMIT 1000)', me.id), // 防止越积越多
      ...(lost.length ? [audit(d, by, '删掉安全提醒', lost.join('、'))] : []),
    ]);
    return {};
  }],
};
