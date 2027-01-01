// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { boot } from './helper.mjs';
import { SITES } from '../src/web.js';

const { team, Client, base } = await boot(), { admin, staff, sales, viewer, recovery } = await team(), web = new Client(), SITE = { Origin: SITES[0] };
const solve = ({ id, bits }) => { for (let n = 0; ; n++) { const h = createHash('sha256').update(`${id}.${n}`).digest(); if (h.readUInt16BE(0) >>> (16 - bits) === 0) return n; } };
const ticket = async () => { const t = await web.ok('/api/web/start'); return { id: t.id, ts: t.ts, sig: t.sig, n: solve(t) }; };
const X = { part: '示例外框', qty: '50 件', name: '示例张', company: '示例客户乙', contact: '000-0000-0009', note: '示例要求', agree: true }, send = (b, h = { ...SITE, 'CF-Connecting-IP': ip }) => web.post('/api/web/enquiry', b, h); let ip = '198.51.100.1'; // 换网络：改 ip
const rows = async () => (await sales.ok('/api/web/list')).rows;

test('只有官网能提交，跨站的规矩只对这两个接口放开', async () => {
  const pre = await fetch(base + '/api/web/enquiry', { method: 'OPTIONS', headers: SITE }); assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), SITES[0]); assert.equal(pre.headers.get('access-control-allow-credentials'), null);
  const t = await ticket(); assert.equal((await send({ ...t, ...X }, { Origin: 'https://evil.example' })).s, 403); const bad = await fetch(base + '/api/web/start', { headers: { Origin: 'https://evil.example' } }); assert.equal(bad.headers.get('access-control-allow-origin'), null);
  for (const u of ['/api/status', '/api/web/list', '/api/data']) assert.equal((await fetch(base + u, { headers: SITE })).headers.get('access-control-allow-origin'), null, u); assert.equal((await web.post('/api/login', { name: 'a', pass: 'b' }, SITE)).s, 403); assert.equal((await fetch(base + '/api/login', { method: 'OPTIONS', headers: SITE })).status, 404);
});
test('考题：要算对，不能改、不能过期，同一道只记一条', async () => {
  const t = await ticket(); for (const o of [{ n: t.n + 1e9 }, { n: -1 }, { sig: 'x' }, { ts: t.ts + 1 }, { id: '0'.repeat(32) }, { id: null }, { sig: null }, { n: 'x' }]) { const r = await send({ ...t, ...X, ...o }); assert.equal(r.s, 409, JSON.stringify(o)); assert.equal(r.o.again, true); }
  for (const [o, f] of [[{ part: '' }, 'part'], [{ qty: '' }, 'qty'], [{ name: '' }, 'name'], [{ contact: 'abc' }, 'contact'], [{ note: '长'.repeat(501) }, 'note'], [{ agree: 1 }, 'agree']]) { const r = await send({ ...t, ...X, ...o }); assert.equal(r.s, 400); assert.equal(r.o.field, f); }
  const all = await Promise.all([1, 2, 3].map(() => send({ ...t, ...X })));
  await send({ ...t, ...X, contact: '000-0000-0010' }); assert.equal((await rows())[0].contact, '000-0000-0010'); ip = '198.51.100.2'; await send({ ...t, ...X }); // 重交时改过的内容要用新的
  assert.deepEqual(all.map(r => r.s), [200, 200, 200]); assert.equal((await rows()).length, 1); const v = (await admin.ok('/api/data')).v; assert.equal((await send({ ...await ticket(), ...X, site: 'http://spam' })).s, 429); assert.equal((await admin.ok('/api/data')).v, v); // 官网提交不动版本号
  assert.equal((await rows()).length, 1);
  assert.equal((await send({ ...await ticket(), ...X, note: 'x'.repeat(5000) })).s, 413);
});
test('只有业务和管理员看得到，铃铛会提醒；内容当文字存', async () => {
  for (const c of [staff, viewer]) { assert.equal((await c.get('/api/web/list')).s, 403); assert.equal((await c.post('/api/web/take', { id: 1 })).s, 403); assert.equal((await c.post('/api/web/drop', { id: 1 })).s, 403); assert.ok(!(await c.ok('/api/notices')).rows.some(n => n.id.startsWith('web:'))); }
  for (const c of [sales, admin]) assert.match((await c.ok('/api/notices')).rows.find(n => n.id.startsWith('web:')).text, /示例外框，50 件/); assert.deepEqual((({ id, ts, ...r }) => r)((await rows())[0]), (({ agree, ...x }) => x)(X));
});
test('收下：客户和询价一起建，两个人同时点只有一个成功', async () => { ip = '198.51.100.3';
  const [{ id }] = await rows(), b = { id, name: '示例客户乙', title: '示例外框 50 件' }, [p, q] = await Promise.all([sales, admin].map(c => c.post('/api/web/take', b))); assert.deepEqual([p.s, q.s].sort(), [200, 409], JSON.stringify([p, q]));
  const [won, lost, who, other] = p.s === 200 ? [p, q, sales, admin] : [q, p, admin, sales]; assert.match(lost.o.error, /已经收下了，单号 XJ/); assert.deepEqual(await who.ok('/api/web/take', b), won.o); // 自己重复点不算错
  const e = await sales.ok('/api/enquiry?id=' + won.o.id), me = (await who.ok('/api/data')).me.name; assert.equal(e.owner, me); assert.ok(e.web && e.got <= e.took); assert.ok((await other.ok('/api/notices')).rows.some(n => n.title === `${me}已接手`)); assert.ok(!(await who.ok('/api/notices')).rows.some(n => n.title.includes('已接手')));
  const log = (await admin.ok('/api/audit?q=' + encodeURIComponent('收下官网询价'))).rows; assert.equal(log.length, 1); assert.equal(log[0].user, me); assert.match(log[0].detail, new RegExp(`^${won.o.no}，收到后 0 分钟$`));
  assert.equal(e.status, 'new'); assert.equal(e.phone, X.contact); assert.match(e.detail, /数量：50 件/); assert.equal((await rows()).length, 0);
  await send({ ...await ticket(), ...X, contact: 'weixin-demo' }); const [r] = await rows(); assert.equal((await sales.post('/api/web/take', { ...b, id: r.id })).o.field, 'name'); assert.equal((await sales.post('/api/web/take', { ...b, id: r.id, customer: 999 })).o.field, 'customer'); await sales.ok('/api/web/take', { ...b, id: r.id, customer: e.customer });
  await send({ ...await ticket(), ...X }); await sales.ok('/api/web/drop', { ids: [(await rows())[0].id] }); assert.equal((await rows()).length, 0);
});
test('同一个网络一小时最多 5 条；能一次删多条', async () => {
  ip = '198.51.100.4'; const s = []; for (let i = 0; i < 7; i++) s.push((await send({ ...await ticket(), ...X })).s); assert.deepEqual(s, [200, 200, 200, 200, 200, 429, 429]);
  const r = await rows(); assert.equal(r.length, 5); assert.equal((await sales.ok('/api/web/list?before=' + r[1].id)).rows.length, 3); for (const ids of [[], 'x', ['a'], Array(51).fill(1)]) assert.equal((await sales.post('/api/web/drop', { ids })).s, 400);
  assert.equal((await sales.ok('/api/web/drop', { ids: r.map(x => x.id) })).n, 5); assert.equal((await rows()).length, 0);
});
test('新系统先收到官网询价，也能恢复备份', async () => {
  await send({ ...await ticket(), ...X }, { ...SITE, 'CF-Connecting-IP': '198.51.100.9' }); const backup = await admin.backup(), N = await boot(), { admin: a2 } = await N.team(), w2 = new N.Client(), t = await w2.ok('/api/web/start');
  assert.equal((await w2.post('/api/web/enquiry', { id: t.id, ts: t.ts, sig: t.sig, n: solve(t), ...X }, SITE)).s, 200); assert.equal((await a2.ok('/api/web/list')).rows.length, 1);
  await a2.ok('/api/restore', { backup, recovery }); assert.deepEqual((await a2.ok('/api/web/list')).rows, await rows()); // 换成备份里的那些
});
