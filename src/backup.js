// SPDX-License-Identifier: AGPL-3.0-only
// 下载备份、恢复备份。备份里没有账号和密码，也没有图纸文件
// 文件格式：第一行是说明（JSON，带钥匙编号和恢复码那一份锁），后面每行是一段加密的内容，按顺序编号，最后一段是结尾。少一行、换位置、改一个字都恢复不了
import { Bad, audit, has, intId, isErr, today } from './lib.js';
import { passed } from './asks.js';
import { adopt, openBytes, sealBytes } from './vault.js';

const ROWS = 1000, SIZE = 25e4; // 一段最多这么多行、这么多字节。数据库一次最多读写 2 MB
const META = ['cats', 'paper_company', 'paper_terms', 'order_steps', 'crm_late'];
const enc = new TextEncoder(), dec = new TextDecoder();
const cols = async (d, t) => (await d.all(`SELECT name FROM pragma_table_info('${t}')`)).map(r => r.name); // t 只来自代码里写死的表名
// 免费版每次请求只有 10 毫秒计算时间，所以一次只做一段。s 是“接着从哪里读”，空的就是从头开始。返回 { out 这一段, s 下次从哪接着，空的是做完了 }
async function piece({ d, env, raw, rev }, tables, s) {
  let out = ''; const part = async text => { out += (await sealBytes(env, `backup|${s.at}|${s.n++}`, enc.encode(text))).toBase64() + '\n'; };
  if (!s) {
    // 先记下每张表现在到哪一行。备份时别人还在记账，新加的就不进这一份
    const { id, spare } = JSON.parse(raw), [top, meta] = await d.batch([d.q('SELECT ' + tables.map(t => `(SELECT max(id) FROM ${t}) "${t}"`)), d.q('SELECT k, v FROM meta WHERE k IN (SELECT value FROM json_each(?))', JSON.stringify(META))]);
    s = { at: Date.now(), rev, n: 0, max: top.results[0], t: 0, last: 0 }; out = JSON.stringify({ app: 'baodejidian-stock', version: 2, at: s.at, vault: { id, spare } }) + '\n';
    await part(JSON.stringify({ meta: meta.results.map(r => [r.k, r.v]) })); return { out, s };
  }
  for (; s.t < tables.length; s.t++, s.last = 0) {
    const t = tables[s.t]; if (!s.max[t]) continue;
    const c = await cols(d, t), pick = c.map(x => (t === 'items' && x === 'qty' ? `(SELECT COALESCE(sum(l.qty),0) FROM lines l WHERE l.item=items.id AND l.id<=${Number(s.max.lines) || 0})` : `"${x}"`));
    const r = await d.one(`SELECT json_group_array(json(r)) s, max(id) id, count(*) n FROM (SELECT id, r, sum(length(CAST(r AS BLOB))) OVER (ORDER BY id) size, row_number() OVER (ORDER BY id) i FROM (SELECT id, json_array(${pick}) r FROM ${t} WHERE id>? AND id<=? ORDER BY id LIMIT ${ROWS})) WHERE size<=${SIZE} OR i=1`, s.last, s.max[t]);
    if (!r.n) continue;
    await part(`{"table":"${t}","cols":${JSON.stringify(c)},"rows":${r.s}}`); s.last = r.id; return { out, s };
  }
  // 这段时间里有人改过数据，前后几段就可能对不上，整份作废，从头再来
  if (s.rev !== rev) return { out: '', s: null, changed: true };
  await part(JSON.stringify({ end: true })); return { out, s: null };
}
const note = (d, k, v) => d.q('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, String(v));
// 下载：页面一段一段要，自己拼起来。next 是加密过的 s，页面只能原样交回来，看不懂也改不了
async function dump(c, tables) {
  const { d, env, me, by, url } = c, mark = 'backup-next|' + me.id, give = url.searchParams.get('next'); let s = null;
  if (give) {
    try { s = JSON.parse(dec.decode(await openBytes(env, mark, Uint8Array.fromBase64(give)))); } catch { throw new Bad('备份没有接上，请重新下载', 409); }
    if (s.at < Date.now() - 3600e3) throw new Bad('备份下载得太久了，请重新下载', 409);
  } else await audit(d, by, '下载备份').run();
  const r = await piece(c, tables, s); if (r.s) return { part: r.out, next: (await sealBytes(env, mark, enc.encode(JSON.stringify(r.s)))).toBase64() };
  if (r.changed) return { part: '', next: null, changed: true };
  await note(d, 'backup_at', s.at).run(); return { part: r.out, next: null }; // 走到这里才算下载过，中途断了不算
}

/* ---------- 自动备份 ----------
   每天凌晨定时跑，一分钟做一段，存到 Workers KV（和数据库是两个服务，数据库坏了它还在）。内容和下载的一样，是加密的。
   part/时间/第几段 是内容，done/时间 是做完的记号，没有记号的不算。到期由 KV 自己删，不用我们清 */
const KEEP = 15, KEEP_MONTH = 190, MOST = 60; // 每天的留 15 天，每个月第一份留半年
const partKey = (at, n) => `part/${at}/${String(n).padStart(4, '0')}`;
export async function auto(c, tables, by = null) {
  const { d, env } = c, kv = env.BACKUP, day = today(), month = day.slice(0, 7);
  const m = Object.fromEntries((await d.all("SELECT k, v FROM meta WHERE k IN ('auto_run','auto_day','auto_month')")).map(r => [r.k, r.v]));
  let run = m.auto_run ? JSON.parse(m.auto_run) : null; if (run && run.s.at < Date.now() - 4 * 3600e3) run = null; // 卡住太久的不要了
  if (!run && !by && m.auto_day === day) return {};
  if (!run && by && (await kv.list({ prefix: 'done/' })).keys.length >= MOST) throw new Bad(`最多留 ${MOST} 份，请过几天再试`, 409);
  const at0 = run?.s.at, r = await piece(c, tables, run?.s); if (r.changed) { await d.run("DELETE FROM meta WHERE k='auto_run' AND v=?", m.auto_run); return { changed: true }; }
  if (!run && !Object.values(r.s.max).some(Boolean)) { if (by) throw new Bad('还没有数据，不用备份', 409); await note(d, 'auto_day', day).run(); return {}; }
  const at = at0 || r.s.at, n = run?.n || 0, size = (run?.size || 0) + r.out.length, keep = run?.keep || (m.auto_month === month ? KEEP : KEEP_MONTH), who = run ? run.by : by?.name || '', life = { expirationTtl: keep * 86400 };
  await kv.put(partKey(at, n), r.out, life);
  // 定时的和手动的可能同时在做：只有一边能往下走，另一边下次再看
  if (r.s) {
    const next = JSON.stringify({ s: r.s, n: n + 1, size, keep, by: who });
    await (m.auto_run ? d.run("UPDATE meta SET v=? WHERE k='auto_run' AND v=?", next, m.auto_run) : d.run("INSERT INTO meta(k,v) VALUES('auto_run',?) ON CONFLICT DO NOTHING", next)); return { more: true, parts: n + 1 };
  }
  const info = { parts: n + 1, size, by: who, until: at + keep * 864e5 }; await kv.put('done/' + at, '1', { ...life, metadata: info });
  await d.batch([d.q("DELETE FROM meta WHERE k='auto_run'"), note(d, 'auto_at', at), note(d, 'auto_month', month), ...(who ? [] : [note(d, 'auto_day', day)]), audit(d, { name: who || '系统' }, who ? '手动备份到云端' : '自动备份', `${Math.ceil(size / 1024)} KB`)]);
  return { at, ...info };
}
const stampOf = at => new Date(at + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const store = env => { if (!env.BACKUP) throw new Bad('这个系统没有接上自动备份', 503); return env.BACKUP; };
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
  'GET /api/backup': ['admin', c => dump(c, tables), { sure: true, ask: async c => (!c.approved && (c.url.searchParams.get('next') || await passed(c, 'backup')) ? null : { say: '下载一份完整备份', what: 'backup' }) }],
  'GET /api/backups': ['admin', async ({ env }) => (env.BACKUP ? { list: (await env.BACKUP.list({ prefix: 'done/' })).keys.map(k => ({ at: Number(k.name.slice(5)), ...k.metadata })).reverse() } : { list: [], off: true })],
  'POST /api/backups': ['admin', c => { store(c.env); return auto(c, tables, c.by); }, { sure: true }],
  'GET /api/backups/part': ['admin', async ({ d, env, url, by }) => {
    const at = intId(url.searchParams.get('at')), n = Number(url.searchParams.get('n')), kv = store(env), { metadata: x } = await kv.getWithMetadata('done/' + at);
    if (!x || !Number.isInteger(n) || n < 0 || n >= x.parts) throw new Bad('这份备份已经过期删掉了', 404); const part = await kv.get(partKey(at, n)); if (part == null) throw new Bad('这份备份少了一段，请换一份', 404);
    if (!n) await audit(d, by, '下载云端备份', stampOf(at)).run(); if (n === x.parts - 1) await d.run("INSERT INTO meta(k,v) VALUES('backup_at',?) ON CONFLICT(k) DO UPDATE SET v=max(CAST(v AS INTEGER),CAST(excluded.v AS INTEGER))", String(at)); return { part, parts: x.parts };
  }, { sure: true, ask: async c => { const at = intId(c.url.searchParams.get('at')), what = `part-${at}`; return !c.approved && await passed(c, what) ? null : { say: `下载云端备份 ${stampOf(at)}`, what, q: { at, n: 0 } }; } }],
  'POST /api/restore': ['root', async ({ d, b, by, env, raw }) => {
    const { parts, next } = await read(b.backup, env, raw, b.recovery), used = 'SELECT 1 x WHERE ' + tables.filter(t => t !== 'web_enquiries').map(t => `EXISTS(SELECT 1 FROM ${t}${t === 'sheets' ? ' WHERE undone=0' : ''})`).join(' OR ');
    const st = [d.q('DELETE FROM sheets WHERE undone>0'), d.guard(`NOT EXISTS(${used})`), d.q('DELETE FROM web_enquiries')], /* 已经撤回的导入日志、陌生人在官网提交的，都不算已有数据 */ n = {}, check = [], known = {};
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

// 有真数据以后：自动备份停了 3 天要马上知道；自己电脑上那份，自动备份正常就一个月提醒一次，没有自动备份就每周提醒。编号是按时间增加的，只看最早那条，不用全读
export async function notices(d, me) {
  if (!has(me, 'admin')) return []; const now = Date.now(), old = now - 7 * 864e5;
  const r = await d.one("SELECT (SELECT v FROM meta WHERE k='backup_at') at, (SELECT v FROM meta WHERE k='auto_at') auto, (SELECT x.ts FROM lines l JOIN items i ON i.id=l.item JOIN docs x ON x.id=l.doc WHERE i.demo=0 ORDER BY l.id LIMIT 1)<?1 OR (SELECT ts FROM customers WHERE demo=0 ORDER BY id LIMIT 1)<?1 OR (SELECT ts FROM orders WHERE demo=0 ORDER BY id LIMIT 1)<?1 used", old); if (!r.used) return [];
  const on = Number(r.auto) > now - 3 * 864e5, days = on ? 30 : 7, out = [];
  if (r.auto && !on) out.push({ id: `auto-${r.auto}`, level: 'danger', title: '自动备份超过 3 天没做成', text: '请先自己下载一份，再找做系统的人看一下。', hash: '#backup' });
  if (!(Number(r.at) > now - days * 864e5)) out.push({ id: `backup-${r.at || 'never'}`, level: 'warning', title: r.at ? `超过 ${days} 天没下载备份` : '还没下载过备份', text: `建议每${on ? '月' : '周'}下载一份，存到自己的电脑上。`, hash: '#backup' });
  return out;
}
