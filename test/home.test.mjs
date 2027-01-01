// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { boot, key } from './helper.mjs';
import { collect } from '../src/notices.js';
import { CAPS } from '../src/lib.js';

const { Client, team } = await boot();
const { admin, staff, sales, viewer } = await team();
const all = { admin, staff, sales, viewer };
const add = (code, min, qty) => staff.ok('/api/import', { key: key(), rows: [{ code, name: '示例' + code, unit: '件', min, qty }] });
const idOf = async code => (await admin.ok('/api/data')).items.find(i => i.code === code).id;
const move = async (type, code, qty) => staff.ok('/api/doc', { key: key(), type, kind: type === 'in' ? '采购入库' : '生产领料', date: (await admin.ok('/api/data')).today, lines: [{ item: await idOf(code), qty }] });

test('总览：空库时都是 0，价格和询价只给有权限的人', async () => {
  for (const [role, c] of Object.entries(all)) {
    const h = await c.ok('/api/home');
    assert.equal(h.days.length, 30); assert.equal(h.days.at(-1).date, h.today); assert.ok(h.days.every(x => x.in === 0 && x.out === 0));
    assert.deepEqual(h.orders, { open: 0, overdue: 0, soon: 0, next: [] });
    assert.equal('enquiries' in h, CAPS[role].includes('crm'), role); assert.equal('money' in h, CAPS[role].includes('money'), role);
  }
  assert.equal((await new Client().get('/api/home')).s, 401); assert.equal((await new Client().get('/api/notices')).s, 401);
});
test('总览：数单子，冲销的不算', async () => {
  await add('A1', 10, 5); await move('in', 'A1', 1); await move('out', 'A1', 2); await move('out', 'A1', 1);
  let h = await viewer.ok('/api/home'); assert.deepEqual(h.days.at(-1), { date: h.today, in: 1, out: 2 });
  const { rows } = await staff.ok('/api/moves?type=out'); await staff.ok('/api/void', { key: key(), doc: rows[0].doc, note: '测试' });
  h = await viewer.ok('/api/home'); assert.deepEqual(h.days.at(-1), { date: h.today, in: 1, out: 1 });
});
test('通知：低库存，已读按人记，情况变了重新提醒', async () => {
  const id = await idOf('A1'), low = `low:${id}:low`, find = async (c, x) => (await c.ok('/api/notices')).rows.find(r => r.id === x);
  assert.equal((await find(viewer, low)).read, false);
  await viewer.ok('/api/notices/read', { ids: [low] }); await viewer.ok('/api/notices/read', { ids: [low] });
  assert.equal((await find(viewer, low)).read, true); assert.equal((await find(staff, low)).read, false);
  const now = (await admin.ok('/api/data')).items.find(i => i.id === id).qty; await move('out', 'A1', now);
  assert.equal(await find(viewer, low), undefined); assert.deepEqual((({ level, read, kind }) => ({ level, read, kind }))(await find(viewer, `low:${id}:out`)), { level: 'danger', read: false, kind: 'items' });
  await move('in', 'A1', 5); assert.equal((await find(viewer, low)).read, false, '旧的已读标记要清掉');
  await move('in', 'A1', 50); assert.equal(await find(viewer, low), undefined);
});
test('通知：乱填的编号不收', async () => {
  for (const ids of [undefined, [], 'x', [1], [''], ['x'.repeat(101)], Array(501).fill('x')]) assert.equal((await viewer.post('/api/notices/read', { ids })).s, 400);
});
test('通知：一个模块出错不影响别的，没权限的不给', async () => {
  const log = console.error; console.error = () => {};
  const one = (id, hash) => ({ notices: async () => [{ id, hash, level: 'info', title: id, text: '' }] });
  const modules = [{ notices() { throw new Error('坏了'); } }, { notices: async () => null }, {}, one('a', '#items/1'), one('b', '#enquiries/1'), one('c', '#orders/1'), one('d', 'https://example.com'), one('e', '#nope')];
  const run = role => collect({ d: null, env: {}, me: { role }, modules });
  try {
    const v = await run('viewer'), s = await run('sales');
    assert.equal(v.failed, true); assert.deepEqual(v.rows.map(r => r.id), ['a', 'c']); assert.deepEqual(s.rows.map(r => r.id), ['a', 'b', 'c']);
  } finally { console.error = log; }
});

test('新密码的规矩', async () => {
  const ctx = vm.createContext({ crypto, Uint8Array }); vm.runInContext(readFileSync(new URL('../public/password.js', import.meta.url), 'utf8') + ';this.t = { passRules, passMake, passLevel, checkNewPass };', ctx);
  const { passRules, passMake, passLevel, checkNewPass } = ctx.t, ok = (p, name = '示例员工') => passRules(p, name).every(r => r.ok);
  for (const p of ['short7Rk', '13800138000', '19900101199', 'password2026', 'Password!!99', 'river1234stone', 'riverdcbastone', 'riveraaaastone', 'qwertyRiver82', 'abababababab', 'BaoDe-river-82', 'bao.de.river82', '宝德的密码很长很长', '我是示例员工很长很长', 'ｐａｓｓｗｏｒｄ２０２６', '']) assert.equal(ok(p), false, p);
  assert.equal(ok('river-lisi-82kt', 'LiSi'), false); assert.equal(ok('river-stone-82kt', 'li'), true);
  for (const p of ['mango-river-58K', 'correct horse battery', 'tR7#kq9Lwm', '今天下午三点去看电影吧']) assert.equal(ok(p), true, p);
  assert.equal(checkNewPass('老板')({ pass: 'mango-river-58K', pass2: 'mango-river-58K' }).pass, undefined); assert.ok(checkNewPass()({ name: 'mango', pass: 'mango-river-58K', pass2: 'x' }).pass);
  const made = new Set(); for (let i = 0; i < 200; i++) { const p = passMake('示例'); assert.match(p, /^(\w{4}-){3}\w{4}$/); assert.ok(ok(p)); assert.equal(passLevel(p)[0], '强'); made.add(p); } assert.equal(made.size, 200);
});

test('总览：订单、询价和金额', async () => {
  const day = n => new Date(Date.now() + 8 * 3600e3 + n * 864e5).toISOString().slice(0, 10), customer = (await sales.ok('/api/customer', { name: '示例客户', key: key() })).id;
  const make = (due, lines, date = day(-20)) => sales.ok('/api/order', { key: key(), customer, title: '示例外框', ref: '', date, due, note: '', steps: [{ name: '下料' }], lines });
  await make(day(-1), [{ name: '甲', qty: '2.5', unit: '件', price: '10.10' }, { name: '乙', qty: 1, unit: '件' }]); await make(day(0), [{ name: '甲', qty: 1, unit: '件', price: '0.05' }]); await make(day(7), [{ name: '甲', qty: 1, unit: '件' }]); await make(day(8), [{ name: '甲', qty: 1, unit: '件' }]);
  const h = await sales.ok('/api/home'); assert.deepEqual({ ...h.orders, next: h.orders.next.map(x => x.due) }, { open: 4, overdue: 1, soon: 2, next: [day(-1), day(0), day(7), day(8)] });
  assert.deepEqual(h.money, { sum: 25.3, blank: 3, lines: 5 }); assert.equal(h.orders.next[0].steps, 1); assert.equal(h.orders.next[0].done, 0);
  for (const c of [staff, viewer]) { const t = JSON.stringify(await c.ok('/api/home')); assert.ok(!/money|price|25\.3|enquiries/.test(t)); }
});
