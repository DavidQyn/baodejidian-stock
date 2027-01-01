// SPDX-License-Identifier: AGPL-3.0-only
// 内部报价、单价、订单预留的材料。报价里有成本和利润，整份加密存，只给能看价格的人
import '../public/quote-calc.js';
import { Bad, HELD, NO, audit, cents, day, has, intId, isErr, keyOf, list, milli, noPrefix, text, today } from './lib.js';
import { open, seal } from './vault.js';
import { createStmts, made, readOrder, why } from './orders.js';
import { explain, postStmts } from './stock.js';
import { settings } from './papers.js';
import { handle, logIn } from './crm.js';

const Q = globalThis.quoteMath, J = JSON.stringify;
export const schema = [['quotes-1', [
  // 物料单价，按分存。不放进 items，因为能看库存的人不一定能看价格。id 就是物料的编号
  `CREATE TABLE item_prices(id INTEGER PRIMARY KEY REFERENCES items(id), price INTEGER NOT NULL, scrap INTEGER NOT NULL DEFAULT 0, user TEXT NOT NULL, ts INTEGER NOT NULL)`,
  // 常用工序的单价、管理费、利润、税率，只有一行
  `CREATE TABLE quote_set(id INTEGER PRIMARY KEY CHECK(id=1), body_x TEXT NOT NULL, key TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 0, user TEXT NOT NULL, ts INTEGER NOT NULL)`,
  // body_x 是加密的算价内容（JSON）；total 含税合计，按分存；ord 是转成的订单
  `CREATE TABLE quotes(id INTEGER PRIMARY KEY, no TEXT UNIQUE NOT NULL, customer INTEGER NOT NULL REFERENCES customers(id), enquiry INTEGER REFERENCES enquiries(id), title TEXT NOT NULL, qty INTEGER NOT NULL CHECK(qty>0), unit TEXT NOT NULL, valid TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', total INTEGER NOT NULL, body_x TEXT NOT NULL,
    ord INTEGER REFERENCES orders(id), demo INTEGER NOT NULL DEFAULT 0, user TEXT NOT NULL, ts INTEGER NOT NULL, key TEXT UNIQUE NOT NULL, rev INTEGER NOT NULL DEFAULT 0, edit_key TEXT NOT NULL DEFAULT '')`,
  `CREATE INDEX quotes_customer ON quotes(customer)`, `CREATE INDEX quotes_enquiry ON quotes(enquiry)`, `CREATE INDEX quotes_ord ON quotes(ord)`, `CREATE INDEX quotes_sent ON quotes(valid) WHERE status='sent'`,
  // 订单预留的材料。qty 要多少，used 已经领了多少（千分之一）。订单结束后自动不算
  `CREATE TABLE holds(id INTEGER PRIMARY KEY, ord INTEGER NOT NULL REFERENCES orders(id), item INTEGER NOT NULL REFERENCES items(id), qty INTEGER NOT NULL CHECK(qty>0), used INTEGER NOT NULL DEFAULT 0 CHECK(used>=0), user TEXT NOT NULL, ts INTEGER NOT NULL, UNIQUE(ord, item))`,
  `CREATE INDEX holds_item ON holds(item)`,
  // 哪张出库单领了哪一条预留
  `CREATE TABLE hold_uses(id INTEGER PRIMARY KEY, doc INTEGER NOT NULL REFERENCES docs(id), hold INTEGER NOT NULL REFERENCES holds(id), qty INTEGER NOT NULL CHECK(qty>0))`,
  `CREATE INDEX hold_uses_doc ON hold_uses(doc)`, `CREATE INDEX hold_uses_hold ON hold_uses(hold)`,
  // 领料单冲销了，预留退回来
  `CREATE TRIGGER holds_void AFTER INSERT ON docs WHEN NEW.void_of IS NOT NULL BEGIN
    UPDATE holds SET used=used-(SELECT SUM(u.qty) FROM hold_uses u WHERE u.doc=NEW.void_of AND u.hold=holds.id) WHERE id IN(SELECT hold FROM hold_uses WHERE doc=NEW.void_of); END`,
  // 删物料、清示例时，这边跟着清
  `CREATE TRIGGER quotes_item BEFORE DELETE ON items BEGIN DELETE FROM item_prices WHERE id=OLD.id; END`,
  `CREATE TRIGGER quotes_item_demo BEFORE DELETE ON items WHEN OLD.demo=1 BEGIN DELETE FROM hold_uses WHERE hold IN(SELECT id FROM holds WHERE item=OLD.id); DELETE FROM holds WHERE item=OLD.id; END`,
  `CREATE TRIGGER quotes_doc BEFORE DELETE ON docs BEGIN DELETE FROM hold_uses WHERE doc=OLD.id; END`,
  `CREATE TRIGGER quotes_order_demo BEFORE DELETE ON orders WHEN OLD.demo=1 BEGIN DELETE FROM hold_uses WHERE hold IN(SELECT id FROM holds WHERE ord=OLD.id); DELETE FROM holds WHERE ord=OLD.id; UPDATE quotes SET ord=NULL, status='sent', rev=rev+1 WHERE ord=OLD.id; END`,
  `CREATE TRIGGER quotes_enquiry_demo BEFORE DELETE ON enquiries WHEN OLD.demo=1 BEGIN UPDATE quotes SET enquiry=NULL WHERE enquiry=OLD.id; END`,
  `CREATE TRIGGER quotes_customer_demo BEFORE DELETE ON customers WHEN OLD.demo=1 BEGIN DELETE FROM quotes WHERE customer=OLD.id; END`,
]]];
export const tables = ['item_prices', 'quote_set', 'quotes', 'holds', 'hold_uses'];

const STATUS = { draft: '草稿', sent: '已发给客户', won: '已转订单', lost: '没谈成' };
const TURN = { 'draft>sent': 1, 'sent>lost': 1, 'draft>lost': 1, 'lost>draft': 1, 'sent>draft': 1 };
// 只是例子，单价都空着。真实的由用户在页面上填，不写在代码里
const SAMPLE = { processes: ['下料', '折弯', '焊接', '表面处理', '装配', '检验'].map(name => ({ name, unit: '件', price: '', setup: 0 })), overhead: 10, profitMode: 'cost', profit: 10, tax: 13 };

/* ---------- 检查填的内容 ---------- */
const at = (what, field, fn) => { try { return fn(); } catch (e) { throw e instanceof Bad ? new Bad(`${what}：${e.message}`, e.code, { field }) : e; } };
const dec = (v, label, { max = 1e9, pos = false, field } = {}) => {
  const s = String(v ?? '').normalize('NFKC').replace(/[,\s]/g, '') || '0';
  if (!/^\d{1,9}(\.\d{1,4})?$/.test(s) || Number(s) > max || (pos && !Number(s))) throw new Bad(`${label}要填${pos ? '大于 0' : ' 0 或以上'}的数字${max < 1e9 ? `，最大 ${max}` : ''}，最多四位小数`, 400, { field });
  return Number(s);
};
const some = (v, max, label) => (Array.isArray(v) && !v.length ? [] : list(v, max, label));
const rates = b => {
  const profitMode = b.profitMode === 'price' ? 'price' : 'cost';
  return { overhead: dec(b.overhead, '管理费', { max: 1000, field: 'overhead' }), profitMode, profit: dec(b.profit, '利润', { max: profitMode === 'price' ? 99 : 1000, field: 'profit' }), tax: dec(b.tax, '税率', { max: 100, field: 'tax' }) };
};
function readBody(b) {
  const x = {
    drawing: text(b.drawing, '图号', 60, false, 'drawing'), note: text(b.note, '备注', 500, false, 'note'),
    materials: some(b.materials, 30, '材料').map((m, i) => at(`第 ${i + 1} 种材料`, 'materials', () => ({ item: m?.item ? intId(m.item, '物料') : null, name: text(m?.name, '名称', 80, true), unit: text(m?.unit, '单位', 10, true), net: dec(m.net, '每件净用量', { pos: true }), util: dec(m.util, '利用率', { pos: true, max: 100 }), supplied: !!m.supplied, price: m.supplied ? 0 : dec(m.price, '单价'), scrap: m.supplied ? 0 : dec(m.scrap, '废料单价') }))),
    processes: some(b.processes, 30, '工序').map((p, i) => at(`第 ${i + 1} 道工序`, 'processes', () => ({ name: text(p?.name, '名称', 20, true), unit: text(p?.unit, '单位', 10), amount: dec(p.amount, '每件用量'), price: dec(p.price, '单价'), setup: dec(p.setup, '准备费') }))),
    packing: dec(b.packing, '包装费', { field: 'packing' }), freight: dec(b.freight, '运费', { field: 'freight' }), tooling: dec(b.tooling, '工装模具费', { field: 'tooling' }), toolingMode: b.toolingMode === 'share' ? 'share' : 'separate', ...rates(b),
  };
  if (!x.materials.length && !x.processes.length) throw new Bad('材料和工序至少要有一项', 400, { field: 'processes' });
  const ids = x.materials.map(m => m.item).filter(Boolean); if (new Set(ids).size !== ids.length) throw new Bad('同一种物料选了两次，请合成一行', 400, { field: 'materials' });
  return x;
}
function readQuote(b) {
  const x = { title: text(b.title, '零件名称', 80, true, 'title'), qty: milli(b.qty, '数量', { field: 'qty' }), unit: text(b.unit, '单位', 10, true, 'unit'), valid: day(b.valid, '有效期', { future: true, field: 'valid' }), body: readBody(b) };
  const sum = Q.calc({ ...x.body, qty: x.qty / 1000 }); x.total = Math.round(sum.total * 100);
  if (!(sum.unit > 0)) throw new Bad('算出来的单价是 0，请检查材料和工序的单价', 400, { field: 'processes' });
  if (!(sum.total < 1e10)) throw new Bad('金额太大了，请检查有没有多写几个 0', 400, { field: 'processes' });
  return x;
}

/* ---------- 读 ---------- */
const readSet = async (d, env) => { const r = await d.one('SELECT * FROM quote_set WHERE id=1'); return r ? { ...JSON.parse(await open(env, 'quote_set.body', r.body_x, r.key)), rev: r.rev, sample: false } : { ...SAMPLE, rev: 0, sample: true }; };
const ROW = 'SELECT q.id, q.no, q.customer, c.name customer_name, q.enquiry, q.title, q.qty, q.unit, q.valid, q.status, q.total, q.ord, o.no order_no, q.demo, q.user, q.ts, q.rev FROM quotes q JOIN customers c ON c.id=q.customer LEFT JOIN orders o ON o.id=q.ord';
const rowOut = r => ({ ...r, qty: r.qty / 1000, total: r.total / 100, demo: !!r.demo });
// 改询价的状态，并在跟进里记一笔。只往前走，已经结束的不动
async function moveEnquiry(d, env, me, id, from, to, said, amount = null) {
  if (!id) return [];
  const key = crypto.randomUUID(), t = await seal(env, 'follows.text', said, key), F = `(${from.map(x => `'${x}'`)})`;
  return [d.q(`INSERT INTO follows(customer,enquiry,text_x,key,kind,user,ts) SELECT customer,id,?,?,'status',?,? FROM enquiries WHERE id=? AND status IN ${F}`, t, key, me.name, Date.now(), id),
    d.q(`UPDATE enquiries SET status=?, amount=COALESCE(?,amount), next=CASE WHEN ?='won' THEN '' ELSE next END, rev=rev+1 WHERE id=? AND status IN ${F}`, to, amount, to, id)];
}
const GONE = '这张报价刚被别人改过。请关掉重新打开，看过新内容再改。';
async function whyNot(d, id, rev) { const q = await d.one('SELECT status, rev FROM quotes WHERE id=?', id); return !q ? new Bad('找不到这张报价', 404) : q.status === 'won' ? new Bad('已经转成订单了，不能再改', 409) : q.rev !== rev ? new Bad(GONE, 409) : null; }
const revOf = v => { const n = Number(v); if (v == null || !Number.isSafeInteger(n)) throw new Bad('提交的内容不对，请刷新页面'); return n; };

async function save(d, env, b, me, by) {
  const key = keyOf(b.key);
  if (b.id == null) {
    const old = () => d.one('SELECT id, no FROM quotes WHERE key=?', key), was = await old(); if (was) return was;
    const customer = at('客户', 'customer', () => intId(b.customer)), enquiry = b.enquiry ? intId(b.enquiry, '询价') : null, x = readQuote(b), p = noPrefix('BJ', today());
    try {
      await d.batch([d.guard('EXISTS(SELECT 1 FROM customers WHERE id=? AND off=0)', customer), d.guard('? IS NULL OR EXISTS(SELECT 1 FROM enquiries WHERE id=? AND customer=?)', enquiry, enquiry, customer),
        d.q(`INSERT INTO quotes(no,customer,enquiry,title,qty,unit,valid,total,body_x,demo,user,ts,key) SELECT ${NO('quotes')},id,?,?,?,?,?,?,?,demo,?,?,? FROM customers WHERE id=?`, p, p, enquiry, x.title, x.qty, x.unit, x.valid, x.total, await seal(env, 'quotes.body', J(x.body), key), me.name, Date.now(), key, customer),
        ...await moveEnquiry(d, env, me, enquiry, ['new'], 'quoting', '开始报价'), ...(enquiry ? handle(d, by, enquiry) : []), logIn('quotes')(d, by, '新增报价', 'no', 'key=?7', key)]);
    } catch (e) {
      if (isErr(e, 'quotes.key')) return old(); if (!isErr(e, 'guard')) throw e;
      const c = await d.one('SELECT off FROM customers WHERE id=?', customer); throw new Bad(!c ? '请选择客户' : c.off ? '这个客户已停用，请先启用' : '这条询价不是这个客户的', 409, { field: 'customer' });
    }
    return old();
  }
  const id = intId(b.id), rev = revOf(b.rev), q = await d.one('SELECT no, key, edit_key FROM quotes WHERE id=?', id); if (!q) throw new Bad('找不到这张报价', 404);
  if (q.edit_key === key) return { id, no: q.no };
  const x = readQuote(b), r = await d.run(`UPDATE quotes SET title=?, qty=?, unit=?, valid=?, total=?, body_x=?, status='draft', rev=rev+1, edit_key=? WHERE id=? AND rev=? AND status<>'won'`, x.title, x.qty, x.unit, x.valid, x.total, await seal(env, 'quotes.body', J(x.body), q.key), key, id, rev);
  if (!r.meta.changes && (await d.one('SELECT edit_key k FROM quotes WHERE id=?', id))?.k !== key) throw await whyNot(d, id, rev) || new Bad(GONE, 409);
  return { id, no: q.no };
}

/* ---------- 转成订单：建订单、预留材料、改报价和询价，一起成功或者一起撤销 ---------- */
async function toOrder(d, env, b, me, by) {
  const key = keyOf(b.key), old = await made(d, key); if (old) return old;
  const id = intId(b.id), rev = revOf(b.rev), q = await d.one('SELECT * FROM quotes WHERE id=?', id); if (!q) throw new Bad('找不到这张报价', 404);
  const stop = await whyNot(d, id, rev); if (stop) throw stop; if (q.status === 'lost') throw new Bad('这张报价标成了“没谈成”，请先重新打开', 409);
  const body = JSON.parse(await open(env, 'quotes.body', q.body_x, q.key)), sum = Q.calc({ ...body, qty: q.qty / 1000 });
  const lines = [{ name: q.title, drawing: body.drawing, item: b.item || null, qty: q.qty / 1000, unit: q.unit, price: sum.unit.toFixed(2) }]; if (sum.tooling) lines.push({ name: '工装模具费', qty: 1, unit: '项', price: sum.tooling.toFixed(2) });
  const x = readOrder({ customer: q.customer, enquiry: q.enquiry, title: q.title, ref: b.ref, date: b.date, due: b.due, note: b.note, lines, steps: b.steps }, me), rows = readHolds(b.holds);
  try {
    await d.batch([d.guard("EXISTS(SELECT 1 FROM quotes WHERE id=? AND rev=? AND status IN('draft','sent'))", id, rev), ...createStmts(d, x, key, me),
      ...(rows.length ? [d.q('INSERT INTO holds(ord,item,qty,user,ts) SELECT (SELECT id FROM orders WHERE key=?), value->>0, value->>1, ?, ? FROM json_each(?)', key, me.name, Date.now(), J(rows))] : []),
      d.q("UPDATE quotes SET status='won', ord=(SELECT id FROM orders WHERE key=?), rev=rev+1 WHERE id=?", key, id),
      ...await moveEnquiry(d, env, me, q.enquiry, ['new', 'quoting', 'quoted'], 'won', `报价 ${q.no} 转成订单`, q.total), audit(d, by, '报价转成订单', q.no)]);
  } catch (e) { if (isErr(e, 'orders.key')) return made(d, key); throw (isErr(e, 'guard') && await whyNot(d, id, rev)) || await why(d, e, x); }
  return made(d, key);
}

/* ---------- 预留和领料 ---------- */
function readHolds(v) {
  const rows = some(v ?? [], 30, '预留的材料').map((h, i) => at(`第 ${i + 1} 种材料`, 'holds', () => [intId(h?.item, '物料'), milli(h?.qty, '预留数量')]));
  if (new Set(rows.map(r => r[0])).size !== rows.length) throw new Bad('同一种物料写了两次，请合成一行', 400, { field: 'holds' }); return rows;
}
const holdRows = (d, ord) => d.all(`SELECT r.item, i.code, i.name, i.spec, i.unit, i.off, r.qty, r.used, i.qty have, ${HELD('i.id')} held FROM holds r JOIN items i ON i.id=r.item WHERE r.ord=? ORDER BY r.id`, ord);
const OPEN = "EXISTS(SELECT 1 FROM orders WHERE id=? AND status='open')";
async function shut(d, ord) { const o = await d.one('SELECT status FROM orders WHERE id=?', ord); return !o ? new Bad('找不到这张订单', 404) : o.status !== 'open' ? new Bad('订单已经结束了，要改请先重新打开', 409) : null; }

export const routes = {
  'GET /api/quotes': ['money', async ({ d, url }) => {
    const p = url.searchParams, before = Number(p.get('before')) || 0, e = Number(p.get('enquiry')) || 0, rows = await d.all(`${ROW} WHERE 1 ${before ? 'AND q.id<?' : ''} ${e ? 'AND q.enquiry=?' : ''} ORDER BY q.id DESC LIMIT 501`, ...[before, e].filter(Boolean));
    return { rows: rows.slice(0, 500).map(rowOut), more: rows.length > 500 };
  }],
  'GET /api/quote': ['money', async ({ d, env, url }) => {
    const id = intId(url.searchParams.get('id')), r = await d.one(`${ROW} WHERE q.id=?`, id); if (!r) throw new Bad('找不到这张报价', 404);
    const [raw, set] = await Promise.all([d.one('SELECT body_x, key FROM quotes WHERE id=?', id), settings(d, env)]), { name, address, phone } = set.company; return { ...rowOut(r), company: { name, address, phone }, body: JSON.parse(await open(env, 'quotes.body', raw.body_x, raw.key)) };
  }],
  'POST /api/quote': ['money', ({ d, env, b, me, by }) => save(d, env, b, me, by)],
  'POST /api/quote/status': ['money', async ({ d, env, b, me, by }) => {
    const id = intId(b.id), { from, to } = b; if (typeof from !== 'string' || typeof to !== 'string' || !TURN[`${from}>${to}`]) throw new Bad('状态不对，请刷新页面');
    const q = await d.one('SELECT no, enquiry, total FROM quotes WHERE id=?', id); if (!q) throw new Bad('找不到这张报价', 404);
    try { await d.batch([d.guard('(SELECT status FROM quotes WHERE id=?)=?', id, from), d.q('UPDATE quotes SET status=?, rev=rev+1 WHERE id=?', to, id), ...(to === 'sent' ? await moveEnquiry(d, env, me, q.enquiry, ['new', 'quoting'], 'quoted', `报价 ${q.no} 已发给客户`, q.total) : []), ...(to === 'sent' && q.enquiry ? handle(d, by, q.enquiry, true) : []), audit(d, by, to === 'sent' ? '报价发给客户' : '改报价状态', `${q.no}，从“${STATUS[from]}”改成“${STATUS[to]}”`)]); }
    catch (e) { if (!isErr(e, 'guard')) throw e; const now = await d.one('SELECT status FROM quotes WHERE id=?', id); if (now?.status !== to) throw new Bad(now ? `这张报价刚变成“${STATUS[now.status]}”，请看过再改` : '找不到这张报价', 409); }
    return {};
  }],
  'POST /api/quote/delete': ['money', async ({ d, b, by }) => {
    const id = intId(b.id), q = await d.one('SELECT no, status FROM quotes WHERE id=?', id); if (!q) return {}; const no = new Bad('只有草稿能删。发过的可以标成“没谈成”。', 409); if (q.status !== 'draft') throw no;
    try { await d.batch([d.guard("EXISTS(SELECT 1 FROM quotes WHERE id=? AND status='draft')", id), d.q('DELETE FROM quotes WHERE id=?', id), audit(d, by, '删除报价', q.no)]); } catch (e) { if (isErr(e, 'guard')) throw no; throw e; } return {};
  }],
  'POST /api/quote/order': ['money', ({ d, env, b, me, by }) => toOrder(d, env, b, me, by)],
  'GET /api/quote/set': ['money', async ({ d, env }) => {
    const [set, prices] = await Promise.all([readSet(d, env), d.all('SELECT id, price, scrap, user, ts FROM item_prices')]); return { set, prices: prices.map(p => ({ ...p, price: p.price / 100, scrap: p.scrap / 100 })) };
  }],
  'POST /api/quote/set': ['money', async ({ d, env, b, me, by }) => {
    const rev = revOf(b.rev), x = { processes: list(b.processes, 50, '工序').map((p, i) => at(`第 ${i + 1} 道工序`, 'processes', () => ({ name: text(p?.name, '名称', 20, true), unit: text(p?.unit, '单位', 10), price: String(p?.price ?? '').trim() === '' ? '' : dec(p.price, '单价'), setup: dec(p?.setup, '准备费') }))), ...rates(b) };
    if (new Set(x.processes.map(p => p.name)).size !== x.processes.length) throw new Bad('有两道工序名称一样', 400, { field: 'processes' });
    const key = crypto.randomUUID(), body = await seal(env, 'quote_set.body', J(x), key);
    try {
      await d.batch([d.guard('COALESCE((SELECT rev FROM quote_set WHERE id=1),0)=?', rev), d.q('INSERT INTO quote_set(id,body_x,key,rev,user,ts) VALUES(1,?,?,1,?,?) ON CONFLICT(id) DO UPDATE SET body_x=excluded.body_x, key=excluded.key, rev=rev+1, user=excluded.user, ts=excluded.ts', body, key, me.name, Date.now()), audit(d, by, '修改工序单价和利润')]);
    } catch (e) { if (isErr(e, 'guard')) throw new Bad('单价刚被别人改过。请关掉重新打开，看过新内容再改。', 409); throw e; } return {};
  }],
  'POST /api/quote/price': ['money', async ({ d, b, me, by }) => {
    const id = intId(b.id, '物料'), i = await d.one('SELECT code, name FROM items WHERE id=?', id); if (!i) throw new Bad('找不到这个物料，请刷新页面', 404);
    if (String(b.price ?? '').trim() === '') { await d.batch([d.q('DELETE FROM item_prices WHERE id=?', id), audit(d, by, '清掉物料单价', `${i.code} ${i.name}`)]); return {}; }
    await d.batch([d.q('INSERT INTO item_prices(id,price,scrap,user,ts) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET price=excluded.price, scrap=excluded.scrap, user=excluded.user, ts=excluded.ts', id, cents(b.price, '单价', 'price'), cents(b.scrap || 0, '废料单价', 'scrap'), me.name, Date.now()), audit(d, by, '修改物料单价', `${i.code} ${i.name}`)]); return {};
  }],
  'GET /api/holds': ['order', async ({ d, url }) => ({ rows: (await holdRows(d, intId(url.searchParams.get('order')))).map(r => ({ ...r, off: !!r.off, qty: r.qty / 1000, used: r.used / 1000, have: r.have / 1000, others: (r.held - Math.max(r.qty - r.used, 0)) / 1000 })) })],
  // was：页面上看到的 [[物料, 预留数]]，中间被别人改过就不存
  'POST /api/holds': ['order.w', async ({ d, b, me }) => {
    const ord = intId(b.order), rows = readHolds(b.rows), was = readHolds(b.was), ids = J(rows.map(r => r[0]));
    const stop = await shut(d, ord); if (stop) throw stop; const now = await holdRows(d, ord), same = a => J(a.map(r => [...r]).sort((x, y) => x[0] - y[0]));
    if (same(now.map(r => [r.item, r.qty])) === same(rows)) return {}; if (same(now.map(r => [r.item, r.qty])) !== same(was)) throw new Bad('预留刚被别人改过。请关掉重新打开，看过新内容再改。', 409);
    const gone = now.find(r => r.used && !rows.some(x => x[0] === r.item)); if (gone) throw new Bad(`${gone.name} 已经领过料，不能去掉，可以把数量改小`, 409, { field: 'holds' });
    const what = [...rows.filter(r => now.find(n => n.item === r[0])?.qty !== r[1]), ...now.filter(n => !rows.some(r => r[0] === n.item)).map(n => [n.item, 0])];
    try {
      await d.batch([d.guard(OPEN, ord), d.guard('(SELECT COUNT(*) FROM holds WHERE ord=?)=? AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM holds h WHERE h.ord=? AND h.item=j.value->>0 AND h.qty=j.value->>1))', ord, was.length, J(was), ord),
        d.guard('NOT EXISTS(SELECT 1 FROM holds WHERE ord=? AND used>0 AND item NOT IN(SELECT value FROM json_each(?)))', ord, ids), d.q('DELETE FROM hold_uses WHERE hold IN(SELECT id FROM holds WHERE ord=? AND item NOT IN(SELECT value FROM json_each(?)))', ord, ids), d.q('DELETE FROM holds WHERE ord=? AND item NOT IN(SELECT value FROM json_each(?))', ord, ids),
        ...(rows.length ? [d.q('INSERT INTO holds(ord,item,qty,user,ts) SELECT ?1, value->>0, value->>1, ?2, ?3 FROM json_each(?4) WHERE 1 ON CONFLICT(ord,item) DO UPDATE SET qty=excluded.qty, user=excluded.user, ts=excluded.ts WHERE qty<>excluded.qty', ord, me.name, Date.now(), J(rows))] : []),
        d.q(`INSERT INTO order_logs(ord,act,note,user,ts) SELECT ?, '改预留', substr(group_concat(i.name || CASE WHEN j.value->>1=0 THEN ' 不再预留' ELSE ' 预留 ' || printf('%.15g', (j.value->>1)/1000.0) || ' ' || i.unit END, '，'),1,300), ?, ? FROM json_each(?) j JOIN items i ON i.id=j.value->>0`, ord, me.name, Date.now(), J(what))]);
    } catch (e) { if (isErr(e, 'FOREIGN KEY') || isErr(e, 'order_logs.note')) throw new Bad('有物料找不到了，请刷新页面', 409); if (isErr(e, 'guard')) throw await shut(d, ord) || new Bad('预留刚被别人改过。请关掉重新打开，看过新内容再改。', 409); throw e; }
    return {};
  }],
  // 按预留领料：开一张“生产领料”出库单，同时记到预留上
  'POST /api/hold/take': ['stock.w', async ({ d, b, me }) => {
    const key = keyOf(b.key), done = () => d.one('SELECT no FROM docs WHERE key=?', key), old = await done(); if (old) return old;
    const ord = intId(b.order), lines = list(b.lines, 30, '领的料').map(l => ({ item: intId(l?.item, '物料'), qty: -milli(l.qty, '数量'), batch: text(l.batch, '批次', 60) })), stop = await shut(d, ord); if (stop) throw stop;
    if (new Set(lines.map(l => l.item)).size !== lines.length) throw new Bad('同一种物料写了两次，请合成一行');
    const o = await d.one('SELECT no FROM orders WHERE id=?', ord), x = { type: 'out', kind: '生产领料', date: today(), ref: o.no, person: text(b.person, '领料人', 30, false, 'person'), note: text(b.note, '备注', 300, false, 'note'), key }, take = J(lines.map(l => [l.item, -l.qty])), DOC = '(SELECT id FROM docs WHERE key=?)';
    try {
      await d.batch([d.guard(OPEN, ord), d.guard('NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM holds WHERE ord=? AND item=j.value->>0))', take, ord), ...postStmts(d, x, lines, me),
        d.q(`INSERT INTO hold_uses(doc,hold,qty) SELECT ${DOC}, h.id, j.value->>1 FROM json_each(?) j JOIN holds h ON h.ord=? AND h.item=j.value->>0`, key, take, ord), d.q(`UPDATE holds SET used=used+(SELECT u.qty FROM hold_uses u WHERE u.hold=holds.id AND u.doc=${DOC}) WHERE id IN(SELECT hold FROM hold_uses WHERE doc=${DOC})`, key, key),
        d.q('INSERT INTO order_logs(ord,act,note,user,ts) SELECT ?, \'领料\', no, ?, ? FROM docs WHERE key=?', ord, me.name, Date.now(), key)]);
    } catch (e) { if (isErr(e, 'guard')) throw await shut(d, ord) || new Bad('预留刚被别人改过，请关掉重新打开', 409); const r = await explain(d, e, key, lines); if (r?.no) return r; throw r; }
    return done();
  }],
};

// 预留比库存多，说明要补料；报价快过期了，提醒跟进
export async function notices(d, me) {
  const [short, due] = await d.batch([
    d.q(`SELECT i.id, i.name, i.unit, i.qty, h.held FROM (SELECT h.item, SUM(MAX(h.qty-h.used,0)) held FROM holds h JOIN orders o ON o.id=h.ord WHERE o.status='open' GROUP BY h.item) h JOIN items i ON i.id=h.item WHERE h.held>i.qty ORDER BY i.id LIMIT 50`),
    d.q("SELECT q.id, q.no, q.title, q.valid, c.name FROM quotes q JOIN customers c ON c.id=q.customer WHERE q.status='sent' AND q.valid<=? AND ? ORDER BY q.valid, q.id LIMIT 50", today(Date.now() + 3 * 864e5), has(me, 'money') ? 1 : 0),
  ]);
  return [...short.results.map(i => ({ id: `short:${i.id}:${i.held}`, level: 'warning', title: `${i.name} 不够订单用`, text: `订单预留了 ${i.held / 1000} ${i.unit}，库存只有 ${i.qty / 1000} ${i.unit}，还差 ${(i.held - i.qty) / 1000} ${i.unit}。`, hash: `#items/${i.id}` })),
    ...due.results.map(q => ({ id: `quote:${q.id}:${q.valid}:${q.valid < today() ? 'over' : 'soon'}`, level: 'warning', title: q.valid < today() ? '报价过期了' : '报价快过期了', text: `${q.title}，${q.name}，${q.no}，有效期到 ${q.valid}`, hash: `#quotes/${q.id}` }))];
}
