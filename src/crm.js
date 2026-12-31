// SPDX-License-Identifier: GPL-2.0-only
// 客户、询价、图纸。联系方式、询价内容、跟进记录和图纸文件都加密后再存
import { Bad, intId, isErr, keyOf, like, text } from './lib.js';
import { open, seal } from './vault.js';

export const schema = [['crm-1', [
  // *_x 列是加密过的，见 vault.js
  `CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE NOT NULL, contact_x TEXT NOT NULL DEFAULT '', phone_x TEXT NOT NULL DEFAULT '', email_x TEXT NOT NULL DEFAULT '', address_x TEXT NOT NULL DEFAULT '', note_x TEXT NOT NULL DEFAULT '', off INTEGER NOT NULL DEFAULT 0, demo INTEGER NOT NULL DEFAULT 0, user TEXT NOT NULL, ts INTEGER NOT NULL)`,
  `CREATE TABLE enquiries(id INTEGER PRIMARY KEY, no TEXT UNIQUE NOT NULL, customer INTEGER NOT NULL REFERENCES customers(id), title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', due TEXT NOT NULL DEFAULT '', next TEXT NOT NULL DEFAULT '', detail_x TEXT NOT NULL DEFAULT '', amount INTEGER, demo INTEGER NOT NULL DEFAULT 0, user TEXT NOT NULL, ts INTEGER NOT NULL, key TEXT UNIQUE NOT NULL)`,
  `CREATE INDEX enquiries_customer ON enquiries(customer)`,
  // 跟进记录：customer 必有，enquiry 可以没有
  `CREATE TABLE follows(id INTEGER PRIMARY KEY, customer INTEGER NOT NULL REFERENCES customers(id), enquiry INTEGER REFERENCES enquiries(id), text_x TEXT NOT NULL, user TEXT NOT NULL, ts INTEGER NOT NULL)`,
  `CREATE INDEX follows_customer ON follows(customer)`,
]], ['crm-2', [
  // key 防重复提交；rev 每改一次加 1，两个人同时改时后保存的会被拦下
  `ALTER TABLE customers ADD COLUMN key TEXT`, `CREATE UNIQUE INDEX customers_key ON customers(key)`, `ALTER TABLE customers ADD COLUMN rev INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE enquiries ADD COLUMN rev INTEGER NOT NULL DEFAULT 0`,
  // kind：空是人写的跟进，status 是系统记的状态变动
  `ALTER TABLE follows ADD COLUMN kind TEXT NOT NULL DEFAULT ''`, `ALTER TABLE follows ADD COLUMN key TEXT`, `CREATE UNIQUE INDEX follows_key ON follows(key)`,
  `CREATE INDEX follows_enquiry ON follows(enquiry)`,
]]];
export const tables = ['customers', 'enquiries', 'follows'];

const SECRET = { contact: ['联系人', 40], phone: ['电话', 60], email: ['邮箱', 100], address: ['地址', 200], note: ['备注', 1000] };
const FIELDS = Object.keys(SECRET);
// 别的模块要用客户的联系方式（比如送货单上的地址），从这里读，调用前自己先查权限
export async function readCustomer(d, env, id) {
  const c = await d.one('SELECT * FROM customers WHERE id=?', id); if (!c) return null;
  const v = await Promise.all(FIELDS.map(k => open(env, 'customers.' + k, c[k + '_x'])));
  return { id: c.id, name: c.name, off: !!c.off, demo: !!c.demo, rev: c.rev, user: c.user, ts: c.ts, ...Object.fromEntries(FIELDS.map((k, i) => [k, v[i]])) };
}

export const routes = {
  // 名称谁都能看（选客户要用）；联系方式不在这里，另外一页一页读，见 docs/crm.md
  'GET /api/customers': ['order', async ({ d, url, me }) => {
    const q = (url.searchParams.get('q') || '').trim(), w = q ? "WHERE name LIKE ? ESCAPE '\\'" : '', a = q ? [like(q)] : [], crm = me.caps.includes('crm');
    const rows = await d.all(`SELECT id, name, off${crm ? `, demo, (SELECT count(*) FROM enquiries e WHERE e.customer=c.id AND e.status IN ('new','quoting','quoted')) open, (SELECT min(next) FROM enquiries e WHERE e.customer=c.id AND e.next<>'' AND e.status IN ('new','quoting','quoted')) next` : ''} FROM customers c ${w} ORDER BY name LIMIT 5000`, ...a);
    return { rows: rows.map(r => (crm ? { ...r, off: !!r.off, demo: !!r.demo, next: r.next || '' } : { ...r, off: !!r.off })) };
  }],
  'POST /api/customer': ['crm', async ({ d, env, b, me }) => {
    const name = text(b.name, '客户名称', 60, true, 'name'), v = await Promise.all(FIELDS.map(k => seal(env, 'customers.' + k, text(b[k], SECRET[k][0], SECRET[k][1], false, k)))), x = FIELDS.map(k => k + '_x');
    const key = b.id == null && b.key != null ? keyOf(b.key) : null, old = key && await d.one('SELECT id FROM customers WHERE key=?', key); if (old) return old;
    try {
      if (b.id == null) return { id: (await d.run(`INSERT INTO customers(name,${x},key,user,ts) VALUES(?,?,?,?,?,?,?,?,?)`, name, ...v, key, me.name, Date.now())).meta.last_row_id };
      const id = intId(b.id), rev = b.rev == null ? null : Number(b.rev), r = await d.run(`UPDATE customers SET name=?, ${x.map(k => k + '=?')}, rev=rev+1 WHERE id=? AND (? IS NULL OR rev=?)`, name, ...v, id, rev, rev);
      if (!r.meta.changes) throw await d.one('SELECT 1 x FROM customers WHERE id=?', id) ? new Bad('这个客户刚被别人改过，请关掉后重新打开再改', 409) : new Bad('这个客户已经被删了', 404);
      return { id };
    } catch (e) {
      if (isErr(e, 'customers.key')) return d.one('SELECT id FROM customers WHERE key=?', key);
      if (isErr(e, 'customers.name')) throw new Bad('已经有这个客户了', 409, { field: 'name' }); throw e;
    }
  }],
};
