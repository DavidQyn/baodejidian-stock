// SPDX-License-Identifier: AGPL-3.0-only
// 自动备份：一段一段存、中途有人改就重来、能下载、能恢复
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helper.mjs';

test('自动备份', async () => {
  const a = await boot(), { admin, staff, recovery } = await a.team();
  assert.equal((await staff.get('/api/backups')).s, 403); assert.equal((await staff.post('/api/backups')).s, 403); assert.equal((await staff.get('/api/backups/part?at=1&n=0')).s, 403);
  assert.deepEqual((await admin.ok('/api/backups')).list, []); assert.equal((await admin.post('/api/backups')).s, 409); // 空的不备份
  await staff.ok('/api/item', { code: 'D-1', name: '示例料', unit: '件' });
  let r = await admin.ok('/api/backups', {}); assert.ok(r.more); await staff.ok('/api/item', { code: 'D-2', name: '第二种', unit: '件' });
  while (r.more) r = await admin.ok('/api/backups', {}); assert.equal(r.changed, true); assert.deepEqual((await admin.ok('/api/backups')).list, []);
  do r = await admin.ok('/api/backups', {}); while (r.more); assert.ok(r.at); const [x] = (await admin.ok('/api/backups')).list; assert.equal(x.at, r.at); assert.equal(x.by, '老板'); assert.ok(x.until > Date.now() + 180 * 864e5); // 这个月第一份留半年
  let all = ''; for (let n = 0; n < x.parts; n++) all += (await admin.ok(`/api/backups/part?at=${x.at}&n=${n}`)).part;
  assert.ok(!all.includes('D-1')); assert.equal((await admin.get(`/api/backups/part?at=${x.at}&n=${x.parts}`)).s, 404); assert.equal((await admin.get('/api/backups/part?at=1&n=0')).s, 404); assert.equal((await admin.get('/api/backups/part?at=x&n=0')).s, 400);
  const b = await (await boot()).team(); await b.admin.ok('/api/restore', { backup: all, recovery }); assert.deepEqual((await b.admin.ok('/api/data')).items.map(i => i.code).sort(), ['D-1', 'D-2']);
  const acts = (await admin.ok('/api/audit')).rows.map(z => z.act); assert.ok(acts.includes('手动备份到云端') && acts.includes('下载云端备份'));
  do r = await admin.ok('/api/backups', {}); while (r.more); assert.ok(r.until < Date.now() + 16 * 864e5); // 第二份只留 15 天
});
test('定时任务：一天做一份', async () => {
  const a = await boot(), { admin, staff } = await a.team(); await staff.ok('/api/item', { code: 'D-1', name: '示例料', unit: '件' });
  for (let i = 0; i < 12; i++) await a.cron();
  const { list } = await admin.ok('/api/backups'); assert.equal(list.length, 1); assert.equal(list[0].by, ''); assert.equal((await admin.ok('/api/audit')).rows.filter(z => z.act === '自动备份').length, 1);
});
