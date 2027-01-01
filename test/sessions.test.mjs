// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, PASS } from './helper.mjs';

test('在线设备：两种地址都记，按设备踢、按网络踢、封了不能登录', async () => {
  const a = await boot(), { admin, staff, sales, viewer } = await a.team(), from = (c, ip) => c.go('GET', '/api/me', null, { 'CF-Connecting-IP': ip }), list = async () => (await admin.ok('/api/sessions')).sessions;
  const V4 = '203.0.113.7', V6 = '2001:db8:1:2:aaaa::1', by = (l, n) => l.find(s => s.name === n);
  for (const u of ['/api/sessions']) assert.equal((await staff.get(u)).s, 403); for (const u of ['/api/session/kick', '/api/block/del']) assert.equal((await staff.post(u, { id: 1, ip: V4 })).s, 403, u);
  await from(staff, V4); await from(staff, V6); await from(sales, '2001:db8:1:2:bbbb::9'); await from(viewer, '::ffff:198.51.100.4');
  let l = await list(), s = by(l, 'staff'); assert.equal(l.length, 4); assert.equal(s.ip4, V4); assert.equal(s.ip6, V6); assert.equal(by(l, 'viewer').ip4, '198.51.100.4'); assert.ok(by(l, '老板').me); assert.ok(!JSON.stringify(l).includes('hash'));
  // 一台
  assert.equal((await admin.post('/api/session/kick', { id: by(l, '老板').id, made: by(l, '老板').made })).s, 409); assert.equal((await admin.post('/api/session/kick', { id: by(l, 'viewer').id, made: 1 })).s, 404);
  await admin.ok('/api/session/kick', { id: by(l, 'viewer').id, made: by(l, 'viewer').made }); assert.equal((await viewer.get('/api/me')).s, 401);
  // 同一段 IPv6 的两台；两种地址一起封，换另一种也进不来
  const st = by(await list(), 'staff'), net = (x, hours = 24) => ({ id: x.id, made: x.made, net: true, hours }); assert.equal((await admin.post('/api/session/kick', net(st, 5))).s, 400); assert.equal((await admin.post('/api/session/kick', { net: true, ip: V4 })).s, 400);
  assert.equal((await admin.ok('/api/session/kick', net(st))).n, 2); assert.equal((await staff.get('/api/me')).s, 401); assert.equal((await sales.get('/api/me')).s, 401); assert.equal((await admin.get('/api/me')).s, 200);
  const c = new a.Client(), login = async ip => c.go('POST', '/api/login', { name: 'staff', pass: await c.pass('staff', PASS), as: 'staff' }, { 'CF-Connecting-IP': ip, 'Content-Type': 'application/json', Origin: a.base });
  assert.equal((await login('2001:db8:1:2:cccc::3')).s, 403); assert.equal((await login(V4)).s, 403); assert.equal((await login('2001:db8:1:3::3')).s, 200); assert.equal((await from(c, V6)).s, 401); // 拿着登录状态走进被封的网络，也不行
  const { blocks } = await admin.ok('/api/sessions'); assert.equal(blocks.length, 2); for (const b of blocks) await admin.ok('/api/block/del', { net: b.net }); assert.equal((await from(c, V6)).s, 200);
  // 不能把自己、别的管理员锁在外面
  await from(admin, V6); await from(c, V4); const mate = by(await list(), 'staff'), own = by(await list(), '老板'); for (const x of [mate, own]) assert.equal((await admin.post('/api/session/kick', net(x), { 'CF-Connecting-IP': V4 })).s, 409); assert.equal((await admin.go('POST', '/api/session/kick', net(mate, 0), { 'CF-Connecting-IP': V4 })).o.n, 1); assert.equal((await admin.get('/api/me')).s, 200);
});
test('浏览器报的地址：单独存，只改自己这台，不能拿来踢人；封的时候也算自己的网络', async () => {
  const { admin, staff } = await (await boot()).team(), say = (c, ips) => c.post('/api/session/addr', { ips }), V4 = '203.0.113.9', row = async n => (await admin.ok('/api/sessions')).sessions.find(s => s.name === n);
  for (const ips of [null, 'x', [], ['<b>'], [V4, V4, V4], [5]].filter(x => x?.length !== 0)) assert.equal((await say(staff, ips)).s, 400, JSON.stringify(ips));
  await staff.ok('/api/session/addr', { ips: [V4, '2001:DB8::5'] }); const s = await row('staff'); assert.equal(s.say4, V4); assert.equal(s.say6, '2001:db8::5'); assert.notEqual(s.ip4, V4); assert.equal((await row('老板')).say4, '');
  // 没有被服务器看到过的地址，踢不着；管理员的浏览器报过的，封不了
  await admin.ok('/api/session/addr', { ips: ['198.51.100.9'] }); await staff.go('GET', '/api/me', null, { 'CF-Connecting-IP': '198.51.100.9' }); const x = await row('staff'); assert.equal((await admin.post('/api/session/kick', { id: x.id, made: x.made, net: true, hours: 24 })).s, 409);
  for (const ip of ['999.1.1.1', ':::/64', ':::', '1:2', '1.2.3.4.', '12345::']) assert.equal((await say(staff, [ip])).s, 400, ip);
});
test('用恢复码重设成功，封掉的网络全解开', async () => {
  const a = await boot(), { admin, staff, recovery } = await a.team(), V = '203.0.113.50'; for (const ip of ['2001:db8:50::1', V]) await staff.go('GET', '/api/me', null, { 'CF-Connecting-IP': ip }); // 两种都报：有的机器上本机地址是 IPv6，会和管理员算成同一个网络
  const s = (await admin.ok('/api/sessions')).sessions.find(x => x.name === 'staff'); await admin.ok('/api/session/kick', { id: s.id, made: s.made, net: true, hours: 24 });
  const c = new a.Client(), go = (u, b) => c.go('POST', u, b, { 'CF-Connecting-IP': V }), pass = await c.pass('老板', 'next ' + PASS); assert.equal((await go('/api/login', { name: '老板', pass, as: 'admin' })).s, 403);
  assert.equal((await go('/api/recover', { name: '老板', recovery, pass: c.fresh('老板', 'next ' + PASS) })).s, 200); assert.equal((await go('/api/login', { name: '老板', pass: await c.pass('老板', 'next ' + PASS), as: 'admin' })).s, 200);
});
