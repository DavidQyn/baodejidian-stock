// SPDX-License-Identifier: AGPL-3.0-only
// 合同和送货单。开出去以后内容不能改，只能作废。送货单会同时改订单的已送数量，也可以同时开出库单
import { Bad, alarm, NO, audit, cents, day, has, intId, isErr, keyOf, like, list, milli, noPrefix, text, today } from './lib.js';
import { open, seal } from './vault.js';
import { explain, postStmts } from './stock.js';

export const schema = [['papers-1', [
  // type：contract 合同，delivery 送货单。body_x 是加密的整份内容（JSON），出单后不再变；stock 是送货单带出的出库单
  `CREATE TABLE papers(id INTEGER PRIMARY KEY, no TEXT UNIQUE NOT NULL, type TEXT NOT NULL, customer INTEGER NOT NULL REFERENCES customers(id), ord INTEGER REFERENCES orders(id), date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'issued', body_x TEXT NOT NULL, stock INTEGER REFERENCES docs(id), demo INTEGER NOT NULL DEFAULT 0, user TEXT NOT NULL, ts INTEGER NOT NULL, key TEXT UNIQUE NOT NULL)`,
  `CREATE INDEX papers_customer ON papers(customer)`, `CREATE INDEX papers_ord ON papers(ord)`,
]], ['papers-2', [
  `ALTER TABLE papers ADD COLUMN void_x TEXT NOT NULL DEFAULT ''`, `ALTER TABLE papers ADD COLUMN void_user TEXT NOT NULL DEFAULT ''`, `ALTER TABLE papers ADD COLUMN void_ts INTEGER NOT NULL DEFAULT 0`, `ALTER TABLE papers ADD COLUMN void_key TEXT NOT NULL DEFAULT ''`,
  `CREATE INDEX papers_stock ON papers(stock)`,
  // 开出去的单只能从“已开”变成“作废”，其他一个字都不能动；只有示例能删
  `CREATE TRIGGER papers_keep BEFORE UPDATE ON papers WHEN NOT (OLD.status='issued' AND NEW.status='void' AND NEW.id=OLD.id AND NEW.no=OLD.no AND NEW.type=OLD.type AND NEW.customer=OLD.customer AND NEW.ord IS OLD.ord AND NEW.date=OLD.date AND NEW.body_x=OLD.body_x AND NEW.stock IS OLD.stock AND NEW.demo=OLD.demo AND NEW.user=OLD.user AND NEW.ts=OLD.ts AND NEW.key=OLD.key)
    BEGIN SELECT RAISE(ABORT, 'PAPER_KEEP'); END`,
  `CREATE TRIGGER papers_stay BEFORE DELETE ON papers WHEN OLD.demo=0 BEGIN SELECT RAISE(ABORT, 'PAPER_KEEP'); END`,
  // 送货单带出的出库单不能单独冲销，要从送货单那边作废，两边才对得上
  `CREATE TRIGGER papers_docs BEFORE INSERT ON docs WHEN NEW.void_of IS NOT NULL AND EXISTS(SELECT 1 FROM papers WHERE stock=NEW.void_of AND status='issued') BEGIN SELECT RAISE(ABORT, 'PAPER_STOCK'); END`,
]]];
export const tables = ['papers'];

const TYPES = { contract: ['HT', '合同'], delivery: ['SH', '送货单'] };
/* ---------- 示例条款。公司自己的条款由管理员在页面上填，不写在代码里 ---------- */
export const SAMPLE = {
  pay: '订货付 ____%，发货前付清余款。',
  terms: ['1. 价格是否含税、税率是多少：____。', '2. 质量按双方确认的图纸和样品。', '3. 收到货后 ____ 天内验收，有问题书面通知。', '4. 交货地点、运费由谁付：____。', '5. 图纸和技术资料只用于这张订单，不给别人。', '6. 晚交货、晚付款怎么算：____。', '7. 有争议先商量，商量不成：____。'].join('\n'),
};
const COMPANY = { name: ['公司名称', 80], address: ['公司地址', 150], phone: ['公司电话', 40], tax: ['税号', 40], bank: ['开户行和账号', 150] };
// 条款要留换行，别的看不见的字符都去掉
const para = (v, label, max, field) => {
  const s = String(v ?? '').normalize('NFC').replace(/\r\n?/g, '\n').split('\n').map(x => text(x, label, max, false, field)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!s) throw new Bad(`请填写${label}`, 400, { field }); if (s.length > max) throw new Bad(`${label}太长，最多 ${max} 个字`, 400, { field }); return s;
};
const same = t => t.pay === SAMPLE.pay && t.terms === SAMPLE.terms;
export async function settings(d, env) {
  const r = Object.fromEntries((await d.all("SELECT k,v FROM meta WHERE k IN ('paper_company','paper_terms')")).map(x => [x.k, x.v]));
  const t = r.paper_terms ? JSON.parse(r.paper_terms) : { ...SAMPLE, ok: false }, c = r.paper_company ? JSON.parse(await open(env, 'meta.paper_company', r.paper_company, '')) : {};
  return { company: Object.fromEntries(Object.keys(COMPANY).map(k => [k, c[k] || ''])), pay: t.pay, terms: t.terms, sample: !t.ok || same(t) };
}

/* ---------- 金额 ---------- */
// 数量是千分之一，单价是分，用大整数乘，四舍五入到分
export const lineCents = (qty, price) => (BigInt(qty) * BigInt(price) + 500n) / 1000n;
// 大写金额，单位是分
export function capital(n) {
  const D = '零壹贰叁肆伍陆柒捌玖', U = ['', '拾', '佰', '仟'], G = ['', '万', '亿', '万亿'], s = String(BigInt(n)).padStart(3, '0'), yuan = s.slice(0, -2).replace(/^0+/, ''), [jiao, fen] = s.slice(-2);
  let out = '', zero = false, some = false; // some：这一节（四位）里有没有数
  for (let i = 0; i < yuan.length; i++) {
    const left = yuan.length - 1 - i, x = yuan[i];
    if (x === '0') zero = true; else { if (zero && out) out += '零'; zero = false; some = true; out += D[x] + U[left % 4]; }
    if (left % 4 === 0) { if (some) out += G[left / 4]; some = false; }
  }
  if (out) out += '元';
  if (jiao === '0' && fen === '0') return (out || '零元') + '整';
  if (jiao !== '0') out += D[jiao] + '角'; else if (out) out += '零';
  return out + (fen !== '0' ? D[fen] + '分' : '整');
}

/* ---------- 读订单 ---------- */
async function readOrder(d, id) {
  const [o, l, p] = await d.batch([
    d.q('SELECT o.id,o.no,o.title,o.ref,o.date,o.due,o.status,o.customer,o.demo OR c.demo demo,c.key ckey,c.name,c.contact_x,c.phone_x,c.address_x FROM orders o JOIN customers c ON c.id=o.customer WHERE o.id=?', id),
    d.q('SELECT l.*, i.qty have, i.unit iunit, i.code, i.name iname, i.off FROM order_lines l LEFT JOIN items i ON i.id=l.item WHERE l.ord=? ORDER BY l.seq,l.id', id),
    d.q("SELECT no,type FROM papers WHERE ord=? AND status='issued' ORDER BY id", id),
  ]);
  const x = o.results[0]; if (!x) throw new Bad('找不到这张订单，请刷新页面', 404); if (x.status === 'cancel') throw new Bad('这张订单已经取消，不能再开单', 409);
  if (!l.results.length) throw new Bad('这张订单里还没有产品，请先到订单里加上', 409);
  return { o: x, lines: l.results, papers: p.results };
}
// 能从库存扣的：对应了物料、没停用、单位一样
const canPost = l => l.item != null && !l.off && l.iunit === l.unit;
const priced = lines => {
  let sum = 0n; const rows = lines.map(l => {
    if (l.price == null) throw new Bad(`${l.name} 还没有单价，请先到订单里填好`, 409);
    const a = lineCents(l.qty, l.price); sum += a; return { line: l.id, name: l.name, drawing: l.drawing, qty: l.qty / 1000, unit: l.unit, price: l.price / 100, amount: Number(a) / 100 };
  });
  if (sum >= 10n ** 12n) throw new Bad('合同金额太大，请检查订单里的数量和单价'); return { rows, sum };
};

/* ---------- 开单 ---------- */
const byKey = (d, key) => d.one('SELECT id,no FROM papers WHERE key=?', key);
const insert = (d, x) => { const p = noPrefix(TYPES[x.type][0], x.date); return d.q(`INSERT INTO papers(no,type,customer,ord,date,body_x,stock,demo,user,ts,key) SELECT ${NO('papers')},?,?,?,?,?,(SELECT id FROM docs WHERE key=?),?,?,?,?`, p, p, x.type, x.o.customer, x.o.id, x.date, x.body, x.stockKey || '', x.o.demo ? 1 : 0, x.me.name, Date.now(), x.key); };
async function snapshot(env, o, company) {
  const [contact, phone, address] = await Promise.all(['contact', 'phone', 'address'].map(k => open(env, 'customers.' + k, o[k + '_x'], o.ckey)));
  return { v: 1, company, customer: { name: o.name, contact, phone, address }, order: { no: o.no, ref: o.ref, title: o.title } };
}
async function contract({ d, env, b, me, by }) {
  const key = keyOf(b.key), old = await byKey(d, key); if (old) return old;
  const date = day(b.date, '签订日期'), due = day(b.due, '交货日期', { future: true, field: 'due' }); if (due < date) throw new Bad('交货日期不能早于签订日期', 400, { field: 'due' });
  const pay = para(b.pay, '付款方式', 500, 'pay'), terms = para(b.terms, '其他条款', 5000, 'terms');
  const { o, lines } = await readOrder(d, intId(b.order, '订单')), { rows, sum } = priced(lines), set = await settings(d, env);
  if (cents(b.total, '合计') !== Number(sum)) throw new Bad('订单里的数量或单价刚改过，请回到第一步重新选订单', 409);
  const body = await seal(env, 'papers.body', JSON.stringify({ ...await snapshot(env, o, set.company), lines: rows, total: Number(sum) / 100, capital: capital(sum), due, pay, terms, sample: set.sample || same({ pay, terms }) }), key);
  try { await d.batch([d.guard("EXISTS(SELECT 1 FROM orders WHERE id=? AND status<>'cancel')", o.id), insert(d, { type: 'contract', o, date, body, me, key }), audit(d, by, '开合同', o.no)]); }
  catch (e) { const r = await byKey(d, key); if (r) return r; if (isErr(e, 'guard_ok')) throw new Bad('这张订单刚被取消，不能再开单', 409); throw e; }
  return byKey(d, key);
}
async function delivery({ d, env, b, me, by }) {
  const key = keyOf(b.key), old = await byKey(d, key); if (old) return old;
  const date = day(b.date, '送货日期'), carrier = text(b.carrier, '物流公司', 60, false, 'carrier'), driver = text(b.driver, '司机或送货人', 60, false, 'driver'), note = text(b.note, '备注', 300, false, 'note');
  const ask = new Map(); for (const l of list(b.lines, 200, '送货内容')) { const id = intId(l?.line, '产品'); if (ask.has(id)) throw new Bad('同一行填了两次，请刷新页面'); ask.set(id, milli(l.qty, '这次送的数量', { field: 'q' + id })); }
  const { o, lines } = await readOrder(d, intId(b.order, '订单')), now = lines.filter(l => ask.has(l.id));
  if (now.length !== ask.size) throw new Bad('订单里的产品刚改过，请回到第一步重新选订单', 409);
  const over = ls => { for (const l of ls) if (l.sent + ask.get(l.id) > l.qty) return new Bad(l.qty > l.sent ? `${l.name} 只剩 ${(l.qty - l.sent) / 1000} ${l.unit} 没送` : `${l.name} 已经送完了`, 409, { field: 'q' + l.id }); };
  const bad = over(now); if (bad) throw bad;
  const { name, address, phone } = (await settings(d, env)).company, go = JSON.stringify(now.map(l => [l.id, ask.get(l.id), l.item, l.name, l.unit]));
  const post = b.post ? now.filter(canPost).map(l => ({ item: l.item, qty: -ask.get(l.id) })) : [], stockKey = post.length ? key + '-ck' : '';
  const body = await seal(env, 'papers.body', JSON.stringify({ ...await snapshot(env, o, { name, address, phone }), lines: now.map(l => ({ line: l.id, name: l.name, drawing: l.drawing, qty: ask.get(l.id) / 1000, unit: l.unit })), carrier, driver, note }), key);
  const st = [
    d.guard("EXISTS(SELECT 1 FROM orders WHERE id=? AND status<>'cancel')", o.id),
    d.guard('(SELECT count(*) FROM json_each(?) j JOIN order_lines l ON l.id=j.value->>0 WHERE l.ord=? AND l.sent+(j.value->>1)<=l.qty AND l.item IS (j.value->>2) AND l.name=j.value->>3 AND l.unit=j.value->>4)=?', go, o.id, now.length),
    ...(post.length ? postStmts(d, { type: 'out', kind: '成品发货', date, party: o.name, ref: o.no, person: driver.slice(0, 30), key: stockKey }, post, me) : []),
    d.q('UPDATE order_lines SET sent=sent+(SELECT j.value->>1 FROM json_each(?1) j WHERE j.value->>0=order_lines.id) WHERE id IN (SELECT value->>0 FROM json_each(?1))', go),
    insert(d, { type: 'delivery', o, date, body, me, key, stockKey }),
    ...(post.length ? [d.q('UPDATE docs SET ref=(SELECT no FROM papers WHERE key=?) WHERE key=?', key, stockKey)] : []), // 出库单上写送货单号，两边好对
    d.q("INSERT INTO order_logs(ord,act,note,user,ts) SELECT ord,'送货',no,user,ts FROM papers WHERE key=?", key),
    audit(d, by, '开送货单', o.no),
  ];
  try { await d.batch(st); } catch (e) {
    const r = await byKey(d, key); if (r) return r;
    if (isErr(e, 'guard_ok')) { const x = await readOrder(d, o.id); throw over(x.lines.filter(l => ask.has(l.id))) || new Bad('这张订单刚被别人改过，请回到第一步重新选订单', 409); }
    throw await explain(d, e, stockKey, post);
  }
  return byKey(d, key);
}

/* ---------- 作废 ---------- */
async function cancel({ d, env, b, me, by }) {
  const key = keyOf(b.key), x = await d.one('SELECT * FROM papers WHERE id=?', intId(b.id)); if (!x || !mayType(me, x.type)) throw new Bad('找不到这张单', 404);
  const gone = r => { if (r.void_key === key) return { no: r.no }; throw new Bad('这张单已经作废过了', 409); }; if (x.status !== 'issued') return gone(x);
  const note = await seal(env, 'papers.void', text(b.note, '作废原因', 300, true, 'note'), x.key);
  const st = [d.q("UPDATE papers SET status='void', void_x=?, void_user=?, void_ts=?, void_key=? WHERE id=? AND status='issued'", note, me.name, Date.now(), key, x.id), d.guard('EXISTS(SELECT 1 FROM papers WHERE id=? AND void_key=?)', x.id, key)];
  let back = [];
  if (x.type === 'delivery') {
    const go = JSON.stringify(JSON.parse(await open(env, 'papers.body', x.body_x, x.key)).lines.map(l => [l.line, Math.round(l.qty * 1000)]));
    st.push(d.guard('(SELECT count(*) FROM json_each(?) j JOIN order_lines l ON l.id=j.value->>0 WHERE l.ord=? AND l.sent>=j.value->>1)=json_array_length(?)', go, x.ord, go),
      d.q('UPDATE order_lines SET sent=sent-(SELECT j.value->>1 FROM json_each(?1) j WHERE j.value->>0=order_lines.id) WHERE id IN (SELECT value->>0 FROM json_each(?1))', go),
      d.q("INSERT INTO order_logs(ord,act,note,user,ts) VALUES(?,'送货单作废',?,?,?)", x.ord, x.no, me.name, Date.now()));
    // 出库单也冲销，货退回库存
    const doc = x.stock && await d.one('SELECT d.id,d.party,d.ref,EXISTS(SELECT 1 FROM docs v WHERE v.void_of=d.id) off FROM docs d WHERE d.id=?', x.stock);
    if (doc && !doc.off) {
      back = (await d.all('SELECT item,-qty qty,batch FROM lines WHERE doc=? ORDER BY id', doc.id));
      st.push(...postStmts(d, { type: 'void', kind: '冲销', date: today(), party: doc.party, ref: doc.ref, note: `送货单 ${x.no} 作废`, key: key + '-ck', void_of: doc.id }, back, me));
    }
  }
  st.push(audit(d, by, '作废' + TYPES[x.type][1], x.no));
  try { await d.batch(st); } catch (e) {
    const r = await d.one('SELECT no,status,void_key FROM papers WHERE id=?', x.id); if (r.status !== 'issued') return gone(r);
    if (isErr(e, 'guard_ok')) throw new Bad('订单里的产品改过了，和这张送货单对不上，不能作废', 409);
    throw await explain(d, e, key + '-ck', back);
  }
  return { no: x.no };
}

/* ---------- 谁能看什么：合同要能看价格；送货单仓管也能开 ---------- */
const mayType = (me, type) => (type === 'contract' ? has(me, 'paper') && has(me, 'money') : type === 'delivery' && (has(me, 'paper') || has(me, 'order.w')));
export const types = me => Object.keys(TYPES).filter(t => mayType(me, t)); // 全站搜索也用
const need = (me, type) => { if (!Object.hasOwn(TYPES, String(type))) throw new Bad('单据类型不对'); if (!mayType(me, type)) throw new Bad('您的账号没有这个权限', 403); return type; };
const ROW = `SELECT p.id,p.no,p.type,p.customer,c.name customer_name,p.ord "order",o.no order_no,o.title,p.date,p.status,p.demo,p.user,p.ts,s.no stock_no FROM papers p JOIN customers c ON c.id=p.customer LEFT JOIN orders o ON o.id=p.ord LEFT JOIN docs s ON s.id=p.stock`;
const rowOut = r => ({ ...r, demo: !!r.demo });

export const routes = {
  'GET /api/papers': ['order', async ({ d, url, me }) => {
    const p = url.searchParams, w = [], a = [], types = Object.keys(TYPES).filter(t => mayType(me, t)); if (!types.length) throw new Bad('您的账号没有这个权限', 403);
    if (p.get('type')) { w.push('p.type=?'); a.push(need(me, p.get('type'))); } else { w.push(`p.type IN (${types.map(() => '?')})`); a.push(...types); }
    for (const [k, c] of [['order', 'p.ord'], ['customer', 'p.customer']]) if (p.get(k)) { w.push(c + '=?'); a.push(intId(p.get(k))); }
    if (['issued', 'void'].includes(p.get('status'))) { w.push('p.status=?'); a.push(p.get('status')); }
    if ((p.get('q') || '').trim()) { const f = ['p.no', 'c.name', 'o.no', 'o.title', 'o.ref']; w.push('(' + f.map(x => x + " LIKE ? ESCAPE '\\'").join(' OR ') + ')'); a.push(...f.map(() => like(p.get('q')))); }
    if (p.get('before')) { w.push('p.id<?'); a.push(intId(p.get('before'))); }
    const rows = await d.all(`${ROW} WHERE ${w.join(' AND ')} ORDER BY p.id DESC LIMIT 101`, ...a);
    return { rows: rows.slice(0, 100).map(rowOut), more: rows.length > 100 };
  }],
  'GET /api/paper': ['order', async ({ d, env, url, me }) => {
    const id = intId(url.searchParams.get('id')), r = await d.one(ROW.replace('SELECT ', 'SELECT p.key,p.body_x,p.void_x,p.void_user,p.void_ts,') + ' WHERE p.id=?', id); if (!r || !mayType(me, r.type)) throw new Bad('找不到这张单', 404);
    const { body_x, void_x, key, ...x } = r, body = JSON.parse(await open(env, 'papers.body', body_x, key));
    if (!has(me, 'crm')) body.customer = { name: body.customer.name, hidden: true }; // 联系方式只给业务和管理员
    return { ...rowOut(x), body, void_note: await open(env, 'papers.void', void_x, key) };
  }],
  // 开单时选订单用。left：还有没有没送完的
  'GET /api/paper/orders': ['order', async ({ d, url, me }) => {
    const t = need(me, url.searchParams.get('type')), rows = await d.all(`SELECT o.id,o.no,o.title,o.customer,c.name customer_name,EXISTS(SELECT 1 FROM order_lines l WHERE l.ord=o.id AND l.sent<l.qty) "left" FROM orders o JOIN customers c ON c.id=o.customer WHERE ${t === 'contract' ? "o.status='open'" : "o.status<>'cancel' AND EXISTS(SELECT 1 FROM order_lines l WHERE l.ord=o.id AND l.sent<l.qty)"} ORDER BY o.id DESC LIMIT 500`);
    return { rows: rows.map(r => ({ ...r, left: !!r.left })) };
  }],
  // 开单时要的全部内容，按类型给，送货单里没有价格
  'GET /api/paper/new': ['order', async ({ d, env, url, me }) => {
    const type = need(me, url.searchParams.get('type')), { o, lines, papers } = await readOrder(d, intId(url.searchParams.get('order'), '订单'));
    const out = { order: { id: o.id, no: o.no, title: o.title, ref: o.ref, due: o.due, status: o.status, customer: o.customer, customer_name: o.name }, papers: papers.filter(p => p.type === type).map(p => p.no) }, set = await settings(d, env);
    if (type === 'delivery') return { ...out, company: !!set.company.name, lines: lines.map(l => ({ id: l.id, name: l.name, drawing: l.drawing, unit: l.unit, qty: l.qty / 1000, sent: l.sent / 1000, left: Math.max(0, l.qty - l.sent) / 1000, item: l.item, have: canPost(l) ? l.have / 1000 : null, why: l.item == null ? '没有对应库存物料' : l.off ? '物料已停用' : l.iunit !== l.unit ? `单位不同，库存按${l.iunit}算` : '' })) };
    const { rows, sum } = priced(lines); return { ...out, lines: rows, total: Number(sum) / 100, capital: capital(sum), pay: set.pay, terms: set.terms, sample: set.sample, missing: Object.keys(COMPANY).filter(k => !set.company[k]).map(k => COMPANY[k][0]) };
  }],
  'POST /api/paper': ['order', x => { const t = need(x.me, x.b.type); return t === 'contract' ? contract(x) : delivery(x); }],
  'POST /api/paper/void': ['order', cancel],
  'GET /api/paper/settings': ['admin', async ({ d, env }) => settings(d, env)],
  'POST /api/paper/company': ['admin', async ({ d, env, b, by }) => {
    const c = Object.fromEntries(Object.entries(COMPANY).map(([k, [t, n]]) => [k, text(b[k], t, n, false, k)]));
    await d.batch([d.q("INSERT INTO meta(k,v) VALUES('paper_company',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", await seal(env, 'meta.paper_company', JSON.stringify(c), '')), audit(d, by, '修改公司资料'), alarm(d, 'company', 0, '', by.name)]); return {};
  }, { sure: true }],
  'POST /api/paper/terms': ['admin', async ({ d, b, by }) => {
    const t = { pay: para(b.pay, '付款方式', 500, 'pay'), terms: para(b.terms, '其他条款', 5000, 'terms'), ok: b.ok === true };
    if (t.ok && same(t)) throw new Bad('现在还是示例原文，请先改成公司自己的条款', 400, { field: 'terms' });
    await d.batch([d.q("INSERT INTO meta(k,v) VALUES('paper_terms',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", JSON.stringify(t)), audit(d, by, '修改合同条款', t.ok ? '公司已确认' : '还没确认')]); return {};
  }],
  'POST /api/papers/demo': ['admin', async x => {
    const { d } = x; if (await d.one('SELECT 1 x FROM papers LIMIT 1')) throw new Bad('已经有单据了，不能再放示例数据', 409);
    const o = await d.one("SELECT o.id FROM orders o WHERE o.demo=1 AND o.status='open' AND EXISTS(SELECT 1 FROM order_lines l WHERE l.ord=o.id AND l.sent<l.qty) AND NOT EXISTS(SELECT 1 FROM order_lines l WHERE l.ord=o.id AND l.price IS NULL) ORDER BY o.id LIMIT 1");
    if (!o) throw new Bad('示例单据要用到示例订单。请先到“订单进度”放示例数据。', 409);
    const { lines } = await readOrder(d, o.id), key = 'demo-' + crypto.randomUUID(), date = today();
    await contract({ ...x, b: { key: key + '-h', order: o.id, date, due: today(Date.now() + 14 * 864e5), pay: SAMPLE.pay, terms: SAMPLE.terms, total: String(Number(priced(lines).sum) / 100) } });
    const l = lines.find(i => i.sent < i.qty), left = l.qty - l.sent; await delivery({ ...x, b: { key: key + '-s', order: o.id, date, carrier: '示例物流', driver: '示例司机', note: '示例数据', post: false, lines: [{ line: l.id, qty: String((left > 1000 ? Math.floor(left / 2000) * 1000 : left) / 1000) }] } }); return {};
  }],
  'POST /api/papers/demo/clear': ['admin', async ({ d, env, by }) => {
    const rows = await d.all("SELECT p.id,p.no,p.type,p.status,p.key,p.body_x,p.stock FROM papers p WHERE p.demo=1"), live = rows.filter(r => r.status === 'issued' && r.type === 'delivery');
    const s = live.find(r => r.stock); if (s) throw new Bad(`${s.no} 扣过库存，请先作废它，再清示例数据`, 409);
    const st = [d.guard("(SELECT json_group_array(id||status) FROM (SELECT id,status FROM papers WHERE demo=1 ORDER BY id))=?", JSON.stringify(rows.map(r => r.id + r.status)))];
    for (const r of live) st.push(d.q('UPDATE order_lines SET sent=MAX(0,sent-(SELECT j.value->>1 FROM json_each(?1) j WHERE j.value->>0=order_lines.id)) WHERE id IN (SELECT value->>0 FROM json_each(?1))', JSON.stringify(JSON.parse(await open(env, 'papers.body', r.body_x, r.key)).lines.map(l => [l.line, Math.round(l.qty * 1000)]))));
    try { await d.batch([...st, d.q('DELETE FROM papers WHERE demo=1'), audit(d, by, '清掉示例单据')]); } catch (e) { if (isErr(e, 'guard_ok')) throw new Bad('示例单据刚有变动，请再点一次', 409); throw e; } return {};
  }],
};

/* ---------- 通知 ---------- */
export async function notices(d, me, env) {
  if (!has(me, 'admin') || !await d.one("SELECT 1 x FROM papers WHERE demo=0 LIMIT 1")) return [];
  const s = await settings(d, env), out = [];
  if (s.sample && await d.one("SELECT 1 x FROM papers WHERE demo=0 AND type='contract' LIMIT 1")) out.push({ id: 'papers-sample', level: 'warning', title: '合同条款还是示例', text: '开出的合同上会印“示例条款，请先让公司确认”。', hash: '#papers' });
  if (!s.company.name) out.push({ id: 'papers-company', level: 'info', title: '公司资料还没填', text: '合同和送货单上会印“待填”。', hash: '#papers' });
  return out;
}
