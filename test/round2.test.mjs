// SPDX-License-Identifier: AGPL-3.0-only
// 提醒、动态码次数、总览大金额、搜索范围：npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PASS, boot, codeAt, key, readBackup } from './helper.mjs';

const { Client, dir, team } = await boot(), c = await team(), { admin, staff, sales } = c;
const file = path.join(dir, readdirSync(dir, { recursive: true }).find(f => /D1DatabaseObject[\\/][0-9a-f]+\.sqlite$/.test(f)));
const sql = (q, ...a) => { const x = new DatabaseSync(file); try { return x.prepare(q).all(...a); } finally { x.close(); } };
const ids = async x => (await x.ok('/api/notices')).rows.map(n => n.id);
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

test('通知：每种账号都读得全；有真数据、8 天没备份会提醒，下载完才算数', async () => {
  for (const r of ['admin', 'staff', 'sales', 'viewer']) assert.equal((await c[r].ok('/api/notices')).failed, false, r);
  assert.ok(!(await ids(admin)).includes('backup-never')); const { id } = await staff.ok('/api/item', { code: 'A', name: '料', unit: '件' });
  await staff.ok('/api/doc', { key: key(), type: 'in', kind: '采购入库', date: today, lines: [{ item: id, qty: '5' }] }); sql('UPDATE docs SET ts=ts-8*86400000');
  assert.ok((await ids(admin)).includes('backup-never')); assert.ok(!(await ids(staff)).includes('backup-never')); 
  const a = await admin.ok('/api/backup'); assert.ok(a.next); await admin.ok('/api/backup?next=' + encodeURIComponent(a.next)); assert.ok((await ids(admin)).includes('backup-never')); // 只下了一半
  assert.equal((await admin.get('/api/backup?next=' + encodeURIComponent(a.next.slice(0, 40) + (a.next[40] === 'x' ? 'y' : 'x') + a.next.slice(41)))).s, 409); assert.equal((await admin.get('/api/backup?next=items')).s, 409);
  await admin.backup(); assert.ok(!(await ids(admin)).some(x => x.startsWith('backup')));
});
test('密码对、动态码错：提醒管理员，没用过的设备一天最多 30 次，用过的不受影响', async () => {
  sql('DELETE FROM tries'); const x = new Client(), pass = await x.pass('老板', PASS), go = () => x.post('/api/login', { name: '老板', pass, as: 'admin', otp: '000000' }); assert.equal((await go()).s, 401);
  assert.ok((await ids(admin)).some(n => n.startsWith('alert:code:1'))); let last;
  for (let i = 0; i < 40; i++) { if (i % 9 === 8) sql('UPDATE tries SET t=t-16*60000'); last = await go(); } assert.equal(last.s, 429); assert.match(last.o.error, /今天/);
  sql('UPDATE tries SET t=t-16*60000'); const y = new Client(); assert.equal((await y.login('老板', PASS, 'admin', codeAt(admin.secret, 1))).s, 429);
  y.jar = { '__Host-kucun-dev': 'x'.repeat(43) }; assert.equal((await y.login('老板', PASS, 'admin', codeAt(admin.secret, 1))).s, 429);
  sql('DELETE FROM tries'); for (let i = 0; i < 25; i++) await x.post('/api/login', { name: '老板', pass, as: 'admin' }); assert.ok(sql('SELECT max(n) n FROM tries')[0].n >= 9);
});
test('走错入口、恢复码用过、公司资料改过，都有提醒；改密码后提醒消掉', async () => {
  sql('DELETE FROM tries'); await new Client().login('sales', PASS, 'admin'); assert.ok((await ids(sales)).some(n => n.startsWith('alert:door'))); assert.ok(!(await ids(staff)).some(n => n.startsWith('alert')));
  await sales.ok('/api/password', { old: await sales.pass('sales', PASS), pass: sales.fresh('sales', 'other pass 12') }); assert.ok(!(await ids(sales)).some(n => n.startsWith('alert')));
  sql('UPDATE sessions SET sure=0'); assert.equal((await admin.post('/api/paper/company', { name: '示例' })).o.need, 'sure'); await admin.ok('/api/recovery/ok', {}); sql('UPDATE sessions SET sure=?', Date.now()); await admin.ok('/api/paper/company', { name: '示例' }); assert.ok((await ids(admin)).some(n => n.startsWith('alert:company')));
});
test('大金额不会让总览打不开；类型填错、物料刚被删，都给说得清的提示', async () => {
  const { id } = await sales.ok('/api/customer', { key: key(), name: '示例甲' });
  for (const k of [1, 2]) sql("INSERT INTO orders(no,customer,title,date,due,user,ts,key) VALUES(?,?,'大',?,?,'x',1,?)", 'DD' + k, id, today, today, 'big' + k), sql("INSERT INTO order_lines(ord,seq,name,qty,unit,price) SELECT id,1,'件',999999999000,'件',9000000 FROM orders WHERE key=?", 'big' + k);
  assert.ok((await sales.ok('/api/home')).money.sum > 1e14);
  assert.equal((await sales.post('/api/order/status', { id: 1, from: ['open'], to: 'done' })).s, 400); assert.equal((await staff.post('/api/order/step', { id: 1, from: ['todo'], to: 'doing' })).s, 400);
  const r = await staff.post('/api/doc', { key: key(), type: 'in', kind: '采购入库', date: today, lines: [{ item: 9999, qty: '1' }] }); assert.equal(r.s, 409); assert.match(r.o.error, /找不到/);
});
test('搜文字先看最近 3000 条，全搜要另外点', async () => {
  sql("INSERT INTO lines(id,doc,item,qty,after,batch) SELECT 5000,doc,item,1,1,'' FROM lines LIMIT 1"); const q = '/api/moves?q=' + encodeURIComponent('料');
  const a = await staff.ok(q), b = await staff.ok(q + '&all=1'); assert.equal(a.near, true); assert.equal(b.rows.length, a.rows.length + 1);
});
test('下载备份时有人改数据：这份作废，重新下载的是全的', async () => {
  const o = await admin.ok('/api/backup'); await staff.ok('/api/item', { code: 'NEW', name: '新料', unit: '件' });
  const at = sql("SELECT v FROM meta WHERE k='backup_at'")[0].v; let r = o; while (r.next) r = await admin.ok('/api/backup?next=' + encodeURIComponent(r.next));
  assert.equal(r.changed, true); assert.equal(sql("SELECT v FROM meta WHERE k='backup_at'")[0].v, at);
  assert.ok(readBackup(await admin.backup(), c.recovery).parts.find(p => p.table === 'items').rows.some(x => x.includes('NEW')));
});
test('停在动态码那一步：按账号算次数，一天记一条', async () => {
  sql('DELETE FROM tries'); const pass = await staff.pass('老板', PASS), one = i => new Client().post('/api/login', { name: '老板', pass, as: 'admin' }, { 'CF-Connecting-IP': `10.0.0.${i}` });
  for (let i = 0; i < 45; i++) await one(i); assert.equal((await one(99)).s, 429); assert.equal(sql("SELECT count(*) n FROM audit WHERE act='登录没完成'")[0].n, 1);
});
