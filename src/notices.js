// SPDX-License-Identifier: AGPL-3.0-only
// 通知：把各个模块的 notices() 汇总起来，按权限给
import { Bad, has } from './lib.js';

export const schema = [['notices-1', [`CREATE TABLE notice_read(user INTEGER NOT NULL REFERENCES users(id), id TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY(user, id))`]], ['notices-2', [`ALTER TABLE notice_read ADD COLUMN gone INTEGER NOT NULL DEFAULT 0`]]];

// 点开后去哪一页，就按那一页要的权限来给。这里没写的页面一律不给
const NEED = { items: 'stock', moves: 'stock', count: 'stock', me: 'stock', orders: 'order', customers: 'crm', enquiries: 'crm', papers: 'paper', quotes: 'money', users: 'admin', cats: 'admin', audit: 'admin', backup: 'admin' };
const LEVELS = ['danger', 'warning', 'info'], MAX = 60; // 每个模块最多给这么多条
// 安全方面的只能标已读，不能删，免得别人登录以后把提醒删掉
const stays = id => /^(alert:|recovery$)/.test(id);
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
    const { d, me } = c, [{ rows, failed }, marks] = await Promise.all([collect(c), d.all('SELECT id, gone FROM notice_read WHERE user=?', me.id)]);
    const read = new Set(marks.map(r => r.id)), gone = new Set(marks.filter(r => r.gone).map(r => r.id)), now = new Set(rows.map(r => r.id)), old = marks.filter(r => !now.has(r.id)).map(r => r.id);
    // 事情已经过去的，已读标记也清掉，以后再出现就算新的。有模块没读出来时先不清
    if (old.length && !failed) await d.run('DELETE FROM notice_read WHERE user=? AND id IN (SELECT value FROM json_each(?))', me.id, JSON.stringify(old));
    return { rows: rows.filter(r => !gone.has(r.id) || stays(r.id)).map(r => ({ ...r, read: read.has(r.id), ...(stays(r.id) ? { stays: true } : {}) })), failed };
  }],
  // gone：从自己的列表里删掉，别人的不受影响。已经删掉的，再标已读不会回来
  'POST /api/notices/read': ['stock', async ({ d, b, me }) => {
    if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > 500 || b.ids.some(x => typeof x !== 'string' || !x || x.length > 100)) throw new Bad('没有选中通知，请刷新页面');
    await d.batch([
      d.q('INSERT INTO notice_read(user,id,ts,gone) SELECT ?1, value, ?2, ?4 FROM json_each(?3) WHERE 1 ON CONFLICT(user,id) DO UPDATE SET gone=max(gone, excluded.gone)', me.id, Date.now(), JSON.stringify(b.ids), b.gone === true && !b.ids.some(stays) ? 1 : 0),
      d.q('DELETE FROM notice_read WHERE user=?1 AND id NOT IN (SELECT id FROM notice_read WHERE user=?1 ORDER BY ts DESC LIMIT 1000)', me.id), // 防止越积越多
    ]);
    return {};
  }],
};
