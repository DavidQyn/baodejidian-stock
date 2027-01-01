// SPDX-License-Identifier: AGPL-3.0-only
// 全站搜索：订单、客户、询价、图纸、合同和送货单、报价、出入库单。物料和页面浏览器里都有，在那边找
// 只搜没加密的字段。联系人、电话、合同内容这些加密的不搜。每一类按那一页自己的权限来
import { Bad, has, like } from './lib.js';
import { types } from './papers.js';

const NEAR = 2000, SHOW = 6; // 每一类只看最近这么多条、最多给几条，免得把每天能读的行数用光
const KINDS = {
  orders: { cap: 'order', from: 'orders x JOIN customers c ON c.id=x.customer', find: ['x.no', 'x.title', 'x.ref', 'c.name'], give: 'x.title t, x.no s, c.name n, x.status st' },
  customers: { cap: 'crm', from: 'customers x', find: ['x.name'], give: "x.name t, '' s, '' n, CASE WHEN x.off THEN 'off' ELSE '' END st" },
  enquiries: { cap: 'crm', from: 'enquiries x JOIN customers c ON c.id=x.customer', find: ['x.no', 'x.title', 'c.name'], give: 'x.title t, x.no s, c.name n, x.status st' },
  drawings: { cap: 'crm', from: 'drawings x JOIN customers c ON c.id=x.customer', find: ['x.no', 'x.title'], give: "x.no t, x.title s, c.name n, '' st, x.customer go" },
  quotes: { cap: 'money', from: 'quotes x JOIN customers c ON c.id=x.customer', find: ['x.no', 'x.title', 'c.name'], give: 'x.title t, x.no s, c.name n, x.status st' },
  papers: { cap: 'order', from: 'papers x JOIN customers c ON c.id=x.customer LEFT JOIN orders o ON o.id=x.ord', find: ['x.no', 'c.name', 'o.no', 'o.title'], give: 'x.no t, o.title s, c.name n, x.status st' },
  docs: { cap: 'stock', from: 'docs x', find: ['x.no', 'x.party', 'x.ref'], give: "x.no t, x.kind s, x.party n, '' st" },
};
export const routes = {
  'GET /api/search': ['stock', async ({ d, url, me }) => {
    const q = (url.searchParams.get('q') || '').normalize('NFKC').trim(), words = q.split(/\s+/).filter(Boolean).slice(0, 4).map(like); if (!q || q.length > 60) throw new Bad('请填要搜的词'); const mine = types(me);
    const use = Object.entries(KINDS).filter(([k, x]) => has(me, x.cap) && (k !== 'papers' || mine.length)), got = await d.batch(use.map(([k, x]) => {
      const a = [...words], w = words.map((_, i) => `(${x.find.map(f => `${f} LIKE ?${i + 1} ESCAPE '\\'`).join(' OR ')})`); if (k === 'papers') w.push(`x.type IN (${mine.map(t => { a.push(t); return '?' + a.length; })})`);
      return d.q(`SELECT x.id, ${x.give} FROM ${x.from} WHERE x.id>(SELECT COALESCE(max(id),0)-${NEAR} FROM ${k}) AND ${w.join(' AND ')} ORDER BY x.id DESC LIMIT ${SHOW + 1}`, ...a);
    }));
    return { groups: use.map(([kind], i) => ({ kind, rows: got[i].results.slice(0, SHOW), more: got[i].results.length > SHOW })).filter(g => g.rows.length) };
  }],
};
