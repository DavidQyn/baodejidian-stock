// SPDX-License-Identifier: AGPL-3.0-only
// 通知：标已读、只从自己的列表里删、事情过去又出现时再来一条
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, key } from './helper.mjs';

test('通知删除：只影响自己；再标已读不会回来；解决以后又不足，会再提醒', async () => {
  const { staff, admin } = await (await boot()).team(), list = async c => (await c.ok('/api/notices')).rows.filter(r => r.id.startsWith('low:')), today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const { id } = await staff.ok('/api/item', { code: 'A', name: '料', unit: '件', min: '10' }), move = (type, kind, qty) => staff.ok('/api/doc', { key: key(), type, kind, date: today, lines: [{ item: id, qty }] });
  await move('in', '采购入库', '5'); const [n] = await list(staff); assert.equal(n.read, false);
  await staff.ok('/api/notices/read', { ids: [n.id] }); assert.equal((await list(staff))[0].read, true);
  await staff.ok('/api/notices/read', { ids: [n.id], gone: true }); assert.deepEqual(await list(staff), []); assert.equal((await list(admin)).length, 1);
  await staff.ok('/api/notices/read', { ids: [n.id] }); assert.deepEqual(await list(staff), []);
  await move('in', '采购入库', '10'); assert.deepEqual(await list(staff), []); await move('out', '生产领料', '8'); assert.equal((await list(staff))[0].read, false);
});
