// SPDX-License-Identifier: GPL-2.0-only
// 总览页要的数字。物料种类、低库存、今天的单数页面从 /api/data 里已经有了，这里只补其他的
import { has, today } from './lib.js';

const DAYS = 30, DAY = 864e5, SOON = 7;
export const routes = {
  'GET /api/home': ['stock', async ({ d, me }) => {
    const now = Date.now(), t = today(now), from = today(now - (DAYS - 1) * DAY), ask = {};
    // 只数没冲销的单。各种物料单位不同，所以数单子，不加数量
    ask.docs = d.q("SELECT date, sum(type='in') i, sum(type='out') o FROM docs x WHERE type IN ('in','out') AND date BETWEEN ? AND ? AND NOT EXISTS(SELECT 1 FROM docs v WHERE v.void_of=x.id) GROUP BY date", from, t);
    if (has(me, 'order')) {
      ask.orders = d.q("SELECT count(*) open, COALESCE(sum(due<?1),0) overdue, COALESCE(sum(due BETWEEN ?1 AND ?2),0) soon FROM orders WHERE status='open'", t, today(now + SOON * DAY));
      ask.next = d.q(`SELECT o.id, o.no, o.title, o.due, c.name customer_name, (SELECT count(*) FROM order_steps s WHERE s.ord=o.id) steps, (SELECT count(*) FROM order_steps s WHERE s.ord=o.id AND s.status='done') done
        FROM orders o JOIN customers c ON c.id=o.customer WHERE o.status='open' ORDER BY o.due, o.id LIMIT 6`);
    }
    if (has(me, 'crm')) ask.enquiries = d.q("SELECT status, count(*) n FROM enquiries WHERE status IN ('new','quoting','quoted') GROUP BY status");
    // 单价按分、数量按千分之一存。没填单价的行单独数出来，免得把合计当成全部
    if (has(me, 'money')) ask.money = d.q("SELECT count(l.id) n, COALESCE(sum(l.price IS NULL),0) blank, COALESCE(sum(l.price*l.qty),0)/1000 sum FROM order_lines l JOIN orders o ON o.id=l.ord WHERE o.status='open'");
    const keys = Object.keys(ask), res = await d.batch(Object.values(ask)), r = Object.fromEntries(keys.map((k, i) => [k, res[i].results]));
    const by = new Map(r.docs.map(x => [x.date, x])), out = { today: t, days: Array.from({ length: DAYS }, (_, i) => { const date = today(now - (DAYS - 1 - i) * DAY), x = by.get(date); return { date, in: x?.i || 0, out: x?.o || 0 }; }) };
    if (r.orders) out.orders = { ...r.orders[0], next: r.next };
    if (r.enquiries) out.enquiries = { new: 0, quoting: 0, quoted: 0, ...Object.fromEntries(r.enquiries.map(x => [x.status, x.n])) };
    if (r.money) out.money = r.money[0].n ? { sum: Math.round(r.money[0].sum) / 100, blank: r.money[0].blank, lines: r.money[0].n } : null;
    return out;
  }],
};
