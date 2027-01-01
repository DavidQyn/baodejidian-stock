// SPDX-License-Identifier: AGPL-3.0-only
// 防乱试密码、要紧的事再确认、管理员不能没有：npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { network } from '../src/auth.js';
import { CODE, PASS, boot, codeAt, key } from './helper.mjs';

const { Client, base, dir, join, team } = await boot(), { admin, staff } = await team();
const file = path.join(dir, readdirSync(dir, { recursive: true }).find(f => /D1DatabaseObject[\\/][0-9a-f]+\.sqlite$/.test(f)));
const sql = (q, ...a) => { const x = new DatabaseSync(file); try { return x.prepare(q).all(...a); } finally { x.close(); } };
const sums = () => sql('SELECT (SELECT COALESCE(sum(n),0) FROM tries) n, (SELECT count(*) FROM audit) a')[0];
const from = (c, ip, name, p = 'x'.repeat(43)) => c.post('/api/login', { name, pass: p, as: 'staff' }, { 'CF-Connecting-IP': ip });

test('来源：IPv6 按前 64 位算，写法不同也算同一个', () => {
  assert.equal(network('2001:db8:1:2:3:4:5:6'), network('2001:0DB8:1:2::9')); assert.notEqual(network('2001:db8:1:2::1'), network('2001:db8:1:3::1'));
  assert.equal(network('::ffff:1.2.3.4'), '1.2.3.4'); assert.equal(network('1.2.3.4'), '1.2.3.4'); assert.equal(network('2001:db8::1'), '2001:db8:0:0::/64');
});
test('没人改过就不重读；搜很长的字、类型填错不会出错', async () => {
  const { v } = await staff.ok('/api/data'); assert.deepEqual(await staff.ok('/api/data?v=' + v), { same: true }); await staff.ok('/api/item', { code: 'R-1', name: '料', unit: '件' }); assert.equal((await staff.ok('/api/data?v=' + v)).items.length, 1);
  assert.equal((await staff.get('/api/moves?q=' + encodeURIComponent('很长的搜索内容'.repeat(10)))).s, 200); assert.equal((await staff.post('/api/doc', { key: key(), type: ['in'], kind: '采购入库', date: '2026-01-05', lines: [{ item: 1, qty: '1' }] })).s, 400);
});
test('一直乱试：锁住以后一行都不写；用过的设备照样能登录', async () => {
  const x = new Client(), first = sums(); let r; for (let i = 0; i < 40; i++) r = await from(x, '', '乱' + i); assert.equal(r.s, 429);
  const locked = sums(); assert.ok(locked.n - first.n <= 124, String(locked.n - first.n)); assert.equal(locked.a - first.a, 2); // 第一次输错、被锁，各记一次
  for (let i = 0; i < 100; i++) await from(x, '', 'staff'); assert.deepEqual(sums(), locked);
  assert.equal((await new Client().login('staff', PASS, 'staff')).s, 429); assert.equal((await staff.login('staff', PASS, 'staff')).s, 200); // staff 这台有记号
  for (let i = 0; i < 12; i++) r = await staff.login('staff', 'wrong', 'staff'); assert.equal(r.s, 429); // 有记号的也有自己的上限
  const big = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ name: 'x'.repeat(5000) }) }); assert.equal(big.status, 413);
  const before = sums(); for (let i = 0; i < 5; i++) assert.equal((await x.post('/api/setup', { code: CODE, name: 'x' })).s, 409); assert.deepEqual(sums(), before);
});
test('要紧的事：超过 10 分钟要再确认一次；太久没动要重新登录', async () => {
  sql('UPDATE sessions SET sure=0'); assert.equal((await admin.get('/api/backup')).o.need, 'sure'); assert.equal((await admin.post('/api/user', { name: 'n1', role: 'staff' })).o.need, 'sure');
  const pass = await admin.pass('老板', PASS); assert.equal((await admin.post('/api/confirm', { pass })).o.field, 'code');
  await admin.ok('/api/confirm', { pass, code: codeAt(admin.secret) }); assert.equal((await admin.post('/api/confirm', { pass, code: codeAt(admin.secret) })).s, 400); assert.equal((await admin.get('/api/backup')).s, 200);
  sql('UPDATE sessions SET seen=? WHERE user=1', Date.now() - 10 * 60e3); await admin.go('GET', '/api/data', null, { 'X-Auto': '1' }); assert.ok(sql('SELECT max(seen) s FROM sessions WHERE user=1')[0].s < Date.now() - 9 * 60e3);
  await admin.ok('/api/data'); assert.ok(sql('SELECT max(seen) s FROM sessions WHERE user=1')[0].s > Date.now() - 60e3);
});
test('管理员：改权限不会把密码换回去；最后一个停不掉；安全记录能找', async () => {
  sql('DELETE FROM tries');
  await admin.ok('/api/user', { name: '二老板', role: 'admin', pass: admin.fresh('二老板', 'first pass 1') }); const b = await join('二老板', 'first pass 1', 'admin'); await b.otp('二老板'); await b.ok('/api/confirm', { pass: await b.pass('二老板', PASS), code: codeAt(b.secret) });
  const u = (await admin.ok('/api/users')).users.find(x => x.name === 'staff'), old = sql('SELECT pass FROM users WHERE id=?', u.id)[0].pass; await admin.ok('/api/user', { id: u.id, role: 'viewer', off: false }); assert.equal(sql('SELECT pass FROM users WHERE id=?', u.id)[0].pass, old);
  const two = sql("SELECT id FROM users WHERE name='二老板'")[0].id, r = await Promise.all([admin.post('/api/user', { id: two, role: 'staff', off: false }), b.post('/api/user', { id: 1, role: 'staff', off: false })]);
  assert.ok(sql("SELECT count(*) n FROM users WHERE role='admin' AND off=0")[0].n >= 1, JSON.stringify(r.map(x => x.s)));
  const c = r[0].s === 200 ? admin : b, log = await c.ok('/api/audit?q=' + encodeURIComponent('锁 15')); assert.ok(log.rows.length && log.rows.every(x => x.act.includes('锁 15 分钟'))); const all = await c.ok('/api/audit'); assert.ok((await c.ok('/api/audit?before=' + all.rows[0].id)).rows.every(x => x.id < all.rows[0].id));
});
