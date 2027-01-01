// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, key } from './helper.mjs';
import { notices } from '../src/orders.js';

const { team } = await boot(); const { admin, staff, sales, viewer } = await team();
const day = n => new Date(Date.now() + 8 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
let cust, base;
const make = async (o = {}) => (await sales.ok('/api/order', { ...base, key: key(), ...o })).id;
const get = (id, who = sales) => who.ok('/api/order?id=' + id);

test('建订单：单号、明细、工序、重复提交', async () => {
  cust = (await sales.ok('/api/customer', { name: '示例客户甲', key: key() })).id;
  base = { customer: cust, title: '示例外框', ref: 'PO-1', date: day(0), due: day(10), note: '', lines: [{ name: '边框', drawing: 'T-1', qty: '12.5', unit: '件', price: '99.90' }, { name: '支架', qty: 3, unit: '件' }], steps: [{ name: '下料' }, { name: '焊接' }] };
  const k = key(), [a, b] = await Promise.all([sales.post('/api/order', { ...base, key: k }), sales.post('/api/order', { ...base, key: k })]);
  assert.equal(a.s, 200, JSON.stringify(a.o)); assert.deepEqual(a.o, b.o); assert.match(a.o.no, /^DD\d{8}-001$/);
  const o = await get(a.o.id); assert.equal(o.customer_name, '示例客户甲'); assert.equal(o.lines[0].qty, 12.5); assert.equal(o.lines[0].price, 99.9); assert.equal(o.lines[1].price, null); assert.deepEqual(o.steps.map(s => s.status), ['todo', 'todo']); assert.equal(o.logs[0].act, '新建');
  const nos = await Promise.all(Array.from({ length: 4 }, () => sales.ok('/api/order', { ...base, key: key() }))); assert.equal(new Set(nos.map(x => x.no)).size, 4);
});
test('权限：价格和能不能改', async () => {
  const id = await make();
  for (const c of [staff, viewer]) { const t = JSON.stringify([await get(id, c), await c.ok('/api/orders')]); assert.ok(!t.includes('price') && !t.includes('99.9')); assert.equal((await c.post('/api/order', { ...base, key: key() })).s, 403); assert.equal((await c.post('/api/order/status', { id, from: 'open', to: 'done' })).s, 403); }
  const s = (await get(id)).steps[0].id; assert.equal((await viewer.post('/api/order/step', { id: s, from: 'todo', to: 'doing' })).s, 403);
  assert.equal((await sales.post('/api/order/steps', { steps: ['甲'] })).s, 403); assert.equal((await sales.post('/api/orders/demo')).s, 403);
});
test('填错的都拦下', async () => {
  for (const [o, f] of [[{ customer: '' }, 'customer'], [{ customer: 9999 }, 'customer'], [{ title: ' ' }, 'title'], [{ due: day(-1) }, 'due'], [{ due: '2026-02-30' }, 'due'], [{ date: day(1) }, 'date'], [{ lines: [{ name: 'a', qty: 0, unit: '件' }] }, 'lines'], [{ lines: [{ name: 'a', qty: 1, unit: '件', price: '-1' }] }, 'lines'], [{ steps: [{ name: '' }] }, 'steps']]) {
    const r = await sales.post('/api/order', { ...base, ...o, key: key() }); assert.ok(r.s >= 400 && r.s < 500, JSON.stringify(o)); assert.equal(r.o.field, f, JSON.stringify([o, r.o]));
  }
  for (const o of [{ lines: [] }, { lines: [null] }, { steps: 'x' }, { enquiry: 9999 }, { key: 'x' }, { lines: [{ name: 'a', qty: 1, unit: '件', item: 9999 }] }]) { const r = await sales.post('/api/order', { ...base, key: key(), ...o }); assert.ok(r.s >= 400 && r.s < 500, JSON.stringify([o, r])); }
  const item = (await staff.ok('/api/item', { code: 'A1', name: '示例管', unit: '根' })).id;
  assert.match((await sales.post('/api/order', { ...base, key: key(), lines: [{ name: 'a', qty: 1, unit: '件', item }] })).o.error, /按“根”算/);
});
test('工序：同时点只算一次，记下谁改的', async () => {
  const id = await make(), s = (await get(id)).steps[0].id, r = await Promise.all([staff, sales, admin].map(c => c.post('/api/order/step', { id: s, from: 'todo', to: 'doing' })));
  assert.deepEqual(r.map(x => x.s).sort(), [200, 409, 409]); assert.match(r.find(x => x.s === 409).o.error, /刚被别人改成“进行中”/);
  assert.equal((await staff.post('/api/order/step', { id: s, from: 'todo', to: 'done' })).s, 400);
  await staff.ok('/api/order/step', { id: s, from: 'doing', to: 'done' }); await staff.ok('/api/order/step', { id: s, from: 'done', to: 'doing' });
  const o = await get(id); assert.deepEqual(o.logs.map(l => l.act), ['退回', '做完', '开始', '新建']); assert.equal(o.logs[0].user, 'staff'); assert.equal(o.logs[0].note, '下料'); assert.ok(o.steps[0].ts > 0);
  const row = (await staff.ok('/api/orders?status=open')).rows.find(x => x.id === id); assert.deepEqual([row.step, row.step_status, row.steps, row.steps_done], ['下料', 'doing', 2, 0]);
});
test('改订单：后存的拦下，做过的工序不能去掉', async () => {
  const id = await make(), o = await get(id), send = (x, c = sales) => c.post('/api/order', { ...o, key: key(), ...x });
  const k = key(), lines = [{ ...o.lines[1], qty: 5 }, { name: '新件', qty: 1, unit: '件' }], steps = [o.steps[1], o.steps[0], { name: '检验' }];
  assert.equal((await send({ key: k, due: day(20), lines, steps })).s, 200); assert.equal((await send({ key: k, due: day(20), lines, steps })).s, 200);
  assert.equal((await send({ title: '旧页面' }, admin)).s, 409);
  const n = await get(id); assert.equal(n.rev, 1); assert.deepEqual(n.lines.map(l => [l.name, l.qty]), [['支架', 5], ['新件', 1]]); assert.deepEqual(n.steps.map(s => s.name), ['焊接', '下料', '检验']); assert.match(n.logs[0].note, /交期从 .* 改到/);
  await staff.ok('/api/order/step', { id: n.steps[0].id, from: 'todo', to: 'doing' });
  assert.equal((await sales.post('/api/order', { ...n, key: key(), steps: n.steps.slice(1) })).s, 409); assert.equal((await get(id)).steps.length, 3);
  const two = await Promise.all([sales, admin].map((c, i) => c.post('/api/order', { ...n, key: key(), title: '改' + i }))); assert.deepEqual(two.map(r => r.s).sort(), [200, 409]);
  const other = await get(await make()); assert.equal((await sales.post('/api/order', { ...other, key: key(), lines: n.lines })).s, 409); // 不能把别的订单的明细带过来
});
test('完成、取消、重新打开', async () => {
  const id = await make(), s = (await get(id)).steps[0].id, go = (from, to, note) => sales.post('/api/order/status', { id, from, to, note });
  assert.equal((await go('open', 'cancel')).o.field, 'note'); assert.equal((await go('open', 'cancel', '客户不要了')).s, 200); assert.equal((await go('open', 'done')).s, 409);
  assert.equal((await staff.post('/api/order/step', { id: s, from: 'todo', to: 'doing' })).s, 409); assert.equal((await sales.post('/api/order', { ...await get(id), key: key() })).s, 409);
  assert.equal((await go('cancel', 'open')).s, 200); assert.equal((await go('open', 'done')).s, 200); assert.equal((await go('done', 'cancel')).s, 400);
  assert.ok((await viewer.ok('/api/orders?status=done')).rows.every(r => r.status === 'done'));
});
test('常用工序、示例订单只能放进空的', async () => {
  assert.equal((await staff.ok('/api/order/steps')).sample, true);
  await admin.ok('/api/order/steps', { steps: ['甲', '乙'] }); assert.deepEqual(await staff.ok('/api/order/steps'), { steps: ['甲', '乙'], sample: false }); assert.equal((await admin.post('/api/order/steps', { steps: ['甲', '甲'] })).s, 400);
  assert.equal((await admin.post('/api/orders/demo')).s, 409); const n = (await admin.ok('/api/orders')).rows.length; await admin.ok('/api/orders/demo/clear', {}); assert.equal((await admin.ok('/api/orders')).rows.length, n);
});
test('通知：拖期是红的，三天内是黄的', async () => {
  const d = { all: async () => [{ id: 1, no: 'DD1', title: 'a', due: day(-2), name: '客' }, { id: 2, no: 'DD2', title: 'b', due: day(3), name: '客' }] };
  const r = await notices(d, { role: 'viewer' }); assert.deepEqual(r.map(x => x.level), ['danger', 'warning']); assert.equal(r[0].hash, '#orders/1'); assert.deepEqual(await notices(d, { role: 'x' }), []);
});

test('从询价到发货的六大步：自动算，补记能盖过去也能去掉，别人只能看', async () => {
  const o = (await admin.ok('/api/orders')).rows.find(r => r.status === 'open'), at = async (c = admin) => Object.fromEntries((await c.ok('/api/order?id=' + o.id)).stages.map(s => [s.k, s]));
  const a = await at(); assert.deepEqual(Object.keys(a), ['ask', 'quote', 'sure', 'stuff', 'make', 'ship']); assert.equal(a.sure.st, 'done'); assert.ok(a.sure.who && a.sure.ts);
  const put = (c, x) => c.post('/api/order/stage', { id: o.id, stage: 'stuff', day: '2026-01-02', who: '示例员工', note: '', ...x });
  assert.equal((await put(staff, {})).s, 200); const b = (await at(viewer)).stuff; assert.deepEqual([b.st, b.who, b.day, b.hand], ['done', '示例员工', '2026-01-02', true]);
  assert.equal((await put(viewer, {})).s, 403); for (const x of [{ stage: 'toString' }, { day: '2999-01-01' }, { who: '' }, { id: 99999999 }]) assert.ok((await put(staff, x)).s >= 400);
  assert.equal((await put(staff, { del: true })).s, 200); assert.equal((await put(staff, { del: true })).s, 409); assert.equal((await at()).stuff.hand, undefined);
  const logs = (await admin.ok('/api/order?id=' + o.id)).logs.map(l => l.act); assert.ok(logs.includes('补记') && logs.includes('去掉补记'));
});
