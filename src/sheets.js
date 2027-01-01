// SPDX-License-Identifier: AGPL-3.0-only
// 导入“进料、发货统计表”。Excel 在浏览器里读，这里只收整理好的物料和单据，一次全部写入，也能整批撤回
import { Bad, audit, day, intId, isErr, keyOf, list, milli, noPrefix, text, today } from './lib.js';

export const schema = [['sheets-1', [
  `CREATE TABLE sheets(id INTEGER PRIMARY KEY, name TEXT NOT NULL, party TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', docs INTEGER NOT NULL, items INTEGER NOT NULL, skip INTEGER NOT NULL DEFAULT 0, undone INTEGER NOT NULL DEFAULT 0, undone_by TEXT NOT NULL DEFAULT '', user TEXT NOT NULL, ts INTEGER NOT NULL, key TEXT UNIQUE NOT NULL)`,
  // imp：哪一次导入带进来的，撤回时用
  `ALTER TABLE docs ADD COLUMN imp INTEGER`, `ALTER TABLE items ADD COLUMN imp INTEGER`,
  `CREATE INDEX docs_imp ON docs(imp) WHERE imp IS NOT NULL`, `CREATE INDEX items_imp ON items(imp) WHERE imp IS NOT NULL`,
]]];
export const tables = ['sheets'];

const KINDS = { in: ['客户来料', '其他入库'], out: ['成品发货', '报废'], count: ['盘点调整'] }, TWO = { in: 'RK', out: 'CK', count: 'PD' };
const party = b => text(b.party, '客户', 60, true, 'party');
const keys = v => { if (!Array.isArray(v) || !v.length) throw new Bad('表格是空的'); if (v.length > 4000) throw new Bad('单据太多，请分几次导'); return v.map(keyOf); };

export const routes = {
  'GET /api/sheets': ['stock.w', async ({ d }) => ({ rows: await d.all('SELECT id,name,party,note,docs,items,skip,undone,undone_by,user,ts FROM sheets ORDER BY id DESC LIMIT 200') })],
  // 导入以前先问：这些物料现有多少、有过哪些出入库（页面拿去找重复）；以前从这个客户的表里导过、这次表里却没有了的有哪些
  'POST /api/sheets/check': ['stock.w', async ({ d, b }) => {
    const k = JSON.stringify(keys(b.keys)), codes = JSON.stringify((Array.isArray(b.codes) ? b.codes : []).slice(0, 2000).map(String)), [qty, past, gone] = await d.batch([
      d.q('SELECT code, name, qty, off, imp, owner FROM items WHERE code IN (SELECT value FROM json_each(?))', codes),
      d.q("SELECT d.key, d.no, d.date, d.type, d.note, d.imp, json_group_array(json_array(i.code, abs(l.qty))) ls FROM lines l JOIN items i ON i.id=l.item JOIN docs d ON d.id=l.doc WHERE i.code IN (SELECT value FROM json_each(?)) AND d.void_of IS NULL AND NOT EXISTS(SELECT 1 FROM docs v WHERE v.void_of=d.id) AND NOT EXISTS(SELECT 1 FROM sheets s WHERE s.id=d.imp AND s.undone>0) GROUP BY d.id ORDER BY d.id DESC LIMIT 5000", codes),
      d.q('SELECT d.no, d.date, d.note FROM docs d JOIN sheets s ON s.id=d.imp WHERE s.party=? AND s.undone=0 AND d.key LIKE ? AND d.key NOT IN (SELECT value FROM json_each(?)) ORDER BY d.date, d.id LIMIT 50', party(b), 'sheet-%', k)]);
    return { items: qty.results.map(r => ({ ...r, qty: r.qty / 1000, off: !!r.off, imp: r.imp != null })), past: past.results.map(r => ({ ...r, imp: r.imp != null, ls: JSON.parse(r.ls).map(([c, q]) => [c, q / 1000]) })), gone: gone.results };
  }],
  // items：[[编码, 名称, 规格]]；docs：[[类型, 种类, 日期, 备注, 编号, [[第几种物料, 数量]]]]，按要记账的先后排好
  'POST /api/sheets': ['stock.w', async ({ d, b, me, by }) => {
    const key = keyOf(b.key), who = party(b), name = text(b.name, '文件名', 120, true), note = text(b.note, '没导入的说明', 1000), skip = Number.isInteger(b.skip) && b.skip >= 0 ? Math.min(b.skip, 9999) : 0; if (await d.one('SELECT 1 x FROM sheets WHERE key=?', key)) return { again: true };
    const items = list(b.items, 1000, '物料').map(x => [text(x?.[0], '编码', 40, true), text(x?.[1], '名称', 80, true), text(x?.[2], '规格', 120)]), lines = [];
    const docs = list(b.docs, 3000, '单据').map(x => {
      const [type, kind, date, note, k, ls] = Array.isArray(x) ? x : []; if (typeof type !== 'string' || !Object.hasOwn(KINDS, type) || !KINDS[type].includes(kind)) throw new Bad('单据类型不对，请刷新页面');
      const id = keyOf(k), s = type === 'in' ? 1 : -1; for (const l of list(ls, 30, '单据')) { const i = l?.[0]; if (!Number.isInteger(i) || i < 0 || i >= items.length) throw new Bad('物料对不上，请刷新页面'); lines.push([id, items[i][0], s * milli(l[1], '数量')]); }
      return [noPrefix(TWO[type], day(date)), type, kind, date, text(note, '备注', 300), id];
    });
    // 编码里没有客户：已有的物料必须是从这个客户的表里导来的，不然会把两家的料记到一起
    const codes = JSON.stringify(items.map(i => i[0])), alien = 'FROM items WHERE code IN (SELECT value FROM json_each(?)) AND (imp IS NULL OR owner<>?)';
    const clash = async () => { const x = await d.one(`SELECT code, owner, imp ${alien} LIMIT 1`, codes, who); return x && new Bad(x.imp == null ? `库存里已经有编码 ${x.code}，不是导入来的。请先改那个物料的编码` : `编码 ${x.code} 已经是${x.owner || '别的客户'}的物料，不能记到${who}名下`, 409); };
    { const x = await clash(); if (x) throw x; }
    if (lines.length > 12000) throw new Bad('一次最多 12000 个数量，请分几次导');
    const mine = '(SELECT id FROM sheets WHERE key=?)';
    try {
      await d.batch([
        d.guard(`NOT EXISTS(SELECT 1 ${alien})`, codes, who),
        d.q('INSERT INTO sheets(name,party,note,docs,items,skip,user,ts,key) VALUES(?,?,?,?,0,?,?,?,?)', name, who, note, docs.length, skip, me.name, Date.now(), key),
        d.q(`INSERT INTO items(code,name,spec,cat,unit,owner,note,imp) SELECT value->>0, value->>1, value->>2, '客供料', '件', ?, '', ${mine} FROM json_each(?) WHERE 1 ORDER BY key ON CONFLICT(code) DO NOTHING`, who, key, JSON.stringify(items)),
        d.q(`UPDATE sheets SET items=(SELECT count(*) FROM items WHERE imp=sheets.id) WHERE key=?`, key),
        // 单号接着那一天已有的往下排
        d.q(`INSERT INTO docs(no,type,kind,date,party,note,user,ts,key,imp) SELECT p || printf('%03d', COALESCE((SELECT MAX(CAST(substr(no,12) AS INTEGER)) FROM docs WHERE no>=p AND no<p || ':'),0) + n), j->>1, j->>2, j->>3, ?, j->>4, ?, ?, j->>5, ${mine}
          FROM (SELECT key k, value j, value->>0 p, row_number() OVER (PARTITION BY value->>0 ORDER BY key) n FROM json_each(?)) ORDER BY k`, who, me.name, Date.now(), key, JSON.stringify(docs)),
        d.q('INSERT INTO lines(doc,item,qty) SELECT d.id, i.id, j.value->>2 FROM json_each(?) j CROSS JOIN docs d ON d.key=j.value->>0 CROSS JOIN items i ON i.code=j.value->>1 ORDER BY j.key', JSON.stringify(lines)),
        d.guard(`(SELECT count(*) FROM lines WHERE doc IN (SELECT id FROM docs WHERE imp=${mine}))=?`, key, lines.length),
        audit(d, by, '导入统计表', `${name}，${docs.length} 张单${skip ? `，跳过 ${skip} 张` : ''}`),
      ]);
    } catch (e) {
      { const x = isErr(e, 'guard') && await clash(); if (x) throw x; }
      if (isErr(e, 'sheets.key')) return { again: true }; if (isErr(e, 'docs.key')) throw new Bad('有些行刚刚导过了，请重新选一次文件', 409);
      if (isErr(e, 'STOCK_SHORT')) throw new Bad('有物料发货比进料多，一行都没有导入。请重新选一次文件核对', 409); if (isErr(e, 'STOCK_OFF')) throw new Bad('有物料已经停用，请先启用再导', 409); throw e;
    }
    return { n: docs.length };
  }],
  // 撤回以前先看：导入以后，这些物料又有过哪些出入库
  'POST /api/sheets/uses': ['admin', async ({ d, b }) => { const id = intId(b.id), r = await d.all(`SELECT no, date, kind FROM docs WHERE id IN (${later(id)}) ORDER BY id DESC LIMIT 101`); return { rows: r.slice(0, 5), n: r.length, tied: !!await d.one(tied(id)) }; }],
  // 整批撤回。没人动过的：单据、物料都删掉，数量退回去。后来又动过的：要 force，单据留着，开一张盘点单把这批的数减回去
  'POST /api/sheets/undo': ['admin', async ({ d, b, me, by }) => {
    const id = intId(b.id), s = await d.one('SELECT name, party, docs FROM sheets WHERE id=? AND undone=0', id); if (!s) throw new Bad('已经撤回了', 404);
    const docs = `SELECT id FROM docs WHERE imp=${id}`, its = `SELECT DISTINCT item FROM lines WHERE doc IN (${docs})`, used = !!await d.one(`SELECT 1 x WHERE EXISTS(${later(id)})`) || !!await d.one(tied(id)), now = Date.now(), done = [d.q('UPDATE sheets SET undone=?, undone_by=? WHERE id=?', now, me.name, id), audit(d, by, '撤回导入', `${s.name}，${s.docs} 张单`)];
    if (used && b.force !== true) throw new Bad('这些物料后来又用过，请刷新页面再看一下', 409); const live = d.guard('EXISTS(SELECT 1 FROM sheets WHERE id=? AND undone=0)', id);
    try {
      if (!used) await d.batch([live, d.guard(`NOT EXISTS(${later(id)})`), d.q(`UPDATE items SET qty=qty-(SELECT sum(l.qty) FROM lines l WHERE l.item=items.id AND l.doc IN (${docs})) WHERE id IN (${its})`), d.q(`DELETE FROM lines WHERE doc IN (${docs})`), d.q('DELETE FROM docs WHERE imp=?', id), d.q('DELETE FROM items WHERE imp=?', id), ...done]);
      else {
        // 已经单独冲销过的那几张，不再减一次
        const net = `SELECT item, sum(qty) n FROM lines WHERE doc IN (${docs}) OR doc IN (SELECT id FROM docs WHERE void_of IN (${docs})) GROUP BY item HAVING sum(qty)<>0`, key = `undo-${id}-${now}-0000`, p = noPrefix('PD', today());
        const any = await d.one(`SELECT 1 x WHERE EXISTS(${net})`);
        await d.batch([live, ...(any ? [d.q("INSERT INTO docs(no,type,kind,date,party,note,user,ts,key) SELECT ?1 || printf('%03d', COALESCE(MAX(CAST(substr(no,12) AS INTEGER)),0)+1), 'count', '盘点调整', ?2, ?3, ?4, ?5, ?6, ?7 FROM docs WHERE no>=?1 AND no<?1 || ':'", p, today(), s.party, `撤回导入“${s.name}”`.slice(0, 300), me.name, now, key), d.q(`INSERT INTO lines(doc,item,qty) SELECT (SELECT id FROM docs WHERE key=?), item, -n FROM (${net})`, key)] : []), d.q("UPDATE docs SET key='undone-' || id || '-0000000000' WHERE imp=?", id), ...done]);
      }
    } catch (e) {
      if (isErr(e, 'STOCK_SHORT')) throw new Bad('这批料后来已经用掉或发掉了一部分，退回去会变成负数，不能撤回。请先冲销后来的单子，或者用盘点改数', 409); if (isErr(e, 'STOCK_OFF')) throw new Bad('有物料已经停用，请先启用再撤回', 409);
      if (isErr(e, 'FOREIGN KEY') || isErr(e, 'guard') || isErr(e, 'CHECK')) throw new Bad('这批物料已经用在订单、报价或别的单据里了，不能整批撤回', 409); throw e;
    } return {};
  }, { sure: true, ask: async ({ d, b }) => {
    const id = intId(b.id), force = b.force === true, s = await d.one('SELECT name, party, docs FROM sheets WHERE id=? AND undone=0', id); return s && { say: `整批撤回导入“${s.name}”（${s.party}，${s.docs} 张单）${force ? '，后来又用过的物料也照样退' : ''}`, b: { id, force } };
  } }],
};
// 物料没有出入库，但已经用在订单、预留或单价里，删不掉
const tied = id => `SELECT 1 x WHERE EXISTS(SELECT 1 FROM items i WHERE i.imp=${id} AND (EXISTS(SELECT 1 FROM order_lines WHERE item=i.id) OR EXISTS(SELECT 1 FROM holds WHERE item=i.id) OR EXISTS(SELECT 1 FROM item_prices WHERE id=i.id)))`;
// 这一批之后，同样这些物料又有的出入库（别的批次、手工记的、冲销）
const later = id => `SELECT l.doc FROM lines l WHERE l.item IN (SELECT item FROM lines WHERE doc IN (SELECT id FROM docs WHERE imp=${id})) AND l.id>(SELECT max(id) FROM lines WHERE doc IN (SELECT id FROM docs WHERE imp=${id})) AND l.doc NOT IN (SELECT id FROM docs WHERE imp=${id})`;
