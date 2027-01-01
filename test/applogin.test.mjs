// SPDX-License-Identifier: AGPL-3.0-only
// 桌面版快速登录：正常走一遍，和各种拿错、过期、截走的情形
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PASS, boot } from './helper.mjs';

const { Client, dir, team } = await boot(), { admin, staff, viewer } = await team();
const file = path.join(dir, readdirSync(dir, { recursive: true }).find(f => /D1DatabaseObject[\\/][0-9a-f]+\.sqlite$/.test(f)));
const sql = (q, ...a) => { const x = new DatabaseSync(file); try { return x.prepare(q).all(...a); } finally { x.close(); } };
const pair = () => { const verifier = randomBytes(32).toString('base64url'); return { verifier, proof: createHash('sha256').update(verifier).digest('hex') }; };
const allow = async (c, p) => (await c.ok('/api/app/allow', { proof: p.proof })).code;
const login = (code, verifier, c = new Client()) => c.post('/api/app/login', { code, verifier }).then(r => ({ ...r, c }));

test('允许以后能登录，身份对，记进安全记录，码只能用一次', async () => {
  for (const [who, name] of [[staff, 'staff'], [viewer, 'viewer'], [admin, '老板']]) {
    const p = pair(), code = await allow(who, p), r = await login(code, p.verifier); assert.equal(r.s, 200, JSON.stringify(r.o)); assert.equal((await r.c.ok('/api/me')).name, name);
    assert.match(r.h.getSetCookie().join(), /__Host-kucun=.*HttpOnly; Secure; SameSite=Strict/); assert.equal((await login(code, p.verifier)).s, 401);
  }
  assert.equal(sql("SELECT count(*) n FROM audit WHERE act='允许桌面版登录'")[0].n, 3); assert.equal(sql("SELECT count(*) n FROM audit WHERE act='登录' AND detail LIKE '桌面版%'")[0].n, 3); assert.equal(sql('SELECT count(*) n FROM app_codes')[0].n, 0);
});
test('码和随机数要对得上；拿错一次，码就作废；数据库里没有原样的码', async () => {
  const p = pair(), code = await allow(staff, p); assert.ok(!JSON.stringify(sql('SELECT * FROM app_codes')).includes(code));
  assert.equal((await login(code, pair().verifier)).s, 401); assert.equal((await login(code, p.verifier)).s, 401);
  for (const [a, b] of [[undefined, undefined], ['x', 'y'], [randomBytes(32).toString('base64url'), p.verifier], [[code], p.verifier], [code, p.proof]]) assert.equal((await login(a, b)).s, 401);
});
test('过期、又点了一次、允许它的浏览器退出了、账号停用了，都不行', async () => {
  let p = pair(), code = await allow(staff, p); sql('UPDATE app_codes SET exp=? RETURNING 1', Date.now() - 1); assert.equal((await login(code, p.verifier)).s, 401);
  p = pair(); code = await allow(staff, p); const q = pair(), next = await allow(staff, q); assert.equal((await login(code, p.verifier)).s, 401); assert.equal((await login(next, q.verifier)).s, 200);
  const again = new Client(); assert.equal((await again.login('staff', PASS, 'staff')).s, 200); p = pair(); code = await allow(again, p); await again.ok('/api/logout', {}); assert.equal((await login(code, p.verifier)).s, 401);
  p = pair(); code = await allow(viewer, p); sql("UPDATE users SET off=1 WHERE name='viewer' RETURNING 1"); assert.equal((await login(code, p.verifier)).s, 401);
});
test('换来的登录不算刚确认过本人，绕几圈也一样', async () => {
  const old = Date.now() - 3 * 3600e3, sure = id => sql('SELECT sure FROM sessions WHERE user=(SELECT id FROM users WHERE name=?) ORDER BY rowid DESC LIMIT 1', id)[0].sure; let p = pair();
  sql("UPDATE sessions SET sure=? WHERE user=(SELECT id FROM users WHERE name='staff') RETURNING 1", old); let r = await login(await allow(staff, p), p.verifier); assert.equal(r.s, 200); assert.equal(sure('staff'), old);
  const k = await r.c.post('/api/passkey/new', {}); assert.equal(k.s, 403, JSON.stringify(k.o)); assert.equal(k.o.need, 'sure');
  const was = Date.now() - 5 * 60e3; sql("UPDATE sessions SET sure=? WHERE user=(SELECT id FROM users WHERE name='老板') RETURNING 1", was); let c = admin;
  for (let i = 0; i < 3; i++) { p = pair(); r = await login(await allow(c, p), p.verifier); assert.equal(r.s, 200); assert.equal(sure('老板'), was); c = r.c; }
});
test('没登录、别的网站、网址不对，不能允许；管理员要刚确认过本人；没换初始密码的不行', async () => {
  const p = pair(); assert.equal((await new Client().post('/api/app/allow', { proof: p.proof })).s, 401); assert.equal((await staff.post('/api/app/allow', { proof: p.proof }, { Origin: 'https://evil.example' })).s, 403);
  for (const proof of [undefined, '', p.proof.toUpperCase(), p.proof + '0', [p.proof]]) assert.equal((await staff.post('/api/app/allow', { proof })).s, 400, String(proof));
  sql('UPDATE sessions SET sure=0 RETURNING 1'); const r = await admin.post('/api/app/allow', { proof: p.proof }); assert.equal(r.s, 403); assert.equal(r.o.need, 'sure'); assert.equal((await staff.post('/api/app/allow', { proof: p.proof })).s, 200);
  sql("UPDATE users SET must=1 WHERE name='staff' RETURNING 1"); assert.equal((await staff.post('/api/app/allow', { proof: p.proof })).s, 403);
});
