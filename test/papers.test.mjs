// SPDX-License-Identifier: GPL-2.0-only
// 合同和送货单
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, key, readBackup, writeBackup } from './helper.mjs';
import { SAMPLE, capital, lineCents } from '../src/papers.js';

test('大写金额：零的写法、角分、万和亿', () => {
  const yes = { 0: '零元整', 5: '伍分', 30: '叁角整', 35: '叁角伍分', 100: '壹元整', 1000: '壹拾元整', 1050: '壹拾元伍角整', 1005: '壹拾元零伍分', 32504: '叁佰贰拾伍元零肆分', 100505: '壹仟零伍元零伍分', 140950: '壹仟肆佰零玖元伍角整', 600714: '陆仟零柒元壹角肆分', 168032: '壹仟陆佰捌拾元叁角贰分',
    1640902: '壹万陆仟肆佰零玖元零贰分', 10000000: '壹拾万元整', 10700053: '壹拾万零柒仟元伍角叁分', 100001000: '壹佰万零壹拾元整', 10000000000: '壹亿元整', 10000000100: '壹亿零壹元整', 10000100000: '壹亿零壹仟元整', 12345678912: '壹亿贰仟叁佰肆拾伍万陆仟柒佰捌拾玖元壹角贰分', 1000000000000: '壹佰亿元整' };
  for (const [n, s] of Object.entries(yes)) assert.equal(capital(n), s, n);
});
test('金额用整数算，四舍五入到分', () => { assert.equal(lineCents(1005, 333), 335n); assert.equal(lineCents(500, 1), 1n); assert.equal(lineCents(499, 1), 0n); assert.equal(lineCents(999999999999, 99999999), 99999998999900000n); });

const { team } = await boot(); const { admin, staff, sales, viewer, recovery } = await team();
const D = '2026-01-05', left = async (id = 1) => (await admin.ok('/api/paper/new?type=delivery&order=' + id)).lines.map(l => l.left);
const qty = async id => (await admin.ok('/api/data')).items.find(i => i.id === id).qty;
const ship = (n, more = {}) => ({ key: key(), type: 'delivery', order: 1, date: D, carrier: '示例物流', driver: '示例司机', note: '', post: true, lines: [{ line: 1, qty: String(n) }], ...more });
const deal = (more = {}) => ({ key: key(), type: 'contract', order: 1, date: D, due: '2026-02-01', pay: SAMPLE.pay, terms: SAMPLE.terms, total: '1245.06', ...more });

test('准备：用恢复备份放进客户、物料和订单', async () => {
  const t = (cols, ...rows) => ({ cols, rows }), f = readBackup(await admin.ok('/api/backup'), recovery);
  f.parts = [...Object.entries({
    items: t(['id', 'code', 'name', 'unit', 'qty', 'off'], [1, 'S-1', '示例外框', '件', 0, 0], [2, 'S-2', '示例钢料', 'kg', 0, 0]),
    customers: t(['id', 'name', 'user', 'ts'], [1, '示例客户甲', '老板', 1]),
    orders: t(['id', 'no', 'customer', 'title', 'ref', 'date', 'due', 'status', 'user', 'ts', 'key'], [1, 'DD20260105-001', 1, '示例订单', 'PO-1', D, '2026-02-01', 'open', '老板', 1, 'k1'], [2, 'DD20260105-002', 1, '示例取消', '', D, D, 'cancel', '老板', 1, 'k2'], [3, 'DD20260105-003', 1, '示例缺价', '', D, D, 'open', '老板', 1, 'k3']),
    order_lines: t(['id', 'ord', 'seq', 'name', 'item', 'qty', 'unit', 'price'], [1, 1, 1, '示例外框', 1, 10000, '件', 12345], [2, 1, 2, '示例支架', null, 2500, '件', 422], [3, 2, 1, '示例', null, 1000, '件', 1], [4, 3, 1, '示例没价', null, 1000, '件', null], [5, 3, 2, '示例钢料', 2, 1000, '件', null]),
  }).map(([table, x]) => ({ table, ...x })), { end: true }]; await admin.ok('/api/restore', { backup: writeBackup(f) });
  await staff.ok('/api/doc', { key: key(), type: 'in', kind: '完工入库', date: D, lines: [{ item: 1, qty: '6' }] });
});
test('合同：金额后台算，和页面对不上就不开；示例条款有标记', async () => {
  const n = await sales.ok('/api/paper/new?type=contract&order=1'); assert.equal(n.total, 1245.05); assert.equal(n.capital, '壹仟贰佰肆拾伍元零伍分'); assert.equal(n.sample, true);
  assert.equal((await sales.post('/api/paper', deal())).s, 409);
  const b = deal({ total: '1245.05' }), r = await Promise.all([1, 2, 3].map(() => sales.ok('/api/paper', b))); assert.equal(new Set(r.map(x => x.no)).size, 1); assert.equal(r[0].no, 'HT20260105-001');
  const p = await sales.ok('/api/paper?id=' + r[0].id); assert.equal(p.body.sample, true); assert.equal(p.body.lines[0].amount, 1234.5); assert.equal(p.body.lines[1].amount, 10.55); assert.equal(p.body.terms, SAMPLE.terms);
  assert.equal((await sales.post('/api/paper', deal({ order: 2 }))).s, 409); assert.equal((await sales.post('/api/paper', deal({ order: 3 }))).s, 409);
  assert.equal((await sales.post('/api/paper', deal({ due: '2026-01-04' }))).o.field, 'due');
});
test('条款和公司资料：只有管理员能改，存库前加密，示例原文不能标成已确认', async () => {
  for (const u of ['/api/paper/company', '/api/paper/terms']) assert.equal((await sales.post(u, {})).s, 403);
  assert.equal((await admin.post('/api/paper/terms', { ...SAMPLE, ok: true })).s, 400);
  await admin.ok('/api/paper/terms', { pay: '甲付款', terms: '第一条\n第二条', ok: true }); await admin.ok('/api/paper/company', { name: '示例公司', bank: '示例账号' });
  const { id } = await sales.ok('/api/paper', deal({ total: '1245.05', pay: '甲付款', terms: '第一条\n第二条' })), p = await sales.ok('/api/paper?id=' + id);
  assert.equal(p.body.sample, false); assert.equal(p.body.company.bank, '示例账号'); assert.equal(p.body.terms, '第一条\n第二条');
  const raw = JSON.stringify(readBackup(await admin.ok('/api/backup'), recovery).parts); assert.ok(raw.includes('v1.')); assert.ok(!raw.includes('示例账号')); assert.equal(raw.split('第二条').length, 2);
});
test('权限：仓管看不到合同、价格和联系方式，只看的人什么单都看不到', async () => {
  const all = await admin.ok('/api/papers'), ht = all.rows.find(r => r.type === 'contract');
  for (const u of ['/api/papers?type=contract', '/api/paper/new?type=contract&order=1', '/api/paper/orders?type=contract']) assert.equal((await staff.get(u)).s, 403, u);
  assert.equal((await staff.get('/api/paper?id=' + ht.id)).s, 404); assert.equal((await staff.post('/api/paper', deal())).s, 403); assert.equal((await staff.post('/api/paper/void', { key: key(), id: ht.id, note: 'x' })).s, 404);
  assert.deepEqual((await staff.ok('/api/papers')).rows, []); assert.ok(!/price|amount|total|capital/.test(JSON.stringify(await staff.ok('/api/paper/new?type=delivery&order=1'))));
  for (const u of ['/api/papers', '/api/paper?id=' + ht.id, '/api/paper/new?type=delivery&order=1']) assert.ok([403, 404].includes((await viewer.get(u)).s), u); assert.equal((await viewer.post('/api/paper', ship(1))).s, 403);
});
test('送货单：已送数量和库存一起变，库存不够就都不变', async () => {
  const b = ship(4, { lines: [{ line: 1, qty: '4' }, { line: 2, qty: '1.5' }] }), r = await staff.ok('/api/paper', b); assert.equal(r.no, 'SH20260105-001'); assert.equal((await staff.ok('/api/paper', b)).no, r.no);
  assert.deepEqual(await left(), [6, 1]); assert.equal(await qty(1), 2);
  const p = await staff.ok('/api/paper?id=' + r.id); assert.ok(p.stock_no.startsWith('CK')); assert.equal(p.body.customer.hidden, true); assert.ok(!/price|amount|bank|tax/.test(JSON.stringify(p)));
  const s = await staff.post('/api/paper', ship(3)); assert.equal(s.s, 409); assert.match(s.o.error, /库存不够/); assert.deepEqual(await left(), [6, 1]); assert.equal(await qty(1), 2);
  const o = await staff.post('/api/paper', ship(7, { post: false })); assert.equal(o.s, 409); assert.equal(o.o.field, 'q1'); assert.match(o.o.error, /只剩 6/);
  assert.equal((await staff.post('/api/paper', ship(1, { lines: [{ line: 3, qty: '1' }] }))).s, 409);
});
test('带出的出库单不能单独冲销；作废送货单，数量和库存都退回', async () => {
  const p = (await staff.ok('/api/papers?type=delivery')).rows[0], m = (await staff.ok('/api/moves?q=' + p.no)).rows[0]; assert.equal(m.no, p.stock_no); assert.equal(m.ref, p.no);
  const no = await staff.post('/api/void', { key: key(), doc: m.doc, note: '试' }); assert.equal(no.s, 409); assert.match(no.o.error, /送货单/); assert.equal(await qty(1), 2);
  const k = key(), v = { key: k, id: p.id, note: '客户改期' }; await Promise.all([staff.ok('/api/paper/void', v), staff.ok('/api/paper/void', v)]);
  assert.deepEqual(await left(), [10, 2.5]); assert.equal(await qty(1), 6); assert.equal((await staff.post('/api/paper/void', { ...v, key: key() })).s, 409);
  const x = await staff.ok('/api/paper?id=' + p.id); assert.equal(x.status, 'void'); assert.equal(x.void_note, '客户改期'); assert.equal(x.body.lines[0].qty, 4);
  assert.deepEqual((await admin.ok('/api/order?id=1')).logs.map(l => l.act), ['送货单作废', '送货']);
});
test('8 个人同时开送货单，不会送超', async () => {
  const r = await Promise.all(Array.from({ length: 8 }, () => staff.post('/api/paper', ship(3, { post: false })))); assert.equal(r.filter(x => x.s === 200).length, 3); assert.ok(r.every(x => [200, 409].includes(x.s))); assert.deepEqual(await left(), [1, 2.5]);
});
test('单位和库存不同的不扣库存；作废合同', async () => {
  const { id } = await staff.ok('/api/paper', ship(1, { order: 3, lines: [{ line: 5, qty: '1' }] })); assert.equal((await staff.ok('/api/paper?id=' + id)).stock_no, null);
  const c = (await sales.ok('/api/papers?type=contract&order=1&customer=1')).rows[0]; assert.equal((await sales.post('/api/paper/void', { key: key(), id: c.id, note: '' })).o.field, 'note');
  await sales.ok('/api/paper/void', { key: key(), id: c.id, note: '重开' }); assert.equal((await sales.ok('/api/paper?id=' + c.id)).status, 'void');
});
