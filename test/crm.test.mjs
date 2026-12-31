// SPDX-License-Identifier: GPL-2.0-only
// 客户、询价、图纸：node --test test/crm.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { boot, key, readBackup } from './helper.mjs';

const { team, base } = await boot();
const { admin, staff, sales, viewer, recovery } = await team();
let cust;

test('客户：重复提交只记一次，名称不能重，没权限的人只看到名称', async () => {
  const c = { key: key(), name: '示例客户甲', contact: '示例联系人', phone: '000-0000', address: '示例地址' };
  const r = await Promise.all([1, 2, 3].map(() => sales.ok('/api/customer', c))); assert.equal(new Set(r.map(x => x.id)).size, 1); cust = r[0].id;
  assert.equal((await sales.post('/api/customer', { ...c, key: key() })).o.field, 'name');
  assert.equal((await staff.post('/api/customer', c)).s, 403);
  for (const who of [staff, viewer]) assert.deepEqual((await who.ok('/api/customers')).rows, [{ id: cust, name: '示例客户甲', off: false }]);
  assert.equal((await sales.ok('/api/customers?q=' + encodeURIComponent('客户'))).rows[0].open, 0); assert.equal((await sales.ok('/api/customers?q=%25')).rows.length, 0);
});

const today = (n = 0) => new Date(Date.now() + 8 * 36e5 + n * 864e5).toISOString().slice(0, 10);
let enq;
test('客户详情能解开，备注能分行；同时改，后保存的被拦下', async () => {
  const { customer: c } = await sales.ok('/api/customer?id=' + cust); assert.equal(c.contact, '示例联系人'); assert.equal(c.phone, '000-0000');
  await sales.ok('/api/customer', { ...c, note: ' 第一行\r\n\n第二行 ' }); assert.equal((await sales.ok('/api/customer?id=' + cust)).customer.note, '第一行\n\n第二行');
  assert.equal((await admin.post('/api/customer', { ...c, note: '晚了' })).s, 409);
  assert.deepEqual((await sales.ok('/api/contacts')).rows, [{ id: cust, contact: '示例联系人', phone: '000-0000' }]);
  for (const u of ['/api/contacts', '/api/customer?id=' + cust, '/api/enquiries', '/api/follows?customer=' + cust, '/api/drawing/file?id=1']) assert.equal((await staff.get(u)).s, 403, u);
});
test('询价：编号、重复提交、状态不能抢着改、跟进、金额', async () => {
  const x = { key: key(), customer: cust, title: '示例外框', detail: '甲\n乙', amount: '1200.50', next: today(-1) }, r = await Promise.all([1, 2, 3].map(() => sales.ok('/api/enquiry', x)));
  assert.equal(new Set(r.map(y => y.id)).size, 1); enq = r[0].id; assert.match(r[0].no, /^XJ\d{8}-001$/);
  let e = await sales.ok('/api/enquiry?id=' + enq); assert.equal(e.amount, 1200.5); assert.equal(e.detail, '甲\n乙'); assert.equal(e.phone, '000-0000');
  const s = await Promise.all(['quoting', 'lost'].map(status => sales.post('/api/enquiry/status', { id: enq, from: 'new', status }))); assert.deepEqual(s.map(y => y.s).sort(), [200, 409]);
  e = await sales.ok('/api/enquiry?id=' + enq); await sales.ok('/api/enquiry/status', { id: enq, from: e.status, status: 'quoted', amount: '99.9', next: today(-1), note: '发了邮件' });
  const f = { key: key(), enquiry: enq, text: '打过电话', next: today() }; await sales.ok('/api/follow', f); await sales.ok('/api/follow', f);
  e = await sales.ok('/api/enquiry?id=' + enq); assert.deepEqual([e.status, e.amount, e.next], ['quoted', 99.9, today()]); assert.equal(e.follows.filter(y => y.text === '打过电话').length, 1); assert.match(e.follows[1].text, /改成“已报价”\n发了邮件/);
  assert.equal((await sales.post('/api/enquiry', { ...x, key: key(), next: '2026-02-30' })).o.field, 'next'); assert.equal((await sales.post('/api/enquiry', { ...x, id: enq, rev: 0 })).s, 409);
  for (const u of ['/api/customer/delete', '/api/enquiry/delete']) assert.equal((await sales.post(u, { id: u.includes('customer') ? cust : enq })).s, 409);
  await sales.ok('/api/customer/off', { id: cust, off: true }); assert.equal((await sales.post('/api/enquiry', { ...x, key: key() })).s, 409); await sales.ok('/api/customer/off', { id: cust, off: false });
  assert.equal((await sales.ok('/api/enquiries?status=quoted&q=' + encodeURIComponent('外框'))).rows.length, 1); assert.equal((await sales.ok('/api/enquiries?status=new')).rows.length, 0);
});

const PART = 512 * 1024, sha = b => createHash('sha256').update(b).digest('hex'), split = b => Array.from({ length: Math.ceil(b.length / PART) }, (_, i) => b.subarray(i * PART, (i + 1) * PART));
const raw = (c, k, n, body, h = {}) => fetch(`${base}/api/drawing/part?key=${k}&n=${n}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Origin: base, Cookie: c.cookie, ...h }, body });
async function upload(bytes, o) {
  const k = key(), p = split(bytes); await sales.ok('/api/drawing/start', { key: k, customer: cust, name: '示例.pdf', size: bytes.length, hashes: p.map(sha), ...o });
  for (const [i, b] of p.entries()) assert.equal((await raw(sales, k, i, b)).status, 200); return sales.ok('/api/drawing/finish', { key: k });
}
let backup;
test('图纸：分块传、版本往后排、下载一字不差、坏的和不该传的拦下', async () => {
  const a = randomBytes(PART * 2 + 77), v1 = await upload(a, { no: 'T-01', title: '示例图', enquiry: enq }); assert.equal(v1.ver, 'A');
  assert.equal((await upload(randomBytes(10), { drawing: v1.drawing, note: '改了孔' })).ver, 'B');
  const { drawings: [w], space } = await sales.ok('/api/enquiry?id=' + enq); assert.deepEqual(w.files.map(f => [f.ver, f.ok, f.note]), [['B', true, '改了孔'], ['A', true, '']]); assert.equal(space.used, a.length + 10);
  const got = []; let h; for (let i = 0; i < w.files[1].parts; i++) { const r = await fetch(`${base}/api/drawing/file?id=${w.files[1].id}&n=${i}`, { headers: { Cookie: sales.cookie } }); h = r.headers; got.push(Buffer.from(await r.arrayBuffer())); }
  assert.ok(Buffer.concat(got).equals(a)); assert.match(h.get('content-disposition'), /^attachment;/); assert.equal(h.get('content-type'), 'application/octet-stream'); assert.equal(h.get('x-content-type-options'), 'nosniff');
  const start = o => sales.post('/api/drawing/start', { key: key(), customer: cust, name: 'a.pdf', size: 3, hashes: [sha(Buffer.from('abc'))], no: 'T-02', ...o });
  assert.equal((await start({ no: 't-01' })).o.field, 'no'); assert.equal((await start({ name: 'a.svg' })).s, 400); assert.equal((await start({ size: 10 * 1024 * 1024 + 1 })).s, 400);
  const k = key(); await sales.ok('/api/drawing/start', { key: k, customer: cust, name: 'a.pdf', size: 3, hashes: [sha(Buffer.from('abc'))], no: 'T-02' });
  assert.equal((await sales.post('/api/drawing/finish', { key: k })).s, 409); // 还没传
  assert.equal((await raw(sales, k, 0, 'abd')).status, 409); assert.equal((await raw(sales, k, 0, 'abc', { Origin: 'https://evil.example' })).status, 403); assert.equal((await raw(sales, k, 0, 'abc', { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await raw(sales, k, 0, Buffer.alloc(PART + 1))).status, 413); assert.equal((await raw(staff, k, 0, 'abc')).status, 403); assert.equal((await raw(admin, k, 0, 'abc')).status, 409); // 别人的上传不能插手
  assert.equal((await raw(sales, k, 0, 'abc')).status, 200); const f = await Promise.all([1, 2].map(() => sales.ok('/api/drawing/finish', { key: k }))); assert.deepEqual(f[0], f[1]);
  const c = { key: key(), customer: cust, name: 'c.pdf', size: 3, hashes: [sha(Buffer.from('abc'))], no: 'T-03' }; await sales.ok('/api/drawing/start', c); await raw(sales, c.key, 0, 'abc'); await sales.ok('/api/drawing/cancel', { key: c.key }); assert.equal((await sales.post('/api/drawing/finish', { key: c.key })).s, 409);
  const again = await sales.post('/api/drawing/start', { key: key(), customer: cust, drawing: f[0].drawing, name: 'a.pdf', size: 3, hashes: [sha(Buffer.from('abc'))] }); assert.equal(again.s, 409); assert.match(again.o.error, /一模一样/);
  assert.equal((await sales.post('/api/drawing/delete', { id: f[0].drawing })).s, 403); await admin.ok('/api/drawing/delete', { id: f[0].drawing }); assert.equal((await sales.ok('/api/customer?id=' + cust)).space.used, a.length + 10);
});
test('通知：过期的跟进、放了一天的新询价，只给能看的人', async () => {
  const { id } = await sales.ok('/api/enquiry', { key: key(), customer: cust, title: '示例过期', next: today(-2) }), get = async c => (await c.ok('/api/notices')).rows.filter(n => n.id.startsWith('crm-'));
  assert.ok((await get(sales)).some(n => n.level === 'danger' && n.hash === '#enquiries/' + id)); assert.equal((await get(staff)).length, 0);
});
test('备份里没有图纸文件和明文；恢复后图纸标明没有文件', async () => {
  backup = await admin.ok('/api/backup'); const { parts } = readBackup(backup, recovery), s = JSON.stringify(parts); for (const x of ['示例联系人', '000-0000', '打过电话', '示例.pdf']) assert.ok(!s.includes(x), x); assert.ok(!parts.some(p => ['drawing_chunks', 'uploads'].includes(p.table))); assert.ok(backup.length < 90000);
  const { admin: a2 } = await (await boot()).team(); await a2.ok('/api/restore', { backup, recovery }); const r = await a2.ok('/api/customer?id=' + cust);
  assert.equal(r.customer.contact, '示例联系人'); assert.ok(r.drawings[0].files.every(f => !f.ok)); assert.equal(r.space.used, 0); assert.equal((await a2.get('/api/drawing/file?id=' + r.drawings[0].files[0].id)).s, 404);
});
test('示例数据：放进去、清掉，自己录的留着', async () => {
  assert.equal((await admin.post('/api/crm/demo', {})).s, 409); const { admin: a3 } = await (await boot()).team(); await a3.ok('/api/crm/demo', {}); assert.equal((await a3.ok('/api/enquiries')).rows.length, 5);
  const c = (await a3.ok('/api/customers')).rows, mine = c.find(x => x.name === '示例客户丙'); await a3.ok('/api/follow', { key: key(), customer: mine.id, text: '我写的' });
  await a3.ok('/api/crm/demo/clear', {}); assert.equal((await a3.ok('/api/enquiries')).rows.length, 0); assert.deepEqual((await a3.ok('/api/customers')).rows.map(x => x.name), ['示例客户丙']);
});
