// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { boot } from './helper.mjs';

const { team } = await boot(), { admin, staff, sales } = await team(), S = (await sales.ok('/api/data')).me.name, A = (await admin.ok('/api/data')).me.name;
const { id: customer } = await sales.ok('/api/customer', { name: '示例客户甲', key: randomUUID() }), add = (c = sales) => c.ok('/api/enquiry', { title: '示例外框', customer, key: randomUUID() });
const get = id => sales.ok('/api/enquiry?id=' + id), notes = async (c, id) => (await c.ok('/api/notices')).rows.filter(n => n.hash === '#enquiries/' + id), log = async no => (await admin.ok('/api/audit?q=' + no)).rows.map(r => [r.user, r.act, r.detail.replace(no, '')]), own = (c, id, from, to) => c.post('/api/enquiry/owner', { id, from, to });

test('谁录的归谁，别的同事看到已接手；放回去以后大家都收到', async () => {
  const { id, no } = await add(); assert.equal((await get(id)).owner, S); assert.deepEqual(await notes(sales, id), []); assert.equal((await notes(admin, id))[0].title, `${S}已接手`);
  assert.equal((await own(sales, id, S, '')).s, 200); for (const c of [sales, admin]) assert.equal((await notes(c, id))[0].title, '有询价等人接手'); assert.ok(!(await staff.ok('/api/notices')).rows.some(n => n.hash === '#enquiries/' + id));
  const r = await Promise.all([own(sales, id, '', S), own(admin, id, '', A)]); assert.deepEqual(r.map(x => x.s).sort(), [200, 409]); assert.match(r.find(x => x.s === 409).o.error, /已经接手了/);
  const win = r[0].s === 200 ? S : A; assert.equal((await get(id)).owner, win); assert.deepEqual((await log(no)).map(x => x.slice(0, 2)), [[win, '接手询价'], [S, '放回询价'], [S, '新增询价']]);
});
test('转给同事：只有负责人和管理员能转，对方会收到', async () => {
  const { id, no } = await add(admin); assert.equal((await own(sales, id, A, S)).s, 403); assert.equal((await own(staff, id, A, S)).s, 403); assert.equal((await own(admin, id, A, '没有这个人')).s, 409); assert.equal((await own(admin, id, S, '')).s, 409);
  const st = (await staff.ok('/api/data')).me.name; assert.equal((await own(admin, id, A, st)).s, 409); assert.deepEqual(new Set((await sales.ok('/api/enquiry/people')).names), new Set([S, A]));
  assert.equal((await own(admin, id, A, S)).s, 200); assert.equal((await notes(sales, id))[0].title, `${A}把一条询价转给您`); assert.deepEqual((await log(no))[0], [A, '转交询价', `，${A}在办，转给${S}`]);
});
test('回复客户：记下第一次是谁、用了多久；没人接手的谁先回复归谁', async () => {
  const { id, no } = await add(); await own(sales, id, S, ''); await admin.ok('/api/follow', { enquiry: id, text: '只是备注', key: randomUUID() }); assert.equal((await get(id)).owner, '');
  const key = randomUUID(), f = { enquiry: id, text: '打过电话', replied: true, key }; await admin.ok('/api/follow', f); await admin.ok('/api/follow', f); let e = await get(id); assert.deepEqual([e.owner, e.replier], [A, A]); const at = e.replied; assert.ok(at);
  await sales.ok('/api/enquiry/status', { id, from: 'new', status: 'quoted' }); e = await get(id); assert.deepEqual([e.owner, e.replier, e.replied], [A, A, at]);
  assert.deepEqual((await log(no)).slice(0, 4), [[S, '改询价状态', '，从“新询价”改成“已报价”'], [S, '回复询价', ''], [A, '回复询价', '，收到后 0 分钟第一次回复'], [A, '接手询价', '，收到后 0 分钟']]);
});
test('提醒时间只有管理员能改', async () => {
  assert.equal((await sales.ok('/api/web/list')).late, 2); assert.equal((await sales.post('/api/enquiry/late', { hours: 4 })).s, 403); for (const hours of [0, 73, 1.5, '4', null]) assert.equal((await admin.post('/api/enquiry/late', { hours })).s, 400); await admin.ok('/api/enquiry/late', { hours: 4 }); assert.equal((await sales.ok('/api/web/list')).late, 4);
});
