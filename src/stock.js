// SPDX-License-Identifier: AGPL-3.0-only
// 物料、入库、出库、盘点、冲销。库存规则写在数据库触发器里，几个人同时操作也不会算错
import { VERSION } from './versions.js';
import { Bad, HELD, NO, audit, csvNum, csvText, day, download, intId, isDay, isErr, keyOf, like, list, milli, noPrefix, streamText, text, today } from './lib.js';

const KINDS = { in: ['采购入库', '客户来料', '完工入库', '生产退料', '其他入库'], out: ['生产领料', '成品发货', '退客户料', '报废', '其他出库'] };
const PREFIX = { in: 'RK', out: 'CK', count: 'PD', void: 'CX' };
const CATS = ['原材料', '客供料', '半成品', '成品', '辅料'];
const COLS = ['code', 'name', 'spec', 'cat', 'unit', 'owner', 'loc', 'min', 'note'];

export const schema = [['stock-1', [
  `CREATE TABLE items(id INTEGER PRIMARY KEY, code TEXT UNIQUE COLLATE NOCASE NOT NULL, name TEXT NOT NULL, spec TEXT NOT NULL DEFAULT '', cat TEXT NOT NULL DEFAULT '', unit TEXT NOT NULL, owner TEXT NOT NULL DEFAULT '', loc TEXT NOT NULL DEFAULT '',
    min INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', off INTEGER NOT NULL DEFAULT 0, demo INTEGER NOT NULL DEFAULT 0, qty INTEGER NOT NULL DEFAULT 0 CHECK(qty>=0))`,
  `CREATE TABLE docs(id INTEGER PRIMARY KEY, no TEXT UNIQUE NOT NULL, type TEXT NOT NULL, kind TEXT NOT NULL, date TEXT NOT NULL, party TEXT NOT NULL DEFAULT '', ref TEXT NOT NULL DEFAULT '', person TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
    user TEXT NOT NULL, ts INTEGER NOT NULL, key TEXT UNIQUE NOT NULL, void_of INTEGER UNIQUE REFERENCES docs(id))`,
  `CREATE INDEX docs_day ON docs(type, date)`,
  `CREATE TABLE lines(id INTEGER PRIMARY KEY, doc INTEGER NOT NULL REFERENCES docs(id), item INTEGER NOT NULL REFERENCES items(id), qty INTEGER NOT NULL, after INTEGER NOT NULL DEFAULT 0, batch TEXT NOT NULL DEFAULT '', book INTEGER)`,
  `CREATE INDEX lines_item ON lines(item, id)`, `CREATE INDEX lines_doc ON lines(doc)`,
  // book：盘点时看到的账面数，对不上说明中间有人动过库存
  `CREATE TRIGGER lines_check BEFORE INSERT ON lines BEGIN
    SELECT RAISE(ABORT, 'STOCK_OFF') WHERE (SELECT off FROM items WHERE id=NEW.item)=1;
    SELECT RAISE(ABORT, 'STOCK_BOOK') WHERE NEW.book IS NOT NULL AND NEW.book<>(SELECT qty FROM items WHERE id=NEW.item);
    SELECT RAISE(ABORT, 'STOCK_SHORT') WHERE (SELECT qty FROM items WHERE id=NEW.item)+NEW.qty<0; END`,
  `CREATE TRIGGER lines_post AFTER INSERT ON lines BEGIN
    UPDATE items SET qty=qty+NEW.qty WHERE id=NEW.item; UPDATE lines SET after=(SELECT qty FROM items WHERE id=NEW.item) WHERE id=NEW.id; END`,
]], ['stock-2', [
  `CREATE INDEX items_low ON items(id) WHERE off=0 AND min>0 AND qty<min`, // 低库存通知只读真的不足的那几行
]]];
// 备份时按这个顺序存，恢复时也按这个顺序写
export const tables = ['items', 'docs', 'lines'];

const itemOut = r => ({ ...r, min: r.min / 1000, qty: r.qty / 1000, held: (r.held || 0) / 1000, off: !!r.off, demo: !!r.demo });
const readItem = b => ({
  code: text(b.code, '编码', 40, true, 'code'), name: text(b.name, '名称', 80, true, 'name'), spec: text(b.spec, '规格', 120, false, 'spec'), cat: text(b.cat, '类别', 20, false, 'cat'), unit: text(b.unit, '单位', 10, true, 'unit'),
  owner: text(b.owner, '所属客户', 60, false, 'owner'), loc: text(b.loc, '库位', 40, false, 'loc'), min: milli(b.min || 0, '安全库存', { zero: true, field: 'min' }), note: text(b.note, '备注', 300, false, 'note'),
});
export const cats = async d => { const r = await d.one("SELECT v FROM meta WHERE k='cats'"); return r ? JSON.parse(r.v) : CATS; };
const FROM = `FROM lines l JOIN docs d ON d.id=l.doc JOIN items i ON i.id=l.item LEFT JOIN docs v ON v.void_of=d.id LEFT JOIN docs o ON o.id=d.void_of`;
// 跟着整批导入一起撤回了的单子，和撤回时开的那张盘点单，不能再单独冲销
const BACK = "(d.key LIKE 'undo-%' OR EXISTS(SELECT 1 FROM sheets s WHERE s.id=d.imp AND s.undone>0))";
const MOVES = `SELECT l.id, d.id doc, d.no, d.type, d.kind, d.date, d.party, d.ref, d.person, d.note, d.user, d.ts, l.item, l.qty, l.after, l.batch, i.code, i.name, i.spec, i.unit, o.no void_no, v.no voided_by, ${BACK} back ${FROM}`;
const moveOut = r => ({ ...r, qty: r.qty / 1000, after: r.after / 1000 });
const NEAR = 3000;
function where(p) {
  const w = ['1'], a = [];
  if (p.get('item')) { w.push('l.item=?'); a.push(Number(p.get('item')) || 0); }
  if (Object.hasOwn(PREFIX, p.get('type') || '')) { w.push('d.type=?'); a.push(p.get('type')); }
  if (isDay(p.get('from'))) { w.push('d.date>=?'); a.push(p.get('from')); }
  if (isDay(p.get('to'))) { w.push('d.date<=?'); a.push(p.get('to')); }
  if ((p.get('q') || '').trim()) { const f = ['d.no', 'd.party', 'd.ref', 'd.person', 'd.note', 'l.batch', 'i.code', 'i.name', 'i.spec']; w.push('(' + f.map(x => x + " LIKE ? ESCAPE '\\'").join(' OR ') + ')'); a.push(...f.map(() => like(p.get('q')))); }
  return [w.join(' AND '), a];
}

/* ---------- 记一张单 ---------- */
// 放进 batch 的两句：先开单，再写明细。lines：[{item, qty(千分之一), batch, book}]
export function postStmts(d, x, lines, me) {
  const p = noPrefix(PREFIX[x.type], x.date);
  return [
    d.q(`INSERT INTO docs(no,type,kind,date,party,ref,person,note,user,ts,key,void_of) SELECT ${NO('docs')},?,?,?,?,?,?,?,?,?,?,?`, p, p, x.type, x.kind, x.date, x.party || '', x.ref || '', x.person || '', x.note || '', me.name, Date.now(), x.key, x.void_of ?? null),
    d.q(`INSERT INTO lines(doc,item,qty,batch,book) SELECT (SELECT id FROM docs WHERE key=?), value->>0, value->>1, value->>2, value->>3 FROM json_each(?) ORDER BY key`, x.key, JSON.stringify(lines.map(l => [l.item, l.qty, l.batch || '', l.book ?? null]))),
  ];
}
export const done = (d, key) => d.one('SELECT no FROM docs WHERE key=?', key); // 网络不好重复提交时，不会记两次
export async function commit(d, stmts, key, lines) {
  try { await d.batch(stmts); } catch (e) { throw await explain(d, e, key, lines); }
  return done(d, key);
}
class Again { constructor(no) { this.no = no; } }
// 把数据库的报错翻成人话
export async function explain(d, e, key, lines) {
  if (isErr(e, 'docs.key')) return new Again((await done(d, key)).no);
  if (isErr(e, 'docs.void_of')) return new Bad('这张单已经冲销过了', 409);
  if (isErr(e, 'PAPER_STOCK')) return new Bad('这张出库单是送货单带出来的，请到“单据”里作废那张送货单，库存会一起退回', 409);
  const s = ['STOCK_OFF', 'STOCK_BOOK', 'STOCK_SHORT', 'FOREIGN KEY', 'lines.after'].find(x => isErr(e, x)); if (!s) return e;
  const now = new Map((await d.all('SELECT id,name,unit,qty,off FROM items WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify([...new Set(lines.map(l => l.item))]))).map(i => [i.id, i])), sum = new Map();
  for (const l of lines) {
    const i = now.get(l.item); if (!i) return new Bad('有物料找不到了，请刷新页面', 409, { item: l.item });
    if (s === 'STOCK_OFF' && i.off) return new Bad(`${i.name} 已停用，请先启用`, 409, { item: i.id });
    if (s === 'STOCK_BOOK' && l.book != null && l.book !== i.qty) return new Bad(`${i.name} 在您盘点时有人出入库，账面现在是 ${i.qty / 1000} ${i.unit}，请重新核对这一项`, 409, { item: i.id });
    sum.set(i.id, (sum.get(i.id) || 0) + l.qty);
    if (s === 'STOCK_SHORT' && i.qty + sum.get(i.id) < 0) return new Bad(`${i.name} 库存不够，现有 ${i.qty / 1000} ${i.unit}`, 409, { item: i.id });
  }
  return new Bad('库存刚被别人改过，请再点一次', 409);
}
const again = async fn => { try { return await fn(); } catch (e) { if (e instanceof Again) return { no: e.no }; throw e; } };

const cell = { t: csvText, n: csvNum };
// 每 1000 行一段，由数据库拼好文字
async function* csvPages(d, heads, exprs, from, cond, args, idCol) {
  yield '\uFEFF' + heads.join(',') + '\r\n';
  const row = exprs.map(([k, x]) => (k === 'n' ? cell.n(x) : cell.t(x))).join(` || ',' || `);
  for (let last = null; ;) {
    const r = await d.one(`SELECT group_concat(r, char(13,10)) s, min(id) id, count(*) n FROM (SELECT ${idCol} id, ${row} r ${from} WHERE ${cond} ${last ? `AND ${idCol}<?` : ''} ORDER BY ${idCol} DESC LIMIT 1000)`, ...args, ...(last ? [last] : []));
    if (r.n) yield r.s + '\r\n'; if (r.n < 1000) return; last = r.id;
  }
}

export const routes = {
  'GET /api/data': ['stock', async ({ d, me, url, rev }) => {
    // v 和上次一样，说明谁都没改过，不用再读一遍
    const t = today(), v = [rev, t, me.role, me.otp ? 1 : 0, me.passkey ? 1 : 0].join('.'); if (url.searchParams.get('v') === v) return { same: true };
    const cnt = `SELECT count(*) n FROM docs d WHERE d.type=? AND d.date=? AND NOT EXISTS(SELECT 1 FROM docs v WHERE v.void_of=d.id)`;
    const [items, a, b, recent, c, pic] = await d.batch([d.q(`SELECT items.*, ${HELD('items.id')} held FROM items ORDER BY code`), d.q(cnt, 'in', t), d.q(cnt, 'out', t), d.q(MOVES + ' ORDER BY l.id DESC LIMIT 8'), d.q("SELECT v FROM meta WHERE k='cats'"), d.q('SELECT avatar FROM users WHERE id=?', me.id)]);
    const rows = items.results.map(itemOut);
    return { v, version: VERSION, me: { id: me.id, name: me.name, role: me.role, otp: me.otp, passkey: me.passkey, caps: me.caps, avatar: pic.results[0].avatar }, today: t, kinds: KINDS, cats: c.results[0] ? JSON.parse(c.results[0].v) : CATS, items: rows, demo: rows.some(i => i.demo), inToday: a.results[0].n, outToday: b.results[0].n, recent: recent.results.map(moveOut) };
  }],
  'GET /api/moves': ['stock', async ({ d, url }) => {
    const [w, a] = where(url.searchParams), before = Number(url.searchParams.get('before')) || 0;
    // 搜文字要一条一条看。没限定物料和日期时，先只看最近 3000 条，要搜更早的再传 all=1
    const p = url.searchParams, near = (p.get('q') || '').trim() && !['item', 'from', 'to', 'all'].some(k => p.get(k)), top = near ? (await d.one('SELECT max(id) n FROM lines')).n || 0 : 0;
    const rows = await d.all(`${MOVES} WHERE ${w} ${near ? `AND l.id>${top - NEAR}` : ''} ${before ? 'AND l.id<?' : ''} ORDER BY l.id DESC LIMIT 101`, ...a, ...(before ? [before] : []));
    return { rows: rows.slice(0, 100).map(moveOut), more: rows.length > 100, near: top > NEAR };
  }],
  'POST /api/item': ['stock.w', async ({ d, b }) => {
    const x = readItem(b), v = COLS.map(k => x[k]);
    try {
      if (b.id == null) return { id: (await d.run(`INSERT INTO items(${COLS}) VALUES(${COLS.map(() => '?')})`, ...v)).meta.last_row_id };
      const id = intId(b.id), r = await d.run(`UPDATE items SET ${COLS.map(k => k + '=?')} WHERE id=? AND (unit=? OR NOT EXISTS(SELECT 1 FROM lines WHERE item=items.id))`, ...v, id, x.unit);
      if (!r.meta.changes) throw await d.one('SELECT 1 x FROM items WHERE id=?', id) ? new Bad('已经有出入库记录，单位不能再改。请停用后新建一个物料。', 409, { field: 'unit' }) : new Bad('这个物料已经被删了', 404);
      return { id };
    } catch (e) { if (isErr(e, 'items.code')) throw new Bad('这个编码已经有了', 409, { field: 'code' }); throw e; }
  }],
  'POST /api/item/off': ['stock.w', async ({ d, b }) => {
    const r = await d.run('UPDATE items SET off=? WHERE id=? AND (?=0 OR qty=0)', b.off ? 1 : 0, intId(b.id), b.off ? 1 : 0);
    if (!r.meta.changes) throw new Bad('还有库存，不能停用。请先出库或盘点到 0。', 409); return {};
  }],
  'POST /api/item/delete': ['stock.w', async ({ d, b, by }) => {
    const id = intId(b.id), i = await d.one('SELECT code, name FROM items WHERE id=?', id); if (!i) return {};
    try { await d.batch([d.q('DELETE FROM items WHERE id=?', id), audit(d, by, '删除物料', `${i.code} ${i.name}`)]); } catch (e) { if (isErr(e, 'FOREIGN KEY')) throw new Bad('有记录的物料不能删，只能停用', 409); throw e; } return {};
  }],
  'POST /api/import': ['stock.w', async ({ d, b, me }) => {
    const key = keyOf(b.key), seen = new Set(), stop = (i, m) => new Bad(`第 ${i + 1} 行：${m}。一行都没有导入，改好后再试。`);
    if (await d.one('SELECT 1 x FROM meta WHERE k=?', 'import:' + key)) return { n: 0, again: true };
    const rows = list(b.rows, 2000, '导入的内容').map((r, i) => {
      try { const x = readItem(r || {}), c = x.code.toLowerCase(); if (seen.has(c)) throw new Bad(`编码 ${x.code} 重复了`); seen.add(c); return { ...x, qty: milli(r.qty || 0, '数量', { zero: true }) }; }
      catch (e) { throw e instanceof Bad ? stop(i, e.message) : e; }
    });
    const have = new Set((await d.all('SELECT code FROM items WHERE code IN (SELECT value FROM json_each(?))', JSON.stringify(rows.map(r => r.code)))).map(r => r.code.toLowerCase())), bad = rows.findIndex(r => have.has(r.code.toLowerCase()));
    if (bad >= 0) throw stop(bad, `编码 ${rows[bad].code} 已经有了`);
    const st = [d.q('INSERT INTO meta(k,v) VALUES(?,?)', 'import:' + key, String(rows.length)), d.q(`INSERT INTO items(${COLS}) SELECT ${COLS.map((_, i) => `value->>${i}`)} FROM json_each(?) ORDER BY key`, JSON.stringify(rows.map(r => COLS.map(k => r[k]))))], start = rows.filter(r => r.qty);
    if (start.length) st.push(postStmts(d, { type: 'count', kind: '期初库存', date: today(), key, note: '从表格导入' }, [], me)[0],
      d.q(`INSERT INTO lines(doc,item,qty) SELECT (SELECT id FROM docs WHERE key=?), i.id, j.value->>1 FROM json_each(?) j JOIN items i ON i.code=j.value->>0 ORDER BY j.key`, key, JSON.stringify(start.map(r => [r.code, r.qty]))));
    try { await d.batch(st); } catch (e) { if (isErr(e, 'meta.k')) return { n: 0, again: true }; if (isErr(e, 'items.code')) throw new Bad('有编码刚被别人用了，请再试一次', 409); throw e; }
    return { n: rows.length };
  }],
  'POST /api/doc': ['stock.w', ({ d, b, me }) => again(async () => {
    const key = keyOf(b.key), old = await done(d, key); if (old) return old;
    if (typeof b.type !== 'string' || !Object.hasOwn(KINDS, b.type)) throw new Bad('单据类型不对'); if (!KINDS[b.type].includes(b.kind)) throw new Bad('请选择类型', 400, { field: 'kind' });
    const s = b.type === 'in' ? 1 : -1, lines = list(b.lines, 200, '物料').map(l => ({ item: intId(l?.item, '物料'), qty: s * milli(l.qty, '数量'), batch: text(l.batch, '批次', 60) }));
    const x = { type: b.type, kind: b.kind, date: day(b.date), party: text(b.party, '单位名称', 60, false, 'party'), ref: text(b.ref, '单号', 60, false, 'ref'), person: text(b.person, '经手人', 30, false, 'person'), note: text(b.note, '备注', 300, false, 'note'), key };
    return commit(d, postStmts(d, x, lines, me), key, lines);
  })],
  'POST /api/void': ['stock.w', ({ d, b, me }) => again(async () => {
    const key = keyOf(b.key), old = await done(d, key); if (old) return old;
    const x = await d.one('SELECT * FROM docs WHERE id=?', intId(b.doc)); if (!x) throw new Bad('找不到这张单', 404); if (x.type === 'void') throw new Bad('冲销单不能再冲销');
    const lines = (await d.all('SELECT item,qty,batch FROM lines WHERE doc=? ORDER BY id', x.id)).map(l => ({ ...l, qty: -l.qty }));
    // 先加后减，免得同一张单里有加有减时中途变成负数
    lines.sort((p, q) => q.qty - p.qty);
    const back = () => d.one(`SELECT 1 x FROM docs d WHERE d.id=? AND ${BACK}`, x.id), gone = () => new Bad('这张单已经跟着导入一起撤回了', 409); if (await back()) throw gone();
    try { return await commit(d, [d.guard(`NOT EXISTS(SELECT 1 FROM docs d WHERE d.id=? AND ${BACK})`, x.id), ...postStmts(d, { type: 'void', kind: '冲销', date: today(), party: x.party, ref: x.ref, note: text(b.note, '冲销原因', 300, true, 'note'), key, void_of: x.id }, lines, me)], key, lines); } catch (e) { if (isErr(e, 'guard')) throw gone(); throw e; }
  })],
  'POST /api/count': ['stock.w', ({ d, b, me }) => again(async () => {
    const key = keyOf(b.key), old = await done(d, key); if (old) return old; const seen = new Set();
    const all = list(b.lines, 2000, '盘点').map(l => { const item = intId(l?.item, '物料'); if (seen.has(item)) throw new Bad('同一种物料盘了两次，请刷新页面'); seen.add(item); const book = milli(l.book, '账面数', { zero: true }); return { item, book, qty: milli(l.actual, '实盘数', { zero: true }) - book }; });
    const lines = all.filter(l => l.qty); // 一致的不记账，但也要核对账面没变过
    const now = new Map((await d.all('SELECT id,qty FROM items WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(all.map(l => l.item)))).map(i => [i.id, i.qty]));
    if (all.some(l => now.get(l.item) !== l.book)) throw await explain(d, new Error('STOCK_BOOK'), key, all);
    if (!lines.length) return { no: null };
    return commit(d, postStmts(d, { type: 'count', kind: '盘点调整', date: today(), person: text(b.person, '盘点人', 30, false, 'person'), note: text(b.note, '备注', 300, false, 'note'), key }, lines, me), key, lines);
  })],
  'GET /api/items.csv': ['stock', async ({ d, by }) => {
    await audit(d, by, '导出库存表').run();
    return download(`库存-${today()}.csv`, 'text/csv; charset=utf-8', streamText(csvPages(d, ['编码', '名称', '规格', '类别', '单位', '数量', '安全库存', '库位', '所属客户', '备注', '状态'], [['t', 'code'], ['t', 'name'], ['t', 'spec'], ['t', 'cat'], ['t', 'unit'], ['n', 'qty'], ['n', 'min'], ['t', 'loc'], ['t', 'owner'], ['t', 'note'], ['t', "CASE off WHEN 1 THEN '停用' ELSE '在用' END"]], 'FROM items', '1', [], 'id')));
  }],
  'GET /api/moves.csv': ['stock', async ({ d, url, by }) => {
    const [w, a] = where(url.searchParams); await audit(d, by, '导出出入库记录').run();
    return download(`出入库记录-${today()}.csv`, 'text/csv; charset=utf-8', streamText(csvPages(d, ['单号', '日期', '单据', '类型', '编码', '名称', '规格', '数量变化', '单位', '结存', '批次', '供应商或客户', '相关单号', '经手人', '备注', '录入账号', '冲销情况'],
      [['t', 'd.no'], ['t', 'd.date'], ['t', "CASE d.type WHEN 'in' THEN '入库' WHEN 'out' THEN '出库' WHEN 'count' THEN '盘点' ELSE '冲销' END"], ['t', 'd.kind'], ['t', 'i.code'], ['t', 'i.name'], ['t', 'i.spec'], ['n', 'l.qty'], ['t', 'i.unit'], ['n', 'l.after'], ['t', 'l.batch'], ['t', 'd.party'], ['t', 'd.ref'], ['t', 'd.person'], ['t', 'd.note'], ['t', 'd.user'], ['t', "CASE WHEN v.no IS NOT NULL THEN '已被 '||v.no||' 冲销' WHEN o.no IS NOT NULL THEN '冲销 '||o.no ELSE '' END"]], FROM, w, a, 'l.id')));
  }],
  'POST /api/cats': ['admin', async ({ d, b, by }) => {
    const c = [...new Set(list(b.cats, 30, '类别').map(x => text(x, '类别', 20, false, 'cats')).filter(Boolean))]; if (!c.length) throw new Bad('至少留一个类别', 400, { field: 'cats' });
    await d.batch([d.q("INSERT INTO meta(k,v) VALUES('cats',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", JSON.stringify(c)), audit(d, by, '修改物料类别', c.join('，'))]); return {};
  }],
  'POST /api/demo': ['admin', async ({ d, me }) => {
    const M = [['SL-001', '示例铝型材', '规格示例 A', '原材料', '根', '', '示例库位 1', 50000], ['SL-002', '示例钢板', '规格示例 B', '原材料', '张', '', '示例库位 1', 20000], ['SL-003', '示例客户来料', '规格示例 C', '客供料', '件', '示例客户甲', '示例库位 2', 0],
      ['SL-004', '示例边框半成品', '规格示例 D', '半成品', '件', '', '示例库位 3', 10000], ['SL-005', '示例电池包外框', '规格示例 E', '成品', '件', '示例客户甲', '示例库位 4', 0], ['SL-006', '示例焊丝', '规格示例 F', '辅料', 'kg', '', '示例库位 5', 30000]];
    const st = [d.guard('NOT EXISTS(SELECT 1 FROM items)'), d.q(`INSERT INTO items(${COLS},demo) SELECT ${COLS.map((_, i) => `value->>${i}`)},1 FROM json_each(?) ORDER BY key`, JSON.stringify(M.map(m => [...m, '示例数据'])))];
    const put = (type, kind, ago, party, ls) => { const key = 'demo-' + crypto.randomUUID(); st.push(postStmts(d, { type, kind, date: today(Date.now() - ago * 864e5), party, note: '示例数据', key }, [], me)[0], d.q(`INSERT INTO lines(doc,item,qty) SELECT (SELECT id FROM docs WHERE key=?), i.id, j.value->>1 FROM json_each(?) j JOIN items i ON i.code=j.value->>0 ORDER BY j.key`, key, JSON.stringify(ls.map(([i, n]) => [M[i][0], (type === 'in' ? 1 : -1) * n * 1000])))); };
    put('in', '采购入库', 6, '示例供应商', [[0, 200], [1, 40], [5, 45.5]]); put('in', '客户来料', 5, '示例客户甲', [[2, 60]]); put('out', '生产领料', 3, '', [[0, 80], [1, 26], [5, 20.25]]); put('in', '完工入库', 2, '', [[3, 36], [4, 24]]); put('out', '成品发货', 0, '示例客户甲', [[4, 16]]);
    try { await d.batch(st); } catch (e) { if (isErr(e, 'guard')) throw new Bad('已经有物料了，不能再放示例数据', 409); throw e; } return {};
  }],
  'POST /api/demo/clear': ['admin', async ({ d, by }) => {
    const mine = 'SELECT id FROM items WHERE demo=1', gone = `id IN(SELECT value FROM json_each(?)) AND id NOT IN(SELECT doc FROM lines) AND id NOT IN(SELECT stock FROM papers WHERE stock IS NOT NULL)`; // 送货单还连着的出库单留下
    const ids = JSON.stringify((await d.all(`SELECT DISTINCT doc FROM lines WHERE item IN(${mine})`)).map(r => r.doc));
    await d.batch([d.q(`DELETE FROM lines WHERE item IN(${mine})`), d.q(`DELETE FROM docs WHERE void_of IS NOT NULL AND ${gone}`, ids), d.q(`DELETE FROM docs WHERE ${gone}`, ids), d.q('DELETE FROM items WHERE demo=1'), audit(d, by, '清掉示例数据')]); return {};
  }],
};

// 低于安全库存的提醒。用完了和不够是两件事，编号分开，情况变了会再提醒一次
export async function notices(d) {
  const rows = await d.all('SELECT id, name, unit, qty, min FROM items WHERE off=0 AND min>0 AND qty<min ORDER BY qty*1.0/min, id LIMIT 50');
  return rows.map(i => ({ id: `low:${i.id}:${i.qty ? 'low' : 'out'}`, level: i.qty ? 'warning' : 'danger', title: i.qty ? `${i.name} 不足` : `${i.name} 没有了`, text: `现有 ${i.qty / 1000} ${i.unit}，安全库存 ${i.min / 1000} ${i.unit}。`, hash: `#items/${i.id}` }));
}
