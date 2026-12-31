// SPDX-License-Identifier: GPL-2.0-only
// 客户、询价、图纸：node --test test/crm.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, key } from './helper.mjs';

const { team } = await boot();
const { admin, staff, sales, viewer } = await team();
let cust;

test('客户：重复提交只记一次，名称不能重，没权限的人只看到名称', async () => {
  const c = { key: key(), name: '示例客户甲', contact: '示例联系人', phone: '000-0000', address: '示例地址' };
  const r = await Promise.all([1, 2, 3].map(() => sales.ok('/api/customer', c))); assert.equal(new Set(r.map(x => x.id)).size, 1); cust = r[0].id;
  assert.equal((await sales.post('/api/customer', { ...c, key: key() })).o.field, 'name');
  assert.equal((await staff.post('/api/customer', c)).s, 403);
  for (const who of [staff, viewer]) assert.deepEqual((await who.ok('/api/customers')).rows, [{ id: cust, name: '示例客户甲', off: false }]);
  assert.equal((await sales.ok('/api/customers?q=' + encodeURIComponent('客户'))).rows[0].open, 0); assert.equal((await sales.ok('/api/customers?q=%25')).rows.length, 0);
});
