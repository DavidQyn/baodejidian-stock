// SPDX-License-Identifier: GPL-2.0-only
// 登录和库存接口：npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { boot, key, readBackup, writeBackup } from './helper.mjs';

const { Client } = await boot(); let recovery;
const admin = new Client(), staff = new Client(), out = new Client();
const qty = async (code, c = admin) => (await c.ok('/api/data')).items.find(i => i.code === code)?.qty;
const doc = (type, item, n, more = {}) => ({ key: key(), type, kind: type === 'in' ? '采购入库' : '生产领料', date: '2026-01-05', lines: [{ item, qty: String(n), batch: '' }], ...more });

test('第一次使用：安装码不对不能建，建好后不能再建', async () => {
  assert.deepEqual(await admin.ok('/api/status'), { ready: true, setup: true, locked: false, old: false });
  const pass = admin.fresh('老板', 'correct horse 1');
  assert.equal((await admin.post('/api/setup', { code: 'nope', name: '老板', pass })).s, 403);
  ({ recovery } = await admin.ok('/api/setup', { code: 'setup-code-123', name: '老板', pass })); assert.match(recovery, /^([0-9A-HJKMNP-TV-Z]{5}(-|$)){6}$/);
  assert.equal((await out.post('/api/setup', { code: 'setup-code-123', name: 'x', pass })).s, 409);
  assert.equal((await admin.ok('/api/data')).me.role, 'admin');
});
test('没登录、权限不够、别的网站提交，都要拒绝', async () => {
  for (const u of ['/api/data', '/api/moves', '/api/items.csv', '/api/backup', '/api/users']) assert.equal((await out.get(u)).s, 401, u);
  assert.equal((await admin.post('/api/cats', { cats: ['a'] }, { Origin: 'https://evil.example' })).s, 403);
  for (const [n, role] of [['小王', 'staff'], ['看看', 'viewer']]) await admin.ok('/api/user', { name: n, role, pass: admin.fresh(n, 'abcdefghij') });
  assert.equal((await staff.login('小王', 'abcdefghij', 'admin')).s, 403);
  assert.equal((await staff.login('小王', 'abcdefghij', 'staff')).s, 200);
  assert.equal((await staff.get('/api/users')).s, 403); assert.equal((await staff.get('/api/backup')).s, 403);
  const v = new Client(); await v.login('看看', 'abcdefghij', 'staff'); assert.equal((await v.post('/api/item', { code: 'A', name: 'a', unit: '件' })).s, 403);
});
test('入库、出库、不够不能出、重复提交只记一次', async () => {
  const { id } = await staff.ok('/api/item', { code: 'A-1', name: '料', unit: 'kg' });
  assert.equal((await staff.post('/api/item', { code: 'a-1', name: '料', unit: 'kg' })).o.field, 'code');
  const d = doc('in', id, 10.5), r = await Promise.all([1, 2, 3, 4].map(() => staff.ok('/api/doc', d)));
  assert.equal(new Set(r.map(x => x.no)).size, 1); assert.equal(r[0].no, 'RK20260105-001'); assert.equal(await qty('A-1'), 10.5);
  const bad = await staff.post('/api/doc', doc('out', id, 10.501)); assert.equal(bad.s, 409); assert.equal(bad.o.item, id); assert.equal(await qty('A-1'), 10.5);
  assert.equal((await staff.post('/api/doc', { ...doc('out', id, 6), lines: [{ item: id, qty: '6' }, { item: id, qty: '6' }] })).s, 409); assert.equal(await qty('A-1'), 10.5);
});
test('20 个人同时领料，不会领超，单号不重', async () => {
  const { id } = await staff.ok('/api/item', { code: 'B-1', name: '板', unit: '张' }); await staff.ok('/api/doc', doc('in', id, 12));
  const r = await Promise.all(Array.from({ length: 20 }, () => staff.post('/api/doc', doc('out', id, 1))));
  const good = r.filter(x => x.s === 200); assert.equal(good.length, 12); assert.equal(new Set(good.map(x => x.o.no)).size, 12); assert.ok(r.every(x => x.s === 200 || x.s === 409)); assert.equal(await qty('B-1'), 0);
});
test('冲销只能一次；盘点时有人动过要重盘', async () => {
  const { id } = await staff.ok('/api/item', { code: 'C-1', name: '件', unit: '件' }); await staff.ok('/api/doc', doc('in', id, 5)); const m = (await staff.ok('/api/moves?item=' + id)).rows[0];
  const c = { key: key(), lines: [{ item: id, book: 4, actual: '3' }] }; assert.equal((await staff.post('/api/count', c)).s, 409); await staff.ok('/api/count', { key: key(), lines: [{ item: id, book: 5, actual: '3' }] });
  assert.equal((await staff.post('/api/void', { key: key(), doc: m.doc, note: '错了' })).s, 409); // 只剩 3，退不回 5
  await staff.ok('/api/doc', doc('in', id, 9)); const v = await Promise.all([1, 2].map(() => staff.post('/api/void', { key: key(), doc: m.doc, note: '错了' }))); assert.deepEqual(v.map(x => x.s).sort(), [200, 409]); assert.equal(await qty('C-1'), 7);
  assert.equal((await staff.post('/api/item/off', { id, off: true })).s, 409); assert.equal((await staff.post('/api/item/delete', { id })).s, 409);
});
test('导入、导出防公式、备份和恢复要对得上', async () => {
  const rows = [{ code: 'D-1', name: '=1+1', unit: '件', qty: '3.25' }, { code: 'D-2', name: '乙"b', unit: '件' }], k = key();
  assert.equal((await staff.post('/api/import', { key: key(), rows: [...rows, { code: 'd-1', name: 'x', unit: '件' }] })).s, 400); assert.equal(await qty('D-1'), undefined);
  assert.equal((await staff.ok('/api/import', { key: k, rows })).n, 2); assert.equal((await staff.ok('/api/import', { key: k, rows })).again, true); assert.equal(await qty('D-1'), 3.25);
  const csv = await staff.ok('/api/items.csv'); assert.match(csv, /"'=1\+1"/); assert.match(csv, /"乙""b"/); assert.match(csv, /,3\.25,/); assert.match(await staff.ok('/api/moves.csv?q=RK'), /采购入库/);
  const backup = await admin.ok('/api/backup'), file = readBackup(backup, recovery); assert.ok(!backup.includes('D-1')); assert.ok(!/pass|"norm"/.test(JSON.stringify(file.parts))); assert.equal((await admin.post('/api/restore', { backup })).s, 409);
  const fresh = await boot(), { admin: a2 } = await fresh.team(); assert.equal((await a2.post('/api/restore', { backup })).o.need, 'recovery'); assert.equal((await a2.post('/api/restore', { backup, recovery: recovery.replace(/^./, c => (c === '7' ? '8' : '7')) })).s, 400);
  await a2.ok('/api/restore', { backup, recovery: recovery.toLowerCase().replaceAll('-', ' ') });
  const before = (await admin.ok('/api/data')).items, now = (await a2.ok('/api/data')).items; assert.deepEqual(now, before);
  assert.deepEqual((await a2.ok('/api/moves')).rows, (await admin.ok('/api/moves')).rows);
  const f3 = await boot(), { admin: a3 } = await f3.team(), lines = backup.split('\n'), x = file.parts.find(p => p.table === 'items');
  for (const cut of [lines.slice(0, -2), lines.toSpliced(2, 1), lines.with(2, lines[3]).with(3, lines[2])]) assert.equal((await a3.post('/api/restore', { backup: cut.join('\n'), recovery })).s, 400);
  x.rows[0][x.cols.indexOf('qty')] += 1; assert.equal((await a3.post('/api/restore', { backup: writeBackup(file), recovery })).s, 400); assert.equal((await a3.ok('/api/data')).items.length, 0);
});
test('动态码：开启后要填，同一个码不能用两次；试太多次会锁', async () => {
  const s = new Client(); await admin.ok('/api/user', { name: 'otp人', role: 'sales', pass: admin.fresh('otp人', 'abcdefghij') }); await s.login('otp人', 'abcdefghij', 'staff');
  const { secret } = await s.ok('/api/otp/new', { pass: await s.pass('otp人', 'abcdefghij') }); const B = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', bits = [...secret].map(c => B.indexOf(c).toString(2).padStart(5, '0')).join(''), raw = Buffer.from(bits.match(/.{8}/g).map(x => parseInt(x, 2)));
  const code = n => { const m = Buffer.alloc(8); m.writeUInt32BE(Math.floor(Date.now() / 30000) + n, 4); const h = createHmac('sha1', raw).update(m).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0'); };
  await s.ok('/api/otp/on', { code: code(0) }); const l = new Client(), r = await l.login('otp人', 'abcdefghij', 'staff'); assert.equal(r.s, 401); assert.equal(r.o.otp, true);
  assert.equal((await l.login('otp人', 'abcdefghij', 'staff', code(0))).s, 401); assert.equal((await l.login('otp人', 'abcdefghij', 'staff', code(1))).s, 200); assert.equal((await l.login('otp人', 'abcdefghij', 'staff', code(1))).s, 401);
  const x = new Client(); let last; for (let i = 0; i < 10; i++) last = await x.login('小王', 'wrong' + i, 'staff'); assert.equal(last.s, 429);
});
