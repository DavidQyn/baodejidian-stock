// SPDX-License-Identifier: GPL-2.0-only
// 主密钥、恢复码、加密内容：npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PASS, boot, codeAt, key, readBackup, writeBackup } from './helper.mjs';

const one = await boot(), { admin, staff, sales, recovery } = await one.team(); let two, last, code = recovery;
const file = path.join(one.dir, readdirSync(one.dir, { recursive: true }).find(f => /D1DatabaseObject[\\/][0-9a-f]+\.sqlite$/.test(f)));
const peek = sql => { const x = new DatabaseSync(file, { readOnly: true }); try { return x.prepare(sql).all(); } finally { x.close(); } };
const count = () => peek("SELECT (SELECT count(*) FROM audit) a, (SELECT count(*) FROM tries) b, (SELECT count(*) FROM sessions) c, (SELECT count(*) FROM customers) d, (SELECT v FROM meta WHERE k='vault') e")[0];

test('恢复码没确认会提醒；只有管理员能重新生成，旧的作废', async () => {
  assert.ok((await admin.ok('/api/notices')).rows.some(n => n.id === 'recovery')); assert.ok(!(await sales.ok('/api/notices')).rows.some(n => n.id === 'recovery'));
  await admin.ok('/api/recovery/ok', {}); assert.ok(!(await admin.ok('/api/notices')).rows.some(n => n.id === 'recovery'));
  assert.equal((await staff.post('/api/recovery/new', {})).s, 403);
  code = (await admin.ok('/api/recovery/new', {})).recovery; assert.notEqual(code, recovery);
  const c = new one.Client(); assert.equal((await c.post('/api/recover', { recovery, name: '老板', pass: c.fresh('老板', 'new password 1') })).s, 400);
});
test('换一把主密钥重新打开', async t => {
  const { id } = await sales.ok('/api/customer', { key: key(), name: '示例甲', phone: '示例电话1' }); await sales.ok('/api/customer', { key: key(), name: '示例乙', phone: '示例电话2' });
  await one.stop(); const before = count(); two = await boot({ dir: one.dir, pepper: 'another-Pepper-9876543210-zyxwvuts' });
  await t.test('主密钥不对：什么都不让做，一行都不写；用恢复码接上后，密码和数据都还在', async () => {
    const s = new two.Client(); s.jar = { ...sales.jar }; assert.equal((await s.ok('/api/status')).locked, true);
    for (const [m, u, b] of [['GET', '/api/data'], ['GET', '/api/customers'], ['POST', '/api/customer', { name: 'x', key: key() }], ['POST', '/api/salt', { name: '老板' }], ['POST', '/api/login', { name: '老板', pass: 'x'.repeat(43), as: 'admin' }], ['POST', '/api/setup', { code: 'setup-code-123' }], ['POST', '/api/logout', {}], ['POST', '/api/recovery/new', {}]]) assert.equal((await s.go(m, u, b)).s, 503, u);
    assert.equal((await s.post('/api/recover', { recovery })).s, 400); assert.deepEqual(count(), before);
    await s.ok('/api/recover', { recovery: code }); assert.equal((await s.ok('/api/status')).locked, false);
    assert.equal((await s.ok('/api/customer?id=' + id)).customer.phone, '示例电话1'); assert.equal((await new two.Client().login('老板', PASS, 'admin', codeAt(admin.secret))).s, 200);
  });
  await t.test('管理员忘了密码：用恢复码重设，别的设备都退出；员工账号不能这样改', async () => {
    const old = new two.Client(), c = new two.Client(); assert.equal((await old.login('老板', PASS, 'admin', codeAt(admin.secret, 1))).s, 200);
    assert.equal((await c.post('/api/recover', { recovery: code, name: 'staff', pass: c.fresh('staff', 'new password 1') })).s, 404);
    await c.ok('/api/recover', { recovery: code, name: '老板', pass: c.fresh('老板', 'new password 1') }); assert.equal((await old.get('/api/data')).s, 401);
    assert.equal((await c.login('老板', PASS, 'admin')).s, 401); assert.equal((await c.login('老板', 'new password 1', 'admin')).s, 200); assert.equal((await c.get('/api/data')).o.need, 'otp'); await c.otp('老板', 'new password 1'); last = c; const n = (await c.ok('/api/notices')).rows.map(x => x.id); assert.ok(n.includes('recovery') && n.some(x => x.startsWith('alert:recover')) && n.some(x => x.startsWith('alert:rewrap')), n.join());
  });
  await t.test('两个客户的密文对调，会报错，不会显示成别人的', async () => {
    const f = readBackup(await last.ok('/api/backup'), code), t = f.parts.find(p => p.table === 'customers'), i = t.cols.indexOf('phone_x');
    [t.rows[0][i], t.rows[1][i]] = [t.rows[1][i], t.rows[0][i]];
    const { admin: b } = await (await boot()).team(); await b.ok('/api/restore', { backup: writeBackup(f), recovery: code }); assert.equal((await b.get('/api/customer?id=1')).s, 500); assert.equal((await b.get('/api/customers')).s, 200);
  });
});
