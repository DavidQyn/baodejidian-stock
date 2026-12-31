// SPDX-License-Identifier: GPL-2.0-only
// 下载备份、恢复备份。备份里没有账号和密码，也没有图纸文件
// 文件格式：第一行是说明（JSON，带钥匙编号和恢复码那一份锁），后面每行是一段加密的内容，按顺序编号，最后一段是结尾。少一行、换位置、改一个字都恢复不了
import { Bad, audit, has, isErr } from './lib.js';
import { adopt, openBytes, sealBytes } from './vault.js';

const ROWS = 1000, SIZE = 25e4; // 一段最多这么多行、这么多字节。数据库一次最多读写 2 MB
const META = ['cats', 'paper_company', 'paper_terms', 'order_steps'];
const enc = new TextEncoder(), dec = new TextDecoder();
const cols = async (d, t) => (await d.all(`SELECT name FROM pragma_table_info('${t}')`)).map(r => r.name); // t 只来自代码里写死的表名
// 免费版每次请求只有 10 毫秒计算时间，所以一次只给一段，页面一段一段要，自己拼起来
// next 是“接着从哪里读”，加密后交给页面，页面只能原样交回来，看不懂也改不了
async function dump({ d, env, raw, rev, me, by, url }, tables) {
  const mark = 'backup-next|' + me.id, give = url.searchParams.get('next'); let s, out = '';
  const part = async text => { out += (await sealBytes(env, `backup|${s.at}|${s.n++}`, enc.encode(text))).toBase64() + '\n'; }, save = async () => (await sealBytes(env, mark, enc.encode(JSON.stringify(s)))).toBase64();
  if (!give) {
    // 先记下每张表现在到哪一行。下载时别人还在记账，新加的就不进这份备份
    const { id, spare } = JSON.parse(raw), [top, meta] = await d.batch([d.q('SELECT ' + tables.map(t => `(SELECT max(id) FROM ${t}) "${t}"`)), d.q('SELECT k, v FROM meta WHERE k IN (SELECT value FROM json_each(?))', JSON.stringify(META)), audit(d, by, '下载备份')]);
    s = { at: Date.now(), rev, n: 0, max: top.results[0], t: 0, last: 0 }; out = JSON.stringify({ app: 'baodejidian-stock', version: 2, at: s.at, vault: { id, spare } }) + '\n';
    await part(JSON.stringify({ meta: meta.results.map(r => [r.k, r.v]) })); return { part: out, next: await save() };
  }
  try { s = JSON.parse(dec.decode(await openBytes(env, mark, Uint8Array.fromBase64(give)))); } catch { throw new Bad('备份没有接上，请重新下载', 409); }
  if (s.at < Date.now() - 3600e3) throw new Bad('备份下载得太久了，请重新下载', 409);
  for (; s.t < tables.length; s.t++, s.last = 0) {
    const t = tables[s.t]; if (!s.max[t]) continue;
    const c = await cols(d, t), pick = c.map(x => (t === 'items' && x === 'qty' ? `(SELECT COALESCE(sum(l.qty),0) FROM lines l WHERE l.item=items.id AND l.id<=${Number(s.max.lines) || 0})` : `"${x}"`));
    const r = await d.one(`SELECT json_group_array(json(r)) s, max(id) id, count(*) n FROM (SELECT id, r, sum(length(CAST(r AS BLOB))) OVER (ORDER BY id) size, row_number() OVER (ORDER BY id) i FROM (SELECT id, json_array(${pick}) r FROM ${t} WHERE id>? AND id<=? ORDER BY id LIMIT ${ROWS})) WHERE size<=${SIZE} OR i=1`, s.last, s.max[t]);
    if (!r.n) continue;
    await part(`{"table":"${t}","cols":${JSON.stringify(c)},"rows":${r.s}}`); s.last = r.id; return { part: out, next: await save() };
  }
  // 下载的这几秒里有人改过数据，前后几段就可能对不上，整份作废，让页面从头再来
  if (s.rev !== rev) return { part: '', next: null, changed: true };
  await part(JSON.stringify({ end: true })); await d.run("INSERT INTO meta(k,v) VALUES('backup_at',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", String(s.at)); // 走到这里才算下载过，中途断了不算
  return { part: out, next: null };
}
async function read(text, env, raw, code) {
  const bad = () => new Bad('备份文件不完整，或者被改过，没有恢复'), lines = String(text ?? '').split('\n').filter(Boolean); let head;
  try { head = JSON.parse(lines[0]); } catch { /* 往下报错 */ }
  if (head?.app !== 'baodejidian-stock') throw new Bad('这不是库存管理的备份文件'); if (head.version !== 2 || !Number.isSafeInteger(head.at) || !/^[0-9a-f]{8}$/.test(head.vault?.id) || typeof head.vault.spare !== 'string') throw new Bad('这个备份文件的版本不对，不能恢复');
  // 别的系统的备份：要那个系统的恢复码，然后换用它的数据密钥
  let next = null;
  if (head.vault.id !== env.keys.id) { if (!code) throw new Bad('这份备份是另一个系统的，要填那个系统的恢复码', 409, { need: 'recovery' }); next = await adopt(env, raw, head.vault, code); }
  const parts = []; for (let i = 1; i < lines.length; i++) try { parts.push(JSON.parse(dec.decode(await openBytes({ keys: next?.keys || env.keys }, `backup|${head.at}|${i - 1}`, Uint8Array.fromBase64(lines[i]))))); } catch { throw bad(); }
  if (!parts.pop()?.end) throw bad(); return { parts, next };
}
export const backupRoutes = tables => ({
  'GET /api/backup': ['admin', c => dump(c, tables), { sure: true }],
  'POST /api/restore': ['admin', async ({ d, b, by, env, raw }) => {
    const { parts, next } = await read(b.backup, env, raw, b.recovery), used = 'SELECT 1 x WHERE ' + tables.map(t => `EXISTS(SELECT 1 FROM ${t})`).join(' OR ');
    const st = [d.guard(`NOT EXISTS(${used})`)], n = {}, check = [], known = {};
    if (next) st.push(d.guard("EXISTS(SELECT 1 FROM meta WHERE k='vault' AND v=?)", raw), d.q("UPDATE meta SET v=? WHERE k='vault'", next.raw), d.q("DELETE FROM meta WHERE k='paper_company'"), d.q('DELETE FROM uploads'), d.q('DELETE FROM drawing_chunks')); // 用旧密钥存的，以后打不开
    for (const x of parts) {
      if (x.meta) { for (const [k, v] of x.meta) if (META.includes(k)) st.push(d.q('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, v)); continue; }
      const t = x.table; if (!tables.includes(t)) throw new Bad('这份备份来自更新的版本，请先更新系统再恢复'); known[t] ??= await cols(d, t); if (x.cols.some(c => !known[t].includes(c))) throw new Bad('这份备份来自更新的版本，请先更新系统再恢复');
      n[t] = (n[t] || 0) + x.rows.length;
      // 库存数不直接写，由出入库记录重新算出来，最后再核对
      const sel = x.cols.map((c, i) => (t === 'items' && (c === 'qty' || c === 'off') ? '0' : t === 'lines' && c === 'book' ? 'NULL' : `value->>${i}`));
      st.push(d.q(`INSERT INTO ${t}(${x.cols.map(c => `"${c}"`)}) SELECT ${sel} FROM json_each(?) ORDER BY key`, JSON.stringify(x.rows)));
      if (t === 'items') {
        const [id, qty, off] = ['id', 'qty', 'off'].map(c => x.cols.indexOf(c)), j = JSON.stringify(x.rows.map(r => [r[id], r[qty], r[off]]));
        check.push(d.guard('NOT EXISTS(SELECT 1 FROM json_each(?) j LEFT JOIN items i ON i.id=j.value->>0 WHERE i.id IS NULL OR i.qty<>j.value->>1)', j), d.q('UPDATE items SET off=1 WHERE id IN (SELECT value->>0 FROM json_each(?) WHERE value->>2=1)', j));
      }
    }
    st.push(...check, audit(d, by, '恢复备份', Object.entries(n).map(([a, c]) => `${a} ${c}`).join('，')));
    if (await d.one(used)) throw new Bad('现在已经有数据了。为了不弄乱，只能恢复到空的系统里。', 409);
    try { await d.batch(st); } catch (e) { console.error(e); if (isErr(e, 'constraint') || isErr(e, 'STOCK_')) throw new Bad('备份里的数字对不上，没有恢复，现有数据没动'); throw e; }
    return { code: !!next };
  }, { sure: true }],
});

// 有真数据、又超过 7 天没下载备份，提醒管理员。编号是按时间增加的，只看最早那条，不用全读
export async function notices(d, me) {
  if (!has(me, 'admin')) return []; const old = Date.now() - 7 * 864e5;
  const r = await d.one("SELECT (SELECT v FROM meta WHERE k='backup_at') at, (SELECT x.ts FROM lines l JOIN items i ON i.id=l.item JOIN docs x ON x.id=l.doc WHERE i.demo=0 ORDER BY l.id LIMIT 1)<?1 OR (SELECT ts FROM customers WHERE demo=0 ORDER BY id LIMIT 1)<?1 OR (SELECT ts FROM orders WHERE demo=0 ORDER BY id LIMIT 1)<?1 used", old); if (!r.used || Number(r.at) > old) return [];
  return [{ id: `backup-${r.at || 'never'}`, level: 'warning', title: r.at ? '超过 7 天没下载备份' : '还没下载过备份', text: '建议每周下载一份，存到自己的电脑上。', hash: '#backup' }];
}
