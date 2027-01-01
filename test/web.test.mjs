// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { boot } from './helper.mjs';
import { SITES } from '../src/web.js';

const { team, Client, base } = await boot(), { admin, staff, sales, viewer } = await team(), web = new Client(), SITE = { Origin: SITES[0] };
const solve = ({ id, bits }) => { for (let n = 0; ; n++) { const h = createHash('sha256').update(`${id}.${n}`).digest(); if (h.readUInt16BE(0) >>> (16 - bits) === 0) return n; } };
const ticket = async () => { const t = await web.ok('/api/web/start'); return { id: t.id, ts: t.ts, sig: t.sig, n: solve(t) }; };
const X = { part: '示例外框', qty: '50 件', name: '示例张', company: '示例客户乙', contact: '000-0000-0009', note: '示例要求', agree: true }, send = (b, h = SITE) => web.post('/api/web/enquiry', b, h);
const rows = async () => (await sales.ok('/api/web/list')).rows;

test('只有官网能提交，跨站的规矩只对这两个接口放开', async () => {
  const pre = await fetch(base + '/api/web/enquiry', { method: 'OPTIONS', headers: SITE }); assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), SITES[0]); assert.equal(pre.headers.get('access-control-allow-credentials'), null);
  const t = await ticket(); assert.equal((await send({ ...t, ...X }, { Origin: 'https://evil.example' })).s, 403); const bad = await fetch(base + '/api/web/start', { headers: { Origin: 'https://evil.example' } }); assert.equal(bad.headers.get('access-control-allow-origin'), null);
  for (const u of ['/api/status', '/api/web/list', '/api/data']) assert.equal((await fetch(base + u, { headers: SITE })).headers.get('access-control-allow-origin'), null, u); assert.equal((await web.post('/api/login', { name: 'a', pass: 'b' }, SITE)).s, 403); assert.equal((await fetch(base + '/api/login', { method: 'OPTIONS', headers: SITE })).status, 404);
});
test('考题：要算对，不能改、不能过期，同一道只记一条', async () => {
  const t = await ticket(); for (const o of [{ n: t.n + 1e9 }, { n: -1 }, { sig: 'x' }, { ts: t.ts + 1 }, { id: '0'.repeat(32) }, { id: null }, { sig: null }, { n: 'x' }]) { const r = await send({ ...t, ...X, ...o }); assert.equal(r.s, 409, JSON.stringify(o)); assert.equal(r.o.again, true); }
  for (const [o, f] of [[{ part: '' }, 'part'], [{ qty: '' }, 'qty'], [{ name: '' }, 'name'], [{ contact: 'abc' }, 'contact'], [{ note: '长'.repeat(501) }, 'note'], [{ agree: 1 }, 'agree']]) { const r = await send({ ...t, ...X, ...o }); assert.equal(r.s, 400); assert.equal(r.o.field, f); }
  const all = await Promise.all([1, 2, 3].map(() => send({ ...t, ...X }))); assert.deepEqual(all.map(r => r.s), [200, 200, 200]); assert.equal((await rows()).length, 1); assert.equal((await send({ ...await ticket(), ...X, site: 'http://spam' })).s, 200); assert.equal((await rows()).length, 1);
  assert.equal((await send({ ...await ticket(), ...X, note: 'x'.repeat(5000) })).s, 413);
});
test('只有业务和管理员看得到，铃铛会提醒；内容当文字存', async () => {
  for (const c of [staff, viewer]) { assert.equal((await c.get('/api/web/list')).s, 403); assert.equal((await c.post('/api/web/take', { id: 1 })).s, 403); assert.equal((await c.post('/api/web/drop', { id: 1 })).s, 403); assert.ok(!(await c.ok('/api/notices')).rows.some(n => n.id.startsWith('web:'))); }
  assert.match((await sales.ok('/api/notices')).rows.find(n => n.id.startsWith('web:')).title, /1 条/); assert.deepEqual((({ id, ts, ...r }) => r)((await rows())[0]), (({ agree, ...x }) => x)(X));
});
test('收下：客户和询价一起建，两个人同时点只建一条', async () => {
  const [{ id }] = await rows(), b = { id, name: '示例客户乙', title: '示例外框 50 件' }, [p, q] = await Promise.all([sales, admin].map(c => c.post('/api/web/take', b))); assert.deepEqual([p.s, q.s], [200, 200], JSON.stringify([p, q])); assert.deepEqual(p.o, q.o);
  const e = await sales.ok('/api/enquiry?id=' + p.o.id); assert.equal(e.status, 'new'); assert.equal(e.phone, X.contact); assert.match(e.detail, /数量：50 件/); assert.equal((await rows()).length, 0);
  await send({ ...await ticket(), ...X, contact: 'weixin-demo' }); const [r] = await rows(); assert.equal((await sales.post('/api/web/take', { ...b, id: r.id })).o.field, 'name'); assert.equal((await sales.post('/api/web/take', { ...b, id: r.id, customer: 999 })).o.field, 'customer'); await sales.ok('/api/web/take', { ...b, id: r.id, customer: e.customer });
  await send({ ...await ticket(), ...X }); await sales.ok('/api/web/drop', { id: (await rows())[0].id }); assert.equal((await rows()).length, 0);
});
test('同一个网络一小时最多 5 条', async () => { // 前面已经记了 3 条
  const s = []; for (let i = 0; i < 4; i++) s.push((await send({ ...await ticket(), ...X })).s); assert.deepEqual(s, [200, 200, 429, 429]); assert.equal((await rows()).length, 2);
});
