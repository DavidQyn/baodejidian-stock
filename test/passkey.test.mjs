// SPDX-License-Identifier: AGPL-3.0-only
// 通行密钥：登记、登录、确认本人、删除，和各种假的都要挡住。认证器是用 node 自己算的
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PASS, boot } from './helper.mjs';

const { Client, base, dir, team } = await boot(), { admin, staff, sales } = await team();
const file = path.join(dir, readdirSync(dir, { recursive: true }).find(f => /D1DatabaseObject[\\/][0-9a-f]+\.sqlite$/.test(f)));
const sql = (q, ...a) => { const x = new DatabaseSync(file); try { return x.prepare(q).all(...a); } finally { x.close(); } };
const sha = b => createHash('sha256').update(b).digest(), b64 = b => Buffer.from(b).toString('base64url'), host = new URL(base).hostname;
// 一台假的认证器。o 里可以把任何一项改成不对的
class Device {
  constructor(rsa) { this.rsa = rsa; this.id = randomBytes(32); this.n = 0; Object.assign(this, rsa ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : generateKeyPairSync('ec', { namedCurve: 'P-256' })); }
  client(type, challenge, o) { return Buffer.from(JSON.stringify({ type, challenge, origin: o.origin || base, crossOrigin: o.cross || false })); }
  auth(flags, o, rest = Buffer.alloc(0)) { const c = Buffer.alloc(4); c.writeUInt32BE(o.count ?? 0); return Buffer.concat([sha(o.host || host), Buffer.from([o.flags ?? flags]), c, rest]); }
  make(t, o = {}) {
    const n = Buffer.alloc(2); n.writeUInt16BE(this.id.length); this.user = t.user;
    return { name: '测试机', id: b64(this.id), client: b64(this.client(o.type || 'webauthn.create', t.challenge, o)), auth: b64(this.auth(0x45, o, Buffer.concat([Buffer.alloc(16), n, this.id, Buffer.alloc(40)]))), pub: b64(this.publicKey.export({ type: 'spki', format: 'der' })), alg: this.rsa ? -257 : -7 };
  }
  sign(t, o = {}) {
    const client = this.client(o.type || 'webauthn.get', t.challenge, o), auth = this.auth(0x05, o);
    return { id: b64(this.id), client: b64(client), auth: b64(auth), sig: b64(sign('sha256', Buffer.concat([auth, sha(client)]), this.privateKey)), user: this.user };
  }
}
const add = async (c, dev = new Device()) => { await c.ok('/api/passkey/add', dev.make(await c.ok('/api/passkey/new', {}))); return dev; };
const start = c => c.ok('/api/passkey/start', {});
const enter = async (dev, as = 'staff', o, c = new Client()) => { const r = await c.post('/api/passkey/login', { ...dev.sign(await start(c), o), as }); return { ...r, c }; };

test('登记以后能登录，ES256 和 RS256 都行，管理员不用再填动态码', async () => {
  for (const rsa of [false, true]) { const d = await add(staff, new Device(rsa)), r = await enter(d); assert.equal(r.s, 200, JSON.stringify(r.o)); assert.equal((await r.c.ok('/api/me')).name, 'staff'); }
  const d = await add(admin), r = await enter(d, 'admin'); assert.equal(r.s, 200); await r.c.ok('/api/users'); assert.equal((await r.c.ok('/api/data')).me.passkey, true);
  assert.equal((await enter(d, 'staff')).s, 200); assert.equal((await enter(await add(staff), 'admin')).s, 200); // 同一个入口，以前分开时的写法也认
  const l = await staff.ok('/api/passkeys'); assert.equal(l.keys.length, 3); assert.ok(l.keys[0].used || l.keys[1].used); assert.equal(l.host, host);
});
test('假的都挡住', async () => {
  const d = await add(sales), c = new Client(), bad = async (b, s = 400) => { const r = await c.post('/api/passkey/login', { ...b, as: 'staff' }); assert.equal(r.s, s, JSON.stringify(r.o)); assert.equal((await c.get('/api/me')).s, 401); };
  const t = () => start(c);
  await bad(d.sign(await t(), { origin: 'https://evil.example' })); await bad(d.sign(await t(), { host: 'evil.example' })); await bad(d.sign(await t(), { cross: true })); await bad(d.sign(await t(), { type: 'webauthn.create' }));
  await bad(d.sign(await t(), { flags: 0x01 })); await bad(d.sign(await t(), { flags: 0x04 })); // 没确认本人、没人在场
  const other = new Device(); other.id = d.id; await bad(other.sign(await t())); await bad(new Device().sign(await t()), 401); // 别人的钥匙、没登记过的
  const x = d.sign(await t()); await bad({ ...x, sig: x.sig.slice(0, -4) + 'AAAA' }); await bad({ ...x, user: b64(randomBytes(32)) }, 401); await bad({ ...x, auth: 1 });
  const before = sql('SELECT (SELECT count(*) FROM audit) a, (SELECT count(*) FROM tries) t')[0]; for (const id of [undefined, 5, '<b>', 'A'.repeat(1500), b64(randomBytes(32))]) await bad({ ...x, id }, 401); assert.deepEqual(sql('SELECT (SELECT count(*) FROM audit) a, (SELECT count(*) FROM tries) t')[0], before); // 乱发的一行都不写
  await bad(d.sign({ challenge: b64(randomBytes(40)) })); const q = Buffer.from((await t()).challenge, 'base64url'); q[3] ^= 1; await bad(d.sign({ challenge: b64(q) })); // 自己编的、改过时间的考题
  await bad(d.sign(await sales.ok('/api/passkey/new', {}))); // 登记用的考题不能拿来登录
  const ok = d.sign(await t()); assert.equal((await new Client().post('/api/passkey/login', { ...ok, as: 'staff' })).s, 200); await bad(ok, 409); // 同一份不能交两次
});
test('登记：要先确认本人，考题不能串，不能重复，次数往回走就拒绝', async () => {
  const d = new Device(), t = await staff.ok('/api/passkey/new', {});
  for (const o of [{ origin: 'https://evil.example' }, { host: 'evil.example' }, { flags: 0x41 }, { type: 'webauthn.get' }]) assert.equal((await staff.post('/api/passkey/add', d.make(t, o))).s, 400);
  assert.equal((await sales.post('/api/passkey/add', d.make(t))).s, 400); assert.equal((await staff.post('/api/passkey/add', d.make(await start(staff)))).s, 400);
  assert.equal((await staff.post('/api/passkey/add', { ...d.make(t), alg: -8 })).s, 400); assert.equal((await staff.post('/api/passkey/add', { ...d.make(t), id: b64(randomBytes(32)) })).s, 400);
  await staff.ok('/api/passkey/add', d.make(t, { count: 5 })); assert.equal((await staff.post('/api/passkey/add', d.make(t))).s, 409); { const me = d.user; assert.equal((await sales.post('/api/passkey/add', d.make(await sales.ok('/api/passkey/new', {})))).s, 409); d.user = me; }
  assert.equal((await enter(d, 'staff', { count: 6 })).s, 200); assert.equal((await enter(d, 'staff', { count: 6 })).s, 403);
  sql("UPDATE sessions SET sure=0 WHERE user=(SELECT id FROM users WHERE norm='staff')"); for (const u of ['new', 'add', 'del']) { const r = await staff.post('/api/passkey/' + u, {}); assert.equal(r.s, 403); assert.equal(r.o.need, 'sure'); }
});
test('用通行密钥确认本人，只能用自己的；就地重新登录不能换人', async () => {
  const mine = new Device(), other = await add(sales); sql('UPDATE sessions SET sure=?', Date.now()); await add(staff, mine); sql("UPDATE sessions SET sure=0 WHERE user=(SELECT id FROM users WHERE norm='staff')");
  assert.equal((await staff.post('/api/passkey/confirm', other.sign(await start(staff)))).s, 403); assert.equal((await staff.post('/api/passkey/new', {})).s, 403);
  await staff.ok('/api/passkey/confirm', mine.sign(await start(staff))); await staff.ok('/api/passkey/new', {});
  const c = new Client(); assert.equal((await c.post('/api/passkey/login', { ...other.sign(await start(c)), as: 'staff', name: 'staff' })).s, 403); assert.equal((await c.get('/api/me')).s, 401);
});
test('只能删自己的；删掉、停用、管理员重设密码以后都不能用', async () => {
  const d = await add(sales), id = b64(d.id); assert.equal((await staff.post('/api/passkey/del', { id })).s, 404); await sales.ok('/api/passkey/del', { id }); assert.equal((await enter(d)).s, 401);
  const e = await add(sales), u = (await admin.ok('/api/users')).users.find(x => x.name === 'sales'); await admin.ok('/api/user', { id: u.id, role: 'sales', off: false, pass: admin.fresh('sales', 'again ' + PASS) }); assert.equal((await enter(e)).s, 401);
  assert.equal(sql('SELECT count(*) n FROM passkeys WHERE user=?', u.id)[0].n, 0);
  const f = (await new Client().login('sales', 'again ' + PASS, 'staff')); assert.equal(f.s, 200);
});
test('加一把就提醒本人和管理员，删不掉；改密码默认一起删，可以留下自己的；试太多次只锁那一把', async () => {
  const list = async c => (await c.ok('/api/notices')).rows.filter(r => r.id.startsWith('alert:key:')), n = (await list(staff)).length, a = await add(staff), b = await add(staff), l = await list(staff); assert.equal(l.length, n + 2);
  assert.ok((await list(admin)).length >= n + 2); await staff.ok('/api/notices/read', { ids: l.map(r => r.id), gone: true }); assert.equal((await list(staff)).length, 0); assert.ok((await list(admin)).length >= n + 2); const log = (await admin.ok('/api/audit')).rows.find(r => r.act === '删掉安全提醒'); assert.equal(log.user, 'staff'); assert.equal(log.detail, '加通行密钥'); // 自己的能删，别人的还在，删了要记一笔
  await staff.ok('/api/password', { old: await staff.pass('staff', PASS), pass: staff.fresh('staff', 'next ' + PASS), keep: [b64(a.id)] }); assert.equal((await enter(a)).s, 200); assert.equal((await enter(b)).s, 401); assert.equal((await staff.ok('/api/passkeys')).keys.length, 1);
  const c = await add(staff), x = new Client(), wrong = new Device(); wrong.id = c.id; let last; for (let i = 0; i < 31; i++) last = await x.post('/api/passkey/login', { ...wrong.sign(await start(x)), as: 'staff' }); assert.equal(last.s, 429); assert.equal((await enter(a)).s, 200); assert.equal((await enter(c)).s, 429);
  await staff.ok('/api/password', { old: await staff.pass('staff', 'next ' + PASS), pass: staff.fresh('staff', PASS) }); assert.equal((await enter(a)).s, 401);
});
