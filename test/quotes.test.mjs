// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, key, readBackup } from './helper.mjs';
import '../public/quote-calc.js';

const Q = globalThis.quoteMath, { team } = await boot(), T = await team(), { admin, staff, sales, viewer } = T;
const day = n => new Date(Date.now() + 8 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
let cust, enq, pipe, sheet, base;
const make = async (o = {}, who = sales) => (await who.ok('/api/quote', { ...base, key: key(), ...o })).id;
const get = id => sales.ok('/api/quote?id=' + id);
const stockOf = async id => (await staff.ok('/api/data')).items.find(i => i.id === id);
const turn = (id, from, to) => sales.post('/api/quote/status', { id, from, to });
const order = async (id, o = {}, who = sales) => who.post('/api/quote/order', { key: key(), id, rev: (await get(id)).rev, date: day(0), due: day(20), steps: [{ name: '下料' }, { name: '焊接' }], holds: [{ item: pipe, qty: 60 }], ...o });

test('算法：和独立算出来的一样', () => {
  const q = { qty: 100, materials: [{ net: 8, util: 80, price: 30, scrap: 10 }], processes: [{ amount: 0.5, price: 100, setup: 200 }], packing: 3, freight: 500, tooling: 5000, toolingMode: 'separate', overhead: 10, profitMode: 'cost', profit: 10, tax: 13 }, r = Q.calc(q);
  assert.ok(Math.abs(r.direct - 340) < 1e-9); assert.ok(Math.abs(r.net - 411.4) < 1e-9); assert.deepEqual([r.unit, r.goods, r.tooling, r.total], [464.88, 46488, 5650, 52138]); assert.equal(Q.r2(r.bare + r.tax), r.total);
  assert.ok(Math.abs(Q.calc({ ...q, toolingMode: 'share' }).direct - 390) < 1e-9); assert.ok(Math.abs(Q.calc({ ...q, profitMode: 'price' }).net - 374 / 0.9) < 1e-9);
  assert.equal(Q.material({ net: 8, util: 80, price: 30, scrap: 10, supplied: true }), 0); assert.equal(Q.need({ net: 1, util: 30 }, 10), 33.334); assert.equal(Q.need({ net: 0.1, util: 100 }, 3), 0.3); assert.equal(Q.r2(1.005), 1.01);
});
test('单价：只有能看价格的人能看、能改', async () => {
  cust = (await sales.ok('/api/customer', { name: '示例客户甲', key: key() })).id; enq = (await sales.ok('/api/enquiry', { customer: cust, title: '示例询价', key: key() })).id;
  pipe = (await staff.ok('/api/item', { code: 'P1', name: '示例型材', unit: '根' })).id; sheet = (await staff.ok('/api/item', { code: 'P2', name: '示例板', unit: '张' })).id;
  await staff.ok('/api/doc', { key: key(), type: 'in', kind: '采购入库', date: day(0), lines: [{ item: pipe, qty: 100 }] });
  await sales.ok('/api/quote/price', { id: pipe, price: '88.80', scrap: '5' }); const s = await sales.ok('/api/quote/set'); assert.equal(s.set.sample, true); assert.deepEqual([s.prices[0].id, s.prices[0].price, s.prices[0].scrap], [pipe, 88.8, 5]);
  for (const c of [staff, viewer]) { for (const u of ['/api/quotes', '/api/quote?id=1', '/api/quote/set']) assert.equal((await c.get(u)).s, 403); for (const u of ['', '/set', '/price', '/status', '/order', '/delete']) assert.equal((await c.post('/api/quote' + u)).s, 403); assert.ok(!JSON.stringify(await c.ok('/api/data')).includes('88.8')); }
  const set = { rev: 0, processes: [{ name: '下料', unit: '刀', price: 2, setup: 50 }, { name: '检验', price: '' }], overhead: 8, profitMode: 'price', profit: 12, tax: 13 };
  await sales.ok('/api/quote/set', set); assert.equal((await admin.post('/api/quote/set', set)).s, 409); const n = (await admin.ok('/api/quote/set')).set; assert.deepEqual([n.sample, n.rev, n.processes[0].price, n.processes[1].price, n.profitMode], [false, 1, 2, '', 'price']);
  assert.equal((await sales.post('/api/quote/set', { ...set, rev: 1, profit: 100 })).o.field, 'profit'); assert.equal((await sales.post('/api/quote/price', { id: pipe, price: '-1' })).o.field, 'price');
  base = { customer: cust, title: '示例外框', drawing: 'T-9', qty: 50, unit: '件', valid: day(30), note: '', materials: [{ item: pipe, name: '示例型材', unit: '根', net: 1, util: 90, price: 88.8, scrap: 5 }], processes: [{ name: '下料', unit: '刀', amount: 2, price: 2, setup: 50 }], packing: 1, freight: 100, tooling: 2000, toolingMode: 'separate', overhead: 8, profitMode: 'cost', profit: 12, tax: 13 };
});
test('建报价：金额由后台算，重复提交只记一张，改的时候防覆盖', async () => {
  const k = key(), [a, b] = await Promise.all([1, 2].map(() => sales.post('/api/quote', { ...base, key: k, enquiry: enq, total: 1 }))); assert.equal(a.s, 200, JSON.stringify(a.o)); assert.deepEqual(a.o, b.o); assert.match(a.o.no, /^BJ\d{8}-001$/);
  const q = await get(a.o.id); assert.equal(q.total, Q.calc({ ...q.body, qty: 50 }).total); assert.equal(q.status, 'draft'); assert.equal((await sales.ok('/api/enquiry?id=' + enq)).status, 'quoting');
  const two = await Promise.all([sales, admin].map(c => c.post('/api/quote', { ...base, id: q.id, rev: q.rev, key: key(), qty: 60 }))); assert.deepEqual(two.map(r => r.s).sort(), [200, 409]);
  for (const [o, f] of [[{ customer: '' }, 'customer'], [{ customer: 999 }, 'customer'], [{ title: '' }, 'title'], [{ qty: 0 }, 'qty'], [{ valid: 'x' }, 'valid'], [{ materials: [], processes: [] }, 'processes'], [{ materials: [{ ...base.materials[0], util: 0 }] }, 'materials'], [{ materials: [{ ...base.materials[0], util: 101 }] }, 'materials'], [{ materials: [base.materials[0], base.materials[0]] }, 'materials'], [{ processes: [{ name: 'a', amount: '1e9' }] }, 'processes'], [{ materials: [], processes: [{ name: 'a' }], packing: 0, freight: 0, tooling: 0 }, 'processes'], [{ tax: 'x' }, 'tax'], [{ enquiry: 999 }, 'customer']]) {
    const r = await sales.post('/api/quote', { ...base, key: key(), ...o }); assert.ok(r.s >= 400 && r.s < 500, JSON.stringify([o, r])); assert.equal(r.o.field, f, JSON.stringify([o, r.o]));
  }
  for (const o of [{ materials: [null] }, { processes: 'x' }, { materials: {} }, { key: 1 }]) assert.equal((await sales.post('/api/quote', { ...base, key: key(), ...o })).s, 400);
});
test('状态：发给客户后询价跟着变，只有草稿能删', async () => {
  const id = (await sales.ok('/api/quotes?enquiry=' + enq)).rows[0].id; assert.equal((await turn(id, 'draft', 'won')).s, 400); assert.equal((await turn(id, 'draft', 'sent')).s, 200); assert.equal((await turn(id, 'draft', 'lost')).s, 409);
  const e = await sales.ok('/api/enquiry?id=' + enq); assert.equal(e.status, 'quoted'); assert.equal(e.amount, (await get(id)).total); assert.match(e.follows[0].text, /已发给客户/); assert.equal((await sales.post('/api/quote/delete', { id })).s, 409);
  const d = await make(); await sales.ok('/api/quote/delete', { id: d }); assert.equal((await sales.get('/api/quote?id=' + d)).s, 404);
});
test('转成订单：一次做完，材料先留住', async () => {
  const id = (await sales.ok('/api/quotes?enquiry=' + enq)).rows[0].id, rev = (await get(id)).rev; assert.equal((await order(id, { due: day(-1) })).o.field, 'due'); assert.equal((await order(id, { rev: 0 })).s, 409); assert.equal((await order(id, { holds: [{ item: 999, qty: 1 }] })).s, 409); assert.equal((await get(id)).rev, rev);
  const r = await Promise.all([order(id), order(id)]); assert.deepEqual(r.map(x => x.s).sort(), [200, 409], JSON.stringify(r)); const o = r.find(x => x.s === 200).o, q = await get(id); assert.deepEqual([q.status, q.ord, q.order_no], ['won', o.id, o.no]);
  const full = await sales.ok('/api/order?id=' + o.id), sum = Q.calc({ ...q.body, qty: q.qty }); assert.deepEqual(full.lines.map(l => [l.name, l.drawing, l.qty, l.price]), [['示例外框', 'T-9', q.qty, sum.unit], ['工装模具费', '', 1, sum.tooling]]); assert.deepEqual(full.steps.map(s => s.name), ['下料', '焊接']); assert.equal(full.enquiry, enq);
  assert.equal((await sales.ok('/api/enquiry?id=' + enq)).status, 'won'); assert.deepEqual([(await stockOf(pipe)).qty, (await stockOf(pipe)).held], [100, 60]); assert.equal((await sales.post('/api/quote', { ...base, id, rev: q.rev, key: key() })).s, 409);
  const again = key(), id2 = await make(), rev2 = (await get(id2)).rev, send = () => order(id2, { key: again, rev: rev2, holds: [] }), x = await send(), y = await send(); assert.equal(x.s, 200); assert.deepEqual(x.o, y.o);
});
test('领料、冲销、结束订单，预留都跟着变', async () => {
  const id = await make({ enquiry: null }), ord = (await order(id, { holds: [{ item: pipe, qty: 50 }] })).o.id, take = (lines, c = staff) => c.post('/api/hold/take', { key: key(), order: ord, lines }), holds = async () => (await viewer.ok('/api/holds?order=' + ord)).rows;
  assert.deepEqual((await holds()).map(h => [h.qty, h.used, h.have, h.others]), [[50, 0, 100, 60]]); assert.equal((await stockOf(pipe)).held, 110);
  const note = (await staff.ok('/api/notices')).rows.find(n => n.id.startsWith('short:')); assert.match(note.text, /还差 10 根/);
  assert.equal((await take([{ item: pipe, qty: 10 }], sales)).s, 403); assert.equal((await take([{ item: sheet, qty: 1 }])).s, 409); assert.match((await take([{ item: pipe, qty: 101 }])).o.error, /库存不够/); assert.equal((await holds())[0].used, 0);
  const k = key(), body = { key: k, order: ord, lines: [{ item: pipe, qty: 30, batch: 'L1' }] }, [a, b] = await Promise.all([staff.post('/api/hold/take', body), staff.post('/api/hold/take', body)]); assert.equal(a.s, 200, JSON.stringify(a.o)); assert.deepEqual(a.o, b.o);
  assert.deepEqual([(await holds())[0].used, (await stockOf(pipe)).qty, (await stockOf(pipe)).held], [30, 70, 80]);
  const doc = (await staff.ok('/api/moves?q=' + a.o.no)).rows[0].doc; await staff.ok('/api/void', { key: key(), doc, note: '领错' }); assert.deepEqual([(await holds())[0].used, (await stockOf(pipe)).qty, (await stockOf(pipe)).held], [0, 100, 110]);
  await staff.ok('/api/hold/take', { ...body, key: key(), lines: [{ item: pipe, qty: 55 }] }); assert.equal((await stockOf(pipe)).held, 60); // 多领了，预留不会变成负数
  await sales.ok('/api/order/status', { id: ord, from: 'open', to: 'cancel', note: 'x' }); assert.equal((await stockOf(pipe)).held, 60); assert.equal((await take([{ item: pipe, qty: 1 }])).s, 409);
});
test('改预留：记进订单记录，防覆盖', async () => {
  const ord = (await order(await make(), { holds: [] })).o.id, set = (rows, was, c = staff) => c.post('/api/holds', { order: ord, rows, was });
  assert.equal((await set([{ item: pipe, qty: 5 }], [], viewer)).s, 403); assert.equal((await set([{ item: pipe, qty: 5 }, { item: sheet, qty: 2.5 }], [])).s, 200); assert.equal((await set([{ item: pipe, qty: 9 }], [], sales)).s, 409);
  assert.deepEqual((await staff.ok('/api/holds?order=' + ord)).rows.map(h => h.others), [60, 0]); // 各算各的，不能串
  const o = await staff.ok('/api/order?id=' + ord); assert.equal(o.logs[0].act, '改预留'); assert.match(o.logs[0].note, /示例板 预留 2.5 张/);
  await staff.ok('/api/hold/take', { key: key(), order: ord, lines: [{ item: pipe, qty: 1 }] }); const was = [{ item: pipe, qty: 5 }, { item: sheet, qty: 2.5 }]; assert.equal((await set([{ item: sheet, qty: 1 }], was)).s, 409);
  const two = await Promise.all([staff, sales].map((c, i) => set([{ item: pipe, qty: 6 + i }], was, c))); assert.deepEqual(two.map(r => r.s).sort(), [200, 409], JSON.stringify(two)); assert.equal((await staff.ok('/api/holds?order=' + ord)).rows.length, 1);
  assert.equal((await staff.post('/api/item/delete', { id: pipe })).s, 409);
});
test('成本在数据库里是加密的，备份带上新表', async () => {
  const b = readBackup(await admin.backup(), T.recovery), by = Object.fromEntries(b.parts.filter(p => p.table).map(p => [p.table, p])); for (const t of ['item_prices', 'quote_set', 'quotes', 'holds', 'hold_uses']) assert.ok(by[t]?.rows.length, t);
  const t = JSON.stringify(by.quotes); assert.match(t, /v1\./); assert.ok(!t.includes('profitMode') && !JSON.stringify(by.quote_set).includes('profitMode'));
});
test('清示例：连着的报价和预留一起清', async () => {
  const c = T.admin; const fresh = await boot(), { admin: a } = await fresh.team(); assert.ok(c);
  await a.ok('/api/demo', {}); await a.ok('/api/crm/demo', {}); const cs = (await a.ok('/api/customers')).rows, it = (await a.ok('/api/data')).items[0], e = (await a.ok('/api/enquiries')).rows.find(x => x.status === 'new' || x.status === 'quoting');
  await a.ok('/api/quote/price', { id: it.id, price: 10 }); const id = (await a.ok('/api/quote', { ...base, key: key(), customer: e.customer, enquiry: e.id, materials: [{ ...base.materials[0], item: it.id, unit: it.unit }] })).id; assert.ok(cs.length);
  const ord = (await a.ok('/api/quote/order', { key: key(), id, rev: 0, date: day(0), due: day(5), steps: [{ name: '下料' }], holds: [{ item: it.id, qty: 3 }] })).id; await a.ok('/api/hold/take', { key: key(), order: ord, lines: [{ item: it.id, qty: 1 }] });
  await a.ok('/api/orders/demo/clear', {}); assert.equal((await a.ok('/api/quote?id=' + id)).status, 'sent'); await a.ok('/api/demo/clear', {}); await a.ok('/api/crm/demo/clear', {}); assert.equal((await a.ok('/api/quotes')).rows.length, 0); assert.equal((await a.ok('/api/data')).items.length, 0);
});
