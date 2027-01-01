// SPDX-License-Identifier: AGPL-3.0-only
// 登录规矩：动态码多久问一次，登录保持多久：npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PASS, boot, codeAt } from './helper.mjs';

const { Client, dir, team } = await boot(), { admin, staff, sales } = await team();
const file = path.join(dir, readdirSync(dir, { recursive: true }).find(f => /D1DatabaseObject[\\/][0-9a-f]+\.sqlite$/.test(f)));
const sql = (q, ...a) => { const x = new DatabaseSync(file); try { return x.prepare(q).all(...a); } finally { x.close(); } };
const H = 3600e3, secret = admin.secret, clean = () => { sql('DELETE FROM tries'); sql('UPDATE users SET otp_step=0'); };
const login = async (c, otp) => { clean(); return (await c.login('老板', PASS, undefined, otp)).s; };
const DEF = { staff: { stay: 336, idle: 0, otp: 24 }, admin: { stay: 12, idle: .5, otp: 24 } }, set = (w, k, v) => ({ ...DEF, [w]: { ...DEF[w], [k]: v } });

test('同一台设备填对过动态码，24 小时内只要密码；换设备、过了时间、改密码、被踢都要再填', async () => {
  const c = new Client(); assert.equal(await login(c), 401); assert.equal(await login(c, codeAt(secret, 0)), 200); assert.equal(await login(c), 200); assert.equal((await c.ok('/api/me')).name, '老板');
  assert.equal(await login(new Client()), 401); // 别的设备
  const fake = new Client(); fake.jar = { '__Host-kucun-dev': 'x'.repeat(43) }; assert.equal(await login(fake), 401);
  sql('UPDATE devices SET otp=otp-?', 23 * H); assert.equal(await login(c), 200); sql('UPDATE devices SET otp=otp-?', 2 * H); assert.equal(await login(c), 401); // 没再问的那次不往后延
  assert.equal(await login(c, codeAt(secret, 0)), 200); sql('UPDATE devices SET otp=?', Date.now() + H); assert.equal(await login(c), 401); // 时间在以后的不算数
  assert.equal(await login(c, codeAt(secret, 0)), 200); clean(); const bad = await c.login('老板', 'wrong ' + PASS); assert.equal(bad.s, 401); assert.equal(bad.o.otp, undefined);
  assert.equal(await login(c), 200); const me = (await admin.ok('/api/sessions')).sessions.find(s => s.name === '老板' && !s.me); await admin.ok('/api/session/kick', { id: me.id, made: me.made }); assert.equal(await login(c), 401);
  assert.equal(await login(c, codeAt(secret, 0)), 200); await c.ok('/api/password', { old: await c.pass('老板', PASS), pass: c.fresh('老板', PASS) }); assert.equal(await login(c), 401);
  assert.equal(await login(admin, codeAt(secret, 0)), 200);
});
test('免填动态码登录，不算跳过“确认是本人”的规矩；设成每次都问就每次都问', async () => {
  clean(); await admin.ok('/api/rules', set('admin', 'otp', 0)); assert.equal(await login(admin), 401); assert.equal(await login(admin, codeAt(secret, 0)), 200); clean(); await admin.ok('/api/rules', DEF);
  assert.equal(await login(admin, codeAt(secret, 0)), 200); assert.equal(await login(admin), 200); // 只凭密码进来的，要紧的事还要确认
  for (const [u, x] of [['/api/rules', DEF], ['/api/session/kick', { id: 1, made: 1 }], ['/api/user', { name: 'x', role: 'staff' }]]) assert.equal((await admin.post(u, x)).o.need, 'sure');
  assert.ok((await admin.ok('/api/audit?act=login')).rows.some(r => /24 小时内填过动态码，没再问/.test(r.detail)));
  sql('UPDATE sessions SET sure=0'); const r = await admin.post('/api/rules', DEF); assert.equal(r.s, 403); assert.equal(r.o.need, 'sure'); sql('UPDATE sessions SET sure=?', Date.now());
});
test('登录保持多久、多久没用退出：改短了，已经登录的也算；员工和管理员互不影响；乱填的拦下', async () => {
  const live = async c => (await c.get('/api/me')).s, age = (who, k, h) => sql(`UPDATE sessions SET ${k}=? WHERE user=(SELECT id FROM users WHERE name=?)`, Date.now() - h * H, who);
  age('staff', 'made', 20); age('staff', 'seen', 9); age('sales', 'seen', 7); assert.equal(await live(staff), 200); assert.equal(await live(sales), 200);
  age('staff', 'seen', 9); await admin.ok('/api/rules', set('staff', 'idle', 8)); assert.equal(await live(staff), 401); await admin.ok('/api/rules', DEF); assert.equal(await live(staff), 401); // 改回长的，退出了的不会活过来
  clean(); await staff.login('staff', PASS); age('staff', 'made', 20); await admin.ok('/api/rules', set('staff', 'stay', 12)); assert.equal(await live(staff), 401); assert.equal(await live(admin), 200); await admin.ok('/api/rules', DEF);
  age('sales', 'seen', 9); assert.equal(await live(sales), 401); age('老板', 'seen', 1); assert.equal(await live(admin), 401); age('老板', 'seen', 0); assert.equal(await live(admin), 200);
  for (const x of [{}, set('admin', 'stay', 9999), set('admin', 'stay', 72), set('admin', 'otp', 72), set('admin', 'idle', 0), set('staff', 'otp', '24'), set('staff', 'otp', -1), { ...DEF, admin: null }]) assert.equal((await admin.post('/api/rules', x)).s, 400);
  clean(); await staff.login('staff', PASS); assert.equal((await staff.get('/api/rules')).s, 403); assert.equal((await staff.post('/api/rules', DEF)).s, 403); assert.ok((await admin.ok('/api/audit?act=user')).rows.some(r => r.act === '改登录规矩' && /员工登录保持从 336 小时改成 12 小时/.test(r.detail)));
});
test('改权限、按网络踢、重新开动态码以后都重新问；规矩读坏了按默认的算', async () => {
  const otpOf = name => sql('SELECT max(d.otp) n FROM devices d JOIN users u ON u.id=d.user WHERE u.name=?', name)[0].n, mark = name => sql('UPDATE devices SET otp=? WHERE user=(SELECT id FROM users WHERE name=?)', Date.now(), name);
  clean(); assert.equal((await staff.login('staff', PASS)).s, 200); const u = (await admin.ok('/api/users')).users.find(x => x.name === 'staff'); mark('staff');
  await admin.ok('/api/user', { id: u.id, role: 'sales', off: false }); assert.equal(otpOf('staff'), 0);
  clean(); assert.equal((await sales.login('sales', PASS)).s, 200); mark('sales'); const s = (await admin.ok('/api/sessions')).sessions.find(x => x.name === 'sales'); assert.ok(s);
  sql("UPDATE sessions SET ip4='203.0.113.9', ip6='' WHERE rowid=?", s.id); await admin.ok('/api/session/kick', { id: s.id, made: s.made, net: true }); assert.equal(otpOf('sales'), 0);
  for (const bad of ['坏的', '{"admin":{"stay":9999,"idle":"x","otp":9999}}', '{"admin":null}']) { sql("INSERT INTO meta(k,v) VALUES('login_rules',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", bad); assert.deepEqual((await admin.ok('/api/rules')).rules, DEF); }
  sql("DELETE FROM meta WHERE k='login_rules'"); assert.ok((await admin.ok('/api/notices')).rows.some(n => n.title === '登录规矩被改过'));
  sql("INSERT INTO notice_read(user,id,ts,gone) VALUES((SELECT id FROM users WHERE name='老板'),'recovery',?,1) ON CONFLICT(user,id) DO UPDATE SET ts=excluded.ts, gone=1", Date.now() - 8 * 24 * H);
  await admin.ok('/api/notices/read', { ids: ['recovery'] }); assert.ok((await admin.ok('/api/notices')).rows.some(n => n.id === 'recovery' && n.read));
});
test('只凭密码登录后改密码也要先确认；猜动态码的次数清不掉；填对后旧记号作废；退出时可以忘掉这台', async () => {
  const c = new Client(), plain = o => c.login('老板', PASS, undefined, o), KEY = '__Host-kucun-dev'; clean(); assert.equal((await plain(codeAt(secret, 0))).s, 200); assert.equal((await plain()).s, 200);
  assert.equal((await c.post('/api/password', { old: await c.pass('老板', PASS), pass: c.fresh('老板', PASS) })).o.need, 'sure');
  clean(); for (let i = 0; i < 9; i++) assert.equal((await plain('000000')).s, 401); assert.equal((await plain()).s, 200); await plain('000000'); assert.equal((await plain('000000')).s, 429);
  clean(); const old = { ...c.jar }; assert.equal((await plain(codeAt(secret, 0))).s, 200); assert.notEqual(c.jar[KEY], old[KEY]); const thief = new Client(); thief.jar = { [KEY]: old[KEY] }; assert.equal(await login(thief), 401); assert.equal(await login(c), 200);
  await c.ok('/api/logout', { forget: true }); assert.equal(await login(c), 401);
});
test('同一个浏览器里换别的账号填码，猜管理员动态码的次数也不从头算', async () => {
  const c = new Client(); clean(); await sales.login('sales', PASS); await sales.otp('sales'); clean(); assert.equal((await c.login('老板', PASS, undefined, codeAt(secret, 0))).s, 200); clean(); await c.login('sales', PASS, undefined, codeAt(sales.secret, 0));
  clean(); for (let i = 0; i < 9; i++) assert.equal((await c.login('老板', PASS, undefined, '000000')).s, 401);
  sql('UPDATE users SET otp_step=0'); assert.equal((await c.login('sales', PASS, undefined, codeAt(sales.secret, 0))).s, 200); assert.equal((await c.login('老板', PASS, undefined, '000000')).s, 401); assert.equal((await c.login('老板', PASS, undefined, '000000')).s, 429);
});
