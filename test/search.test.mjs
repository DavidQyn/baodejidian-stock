// SPDX-License-Identifier: AGPL-3.0-only
// 全站搜索：按权限给，加密的搜不到
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, key } from './helper.mjs';

test('全站搜索：各类都能搜到，没权限的不出来，联系人电话搜不到，通配符当普通字', async () => {
  const { team, Client } = await boot(), { admin, staff, sales, viewer } = await team(), t = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10), find = async (c, q) => Object.fromEntries((await c.ok('/api/search?q=' + encodeURIComponent(q))).groups.map(g => [g.kind, g.rows.map(r => r.t)]));
  const cust = (await sales.ok('/api/customer', { name: '示例搜索厂', contact: '张三示例', phone: '13900001111', key: key() })).id; await sales.ok('/api/enquiry', { customer: cust, title: '外框_50% 件', key: key() });
  await sales.ok('/api/order', { customer: cust, title: '外框订单', ref: 'PO-778', date: t, due: t, steps: [{ name: '切' }], lines: [{ name: '外框', qty: 2, unit: '件', price: '10' }], key: key() });
  const a = await find(sales, '示例搜索'); assert.deepEqual(Object.keys(a).sort(), ['customers', 'enquiries', 'orders']); assert.deepEqual((await find(sales, 'po-778 搜索')).orders, ['外框订单']); assert.deepEqual(await find(sales, 'po-778 没有的'), {});
  assert.deepEqual(Object.keys(await find(staff, '示例搜索')), ['orders']); assert.deepEqual(Object.keys(await find(viewer, '外框')), ['orders']);
  for (const q of ['张三', '13900001111']) assert.deepEqual(await find(admin, q), {}); assert.deepEqual(await find(sales, '框_5'), { enquiries: ['外框_50% 件'] }); assert.deepEqual(await find(sales, '外_单'), {});
  assert.equal((await admin.get('/api/search?q=')).s, 400); assert.equal((await new Client().get('/api/search?q=a')).s, 401);
});
