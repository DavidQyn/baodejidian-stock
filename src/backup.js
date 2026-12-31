// SPDX-License-Identifier: GPL-2.0-only
// 下载备份、恢复备份。备份里没有账号和密码
import { Bad, audit, download, isErr, streamText, today } from './lib.js';

const CHUNK = 1000;
const cols = async (d, t) => (await d.all(`SELECT name FROM pragma_table_info('${t}')`)).map(r => r.name); // t 只来自代码里写死的表名
async function* dump(d, tables) {
  yield `{"app":"baodejidian-stock","version":1,"at":${Date.now()},"cats":${(await d.one("SELECT v FROM meta WHERE k='cats'"))?.v || 'null'},"tables":{`;
  let first = true;
  for (const t of tables) {
    const c = await cols(d, t); yield `${first ? '' : ','}"${t}":{"cols":${JSON.stringify(c)},"rows":[`; first = false;
    for (let last = 0, some = false; ;) {
      const r = await d.one(`SELECT json_group_array(json(r)) s, max(id) id, count(*) n FROM (SELECT id, json_array(${c.map(x => `"${x}"`)}) r FROM ${t} WHERE id>? ORDER BY id LIMIT ${CHUNK})`, last);
      if (r.n) { yield (some ? ',' : '') + r.s.slice(1, -1); some = true; last = r.id; } if (r.n < CHUNK) break;
    }
    yield ']}';
  }
  yield '}}';
}
export const backupRoutes = tables => ({
  'GET /api/backup.json': ['admin', async ({ d, by }) => { await audit(d, by, '下载备份').run(); return download(`kucun-backup-${today()}.json`, 'application/json; charset=utf-8', streamText(dump(d, tables))); }],
  'POST /api/restore': ['admin', async ({ d, b, by }) => {
    const k = b.backup; if (!k || k.app !== 'baodejidian-stock' || k.version !== 1 || typeof k.tables !== 'object' || !k.tables) throw new Bad('这不是库存管理的备份文件');
    const st = tables.map(t => d.guard(`NOT EXISTS(SELECT 1 FROM ${t})`)), n = {};
    for (const t of tables) {
      const x = k.tables[t]; if (!x) continue; const known = await cols(d, t);
      if (!Array.isArray(x.cols) || !Array.isArray(x.rows) || x.cols.some(c => !known.includes(c)) || x.rows.some(r => !Array.isArray(r) || r.length !== x.cols.length)) throw new Bad('备份文件的内容不对，没有恢复');
      n[t] = x.rows.length;
      // 库存数不直接写，由出入库记录重新算出来，最后再核对
      const sel = x.cols.map((c, i) => (t === 'items' && (c === 'qty' || c === 'off') ? '0' : t === 'lines' && c === 'book' ? 'NULL' : `value->>${i}`));
      for (let i = 0; i < x.rows.length; i += CHUNK) st.push(d.q(`INSERT INTO ${t}(${x.cols.map(c => `"${c}"`)}) SELECT ${sel} FROM json_each(?) ORDER BY key`, JSON.stringify(x.rows.slice(i, i + CHUNK))));
    }
    const it = k.tables.items;
    if (it) {
      const [id, qty, off] = ['id', 'qty', 'off'].map(c => it.cols.indexOf(c)), small = it.rows.map(r => [r[id], r[qty], r[off]]);
      for (let i = 0; i < small.length; i += CHUNK) { const j = JSON.stringify(small.slice(i, i + CHUNK)); st.push(d.guard(`NOT EXISTS(SELECT 1 FROM json_each(?) j LEFT JOIN items i ON i.id=j.value->>0 WHERE i.id IS NULL OR i.qty<>j.value->>1)`, j), d.q('UPDATE items SET off=1 WHERE id IN (SELECT value->>0 FROM json_each(?) WHERE value->>2=1)', j)); }
    }
    if (Array.isArray(k.cats) && k.cats.length && k.cats.length <= 30 && k.cats.every(c => typeof c === 'string' && c.length <= 20)) st.push(d.q("INSERT INTO meta(k,v) VALUES('cats',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", JSON.stringify(k.cats)));
    st.push(audit(d, by, '恢复备份', Object.entries(n).map(([a, c]) => `${a} ${c}`).join('，')));
    if (await d.one(tables.map(t => `SELECT 1 x FROM ${t}`).map(s => `SELECT * FROM (${s} LIMIT 1)`).join(' UNION ALL '))) throw new Bad('现在已经有数据了。为了不弄乱，只能恢复到空的系统里。', 409);
    try { await d.batch(st); } catch (e) { console.error(e); if (isErr(e, 'constraint') || isErr(e, 'STOCK_')) throw new Bad('备份里的数字对不上，没有恢复，现有数据没动'); throw e; }
    return {};
  }],
});
