// SPDX-License-Identifier: AGPL-3.0-only
// 客户、询价、图纸。联系方式、询价内容、跟进记录和图纸文件都加密后再存
import { Bad, CAPS, alarm, NO, audit, cents, day, has, intId, isErr, keyOf, like, noPrefix, text, today } from './lib.js';
import { open, openBytes, seal, sealBytes } from './vault.js';

export const schema = [['crm-1', [
  // *_x 列是加密过的，见 vault.js
  `CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE NOT NULL, contact_x TEXT NOT NULL DEFAULT '', phone_x TEXT NOT NULL DEFAULT '', email_x TEXT NOT NULL DEFAULT '', address_x TEXT NOT NULL DEFAULT '', note_x TEXT NOT NULL DEFAULT '', off INTEGER NOT NULL DEFAULT 0, demo INTEGER NOT NULL DEFAULT 0, user TEXT NOT NULL, ts INTEGER NOT NULL)`,
  `CREATE TABLE enquiries(id INTEGER PRIMARY KEY, no TEXT UNIQUE NOT NULL, customer INTEGER NOT NULL REFERENCES customers(id), title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', due TEXT NOT NULL DEFAULT '', next TEXT NOT NULL DEFAULT '', detail_x TEXT NOT NULL DEFAULT '', amount INTEGER, demo INTEGER NOT NULL DEFAULT 0, user TEXT NOT NULL, ts INTEGER NOT NULL, key TEXT UNIQUE NOT NULL)`,
  `CREATE INDEX enquiries_customer ON enquiries(customer)`,
  // 跟进记录：customer 必有，enquiry 可以没有
  `CREATE TABLE follows(id INTEGER PRIMARY KEY, customer INTEGER NOT NULL REFERENCES customers(id), enquiry INTEGER REFERENCES enquiries(id), text_x TEXT NOT NULL, user TEXT NOT NULL, ts INTEGER NOT NULL)`,
  `CREATE INDEX follows_customer ON follows(customer)`,
]], ['crm-2', [
  // key 防重复提交；rev 每改一次加 1，两个人同时改时后保存的会被拦下
  `ALTER TABLE customers ADD COLUMN key TEXT`, `CREATE UNIQUE INDEX customers_key ON customers(key)`, `ALTER TABLE customers ADD COLUMN rev INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE enquiries ADD COLUMN rev INTEGER NOT NULL DEFAULT 0`,
  // kind：空是人写的跟进，status 是系统记的状态变动
  `ALTER TABLE follows ADD COLUMN kind TEXT NOT NULL DEFAULT ''`, `ALTER TABLE follows ADD COLUMN key TEXT`, `CREATE UNIQUE INDEX follows_key ON follows(key)`,
  `CREATE INDEX follows_enquiry ON follows(enquiry)`,
]], ['crm-3', [
  // 一个客户的一个图号是一张图，每传一次新文件就多一个版本
  `CREATE TABLE drawings(id INTEGER PRIMARY KEY, customer INTEGER NOT NULL REFERENCES customers(id), enquiry INTEGER REFERENCES enquiries(id), no TEXT COLLATE NOCASE NOT NULL, title TEXT NOT NULL DEFAULT '', demo INTEGER NOT NULL DEFAULT 0, user TEXT NOT NULL, ts INTEGER NOT NULL, UNIQUE(customer, no))`,
  `CREATE INDEX drawings_enquiry ON drawings(enquiry)`,
  // ver：1 是版本 A，2 是版本 B。file 是文件内容在 drawing_chunks 里的编号，parts 是分成几块
  `CREATE TABLE drawing_files(id INTEGER PRIMARY KEY, drawing INTEGER NOT NULL REFERENCES drawings(id), ver INTEGER NOT NULL, file TEXT UNIQUE NOT NULL, name_x TEXT NOT NULL, ext TEXT NOT NULL, size INTEGER NOT NULL, parts INTEGER NOT NULL, sha TEXT NOT NULL, note_x TEXT NOT NULL DEFAULT '', user TEXT NOT NULL, ts INTEGER NOT NULL, UNIQUE(drawing, ver))`,
  // 下面两张不进备份文件。uploads 是还没传完的；drawing_chunks 是加密后的文件内容
  `CREATE TABLE uploads(file TEXT PRIMARY KEY, customer INTEGER NOT NULL, enquiry INTEGER, drawing INTEGER, no TEXT NOT NULL, title TEXT NOT NULL, name_x TEXT NOT NULL, ext TEXT NOT NULL, size INTEGER NOT NULL, parts INTEGER NOT NULL, hashes TEXT NOT NULL, sha TEXT NOT NULL, note_x TEXT NOT NULL DEFAULT '', user TEXT NOT NULL, ts INTEGER NOT NULL)`,
  `CREATE TABLE drawing_chunks(id INTEGER PRIMARY KEY, file TEXT NOT NULL, seq INTEGER NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, UNIQUE(file, seq))`,
]], ['crm-4', [
  // owner 是谁在办，空着就是没人接手；got 是官网收到的时间，took 是接手的时间，giver 是谁转过来的；replied、replier 是第一次回复客户的时间和人
  `ALTER TABLE enquiries ADD COLUMN owner TEXT NOT NULL DEFAULT ''`, `ALTER TABLE enquiries ADD COLUMN got INTEGER`, `ALTER TABLE enquiries ADD COLUMN took INTEGER`, `ALTER TABLE enquiries ADD COLUMN giver TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE enquiries ADD COLUMN replied INTEGER`, `ALTER TABLE enquiries ADD COLUMN replier TEXT NOT NULL DEFAULT ''`,
]]];
export const tables = ['customers', 'enquiries', 'follows', 'drawings', 'drawing_files'];

const SECRET = { contact: ['联系人', 40], phone: ['电话', 60], email: ['邮箱', 100], address: ['地址', 200], note: ['备注', 1000] };
const FIELDS = Object.keys(SECRET);
const STATUS = { new: '新询价', quoting: '报价中', quoted: '已报价', won: '已成交', lost: '未成交' };
const OPEN = `('new','quoting','quoted')`;
// 可以分行写的长文字：每行单独检查，再接回去
const para = (v, label, max, need, field) => text(String(v ?? '').split(/\r\n?|\n/).map(x => text(x, label, max, false, field)).join('\u2028'), label, max, need, field).replaceAll('\u2028', '\n');
// 别的模块要用客户的联系方式（比如送货单上的地址），从这里读，调用前自己先查权限
export async function readCustomer(d, env, id) {
  const c = await d.one('SELECT * FROM customers WHERE id=?', id); if (!c) return null;
  const v = await Promise.all(FIELDS.map(k => open(env, 'customers.' + k, c[k + '_x'], c.key)));
  return { id: c.id, name: c.name, off: !!c.off, demo: !!c.demo, rev: c.rev, user: c.user, ts: c.ts, ...Object.fromEntries(FIELDS.map((k, i) => [k, v[i]])) };
}

/* ---------- 谁在办 ---------- */
const CRM_ROLES = Object.keys(CAPS).filter(r => CAPS[r].includes('crm')).map(r => `'${r}'`).join(','), people = d => d.all(`SELECT name FROM users WHERE off=0 AND role IN (${CRM_ROLES}) ORDER BY name`);
// 从收到到现在多久，在数据库里算，和改动一起记进审计日志
const SINCE = "(SELECT CASE WHEN m<60 THEN m||' 分钟' WHEN m<2880 THEN (m/60)||' 小时' ELSE (m/1440)||' 天' END FROM (SELECT MAX(0,CAST((?1-COALESCE(got,ts))/60000 AS INTEGER)) m))";
export const logIn = table => (d, by, act, detail, cond, ...a) => d.q(`INSERT INTO audit(ts,user,ip,place,agent,act,detail) SELECT ?1,?2,?3,?4,?5,?6,${detail} FROM ${table} WHERE ${cond}`, Date.now(), by.name || '', by.ip || '', by.place || '', by.agent || '', act, ...a);
const logOn = logIn('enquiries');
// 多久没人接手算太久，再提醒一次。管理员可以改
export const lateHours = async d => Number((await d.one("SELECT v FROM meta WHERE k='crm_late'"))?.v) || 2;
// 放进 batch：没人接手的，谁先动手就归谁；reply 是回复了客户，第一次回复的时间和人记下来。都进审计日志
export const handle = (d, by, id, reply = false) => [
  logOn(d, by, '接手询价', `no||'，收到后 '||${SINCE}`, "id=?7 AND owner=''", id),
  ...(reply ? [logOn(d, by, '回复询价', `no||CASE WHEN replied IS NULL THEN '，收到后 '||${SINCE}||'第一次回复' ELSE '' END`, 'id=?7', id)] : []),
  d.q("UPDATE enquiries SET owner=CASE WHEN owner='' THEN ?1 ELSE owner END, took=CASE WHEN owner='' THEN ?2 ELSE took END, giver=CASE WHEN owner='' THEN '' ELSE giver END, replier=CASE WHEN ?3 AND replied IS NULL THEN ?1 ELSE replier END, replied=CASE WHEN ?3 THEN COALESCE(replied,?2) ELSE replied END WHERE id=?4", by.name, Date.now(), reply ? 1 : 0, id),
];
export const took = (d, by, key) => logOn(d, by, '收下官网询价', `no||'，收到后 '||${SINCE}`, 'key=?7', key);

const MAX_ROWS = 1000;
// 询价列表：没结束的排前面。金额只给能看价格的人
async function enquiryRows(d, me, cond, ...a) {
  const rows = await d.all(`SELECT e.id, e.no, e.customer, c.name customer_name, e.title, e.status, e.due, e.next, e.owner, e.demo, e.user, e.ts${has(me, 'money') ? ', e.amount' : ''} FROM enquiries e JOIN customers c ON c.id=e.customer WHERE ${cond} ORDER BY e.status NOT IN ${OPEN}, e.id DESC LIMIT ${MAX_ROWS + 1}`, ...a);
  return rows.map(r => ({ ...r, demo: !!r.demo, ...('amount' in r ? { amount: r.amount == null ? null : r.amount / 100 } : {}) }));
}
async function followRows(d, env, cond, id, before) {
  const rows = await d.all(`SELECT f.id, f.enquiry, f.key, f.text_x, f.kind, f.user, f.ts, e.no enquiry_no FROM follows f LEFT JOIN enquiries e ON e.id=f.enquiry WHERE ${cond} ${before ? 'AND f.id<?' : ''} ORDER BY f.id DESC LIMIT 51`, id, ...(before ? [before] : []));
  return { rows: await Promise.all(rows.slice(0, 50).map(async ({ text_x, key, ...r }) => ({ ...r, text: await open(env, 'follows.text', text_x, key) }))), more: rows.length > 50 };
}

/* ---------- 图纸 ---------- */
const EXT = ['pdf', 'dwg', 'dxf', 'step', 'stp', 'igs', 'iges', 'png', 'jpg', 'jpeg', 'zip'];
// 免费版一次请求只有 10 毫秒计算时间，所以一块 512 KB；数据库最大 500 MB，图纸最多占 350 MB
const PART = 512 * 1024, MAX_FILE = 10 * 1024 * 1024, MAX_ALL = 350 * 1024 * 1024, MAX_DB = 450 * 1024 * 1024;
const FULL = '存图纸的地方快满了，先不能再传。请让管理员删掉不用的图纸。';
const USED = '((SELECT COALESCE(sum(size),0) FROM drawing_chunks WHERE file NOT IN (SELECT file FROM uploads))+(SELECT COALESCE(sum(size),0) FROM uploads))';
const WHOLE = '(SELECT count(*) FROM drawing_chunks k WHERE k.file=f.file)=f.parts'; // 文件真的在，不只是有记录
const chunkAt = (file, seq) => `drawing_chunks.data/${file}/${seq}`; // 绑定编号和顺序，换位置就解不开
const letter = n => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
const sha256 = async x => new Uint8Array(await crypto.subtle.digest('SHA-256', typeof x === 'string' ? new TextEncoder().encode(x) : x)).toHex();
const usage = async d => ({ used: (await d.one(`SELECT ${USED} n`)).n, max: MAX_ALL });
async function drawingRows(d, env, cond, id) {
  const [w, f] = await d.batch([d.q(`SELECT w.id, w.no, w.title, w.enquiry, w.demo, e.no enquiry_no FROM drawings w LEFT JOIN enquiries e ON e.id=w.enquiry WHERE ${cond} ORDER BY w.no LIMIT 500`, id),
    d.q(`SELECT f.id, f.drawing, f.ver, f.ext, f.size, f.parts, f.file, f.note_x, f.user, f.ts, ${WHOLE} ok FROM drawing_files f JOIN drawings w ON w.id=f.drawing WHERE ${cond} ORDER BY f.ver DESC`, id)]);
  const by = new Map(w.results.map(x => [x.id, { ...x, demo: !!x.demo, files: [] }]));
  for (const { drawing, note_x, file, ...x } of f.results) by.get(drawing)?.files.push({ ...x, ver: letter(x.ver), ok: !!x.ok, note: await open(env, 'drawing_files.note', note_x, file) });
  return [...by.values()];
}
const dropDrawings = (d, cond, ...a) => [d.q(`DELETE FROM drawing_chunks WHERE file IN (SELECT file FROM drawing_files WHERE drawing IN (SELECT id FROM drawings WHERE ${cond}))`, ...a), d.q(`DELETE FROM drawing_files WHERE drawing IN (SELECT id FROM drawings WHERE ${cond})`, ...a), d.q(`DELETE FROM drawings WHERE ${cond}`, ...a)];

export const routes = {
  // 名称谁都能看（选客户要用）；联系方式不在这里，另外一页一页读，见 docs/crm.md
  'GET /api/customers': ['order', async ({ d, url, me }) => {
    const q = (url.searchParams.get('q') || '').trim(), w = q ? "WHERE name LIKE ? ESCAPE '\\'" : '', a = q ? [like(q)] : [], crm = me.caps.includes('crm');
    const rows = await d.all(`SELECT id, name, off${crm ? `, demo, (SELECT count(*) FROM enquiries e WHERE e.customer=c.id AND e.status IN ('new','quoting','quoted')) open, (SELECT min(next) FROM enquiries e WHERE e.customer=c.id AND e.next<>'' AND e.status IN ('new','quoting','quoted')) next` : ''} FROM customers c ${w} ORDER BY name LIMIT 5000`, ...a);
    return { rows: rows.map(r => (crm ? { ...r, off: !!r.off, demo: !!r.demo, next: r.next || '' } : { ...r, off: !!r.off })) };
  }],
  'POST /api/customer': ['crm', async ({ d, env, b, me, by }) => {
    const name = text(b.name, '客户名称', 60, true, 'name'), plain = FIELDS.map(k => (k === 'note' ? para : text)(b[k], SECRET[k][0], SECRET[k][1], false, k)), x = FIELDS.map(k => k + '_x');
    let key; if (b.id == null) { key = b.key != null ? keyOf(b.key) : crypto.randomUUID(); const old = await d.one('SELECT id FROM customers WHERE key=?', key); if (old) return old; }
    else { key = (await d.one('SELECT key FROM customers WHERE id=?', intId(b.id)))?.key; if (!key) throw new Bad('这个客户已经被删了', 404); }
    const v = await Promise.all(FIELDS.map((k, i) => seal(env, 'customers.' + k, plain[i], key)));
    try {
      if (b.id == null) return { id: (await d.run(`INSERT INTO customers(name,${x},key,user,ts) VALUES(?,?,?,?,?,?,?,?,?)`, name, ...v, key, me.name, Date.now())).meta.last_row_id };
      const id = intId(b.id), rev = b.rev == null ? null : Number(b.rev), r = await d.run(`UPDATE customers SET name=?, ${x.map(k => k + '=?')}, rev=rev+1 WHERE id=? AND (? IS NULL OR rev=?)`, name, ...v, id, rev, rev);
      if (!r.meta.changes) throw await d.one('SELECT 1 x FROM customers WHERE id=?', id) ? new Bad('这个客户刚被别人改过，请关掉后重新打开再改', 409) : new Bad('这个客户已经被删了', 404);
      await audit(d, by, '修改客户', name).run(); return { id };
    } catch (e) {
      if (isErr(e, 'customers.key')) return d.one('SELECT id FROM customers WHERE key=?', key);
      if (isErr(e, 'customers.name')) throw new Bad('已经有这个客户了', 409, { field: 'name' }); throw e;
    }
  }],
  // 名单里要按联系人、电话找人时，一次读 100 个客户的
  'GET /api/contacts': ['crm', async ({ d, env, url, by, me }) => {
    // 读联系方式，每人每天记一条。不管从第几个开始读，都先记
    if ((await alarm(d, 'contacts', me.id).run()).meta.changes) await audit(d, by, '读取全部客户联系方式').run();
    const rows = await d.all('SELECT id, key, contact_x, phone_x FROM customers WHERE id>? ORDER BY id LIMIT 101', Number(url.searchParams.get('after')) || 0), some = rows.slice(0, 100);
    return { rows: await Promise.all(some.map(async c => ({ id: c.id, contact: await open(env, 'customers.contact', c.contact_x, c.key), phone: await open(env, 'customers.phone', c.phone_x, c.key) }))), more: rows.length > 100 };
  }],
  'GET /api/customer': ['crm', async ({ d, env, url, me }) => {
    const id = intId(url.searchParams.get('id')), customer = await readCustomer(d, env, id); if (!customer) throw new Bad('找不到这个客户', 404);
    const [enquiries, follows, drawings, space] = await Promise.all([enquiryRows(d, me, 'e.customer=?', id), followRows(d, env, 'f.customer=?', id), drawingRows(d, env, 'w.customer=?', id), usage(d)]);
    return { customer, enquiries, follows: follows.rows, more: follows.more, drawings, space };
  }],
  'POST /api/customer/off': ['crm', async ({ d, b }) => {
    const r = await d.run('UPDATE customers SET off=?, rev=rev+1 WHERE id=?', b.off ? 1 : 0, intId(b.id)); if (!r.meta.changes) throw new Bad('这个客户已经被删了', 404); return {};
  }],
  'POST /api/customer/delete': ['crm', async ({ d, b, by }) => {
    const id = intId(b.id), c = await d.one('SELECT name FROM customers WHERE id=?', id); if (!c) return {};
    try { await d.batch([d.q('DELETE FROM customers WHERE id=?', id), audit(d, by, '删除客户', c.name)]); }
    catch (e) { if (isErr(e, 'FOREIGN KEY')) throw new Bad('有询价、跟进、图纸、订单或单据的客户不能删，只能停用', 409); throw e; }
    return {};
  }],

  'GET /api/enquiries': ['crm', async ({ d, url, me }) => {
    const p = url.searchParams, w = ['1'], a = [], s = p.get('status'), q = (p.get('q') || '').trim();
    if (s && Object.hasOwn(STATUS, s)) { w.push('e.status=?'); a.push(s); }
    if (p.get('customer')) { w.push('e.customer=?'); a.push(intId(p.get('customer'))); }
    if (q) { w.push("(e.no LIKE ? ESCAPE '\\' OR e.title LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')"); a.push(like(q), like(q), like(q)); }
    const rows = await enquiryRows(d, me, w.join(' AND '), ...a); return { rows: rows.slice(0, MAX_ROWS), more: rows.length > MAX_ROWS };
  }],
  'GET /api/enquiry': ['crm', async ({ d, env, url, me }) => {
    const id = intId(url.searchParams.get('id')), [e] = await enquiryRows(d, me, 'e.id=?', id); if (!e) throw new Bad('找不到这条询价', 404);
    const raw = await d.one('SELECT detail_x, rev, key, got, took, giver, replied, replier FROM enquiries WHERE id=?', id);
    const [detail, customer, follows, drawings, space, orders, quotes] = await Promise.all([open(env, 'enquiries.detail', raw.detail_x, raw.key), readCustomer(d, env, e.customer), followRows(d, env, 'f.enquiry=?', id), drawingRows(d, env, 'w.enquiry=?', id), usage(d), has(me, 'order') ? d.all('SELECT id, no, status FROM orders WHERE enquiry=? ORDER BY id', id) : [], has(me, 'money') ? d.all('SELECT id, no, status FROM quotes WHERE enquiry=? ORDER BY id', id) : []]);
    return { ...e, detail, rev: raw.rev, got: raw.got ?? e.ts, web: raw.got != null, took: raw.took, giver: raw.giver, replied: raw.replied, replier: raw.replier, contact: customer.contact, phone: customer.phone, customer_off: customer.off, follows: follows.rows, more: follows.more, drawings, space, orders, quotes };
  }],
  'GET /api/enquiry/people': ['crm', async ({ d }) => ({ names: (await people(d)).map(u => u.name) })],
  'POST /api/enquiry/late': ['admin', async ({ d, b, by }) => {
    const h = b.hours; if (!Number.isInteger(h) || h < 1 || h > 72) throw new Bad('请填 1 到 72 的整数', 400, { field: 'hours' });
    await d.batch([d.q("INSERT INTO meta(k,v) VALUES('crm_late',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", String(h)), audit(d, by, '改询价提醒时间', `${h} 小时没人接手就再提醒`)]); return {};
  }],
  // 接手、转给同事、放回去。from 是页面上看到的负责人，两个人同时点时只有一个成功
  'POST /api/enquiry/owner': ['crm', async ({ d, b, me, by }) => {
    const id = intId(b.id), { from, to } = b; if (typeof from !== 'string' || typeof to !== 'string' || from === to) throw new Bad('提交的内容不对，请刷新页面');
    if (!has(me, 'admin') && (from ? from !== me.name : to !== me.name)) throw new Bad(from ? `这条询价是${from.slice(0, 40)}在办，要由本人或管理员转出来` : '没人接手的，只能自己接手', 403);
    if (to && !(await people(d)).some(u => u.name === to)) throw new Bad('这位同事不能管询价，或者账号停用了', 409, { field: 'to' });
    const now = Date.now(), self = to === me.name;
    try {
      await d.batch([d.guard('EXISTS(SELECT 1 FROM enquiries WHERE id=? AND owner=?)', id, from), logOn(d, by, self ? '接手询价' : to ? '转交询价' : '放回询价', `no||?8||CASE WHEN ?9 THEN '，收到后 '||${SINCE} ELSE '' END`, 'id=?7', id, self ? (from ? `，原来是${from}在办` : '') : `，${from || '没人'}在办，${to ? '转给' + to : '放回去等人接手'}`, self && !from ? 1 : 0),
        d.q('UPDATE enquiries SET owner=?, took=?, giver=? WHERE id=?', to, to ? now : null, to && !self ? me.name : '', id)]);
    } catch (e) {
      if (!isErr(e, 'guard')) throw e; const x = await d.one('SELECT owner FROM enquiries WHERE id=?', id); if (!x) throw new Bad('这条询价已经被删了', 404);
      if (x.owner !== to) throw new Bad(x.owner ? `${x.owner}已经接手了` : '这条询价刚被放回去，请刷新后再看', 409);
    }
    return {};
  }],
  'POST /api/enquiry': ['crm', async ({ d, env, b, me, by }) => {
    const title = text(b.title, '询价内容', 100, true, 'title'), due = day(b.due, '报价期限', { future: true, empty: true, field: 'due' }), next = day(b.next, '下次跟进', { future: true, empty: true, field: 'next' });
    const plain = para(b.detail, '详细要求', 3000, false, 'detail'), money = has(me, 'money') && b.amount !== undefined, amount = money && String(b.amount ?? '').trim() ? cents(b.amount, '报价金额', 'amount') : null;
    if (b.id != null) {
      const id = intId(b.id), rev = b.rev == null ? null : Number(b.rev), was = await d.one('SELECT key FROM enquiries WHERE id=?', id); if (!was) throw new Bad('这条询价已经被删了', 404);
      const detail = await seal(env, 'enquiries.detail', plain, was.key), r = await d.run(`UPDATE enquiries SET title=?, due=?, next=?, detail_x=?, amount=CASE WHEN ? THEN ? ELSE amount END, rev=rev+1 WHERE id=? AND (? IS NULL OR rev=?)`, title, due, next, detail, money ? 1 : 0, amount, id, rev, rev);
      if (!r.meta.changes) throw await d.one('SELECT 1 x FROM enquiries WHERE id=?', id) ? new Bad('这条询价刚被别人改过，请关掉后重新打开再改', 409) : new Bad('这条询价已经被删了', 404);
      return { id };
    }
    const key = keyOf(b.key), old = () => d.one('SELECT id, no FROM enquiries WHERE key=?', key), customer = intId(b.customer, '客户'), p = noPrefix('XJ', today());
    const was = await old(); if (was) return was; const detail = await seal(env, 'enquiries.detail', plain, key);
    try {
      const now = Date.now(), [r] = await d.batch([d.q(`INSERT INTO enquiries(no,customer,title,due,next,detail_x,amount,user,ts,key,owner,took) SELECT ${NO('enquiries')},id,?,?,?,?,?,?,?,?,?,? FROM customers WHERE id=? AND off=0`, p, p, title, due, next, detail, amount, me.name, now, key, me.name, now, customer), logOn(d, by, '新增询价', 'no', 'key=?7', key)]);
      if (!r.meta.changes) throw new Bad('这个客户已经停用或删掉了，请重新选', 409, { field: 'customer' });
    } catch (e) { if (!isErr(e, 'enquiries.key')) throw e; }
    return old();
  }],
  'POST /api/enquiry/status': ['crm', async ({ d, env, b, me, by }) => {
    const id = intId(b.id), { from, status } = b; if (typeof status !== 'string' || typeof from !== 'string' || !Object.hasOwn(STATUS, status) || !Object.hasOwn(STATUS, from) || from === status) throw new Bad('状态不对，请刷新页面');
    const note = para(b.note, '说明', 1000, false, 'note'), over = status === 'won' || status === 'lost', next = over ? '' : b.next === undefined ? null : day(b.next, '下次跟进', { future: true, empty: true, field: 'next' });
    const amount = has(me, 'money') && String(b.amount ?? '').trim() ? cents(b.amount, '报价金额', 'amount') : null, key = crypto.randomUUID(), said = await seal(env, 'follows.text', `从“${STATUS[from]}”改成“${STATUS[status]}”${note ? '\n' + note : ''}`, key);
    try {
      await d.batch([d.guard('EXISTS(SELECT 1 FROM enquiries WHERE id=? AND status=?)', id, from), ...handle(d, by, id, status === 'quoted'), logOn(d, by, '改询价状态', 'no||?8', 'id=?7', id, `，从“${STATUS[from]}”改成“${STATUS[status]}”`), d.q('UPDATE enquiries SET status=?, next=COALESCE(?,next), amount=COALESCE(?,amount), rev=rev+1 WHERE id=?', status, next, amount, id),
        d.q(`INSERT INTO follows(customer,enquiry,text_x,key,kind,user,ts) SELECT customer,id,?,?,'status',?,? FROM enquiries WHERE id=?`, said, key, me.name, Date.now(), id)]);
    } catch (e) {
      if (!isErr(e, 'guard')) throw e; const now = await d.one('SELECT status FROM enquiries WHERE id=?', id); if (!now) throw new Bad('这条询价已经被删了', 404);
      if (now.status !== status) throw new Bad(`状态刚被别人改成“${STATUS[now.status]}”了，请刷新后再看`, 409); // 已经是要改的状态：重复提交，当作成功
    }
    return {};
  }],
  'POST /api/enquiry/delete': ['crm', async ({ d, b, by }) => {
    const id = intId(b.id), e = await d.one('SELECT no FROM enquiries WHERE id=?', id); if (!e) return {};
    try { await d.batch([d.q('DELETE FROM enquiries WHERE id=?', id), audit(d, by, '删除询价', e.no)]); }
    catch (x) { if (isErr(x, 'FOREIGN KEY')) throw new Bad('有跟进、图纸或订单的询价不能删。不做了可以改成“未成交”。', 409); throw x; }
    return {};
  }],

  'GET /api/follows': ['crm', async ({ d, env, url }) => {
    const p = url.searchParams, e = p.get('enquiry'); return followRows(d, env, `f.${e ? 'enquiry' : 'customer'}=?`, intId(e || p.get('customer')), Number(p.get('before')) || 0);
  }],
  'POST /api/follow': ['crm', async ({ d, env, b, me, by }) => {
    const key = keyOf(b.key), said = await seal(env, 'follows.text', para(b.text, '跟进内容', 1000, true, 'text'), key), enquiry = b.enquiry == null || b.enquiry === '' ? null : intId(b.enquiry, '询价');
    const st = [enquiry ? d.q('INSERT INTO follows(customer,enquiry,text_x,key,user,ts) SELECT customer,id,?,?,?,? FROM enquiries WHERE id=?', said, key, me.name, Date.now(), enquiry) : d.q('INSERT INTO follows(customer,text_x,key,user,ts) SELECT id,?,?,?,? FROM customers WHERE id=?', said, key, me.name, Date.now(), intId(b.customer, '客户'))];
    if (enquiry && b.next !== undefined) st.push(d.q(`UPDATE enquiries SET next=?, rev=rev+1 WHERE id=? AND status IN ${OPEN}`, day(b.next, '下次跟进', { future: true, empty: true, field: 'next' }), enquiry));
    if (enquiry && b.replied === true) st.push(...handle(d, by, enquiry, true));
    try { const [r] = await d.batch(st); if (!r.meta.changes) throw new Bad('这条记录已经被删了，请刷新页面', 404); } catch (e) { if (!isErr(e, 'follows.key')) throw e; }
    return {};
  }],

  /* ---------- 图纸 ---------- */
  'POST /api/drawing': ['crm', async ({ d, b }) => {
    const id = intId(b.id), enquiry = b.enquiry == null || b.enquiry === '' ? null : intId(b.enquiry, '询价');
    try {
      const r = await d.run('UPDATE drawings SET no=?, title=?, enquiry=? WHERE id=? AND (? IS NULL OR EXISTS(SELECT 1 FROM enquiries e WHERE e.id=? AND e.customer=drawings.customer))', text(b.no, '图号', 60, true, 'no'), text(b.title, '图名', 100, false, 'title'), enquiry, id, enquiry, enquiry);
      if (!r.meta.changes) throw new Bad('这张图或这条询价找不到了，请刷新页面', 404);
    } catch (e) { if (isErr(e, 'drawings.no')) throw new Bad('这个客户已经有这个图号了', 409, { field: 'no' }); throw e; }
    return {};
  }],
  // 上传分三步：先登记，再一块一块传，最后核对。中间断了就当没传过
  'POST /api/drawing/start': ['crm', async ({ d, env, b, me }) => {
    const file = keyOf(b.key), customer = intId(b.customer, '客户'), drawing = b.drawing == null ? null : intId(b.drawing, '图纸'), enquiry = b.enquiry == null || b.enquiry === '' ? null : intId(b.enquiry, '询价');
    const name = text(b.name, '文件名', 200, true), ext = (/\.([a-z0-9]{2,4})$/i.exec(name)?.[1] || '').toLowerCase(); if (!EXT.includes(ext)) throw new Bad(`只能传这些格式：${EXT.join('、')}`);
    const size = Number(b.size); if (!Number.isSafeInteger(size) || size <= 0) throw new Bad('这个文件是空的'); if (size > MAX_FILE) throw new Bad('一个文件最大 10 MB');
    const parts = Math.ceil(size / PART); if (!Array.isArray(b.hashes) || b.hashes.length !== parts || b.hashes.some(h => !/^[0-9a-f]{64}$/.test(h))) throw new Bad('文件校验码不对，请重新选文件');
    const no = text(b.no, '图号', 60, !drawing, 'no'), title = text(b.title, '图名', 100, false, 'title'), note = await seal(env, 'drawing_files.note', text(b.note, '版本说明', 200, false, 'note'), file), nameX = await seal(env, 'drawing_files.name', name, file), sha = await sha256(b.hashes.join(''));
    // 顺手清掉 6 小时前没传完的
    await d.batch([d.q('DELETE FROM uploads WHERE ts<?', Date.now() - 6 * 3600e3), d.q('DELETE FROM drawing_chunks WHERE file NOT IN (SELECT file FROM uploads) AND file NOT IN (SELECT file FROM drawing_files)')]);
    if (!await d.one('SELECT 1 x FROM customers WHERE id=?', customer)) throw new Bad('这个客户已经被删了', 404);
    if (enquiry && !await d.one('SELECT 1 x FROM enquiries WHERE id=? AND customer=?', enquiry, customer)) throw new Bad('这条询价找不到了，请刷新页面', 404);
    if (drawing) {
      if (!await d.one('SELECT 1 x FROM drawings WHERE id=? AND customer=?', drawing, customer)) throw new Bad('这张图已经被删了，请刷新页面', 404);
      if (await d.one(`SELECT 1 x FROM drawing_files f WHERE f.drawing=? AND f.sha=? AND ${WHOLE} AND f.ver=(SELECT max(ver) FROM drawing_files WHERE drawing=?)`, drawing, sha, drawing)) throw new Bad('这个文件和当前版本一模一样，不用再传', 409);
    } else if (await d.one('SELECT 1 x FROM drawings WHERE customer=? AND no=?', customer, no)) throw new Bad('这个客户已经有这个图号了，请传成那张图的新版本', 409, { field: 'no' });
    if ((await d.one('SELECT count(*) n FROM uploads WHERE user=?', me.name)).n >= 30) throw new Bad('您有很多文件没传完，请等它们传完，或者几个小时后再试', 409);
    const r = await d.run(`INSERT INTO uploads(file,customer,enquiry,drawing,no,title,name_x,ext,size,parts,hashes,sha,note_x,user,ts) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${USED}+?<=? ON CONFLICT(file) DO NOTHING`,
      file, customer, enquiry, drawing, no, title, nameX, ext, size, parts, JSON.stringify(b.hashes), sha, note, me.name, Date.now(), size, MAX_ALL);
    if (r.meta.size_after > MAX_DB) { await d.run('DELETE FROM uploads WHERE file=?', file); throw new Bad(FULL, 409); }
    if (!r.meta.changes && !await d.one('SELECT 1 x FROM uploads WHERE file=?', file)) throw new Bad(FULL, 409);
    return { part: PART, parts };
  }],
  // 这里收的是文件内容本身，不是 JSON，worker.js 里单独放行，大小和来源照样查
  'POST /api/drawing/part': ['crm', async ({ d, env, b, url, me }) => {
    const file = keyOf(url.searchParams.get('key')), seq = Number(url.searchParams.get('n')), u = await d.one('SELECT size, parts, hashes FROM uploads WHERE file=? AND user=?', file, me.name);
    if (!u) throw new Bad('这次上传已经过期，请重新选文件', 409); if (!Number.isInteger(seq) || seq < 0 || seq >= u.parts) throw new Bad('文件分块不对，请重新选文件');
    if (b.length !== Math.min(PART, u.size - seq * PART) || await sha256(b) !== JSON.parse(u.hashes)[seq]) throw new Bad('这一块在路上坏了，请再试一次', 409);
    // 数据库收二进制很慢，转成十六进制文字交给它，存进去还是二进制
    await d.run('INSERT INTO drawing_chunks(file,seq,size,data) SELECT ?,?,?,unhex(?) WHERE EXISTS(SELECT 1 FROM uploads WHERE file=?) ON CONFLICT(file,seq) DO NOTHING', file, seq, b.length, (await sealBytes(env, chunkAt(file, seq), b)).toHex(), file);
    return {};
  }, { raw: PART }],
  'POST /api/drawing/finish': ['crm', async ({ d, b, me }) => {
    const file = keyOf(b.key), done = () => d.one('SELECT f.drawing, f.ver FROM drawing_files f WHERE f.file=?', file), old = await done(); if (old) return { drawing: old.drawing, ver: letter(old.ver) };
    const u = await d.one('SELECT customer, no, drawing FROM uploads WHERE file=? AND user=?', file, me.name); if (!u) throw new Bad('这次上传已经过期，请重新选文件', 409);
    const st = [d.guard('EXISTS(SELECT 1 FROM uploads u WHERE u.file=? AND (SELECT count(*) FROM drawing_chunks WHERE file=u.file)=u.parts AND (SELECT sum(size) FROM drawing_chunks WHERE file=u.file)=u.size)', file)];
    if (!u.drawing) st.push(d.q('INSERT INTO drawings(customer,enquiry,no,title,user,ts) SELECT customer,enquiry,no,title,user,? FROM uploads WHERE file=?', Date.now(), file));
    st.push(d.q('INSERT INTO drawing_files(drawing,ver,file,name_x,ext,size,parts,sha,note_x,user,ts) SELECT w.id,(SELECT COALESCE(max(ver),0)+1 FROM drawing_files WHERE drawing=w.id),u.file,u.name_x,u.ext,u.size,u.parts,u.sha,u.note_x,u.user,? FROM uploads u JOIN drawings w ON w.id=u.drawing OR (u.drawing IS NULL AND w.customer=u.customer AND w.no=u.no) WHERE u.file=?', Date.now(), file), d.q('DELETE FROM uploads WHERE file=?', file));
    try { await d.batch(st); } catch (e) {
      const now = await done(); if (now) return { drawing: now.drawing, ver: letter(now.ver) };
      if (isErr(e, 'guard')) throw new Bad('文件没有传完整，请再试一次', 409); if (isErr(e, 'drawings.no')) throw new Bad('这个图号刚被别人用了，请改一下图号', 409, { field: 'no' }); if (isErr(e, 'FOREIGN KEY')) throw new Bad('这个客户或询价刚被删了', 409); throw e;
    }
    const now = await done(); if (!now) throw new Bad('这张图已经被删了，请刷新页面', 404); return { drawing: now.drawing, ver: letter(now.ver) };
  }],
  'POST /api/drawing/cancel': ['crm', async ({ d, b, me }) => {
    const file = keyOf(b.key); await d.batch([d.q('DELETE FROM drawing_chunks WHERE file IN (SELECT file FROM uploads WHERE file=? AND user=?)', file, me.name), d.q('DELETE FROM uploads WHERE file=? AND user=?', file, me.name)]); return {};
  }],
  // 一次给一块，浏览器自己拼起来。永远当附件下载，不会在页面里打开
  'GET /api/drawing/file': ['crm', async ({ d, env, url, by }) => {
    const id = intId(url.searchParams.get('id')), n = Number(url.searchParams.get('n')) || 0, r = await d.one('SELECT f.file, f.name_x, f.ver, w.no, hex(c.data) data FROM drawing_files f JOIN drawings w ON w.id=f.drawing LEFT JOIN drawing_chunks c ON c.file=f.file AND c.seq=? WHERE f.id=?', n, id);
    if (!r) throw new Bad('这个文件已经被删了', 404); if (!r.data) throw new Bad('只有图纸记录，没有文件。备份里不包含图纸文件，请重新上传。', 404);
    if (n === 0) await audit(d, by, '下载图纸', `${r.no} 版本 ${letter(r.ver)}`).run();
    return new Response(await openBytes(env, chunkAt(r.file, n), Uint8Array.fromHex(r.data)), { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(await open(env, 'drawing_files.name', r.name_x, r.file)).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}` } });
  }],
  'POST /api/drawing/delete': ['admin', async ({ d, b, by }) => {
    const id = intId(b.id), w = await d.one('SELECT no FROM drawings WHERE id=?', id); if (!w) return {};
    await d.batch([...dropDrawings(d, 'id=?', id), audit(d, by, '删除图纸', w.no)]); return {};
  }, { sure: true, ask: async ({ d, b }) => { // 删了找不回，备份里也没有图纸文件
    const id = intId(b.id), w = await d.one('SELECT w.no, c.name, (SELECT count(*) FROM drawing_files f WHERE f.drawing=w.id) n FROM drawings w JOIN customers c ON c.id=w.customer WHERE w.id=?', id); return w && { say: `删除图纸 ${w.no}（${w.name}，${w.n} 个版本，找不回来）`, b: { id } };
  } }],

  /* ---------- 示例数据 ---------- */
  'POST /api/crm/demo': ['admin', async ({ d, env, me }) => {
    const t = Date.now(), at = n => today(t + n * 864e5), C = [['示例客户甲', '示例联系人一', '000-0000-0001'], ['示例客户乙', '示例联系人二', '000-0000-0002'], ['示例客户丙', '示例联系人三', '000-0000-0003']];
    const E = [[0, '示例电池包外框 50 件', 'new', at(5), at(1), 2], [0, '示例铝合金支架 200 件', 'quoting', at(3), at(0), 3], [1, '示例钣金外壳 30 件', 'quoted', at(-1), at(-1), 6, 1280000], [1, '示例机加工底板 80 件', 'won', '', '', 15, 960000], [2, '示例焊接框架 10 件', 'lost', '', '', 20, 450000]];
    const detail = '示例数据，不是真的客户要求。\n材料：示例材料\n表面：示例处理', said = '示例跟进：已经和客户确认了数量。', st = [d.guard('NOT EXISTS(SELECT 1 FROM customers)')];
    for (const [name, who, tel] of C) {
      const key = 'demo-' + crypto.randomUUID(), v = await Promise.all([who, tel, 'demo@example.com', '示例地址', '示例数据'].map((t, i) => seal(env, 'customers.' + FIELDS[i], t, key)));
      st.push(d.q('INSERT INTO customers(name,contact_x,phone_x,email_x,address_x,note_x,key,demo,user,ts) VALUES(?,?,?,?,?,?,?,1,?,?)', name, ...v, key, me.name, t));
    }
    for (const [c, title, s, due, next, ago, amount] of E) {
      const ts = t - ago * 864e5, p = noPrefix('XJ', today(ts)), key = 'demo-' + crypto.randomUUID();
      st.push(d.q(`INSERT INTO enquiries(no,customer,title,status,due,next,detail_x,amount,demo,user,ts,key) SELECT ${NO('enquiries')},id,?,?,?,?,?,?,1,?,?,? FROM customers WHERE name=?`, p, p, title, s, due, next, await seal(env, 'enquiries.detail', detail, key), amount ?? null, me.name, ts, key, C[c][0]));
      if (s !== 'new') st.push(d.q('INSERT INTO follows(customer,enquiry,text_x,key,user,ts) SELECT customer,id,?,?,?,? FROM enquiries WHERE key=?', await seal(env, 'follows.text', said, key), key, me.name, ts + 36e5, key));
    }
    try { await d.batch(st); } catch (e) { if (isErr(e, 'guard')) throw new Bad('已经有客户了，不能再放示例数据', 409); throw e; } return {};
  }],
  'POST /api/crm/demo/clear': ['admin', async ({ d, by }) => {
    const e = 'SELECT id FROM enquiries WHERE demo=1', idle = t => t.map(x => `AND NOT EXISTS(SELECT 1 FROM ${x} x WHERE x.customer=customers.id)`).join(' ');
    // 自己在示例客户下面录的东西会留着，这个客户也就留着
    try {
      await d.batch([d.q(`DELETE FROM follows WHERE enquiry IN (${e})`), d.q(`UPDATE drawings SET enquiry=NULL WHERE enquiry IN (${e})`), d.q('DELETE FROM enquiries WHERE demo=1'), d.q(`DELETE FROM customers WHERE demo=1 ${idle(['enquiries', 'follows', 'drawings', 'orders', 'papers'])}`), audit(d, by, '清掉示例客户和询价')]);
    } catch (x) { if (isErr(x, 'FOREIGN KEY')) throw new Bad('示例询价还连着订单，请先清掉示例订单', 409); throw x; } return {};
  }],
};

/* ---------- 通知 ---------- */
// 没人接手的提醒所有能管询价的人；有人接手后，只提醒负责人（拖久了管理员也会收到），别人看到“某某已接手”
export async function notices(d, me) {
  if (!has(me, 'crm')) return [];
  const t = today(), now = Date.now(), DAY = 864e5, hours = await lateHours(d), on = `EXISTS(SELECT 1 FROM users u WHERE u.name=e.owner AND u.off=0 AND u.role IN (${CRM_ROLES}))`, rows = await d.all(`SELECT e.id, e.title, e.status, e.next, e.owner, e.took, e.giver, e.replied, COALESCE(e.got,e.ts) got, c.name, ${on} here FROM enquiries e JOIN customers c ON c.id=e.customer WHERE e.status IN ${OPEN} AND ((e.next<>'' AND e.next<=?1) OR (e.status='new' AND (e.owner='' OR e.ts<?2)) OR (e.status='quoting' AND e.replied IS NULL AND e.took<?2-?3) OR e.took>?2) ORDER BY e.next='', e.next, e.id DESC LIMIT 200`, t, now - DAY, DAY);
  return rows.flatMap(e => {
    const mine = e.owner === me.name, all = !e.here, boss = has(me, 'admin'), x = { text: `${e.name}，${e.title}${e.owner && !mine ? `，${e.owner}在办` : ''}`, hash: '#enquiries/' + e.id };
    if (e.next && e.next < t && (mine || all || boss)) return { id: `crm-next-${e.id}-${e.next}-late`, level: 'danger', title: `该跟进了，原定 ${e.next}`, ...x };
    if (e.next && e.next === t && (mine || all)) return { id: `crm-next-${e.id}-${e.next}`, level: 'warning', title: '今天要跟进的询价', ...x };
    if (e.replied == null && e.got < now - DAY && (e.status === 'new' || e.took < now - 2 * DAY) && (mine || all || boss)) return { id: `crm-new-${e.id}`, level: 'warning', title: all ? '询价超过 1 天还没人接手' : '询价超过 1 天还没回复客户', ...x };
    if (!e.owner && e.status === 'new' && e.got < now - hours * 3600e3) return { id: `crm-free-${e.id}-${e.got}-late`, level: 'danger', title: `询价超过 ${hours} 小时没人接手`, ...x };
    if (!e.owner && e.status === 'new') return { id: `crm-free-${e.id}-${e.got}`, level: 'warning', title: '有询价等人接手', ...x };
    if (e.took > now - DAY && !mine && e.owner) return { id: `crm-took-${e.id}-${e.took}`, level: 'info', title: `${e.owner}已接手`, text: `${e.name}，${e.title}`, hash: x.hash };
    if (e.took > now - DAY && mine && e.giver) return { id: `crm-give-${e.id}-${e.took}`, level: 'warning', title: `${e.giver}把一条询价转给您`, ...x };
    return [];
  }).slice(0, 50);
}
