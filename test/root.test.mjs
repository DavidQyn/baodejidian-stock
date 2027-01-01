// SPDX-License-Identifier: AGPL-3.0-only
// root、管理员向 root 申请、root 移交
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PASS, boot, key } from './helper.mjs';

const { Client, dir, join, team } = await boot(), { admin: root, staff, sales, recovery } = await team();
const file = path.join(dir, readdirSync(dir, { recursive: true }).find(f => /D1DatabaseObject[\\/][0-9a-f]+\.sqlite$/.test(f)));
const sql = (q, ...a) => { const x = new DatabaseSync(file); try { return x.prepare(q).all(...a); } finally { x.close(); } };
const add = async name => { await root.ok('/api/user', { name, role: 'admin', pass: root.fresh(name, 'first ' + PASS) }); const c = await join(name, 'first ' + PASS); await c.otp(name); return c; };
const a = await add('甲'), b = await add('乙'), id = n => sql('SELECT id FROM users WHERE name=?', n)[0].id, rootsNow = () => sql("SELECT name FROM users WHERE root=1 ORDER BY id").map(u => u.name);
const ask = (c, route, x = {}) => c.post('/api/asks', { route, why: '测试', ...x }), rows = async c => (await c.ok('/api/asks')).rows;

test('第一个账号就是 root；管理员、安全设置、恢复码、恢复备份只有 root 能动', async () => {
  assert.deepEqual(rootsNow(), ['老板']); assert.equal((await root.ok('/api/me')).root, true); assert.equal((await a.ok('/api/me')).root, false); assert.ok(!(await a.ok('/api/data')).me.caps.includes('root'));
  const rules = (await a.ok('/api/rules')).rules; for (const [u, x] of [['/api/rules', rules], ['/api/recovery/new', {}], ['/api/recovery/ok', {}], ['/api/restore', { backup: 'x' }], ['/api/paper/company', { name: 'x' }], ['/api/asks/decide', { id: 1, ok: true }], ['/api/root/ask', { kind: 'give', to: id('乙') }], ['/api/root/quit', {}], ['/api/root/drop', {}], ['/api/root/cancel', {}]]) assert.equal((await a.post(u, x)).s, 403, u);
  for (const x of [{ name: '丙', role: 'admin', pass: a.fresh('丙', PASS) }, { id: id('乙'), role: 'staff' }, { id: id('乙'), role: 'admin', off: true }, { id: id('乙'), role: 'admin', pass: a.fresh('乙', PASS) }, { id: id('乙'), role: 'admin', otpReset: true }, { id: id('老板'), role: 'admin', pass: a.fresh('老板', PASS) }, { id: id('staff'), role: 'admin' }]) assert.equal((await a.post('/api/user', x)).s, 403, JSON.stringify(x));
  assert.equal((await a.post('/api/user', { id: id('甲'), role: 'staff' })).s, 400); for (const c of [staff, sales]) for (const u of ['/api/asks', '/api/root']) assert.equal((await c.get(u)).s, 403);
  await a.ok('/api/user', { name: '小工', role: 'viewer', pass: a.fresh('小工', PASS) }); await a.ok('/api/user', { id: id('小工'), role: 'viewer', pass: a.fresh('小工', 'again ' + PASS) }); // 建员工、重设员工密码照常
  const s = (await a.ok('/api/sessions')).sessions.find(x => x.name === '老板'); assert.equal((await a.post('/api/session/kick', { id: s.id, made: s.made })).s, 403); assert.equal((await a.post('/api/session/kick', { id: s.id, made: s.made, net: true })).s, 403);
  assert.equal((await new Client().post('/api/recover', { name: '甲', recovery, pass: a.fresh('甲', PASS) })).s, 404); // 恢复码只能救 root
});
test('申请：批准只对本人、这件事、一次；内容以批准时存的为准', async () => {
  const x = { id: id('staff'), role: 'viewer', off: false }, no = await a.post('/api/user', x); assert.equal(no.s, 403); assert.equal(no.o.need, 'ask'); assert.match(no.o.say, /staff.*仓管改成只看/);
  assert.equal((await ask(a, 'POST /api/user', { b: x, why: '' })).s, 400); assert.equal((await ask(a, 'POST /api/rules')).s, 400); assert.equal((await ask(a, 'constructor')).s, 400); assert.equal((await ask(root, 'POST /api/user', { b: x })).s, 400); assert.equal((await ask(a, 'POST /api/user', { b: { id: id('乙'), role: 'staff' } })).s, 400);
  await a.ok('/api/asks', { route: 'POST /api/user', b: { ...x, pass: '不该存' }, why: '转岗' }); assert.equal((await ask(a, 'POST /api/user', { b: x })).s, 409); assert.ok(!sql('SELECT args FROM asks')[0].args.includes('不该存'));
  const r = (await rows(root))[0]; assert.equal(r.state, 'wait'); assert.equal((await rows(b)).length, 0); assert.match((await root.ok('/api/notices')).rows.find(n => n.id === 'ask:' + r.id).text, /转岗/);
  assert.equal((await a.post('/api/asks/run', { id: r.id })).s, 409); assert.equal((await a.post('/api/asks/decide', { id: r.id, ok: true })).s, 403); await root.ok('/api/asks/decide', { id: r.id, ok: true, reply: '好' }); assert.equal((await root.post('/api/asks/decide', { id: r.id, ok: false })).s, 409);
  assert.equal((await b.post('/api/asks/run', { id: r.id })).s, 409); assert.equal((await a.post('/api/user', x)).s, 403); assert.ok((await a.ok('/api/notices')).rows.some(n => n.id === `ask:${r.id}:ok`));
  const two = await Promise.all([1, 2, 3].map(() => a.post('/api/asks/run', { id: r.id, b: { id: id('sales'), role: 'viewer' } }))); assert.equal(two.filter(q => q.s === 200).length, 1); assert.equal(sql("SELECT role FROM users WHERE name='staff'")[0].role, 'viewer'); assert.equal(sql("SELECT role FROM users WHERE name='sales'")[0].role, 'sales');
  assert.equal((await rows(a))[0].state, 'used'); assert.ok(sql("SELECT 1 x FROM audit WHERE act='执行申请' AND user='甲' AND detail LIKE '%老板批准'").length);
});
test('申请：情况变了、过期、拒绝、撤回、停用以后都不能用', async () => {
  const x = { id: id('sales'), role: 'staff', off: false }, go = async () => { await a.ok('/api/asks', { route: 'POST /api/user', b: x, why: '测试' }); const i = (await rows(a))[0].id; return i; }, ok = i => root.ok('/api/asks/decide', { id: i, ok: true }), run = i => a.post('/api/asks/run', { id: i });
  let i = await go(); await root.ok('/api/asks/decide', { id: i, ok: false }); assert.equal((await run(i)).s, 409);
  i = await go(); sql('UPDATE asks SET ts=ts-? WHERE id=?', 73 * 3600e3, i); assert.equal((await root.post('/api/asks/decide', { id: i, ok: true })).s, 409); assert.equal((await rows(a))[0].state, 'late');
  i = await go(); await ok(i); sql('UPDATE asks SET at=at-? WHERE id=?', 25 * 3600e3, i); assert.equal((await run(i)).s, 409);
  i = await go(); await ok(i); assert.equal((await b.post('/api/asks/cancel', { id: i })).s, 409); await a.ok('/api/asks/cancel', { id: i }); assert.equal((await run(i)).s, 409);
  i = await go(); await ok(i); await root.ok('/api/user', { id: id('sales'), role: 'viewer' }); assert.equal((await run(i)).s, 409); assert.equal((await rows(a))[0].state, 'off'); await root.ok('/api/user', { id: id('sales'), role: 'sales' });
  i = await go(); await ok(i); await root.ok('/api/user', { id: id('甲'), role: 'admin', off: true }); assert.equal((await rows(root))[0].state, 'off'); await root.ok('/api/user', { id: id('甲'), role: 'admin', off: false }); sql('DELETE FROM tries');
  const r = await a.login('甲', PASS); assert.equal(r.o.otp, true); sql("UPDATE users SET otp_step=0"); const { codeAt } = await import('./helper.mjs'); assert.equal((await a.login('甲', PASS, undefined, codeAt(a.secret))).s, 200); assert.equal((await run(i)).s, 409);
});
test('备份：批准一次能下完整一份，别人和下一次都不行；封网络要批准', async () => {
  const no = await a.get('/api/backup'); assert.equal(no.o.need, 'ask'); assert.equal((await a.get('/api/backup?pass=AAAA')).s, 403); assert.equal((await a.get('/api/backup?next=AAAA')).s, 409); assert.equal((await staff.get('/api/asks')).s === 200, false);
  await a.ok('/api/asks', { route: 'GET /api/backup', why: '存档' }); const i = (await rows(a))[0].id; await root.ok('/api/asks/decide', { id: i, ok: true }); const g = await a.ok('/api/asks/run', { id: i }); let all = g.part, next = g.next; while (next) { const r = await a.ok('/api/backup?next=' + encodeURIComponent(next)); all += r.part; next = r.next; }
  assert.ok(all.split('\n').length > 3); assert.equal((await b.get('/api/backup?pass=' + encodeURIComponent(g.pass))).s, 403); assert.equal((await b.get('/api/backup?next=' + encodeURIComponent(g.next))).s, 409); assert.equal((await a.get('/api/backup')).s, 403); await a.ok('/api/backup?pass=' + encodeURIComponent(g.pass)); await root.ok('/api/backup');
  assert.equal((await a.get('/api/backups/part?at=5&n=1')).o.need, 'ask');
  const V = '203.0.113.9', w = new Client(); sql('DELETE FROM tries'); const pass = await w.pass('小工', 'again ' + PASS); assert.equal((await w.go('POST', '/api/login', { name: '小工', pass }, { 'CF-Connecting-IP': V })).s, 200);
  const s = (await a.ok('/api/sessions')).sessions.find(x => x.ip4 === V), x = { id: s.id, made: s.made, net: true, hours: 24 }; assert.equal((await a.post('/api/session/kick', { ...x, at: ['1.1.1.1'], approved: true })).o.need, 'ask');
  await a.ok('/api/asks', { route: 'POST /api/session/kick', b: x, why: '陌生人' }); const k = (await rows(a))[0]; assert.match(k.say, /203\.0\.113\.9.*小工/); await root.ok('/api/asks/decide', { id: k.id, ok: true }); sql('DELETE FROM sessions WHERE rowid=?', s.id); await a.ok('/api/asks/run', { id: k.id }); assert.deepEqual(sql('SELECT net FROM blocks').map(r => r.net), [V]);
});
test('读联系方式：从哪里开始读都留记录；管理员删图纸要申请', async () => {
  sql('DELETE FROM tries'); const c = new Client(); assert.equal((await c.login('sales', PASS)).s, 200);
  for (const q of ['-1', '0.5', '999']) { sql("DELETE FROM alerts WHERE kind='contacts'"); const n = () => sql("SELECT count(*) n FROM audit WHERE act='读取全部客户联系方式'")[0].n, had = n(); await c.ok('/api/contacts?after=' + q); assert.equal(n(), had + 1, q); }
  const cust = (await c.ok('/api/customer', { name: '示例图纸厂', key: key() })).id; sql("INSERT INTO drawings(id,customer,no,user,ts) VALUES(77,?,'T-77','x',1)", cust); const no = await a.post('/api/drawing/delete', { id: 77 }); assert.equal(no.o.need, 'ask'); assert.match(no.o.say, /T-77.*示例图纸厂/);
  await a.ok('/api/asks', { route: 'POST /api/drawing/delete', b: { id: 77 }, why: '传错了' }); const i = (await rows(a))[0].id; await root.ok('/api/asks/decide', { id: i, ok: true }); await a.ok('/api/asks/run', { id: i }); assert.equal(sql('SELECT 1 x FROM drawings').length, 0);
});
test('root：加第二个、最多两个、去掉、退出、最后一个不能退', async () => {
  const say = (c, u, x = {}) => c.post('/api/root/' + u, x); assert.equal((await say(root, 'quit')).s, 409); assert.equal((await say(root, 'ask', { kind: 'add', to: id('sales') })).s, 409); assert.equal((await say(root, 'ask', { kind: 'add', to: id('老板') })).s, 400);
  await root.ok('/api/root/ask', { kind: 'add', to: id('甲') }); assert.equal((await say(root, 'ask', { kind: 'add', to: id('乙') })).s, 409); assert.equal((await say(b, 'answer', { ok: true })).s, 404); assert.deepEqual(rootsNow(), ['老板']); await a.ok('/api/root/answer', { ok: false }); assert.equal((await say(a, 'answer', { ok: true })).s, 404);
  await root.ok('/api/root/ask', { kind: 'add', to: id('甲') }); sql("UPDATE meta SET v=json_set(v,'$.ts',v->>'$.ts'-90000000) WHERE k='root_ask'"); assert.equal((await say(a, 'answer', { ok: true })).s, 404); await root.ok('/api/root/ask', { kind: 'add', to: id('甲') });
  const r = await Promise.all([say(a, 'answer', { ok: true }), say(a, 'answer', { ok: true })]); assert.ok(r.some(x => x.s === 200)); assert.deepEqual(rootsNow(), ['老板', '甲']); assert.equal((await say(root, 'ask', { kind: 'add', to: id('乙') })).s, 409);
  for (const x of [{ role: 'staff' }, { role: 'admin', off: true }, { role: 'admin', pass: a.fresh('甲', PASS) }, { role: 'admin', otpReset: true }]) assert.equal((await root.post('/api/user', { id: id('甲'), ...x })).s, 403); // root 之间不能直接动
  await root.ok('/api/root/ask', { kind: 'drop', to: id('甲') }); assert.equal((await say(root, 'drop')).s, 409); await a.ok('/api/root/answer', { ok: false }); assert.equal(rootsNow().length, 2);
  await root.ok('/api/root/ask', { kind: 'drop', to: id('甲') }); sql("UPDATE meta SET v=json_set(v,'$.ts',v->>'$.ts'-90000000) WHERE k='root_ask'"); assert.equal((await say(a, 'drop')).s, 404); const { recovery: c2 } = await root.ok('/api/root/drop', {}); assert.deepEqual(rootsNow(), ['老板']); assert.equal((await say(a, 'quit')).s, 403); assert.ok(c2 && c2 !== recovery);
  await root.ok('/api/root/ask', { kind: 'add', to: id('甲') }); await a.ok('/api/root/answer', { ok: true }); const q = await Promise.all([say(a, 'quit'), say(root, 'quit')]); assert.equal(q.filter(x => x.s === 200).length, 1); assert.equal(rootsNow().length, 1);
  if (rootsNow()[0] === '甲') { await a.ok('/api/root/ask', { kind: 'give', to: id('老板') }); await root.ok('/api/root/answer', { ok: true }); }
});
test('移交：对方答应才算，原来的 root 马上变管理员，旧恢复码作废；没有 root 时恢复码能找回', async () => {
  await root.ok('/api/root/ask', { kind: 'give', to: id('乙') }); await root.ok('/api/root/cancel', {}); assert.equal((await b.post('/api/root/answer', { ok: true })).s, 404); const { recovery: was } = await root.ok('/api/recovery/new', {});
  await root.ok('/api/root/ask', { kind: 'give', to: id('乙') }); const { recovery: now } = await b.ok('/api/root/answer', { ok: true }); assert.deepEqual(rootsNow(), ['乙']); assert.equal((await root.ok('/api/me')).root, false); assert.equal((await root.post('/api/recovery/new', {})).s, 403); assert.equal((await root.post('/api/asks/decide', { id: 1, ok: true })).s, 403);
  assert.ok((await root.ok('/api/notices')).rows.some(n => n.id.startsWith('alert:root:'))); await root.ok('/api/customers'); const x = new Client(); sql('DELETE FROM tries'); assert.equal((await x.post('/api/recover', { name: '乙', recovery: was, pass: x.fresh('乙', PASS) })).s, 400); assert.equal((await x.post('/api/recover', { name: '老板', recovery: now, pass: x.fresh('老板', PASS) })).s, 404);
  await x.ok('/api/recover', { name: '乙', recovery: now, pass: x.fresh('乙', PASS) }); assert.deepEqual(rootsNow(), ['乙']); sql('UPDATE users SET root=0'); await x.ok('/api/recover', { name: '老板', recovery: now, pass: x.fresh('老板', PASS) }); assert.deepEqual(rootsNow(), ['老板']);
});
let yi;
test('root 自己走了以后旧恢复码马上停用；路上的恢复请求不算；换码会提醒另一位', async () => {
  sql('DELETE FROM tries'); sql('UPDATE users SET otp_step=0'); const boss = new Client(); assert.equal((await boss.login('老板', PASS)).s, 200); await boss.otp('老板'); yi = new Client(); assert.equal((await yi.login('乙', PASS)).s, 200); await yi.otp('乙');
  const { recovery: code } = await boss.ok('/api/recovery/new', {}), x = new Client(), save = (name, recovery) => x.post('/api/recover', { name, recovery, pass: x.fresh(name, PASS) });
  await boss.ok('/api/root/ask', { kind: 'add', to: id('乙') }); await yi.ok('/api/root/answer', { ok: true }); assert.deepEqual(rootsNow().sort(), ['乙', '老板'].sort());
  await yi.ok('/api/root/quit', {}); assert.equal((await save('老板', code)).s, 403); await boss.ok('/api/recovery/ok', {}); assert.ok((await boss.ok('/api/notices')).rows.some(n => n.id === 'recovery')); // 没换新的以前，点了“抄好了”也一直提醒
  await boss.ok('/api/root/ask', { kind: 'add', to: id('乙') }); await yi.ok('/api/root/answer', { ok: true }); const { recovery: two } = await yi.ok('/api/recovery/new', {}); await yi.ok('/api/recovery/ok', {}); assert.ok((await boss.ok('/api/notices')).rows.some(n => /乙重新生成了恢复码/.test(n.text)));
  await boss.ok('/api/root/ask', { kind: 'drop', to: id('乙') }); await yi.ok('/api/root/answer', { ok: true }); assert.equal((await save('老板', two)).s, 403); assert.deepEqual(rootsNow(), ['老板']);
  const { recovery: three } = await boss.ok('/api/recovery/new', {}); await boss.ok('/api/recovery/ok', {}); assert.ok(!(await boss.ok('/api/notices')).rows.some(n => n.id === 'recovery')); assert.equal((await save('乙', three)).s, 404); assert.equal((await save('老板', three)).s, 200);
});
test('申请：root 能收回批准；走了的 root 批过的作废；对方没回应前不能踢他；成为 root 时别处的登录都退出', async () => {
  sql('DELETE FROM tries'); sql('UPDATE users SET otp_step=0'); const boss = new Client(); assert.equal((await boss.login('老板', PASS)).s, 200); await boss.otp('老板'); await boss.ok('/api/user', { name: '戊', role: 'admin', pass: boss.fresh('戊', 'first ' + PASS) }); const wu = await join('戊', 'first ' + PASS); await wu.otp('戊');
  const go = async () => { await wu.ok('/api/asks', { route: 'GET /api/backup', why: '测试' }); return (await rows(wu))[0].id; }, ok = (c, i) => c.ok('/api/asks/decide', { id: i, ok: true }), state = async i => (await rows(wu)).find(r => r.id === i).state;
  let i = await go(); await ok(boss, i); await boss.ok('/api/asks/cancel', { id: i }); assert.equal(await state(i), 'off'); assert.equal((await wu.post('/api/asks/run', { id: i })).s, 409); assert.ok(sql("SELECT 1 x FROM audit WHERE act='收回批准' AND detail LIKE '戊：%'").length);
  sql("UPDATE users SET otp_step=0"); sql('DELETE FROM tries'); const { codeAt } = await import('./helper.mjs'), far = new Client(); assert.equal((await far.login('乙', PASS, undefined, codeAt(yi.secret))).s, 200);
  await boss.ok('/api/root/ask', { kind: 'add', to: id('乙') }); await yi.ok('/api/root/answer', { ok: true }); assert.equal((await far.get('/api/me')).s, 401); assert.equal((await yi.ok('/api/me')).root, true);
  i = await go(); await ok(yi, i); await boss.ok('/api/root/ask', { kind: 'drop', to: id('乙') }); const s = (await boss.ok('/api/sessions')).sessions.find(x => x.name === '乙'); assert.equal((await boss.post('/api/session/kick', { id: s.id, made: s.made })).s, 409);
  sql('UPDATE sessions SET sure=0 WHERE user=?', id('乙')); await yi.ok('/api/root/refuse', {}); assert.equal(rootsNow().length, 2); sql('UPDATE sessions SET sure=?', Date.now()); await yi.ok('/api/root/quit', {}); assert.equal(await state(i), 'off'); assert.equal((await wu.post('/api/asks/run', { id: i })).s, 409);
});
