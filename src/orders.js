// SPDX-License-Identifier: AGPL-3.0-only
// 订单和生产进度
import { Bad, NO, audit, cents, day, has, intId, isErr, keyOf, list, milli, noPrefix, text, today } from './lib.js';

export const schema = [['orders-1', [
  `CREATE TABLE orders(id INTEGER PRIMARY KEY, no TEXT UNIQUE NOT NULL, customer INTEGER NOT NULL REFERENCES customers(id), enquiry INTEGER REFERENCES enquiries(id), title TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', date TEXT NOT NULL, due TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', note TEXT NOT NULL DEFAULT '', demo INTEGER NOT NULL DEFAULT 0, user TEXT NOT NULL, ts INTEGER NOT NULL, key TEXT UNIQUE NOT NULL)`,
  `CREATE INDEX orders_status ON orders(status, due)`, `CREATE INDEX orders_customer ON orders(customer)`,
  // qty、sent 是千分之一；price 是单价，按分存，只有 money 权限能看；item 可以对应到库存里的物料
  `CREATE TABLE order_lines(id INTEGER PRIMARY KEY, ord INTEGER NOT NULL REFERENCES orders(id), seq INTEGER NOT NULL, name TEXT NOT NULL, drawing TEXT NOT NULL DEFAULT '', item INTEGER REFERENCES items(id), qty INTEGER NOT NULL CHECK(qty>0), unit TEXT NOT NULL, price INTEGER, sent INTEGER NOT NULL DEFAULT 0 CHECK(sent>=0))`,
  `CREATE INDEX order_lines_ord ON order_lines(ord)`,
  `CREATE TABLE order_steps(id INTEGER PRIMARY KEY, ord INTEGER NOT NULL REFERENCES orders(id), seq INTEGER NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'todo', ts INTEGER)`,
  `CREATE INDEX order_steps_ord ON order_steps(ord)`,
  // 进度变动记录，只加不改
  `CREATE TABLE order_logs(id INTEGER PRIMARY KEY, ord INTEGER NOT NULL REFERENCES orders(id), act TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', user TEXT NOT NULL, ts INTEGER NOT NULL)`,
  `CREATE INDEX order_logs_ord ON order_logs(ord)`,
]], ['orders-2', [
  // rev：每改一次加 1，两个人同时改同一张时，后存的会被拦下；edit_key：最近一次修改的提交编号，重复提交不算冲突
  `ALTER TABLE orders ADD COLUMN rev INTEGER NOT NULL DEFAULT 0`, `ALTER TABLE orders ADD COLUMN edit_key TEXT NOT NULL DEFAULT ''`,
  // 清掉示例物料时，订单里对应的物料一起解开，不然删不掉
  `CREATE TRIGGER orders_item_demo BEFORE DELETE ON items WHEN OLD.demo=1 BEGIN UPDATE order_lines SET item=NULL WHERE item=OLD.id; END`,
]], ['orders-3', [
  // 手工补记的大步骤，盖过自动算的。who 是经手人，day 是哪天做完的
  `CREATE TABLE order_stages(id INTEGER PRIMARY KEY, ord INTEGER NOT NULL REFERENCES orders(id), stage TEXT NOT NULL, day TEXT NOT NULL, who TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', user TEXT NOT NULL, ts INTEGER NOT NULL, UNIQUE(ord, stage))`,
]]];
export const tables = ['orders', 'order_lines', 'order_steps', 'order_logs', 'order_stages'];

const STATUS = { open: '进行中', done: '已完成', cancel: '已取消' }, STEP = { todo: '未开始', doing: '进行中', done: '已做完' };
// 一张订单从头到尾的六大步。能从系统里看出来的自动算，看不出来的可以手工补记
const STAGES = { ask: '询价', quote: '报价', sure: '确认', stuff: '备料', make: '生产', ship: '发货' };
async function stagesOf(d, o, lines, steps) {
  const id = o.id, [enq, quote, hold, take, logs, hand] = (await d.batch([
    d.q('SELECT COALESCE(got,ts) ts, user, owner, replied, replier FROM enquiries WHERE id=?', o.enquiry),
    d.q("SELECT user, ts FROM quotes WHERE ord=? ORDER BY id DESC LIMIT 1", id),
    d.q('SELECT COUNT(*) n, COALESCE(SUM(used>=qty),0) ok, COALESCE(SUM(used>0),0) some FROM holds WHERE ord=?', id),
    d.q('SELECT k.user, k.ts FROM hold_uses u JOIN holds h ON h.id=u.hold JOIN docs k ON k.id=u.doc WHERE h.ord=? AND NOT EXISTS(SELECT 1 FROM docs v WHERE v.void_of=k.id) ORDER BY k.id DESC LIMIT 1', id),
    d.q("SELECT act, user, max(ts) ts FROM order_logs WHERE ord=? AND act IN (SELECT value FROM json_each(?)) GROUP BY act='送货'", id, J(['送货', ...new Set(Object.values(MOVE))])),
    d.q('SELECT stage, day, who, note FROM order_stages WHERE ord=?', id),
  ])).map(r => r.results);
  const e = enq[0], q = quote[0], h = hold[0], did = steps.filter(s => s.status === 'done').length, begun = did || steps.some(s => s.status === 'doing'), sent = lines.filter(l => l.sent >= l.qty).length, part = lines.some(l => l.sent > 0);
  const way = (all, some) => (all ? 'done' : some ? 'doing' : 'todo'), last = (x, on) => (on && x ? { who: x.user, ts: x.ts } : {}), shipped = lines.length > 0 && sent === lines.length;
  // none：系统里没有记，但后面的步骤已经走过去了
  const auto = {
    ask: e ? { st: 'done', who: e.owner || e.user, ts: e.ts } : { st: 'none', say: '没有记询价' },
    quote: q ? { st: 'done', who: q.user, ts: q.ts } : e?.replied ? { st: 'done', who: e.replier, ts: e.replied } : { st: 'none', say: '没有记报价' },
    sure: { st: 'done', who: o.user, ts: o.ts },
    stuff: h.n ? { st: way(h.ok === h.n, h.some), say: `${h.ok} / ${h.n} 种领齐`, ...last(take[0], h.some) } : { st: begun || part ? 'none' : 'todo', say: begun || part ? '没有记备料' : '还没有预留材料' },
    make: { st: way(steps.length && did === steps.length, begun), say: steps.length ? `${did} / ${steps.length} 道工序` : '', ...last(logs.find(l => l.act !== '送货'), begun) },
    ship: { st: way(shipped, part), say: `${sent} / ${lines.length} 种送完`, ...last(logs.find(l => l.act === '送货'), part) },
  };
  return Object.entries(STAGES).map(([k, name]) => { const m = hand.find(x => x.stage === k); return { k, name, ...(m ? { st: 'done', who: m.who, day: m.day, note: m.note, hand: true } : auto[k]) }; });
}
// 只是例子。真实工序由管理员在页面上改，存在 meta 里
const SAMPLE = ['下料', '折弯', '焊接', '表面处理', '装配', '检验', '发货'];
const OLD = 500; // 已结束的订单一次给多少张
const stepList = async d => { const r = await d.one("SELECT v FROM meta WHERE k='order_steps'"); return r ? { steps: JSON.parse(r.v), sample: false } : { steps: SAMPLE, sample: true }; };
const at = (i, what, fn) => { try { return fn(); } catch (e) { throw e instanceof Bad ? new Bad(`第 ${i + 1} ${what}：${e.message}`, e.code, { field: what === '行' ? 'lines' : 'steps' }) : e; } };
const log = (d, ord, act, note, me) => d.q('INSERT INTO order_logs(ord,act,note,user,ts) VALUES(?,?,?,?,?)', ord, act, note, me.name, Date.now());

export function readOrder(b, me) {
  const x = {
    customer: at0(() => intId(b.customer), '请选择客户', 'customer'), enquiry: b.enquiry ? intId(b.enquiry, '询价') : null, title: text(b.title, '订单名称', 100, true, 'title'), ref: text(b.ref, '客户订单号', 60, false, 'ref'),
    date: day(b.date, '下单日期', { field: 'date' }), due: day(b.due, '交期', { future: true, field: 'due' }), note: text(b.note, '备注', 500, false, 'note'),
  };
  if (x.date < '2000-01-01') throw new Bad('下单日期不对', 400, { field: 'date' });
  if (x.due < x.date) throw new Bad('交期不能早于下单日期', 400, { field: 'due' });
  if (x.due > '2099-12-31') throw new Bad('交期不对', 400, { field: 'due' });
  const money = has(me, 'money');
  x.lines = list(b.lines, 100, '零件明细').map((l, i) => at(i, '行', () => ({
    id: l?.id ? intId(l.id) : null, name: text(l?.name, '零件名称', 80, true), drawing: text(l?.drawing, '图号', 60), item: l?.item ? intId(l.item, '物料') : null,
    qty: milli(l?.qty, '数量'), unit: text(l?.unit, '单位', 10, true), price: money && l?.price != null && l.price !== '' ? cents(l.price, '单价') : null,
  })));
  x.steps = list(b.steps, 30, '工序').map((s, i) => at(i, '道工序', () => ({ id: s?.id ? intId(s.id) : null, name: text(s?.name, '工序名称', 20, true) })));
  for (const k of ['lines', 'steps']) { const ids = x[k].map(r => r.id).filter(Boolean); if (new Set(ids).size !== ids.length) throw new Bad('内容重复了，请刷新页面', 400, { field: k }); }
  return x;
}
function at0(fn, msg, field) { try { return fn(); } catch { throw new Bad(msg, 400, { field }); } }
const J = JSON.stringify;
const addLines = (d, ord, ls) => d.q(`INSERT INTO order_lines(ord,seq,name,drawing,item,qty,unit,price) SELECT ${ord.sql}, value->>0, value->>1, value->>2, value->>3, value->>4, value->>5, value->>6 FROM json_each(?) ORDER BY key`, ord.v, J(ls.map(l => [l.seq, l.name, l.drawing, l.item, l.qty, l.unit, l.price])));
const addSteps = (d, ord, ss) => d.q(`INSERT INTO order_steps(ord,seq,name) SELECT ${ord.sql}, value->>0, value->>1 FROM json_each(?) ORDER BY key`, ord.v, J(ss.map(s => [s.seq, s.name])));
// 对应到库存的零件，单位要和物料一样，不然送货时会扣错数
const UNIT_OK = ord => `NOT EXISTS(SELECT 1 FROM order_lines l JOIN items i ON i.id=l.item WHERE l.ord=${ord} AND i.unit<>l.unit)`;
// 整个提交被数据库拦下时，查一下是哪一条，说清楚原因
export async function why(d, e, x, id) {
  if (isErr(e, 'FOREIGN KEY')) return new Bad('有物料或询价找不到了，请刷新页面', 409);
  if (!isErr(e, 'guard')) return e;
  const c = await d.one('SELECT off FROM customers WHERE id=?', x.customer), o = id && await d.one('SELECT customer,status,rev FROM orders WHERE id=?', id);
  if (!c) return new Bad('找不到这个客户，请刷新页面', 409, { field: 'customer' });
  if (id && !o) return new Bad('找不到这张订单', 404);
  if (o && o.status !== 'open') return new Bad(`订单${STATUS[o.status]}，要改请先重新打开`, 409);
  if (o && o.rev !== x.rev) return new Bad('这张订单刚被别人改过。请关掉重新打开，看过新内容再改。', 409);
  if (c.off && o?.customer !== x.customer) return new Bad('这个客户已停用，请先启用', 409, { field: 'customer' });
  if (o && o.customer !== x.customer && await d.one('SELECT 1 x FROM papers WHERE ord=?', id)) return new Bad('这张订单开过合同或送货单，不能换客户', 409, { field: 'customer' });
  if (x.enquiry && !await d.one('SELECT 1 x FROM enquiries WHERE id=? AND customer=?', x.enquiry, x.customer)) return new Bad('这条询价不是这个客户的', 409, { field: 'customer' });
  const wrong = await d.one('SELECT i.name, i.unit FROM json_each(?) j JOIN items i ON i.id=j.value->>0 WHERE i.unit<>j.value->>1 LIMIT 1', J(x.lines.filter(l => l.item).map(l => [l.item, l.unit])));
  if (wrong) return new Bad(`${wrong.name} 在库存里按“${wrong.unit}”算，单位要一样`, 409, { field: 'lines' });
  return new Bad('刚才有人送了货或动了工序，请关掉重新打开再改', 409);
}
const ENQ_OK = '? IS NULL OR EXISTS(SELECT 1 FROM enquiries WHERE id=? AND customer=?)';

// 新建订单要执行的几句。别的模块（报价转订单）可以和自己的放进同一个 batch
export function createStmts(d, x, key, me) {
  const p = noPrefix('DD', x.date), ord = { sql: '(SELECT id FROM orders WHERE key=?)', v: key }, seq = r => r.map((v, i) => ({ ...v, seq: i + 1 }));
  return [
    d.guard('EXISTS(SELECT 1 FROM customers WHERE id=? AND off=0)', x.customer), d.guard(ENQ_OK, x.enquiry, x.enquiry, x.customer),
    d.q(`INSERT INTO orders(no,customer,enquiry,title,ref,date,due,note,demo,user,ts,key) SELECT ${NO('orders')},id,?,?,?,?,?,?,demo,?,?,? FROM customers WHERE id=?`, p, p, x.enquiry, x.title, x.ref, x.date, x.due, x.note, me.name, Date.now(), key, x.customer),
    addLines(d, ord, seq(x.lines)), addSteps(d, ord, seq(x.steps)), d.guard(UNIT_OK('(SELECT id FROM orders WHERE key=?)'), key),
    d.q(`INSERT INTO order_logs(ord,act,note,user,ts) SELECT id,'新建','',user,ts FROM orders WHERE key=?`, key),
  ];
}
export const made = (d, key) => d.one('SELECT id,no FROM orders WHERE key=?', key);
async function create(d, b, me) {
  const key = keyOf(b.key), old = await made(d, key); if (old) return old; const x = readOrder(b, me);
  try { await d.batch(createStmts(d, x, key, me)); } catch (e) { if (isErr(e, 'orders.key')) return made(d, key); throw await why(d, e, x); }
  return made(d, key);
}
async function edit(d, b, me) {
  const id = intId(b.id), key = keyOf(b.key), o = await d.one('SELECT * FROM orders WHERE id=?', id); if (!o) throw new Bad('找不到这张订单', 404);
  if (o.edit_key === key) return { id, no: o.no };
  const x = readOrder(b, me); x.rev = Number(b.rev); x.enquiry = o.customer === x.customer ? o.enquiry : null;
  if (!Number.isSafeInteger(x.rev)) throw new Bad('提交的内容不对，请刷新页面');
  const [ls, ss] = (await d.batch([d.q('SELECT * FROM order_lines WHERE ord=? ORDER BY seq', id), d.q('SELECT * FROM order_steps WHERE ord=? ORDER BY seq', id)])).map(r => r.results);
  const L = new Map(ls.map(l => [l.id, l])), S = new Map(ss.map(s => [s.id, s]));
  if (x.rev !== o.rev || x.lines.some(l => l.id && !L.has(l.id)) || x.steps.some(s => s.id && !S.has(s.id))) throw new Bad('这张订单刚被别人改过。请关掉重新打开，看过新内容再改。', 409);
  x.lines.forEach((l, i) => { l.seq = i + 1; const was = L.get(l.id); if (was && l.qty < was.sent) throw new Bad(`第 ${i + 1} 行：已经送了 ${was.sent / 1000} ${was.unit}，数量不能比这少`, 409, { field: 'lines' }); if (was?.sent && (l.unit !== was.unit)) throw new Bad(`第 ${i + 1} 行：已经送过货，单位不能改`, 409, { field: 'lines' }); });
  x.steps.forEach((s, i) => { s.seq = i + 1; });
  const keepL = new Set(x.lines.map(l => l.id)), keepS = new Set(x.steps.map(s => s.id)), goneL = ls.filter(l => !keepL.has(l.id)), goneS = ss.filter(s => !keepS.has(s.id));
  const sent = goneL.find(l => l.sent), going = goneS.find(s => s.status !== 'todo');
  if (sent) throw new Bad(`${sent.name} 已经送过货，不能删`, 409, { field: 'lines' });
  if (going) throw new Bad(`“${going.name}”已经开始了，不能去掉。请先退回。`, 409, { field: 'steps' });
  // 记录里写改了什么。价格不写，因为看记录的人不一定能看价格
  const what = [o.due !== x.due && `交期从 ${o.due} 改到 ${x.due}`, o.title !== x.title && '名称', o.customer !== x.customer && '客户', o.ref !== x.ref && '客户订单号', o.date !== x.date && '下单日期', o.note !== x.note && '备注',
    (goneL.length || x.lines.some(l => { const w = L.get(l.id); return !w || w.seq !== l.seq || w.name !== l.name || w.drawing !== l.drawing || w.item !== l.item || w.qty !== l.qty || w.unit !== l.unit; })) && '零件明细',
    (goneS.length || x.steps.some(s => { const w = S.get(s.id); return !w || w.seq !== s.seq || w.name !== s.name; })) && '工序'].filter(Boolean).join('，');
  const money = has(me, 'money'), ord = { sql: '?', v: id }, addL = x.lines.filter(l => !l.id), addS = x.steps.filter(s => !s.id);
  try {
    await d.batch([
      d.guard("EXISTS(SELECT 1 FROM orders WHERE id=? AND status='open' AND rev=?)", id, x.rev),
      d.guard('EXISTS(SELECT 1 FROM orders WHERE id=? AND customer=?) OR (EXISTS(SELECT 1 FROM customers WHERE id=? AND off=0) AND NOT EXISTS(SELECT 1 FROM papers WHERE ord=?))', id, x.customer, x.customer, id),
      d.q('UPDATE orders SET customer=?,enquiry=?,title=?,ref=?,date=?,due=?,note=?,demo=(SELECT demo FROM customers WHERE id=?),rev=rev+1,edit_key=? WHERE id=?', x.customer, x.enquiry, x.title, x.ref, x.date, x.due, x.note, x.customer, key, id),
      d.guard('NOT EXISTS(SELECT 1 FROM order_lines WHERE sent>0 AND id IN(SELECT value FROM json_each(?)))', J(goneL.map(l => l.id))), d.q('DELETE FROM order_lines WHERE ord=? AND id IN(SELECT value FROM json_each(?))', id, J(goneL.map(l => l.id))),
      d.q(`UPDATE order_lines SET seq=j.value->>1, name=j.value->>2, drawing=j.value->>3, item=j.value->>4, qty=j.value->>5, unit=j.value->>6${money ? ', price=j.value->>7' : ''} FROM json_each(?) j WHERE order_lines.id=j.value->>0 AND ord=?`, J(x.lines.filter(l => l.id).map(l => [l.id, l.seq, l.name, l.drawing, l.item, l.qty, l.unit, l.price])), id),
      d.guard('NOT EXISTS(SELECT 1 FROM order_lines WHERE ord=? AND sent>qty)', id),
      ...(addL.length ? [addLines(d, ord, addL)] : []), d.guard(UNIT_OK('?'), id),
      d.guard("NOT EXISTS(SELECT 1 FROM order_steps WHERE status<>'todo' AND id IN(SELECT value FROM json_each(?)))", J(goneS.map(s => s.id))), d.q('DELETE FROM order_steps WHERE ord=? AND id IN(SELECT value FROM json_each(?))', id, J(goneS.map(s => s.id))),
      d.q('UPDATE order_steps SET seq=j.value->>1, name=j.value->>2 FROM json_each(?) j WHERE order_steps.id=j.value->>0 AND ord=?', J(x.steps.filter(s => s.id).map(s => [s.id, s.seq, s.name])), id),
      ...(addS.length ? [addSteps(d, ord, addS)] : []), log(d, id, '修改', what, me),
    ]);
  } catch (e) {
    if (isErr(e, 'guard') && (await d.one('SELECT edit_key k FROM orders WHERE id=?', id))?.k === key) return { id, no: o.no }; // 同一次提交到了两遍，第一遍已经存好
    throw await why(d, e, x, id);
  }
  return { id, no: o.no };
}

const MOVE = { 'todo>doing': '开始', 'doing>done': '做完', 'done>doing': '退回', 'doing>todo': '退回' };
const TURN = { 'open>done': '完成', 'open>cancel': '取消', 'done>open': '重新打开', 'cancel>open': '重新打开' };
const ROW = `SELECT o.id, o.no, o.customer, c.name customer_name, o.title, o.ref, o.date, o.due, o.status, o.demo,
  (SELECT count(*) FROM order_steps s WHERE s.ord=o.id) steps, (SELECT count(*) FROM order_steps s WHERE s.ord=o.id AND s.status='done') steps_done,
  (SELECT s.name FROM order_steps s WHERE s.ord=o.id AND s.status<>'done' ORDER BY s.status='todo', s.seq LIMIT 1) step, (SELECT s.status FROM order_steps s WHERE s.ord=o.id AND s.status<>'done' ORDER BY s.status='todo', s.seq LIMIT 1) step_status
  FROM orders o JOIN customers c ON c.id=o.customer`;

export const routes = {
  // 进行中的全部给；已结束的先给最近 500 张，before 传上次最小的 id 接着要
  'GET /api/orders': ['order', async ({ d, url }) => {
    const p = url.searchParams, st = p.get('status') || '', w = ['1'], a = [], before = Number(p.get('before')) || 0;
    if (Object.hasOwn(STATUS, st)) { w.push('o.status=?'); a.push(st); }
    if (p.get('customer')) { w.push('o.customer=?'); a.push(Number(p.get('customer')) || 0); }
    const W = w.join(' AND '), [open, old] = await d.batch([
      d.q(`${ROW} WHERE ${W} AND o.status='open' AND ? ORDER BY o.due, o.id LIMIT 1000`, ...a, before ? 0 : 1),
      d.q(`${ROW} WHERE ${W} AND o.status<>'open' ${before ? 'AND o.id<?' : ''} ORDER BY o.id DESC LIMIT ${OLD + 1}`, ...a, ...(before ? [before] : [])),
    ]);
    return { today: today(), rows: [...open.results, ...old.results.slice(0, OLD)].map(r => ({ ...r, demo: !!r.demo })), more: old.results.length > OLD };
  }],
  'GET /api/order': ['order', async ({ d, url, me }) => {
    const id = intId(url.searchParams.get('id')), [o, lines, steps, logs] = (await d.batch([
      d.q('SELECT o.id, o.no, o.customer, c.name customer_name, o.enquiry, o.title, o.ref, o.date, o.due, o.status, o.note, o.demo, o.rev, o.user, o.ts FROM orders o JOIN customers c ON c.id=o.customer WHERE o.id=?', id),
      d.q(`SELECT l.id, l.seq, l.name, l.drawing, l.item, i.name item_name, i.code item_code, l.qty, l.unit, l.sent${has(me, 'money') ? ', l.price' : ''} FROM order_lines l LEFT JOIN items i ON i.id=l.item WHERE l.ord=? ORDER BY l.seq, l.id`, id),
      d.q('SELECT id, seq, name, status, ts FROM order_steps WHERE ord=? ORDER BY seq, id', id), d.q('SELECT id, act, note, user, ts FROM order_logs WHERE ord=? ORDER BY id DESC LIMIT 200', id),
    ])).map(r => r.results);
    if (!o[0]) throw new Bad('找不到这张订单', 404);
    return { ...o[0], demo: !!o[0].demo, today: today(), lines: lines.map(l => ({ ...l, qty: l.qty / 1000, sent: l.sent / 1000, ...(l.price != null ? { price: l.price / 100 } : {}) })), steps, logs, stages: await stagesOf(d, o[0], lines, steps) };
  }],
  'POST /api/order': ['crm', ({ d, b, me }) => (b.id == null ? create(d, b, me) : edit(d, b, me))],
  'POST /api/order/status': ['crm', async ({ d, b, me }) => {
    const id = intId(b.id), act = typeof b.from === 'string' && typeof b.to === 'string' && TURN[`${b.from}>${b.to}`]; if (!act) throw new Bad('订单状态不对，请刷新页面');
    const note = text(b.note, '原因', 300, b.to === 'cancel', 'note');
    try { await d.batch([d.guard('(SELECT status FROM orders WHERE id=?)=?', id, b.from), d.q('UPDATE orders SET status=? WHERE id=? AND status=?', b.to, id, b.from), log(d, id, act, note, me)]); } catch (e) {
      if (!isErr(e, 'guard')) throw e;
      const o = await d.one('SELECT status FROM orders WHERE id=?', id); if (!o) throw new Bad('找不到这张订单', 404);
      throw new Bad(`这张订单刚变成“${STATUS[o.status]}”，请看过再改`, 409);
    }
    return {};
  }],
  'POST /api/order/step': ['order.w', async ({ d, b, me }) => {
    const id = intId(b.id), act = typeof b.from === 'string' && typeof b.to === 'string' && MOVE[`${b.from}>${b.to}`]; if (!act) throw new Bad('工序状态不对，请刷新页面');
    try {
      await d.batch([d.guard("EXISTS(SELECT 1 FROM order_steps s JOIN orders o ON o.id=s.ord WHERE s.id=? AND s.status=? AND o.status='open')", id, b.from), d.q('UPDATE order_steps SET status=?, ts=? WHERE id=? AND status=?', b.to, Date.now(), id, b.from),
        d.q('INSERT INTO order_logs(ord,act,note,user,ts) SELECT ord,?,name,?,? FROM order_steps WHERE id=?', act, me.name, Date.now(), id)]);
    } catch (e) {
      if (!isErr(e, 'guard')) throw e;
      const s = await d.one('SELECT s.name, s.status, o.status os FROM order_steps s JOIN orders o ON o.id=s.ord WHERE s.id=?', id); if (!s) throw new Bad('这道工序已经去掉了', 409);
      throw new Bad(s.os !== 'open' ? `订单${STATUS[s.os]}，不能再改进度` : `“${s.name}”刚被别人改成“${STEP[s.status]}”，请看过再改`, 409);
    }
    return {};
  }],
  // 补记大步骤：哪天、谁经手。del 是去掉补记，回到自动算的
  'POST /api/order/stage': ['order.w', async ({ d, b, me }) => {
    const id = intId(b.id), k = String(b.stage); if (!Object.hasOwn(STAGES, k)) throw new Bad('没有这一步，请刷新页面');
    const o = await d.one('SELECT status FROM orders WHERE id=?', id); if (!o) throw new Bad('找不到这张订单', 404); if (o.status === 'cancel') throw new Bad('订单已取消，不能再改进度', 409);
    if (b.del === true) { await d.batch([d.guard('EXISTS(SELECT 1 FROM order_stages WHERE ord=? AND stage=?)', id, k), d.q('DELETE FROM order_stages WHERE ord=? AND stage=?', id, k), log(d, id, '去掉补记', STAGES[k], me)]).catch(e => { throw isErr(e, 'guard') ? new Bad('这一步的补记已经去掉了', 409) : e; }); return {}; }
    const at = day(b.day, '日期', { field: 'day' }), who = text(b.who, '经手人', 40, true, 'who'), note = text(b.note, '说明', 200, false, 'note');
    await d.batch([d.q('INSERT INTO order_stages(ord,stage,day,who,note,user,ts) VALUES(?,?,?,?,?,?,?) ON CONFLICT(ord,stage) DO UPDATE SET day=excluded.day, who=excluded.who, note=excluded.note, user=excluded.user, ts=excluded.ts', id, k, at, who, note, me.name, Date.now()), log(d, id, '补记', `${STAGES[k]}，${at}，${who}${note ? '，' + note : ''}`, me)]); return {};
  }],
  'GET /api/order/steps': ['order', ({ d }) => stepList(d)],
  'POST /api/order/steps': ['admin', async ({ d, b, by }) => {
    const s = list(b.steps, 30, '工序').map((x, i) => at(i, '道工序', () => text(x, '工序名称', 20, true)));
    if (new Set(s).size !== s.length) throw new Bad('有两道工序名称一样', 400, { field: 'steps' });
    await d.batch([d.q("INSERT INTO meta(k,v) VALUES('order_steps',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", J(s)), audit(d, by, '修改常用工序', s.join('，'))]); return {};
  }],
  'POST /api/orders/demo': ['admin', async ({ d, me }) => {
    const t = n => today(Date.now() + n * 864e5), now = Date.now(), st = [d.guard('NOT EXISTS(SELECT 1 FROM orders)'), d.guard('EXISTS(SELECT 1 FROM customers WHERE demo=1)')];
    // [名称, 几天前下单, 几天后交, 做完几道, 状态, 送了多少]
    const X = [['示例电池包外框 A', 12, -2, 4, 'open', 0], ['示例电池包外框 B', 6, 2, 2, 'open', 10], ['示例支架', 3, 15, 0, 'open', 0], ['示例盖板', 30, -8, SAMPLE.length, 'done', 40]];
    for (const [title, ago, due, n, status, sent] of X) {
      const key = 'demo-' + crypto.randomUUID(), date = t(-ago), p = noPrefix('DD', date), id = '(SELECT id FROM orders WHERE key=?)';
      st.push(d.q(`INSERT INTO orders(no,customer,title,ref,date,due,status,note,demo,user,ts,key) SELECT ${NO('orders')},id,?,'',?,?,?,'示例数据',1,?,?,? FROM customers WHERE demo=1 ORDER BY id LIMIT 1`, p, p, title, date, t(due), status, me.name, now, key),
        d.q(`INSERT INTO order_lines(ord,seq,name,drawing,qty,unit,price,sent) SELECT ${id},1,?,'示例图号',40000,'件',10000,?`, key, title, sent * 1000),
        d.q(`INSERT INTO order_steps(ord,seq,name,status,ts) SELECT ${id}, key+1, value, CASE WHEN key<? THEN 'done' WHEN key=? AND ?>0 THEN 'doing' ELSE 'todo' END, CASE WHEN key<? OR (key=? AND ?>0) THEN ? END FROM json_each(?)`, key, n, n, n, n, n, n, now, J(SAMPLE)),
        d.q(`INSERT INTO order_logs(ord,act,note,user,ts) SELECT id,'新建','示例数据',user,ts FROM orders WHERE key=?`, key));
    }
    try { await d.batch(st); } catch (e) { if (!isErr(e, 'guard')) throw e; throw new Bad(await d.one('SELECT 1 x FROM orders LIMIT 1') ? '已经有订单了，不能再放示例数据' : '先到“客户”里放示例客户，再放示例订单', 409); } return {};
  }],
  'POST /api/orders/demo/clear': ['admin', async ({ d, by }) => {
    const mine = 'ord IN(SELECT id FROM orders WHERE demo=1)';
    try { await d.batch([d.guard(`NOT EXISTS(SELECT 1 FROM papers WHERE ${mine})`), ...['order_logs', 'order_stages', 'order_steps', 'order_lines'].map(t => d.q(`DELETE FROM ${t} WHERE ${mine}`)), d.q('DELETE FROM orders WHERE demo=1'), audit(d, by, '清掉示例订单')]); } catch (e) { if (isErr(e, 'guard')) throw new Bad('示例订单开过合同或送货单，请先清掉示例单据', 409); throw e; } return {};
  }],
};
export async function notices(d, me) {
  if (!has(me, 'order')) return [];
  const t = today(), days = due => Math.round((Date.parse(due) - Date.parse(t)) / 864e5);
  return (await d.all("SELECT o.id, o.no, o.title, o.due, c.name FROM orders o JOIN customers c ON c.id=o.customer WHERE o.status='open' AND o.due<=? ORDER BY o.due, o.id LIMIT 50", today(Date.now() + 3 * 864e5))).map(o => {
    const n = days(o.due), late = n < 0;
    return { id: `order:${o.id}:${late ? 'late' : 'soon'}:${o.due}`, level: late ? 'danger' : 'warning', title: late ? `订单拖期 ${-n} 天` : n ? `订单还有 ${n} 天到交期` : '订单今天要交', text: `${o.title}，${o.name}，${o.no}`, hash: `#orders/${o.id}` };
  });
}
