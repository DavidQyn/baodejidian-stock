// SPDX-License-Identifier: AGPL-3.0-only
// 后台入口：/api/ 开头的走这里，其他是 public/ 里的页面
import { Bad, db, has, isErr } from './lib.js';
import * as auth from './auth.js';
import { openVault } from './vault.js';
import * as stock from './stock.js';
import * as crm from './crm.js';
import * as orders from './orders.js';
import * as papers from './papers.js';
import * as quotes from './quotes.js';
import * as notices from './notices.js';
import * as home from './home.js';
import * as backup from './backup.js';
import * as sessions from './sessions.js';
import * as sheets from './sheets.js';
import * as versions from './versions.js';
import * as web from './web.js';
import * as applogin from './applogin.js';
import * as mcp from './mcp.js';
import * as asks from './asks.js';
import * as roots from './roots.js';
import * as search from './search.js';

// 新模块加在这里。每个模块可以有 schema（建表）、tables（要备份的表）、routes（接口）、notices（通知）
const MODULES = [auth, mcp, stock, crm, orders, papers, quotes, web, notices, home, versions, sessions, sheets, applogin, asks, roots, search, { notices: backup.notices }];

const TABLES = MODULES.flatMap(m => m.tables || []);
const ROUTES = Object.assign({}, ...MODULES.map(m => m.routes), backup.backupRoutes(TABLES));
// 这些接口不改库存、订单这类大家共用的数据，做完不用让别的页面重新读
const QUIET = new Set([...Object.keys(auth.routes), ...Object.keys(notices.routes), ...Object.keys(sessions.routes), ...Object.keys(applogin.routes), ...Object.keys(mcp.routes), ...Object.keys(asks.routes), ...Object.keys(roots.routes), 'POST /api/drawing/part', 'POST /api/backups', 'POST /api/sheets/check', 'POST /api/sheets/uses', 'POST /api/web/enquiry']); // 官网提交不算改动，免得陌生人让版本号一直变
const SCHEMA = [['base-1', [`CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT NOT NULL)`, `CREATE TABLE guard(ok INTEGER CONSTRAINT guard_ok CHECK(ok=1))`]], ...MODULES.flatMap(m => m.schema || [])];

/* ---------- 建表：第一次打开时自动建，以后只加不改 ---------- */
let built; // 每个实例只检查一次
async function build(env) {
  const d = db(env);
  for (let i = 0; ; i++) try {
    await d.run('CREATE TABLE IF NOT EXISTS migrations(id TEXT PRIMARY KEY, ts INTEGER NOT NULL)');
    const have = new Set((await d.all('SELECT id FROM migrations')).map(r => r.id));
    for (const [id, sql] of SCHEMA) if (!have.has(id)) await d.batch([d.q('INSERT INTO migrations VALUES(?,?)', id, Date.now()), ...sql.map(s => d.q(s))]);
    return;
  } catch (e) { if (i > 2) throw e; await new Promise(r => setTimeout(r, 200)); } // 两个实例同时建表，后来的重新看一遍
}

const SAFE = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Strict-Transport-Security': 'max-age=31536000', 'X-Robots-Tag': 'noindex, nofollow', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Cross-Origin-Resource-Policy': 'same-origin', 'Cross-Origin-Opener-Policy': 'same-origin' };
async function readBody(req, url, max, sites = []) {
  if (!/^application\/json\b/i.test(req.headers.get('Content-Type') || '')) throw new Bad('请求格式不对', 415);
  if (req.headers.get('Origin') !== url.origin && !sites.includes(req.headers.get('Origin'))) throw new Bad('来源不对', 403); // 别的网站不能替用户提交
  if (Number(req.headers.get('Content-Length')) > max) throw new Bad('内容太大', 413);
  const parts = []; let n = 0;
  for await (const p of req.body || []) { n += p.length; if (n > max) throw new Bad('内容太大', 413); parts.push(p); }
  try { const v = JSON.parse(await new Blob(parts).text() || '{}'); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { /* 往下报错 */ }
  throw new Bad('请求内容不对');
}
// 少数接口收的是文件内容（路由第三项写 { raw: 最大字节 }）。检查和 JSON 一样严：类型、来源、大小
async function readRaw(req, url, max) {
  if (req.headers.get('Content-Type') !== 'application/octet-stream') throw new Bad('请求格式不对', 415);
  if (req.headers.get('Origin') !== url.origin) throw new Bad('来源不对', 403);
  if (Number(req.headers.get('Content-Length')) > max) throw new Bad('内容太大', 413);
  const parts = []; let n = 0; for await (const p of req.body || []) { n += p.length; if (n > max) throw new Bad('内容太大', 413); parts.push(p); }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
// 根密钥（锁着的）和数据版本号，每次都要读
const BASE = "SELECT k, v FROM meta WHERE k IN ('vault','rev')", base = rows => { const { vault: raw, rev = '0' } = Object.fromEntries(rows.map(x => [x.k, x.v])); return { raw, rev }; };
export default {
  // 定时：每天凌晨一分钟叫一次，每次做一段备份，做完就不再做
  async scheduled(event, env) {
    if (!auth.ready(env)) return; await (built ??= build(env).catch(e => { built = null; throw e; }));
    const d = db(env); await web.sweep(d).run(); if (!env.BACKUP) return; const { raw, rev } = base(await d.all(BASE)), keys = raw ? await openVault(env, raw) : null; if (keys) await backup.auto({ d, env: { ...env, keys }, raw, rev }, TABLES);
  },
  async fetch(req, env) {
    const url = new URL(req.url), headers = new Headers({ ...SAFE, 'Cache-Control': 'no-store' });
    // AI 连接（MCP）走自己的入口，不看登录的 Cookie
    if (mcp.isDoor(url.pathname)) return mcp.serve({ req, env, url, headers, open: async () => { await (built ??= build(env).catch(e => { built = null; throw e; })); const d = db(env), { raw } = base(await d.all(BASE)); return { d, keys: raw ? await openVault(env, raw) : null }; } });
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    if (env.VERSION?.id) headers.set('X-Version', env.VERSION.id);
    const json = (code, o) => { headers.set('Content-Type', 'application/json; charset=utf-8'); return new Response(JSON.stringify(o), { status: code, headers }); };
    try {
      // 官网要用的接口（路由第三项写 { web: true }）：只让官网的网页读到结果，不带登录信息
      const site = req.headers.get('Origin'), open = m => Object.hasOwn(ROUTES, `${m} ${url.pathname}`) && ROUTES[`${m} ${url.pathname}`][2]?.web;
      if (open('GET') || open('POST')) { headers.set('Vary', 'Origin'); if (web.SITES.includes(site)) headers.set('Access-Control-Allow-Origin', site); }
      if (req.method === 'OPTIONS' && open('POST')) { headers.set('Access-Control-Allow-Methods', 'POST'); headers.set('Access-Control-Allow-Headers', 'Content-Type'); headers.set('Access-Control-Max-Age', '86400'); return new Response(null, { status: 204, headers }); }
      const id = `${req.method} ${url.pathname}`, r = Object.hasOwn(ROUTES, id) ? ROUTES[id] : null; if (!r) throw new Bad('没有这个接口', 404);
      const status = id === 'GET /api/status';
      // 不用登录的接口最容易被人刷，按来源限次数。没有配这一项就跳过
      const from = req.headers.get('CF-Connecting-IP') || '本机'; if (r[0] === null && env.GATE?.limit && !(await env.GATE.limit({ key: auth.network(from) })).success) throw new Bad('请求太多了，请过一分钟再试', 429);
      if (!auth.ready(env)) { if (status) return json(200, { ready: false, setup: false }); throw new Bad('部署还没完成，密钥没有设好', 503); }
      await (built ??= build(env).catch(e => { built = null; throw e; }));
      const d = db(env), ip = from, got = await d.batch([d.q(BASE), ...(r[0] === null ? [] : [await auth.whoQuery(req, d)])]);
      // 每次都看一眼根密钥有没有换。主密钥不对时，除了看状态和用恢复码，什么都不让做，免得写进以后打不开的内容
      const { raw, rev } = base(got[0].results), keys = raw ? await openVault(env, raw) : null, me = got[1] ? auth.whoOf(got[1].results[0]) : null;
      if (raw && !keys && !status && id !== 'POST /api/recover') throw new Bad('主密钥（PEPPER）和这个数据库对不上，为了保护数据，暂时什么都不能改。请改回原来的 PEPPER，或者用恢复码重新接上。', 503);
      if (!raw && !status && id !== 'POST /api/setup') throw new Bad(r[0] === null ? '还没有管理员，请先刷新页面' : '请先登录', r[0] === null ? 503 : 401);
      if (r[0] !== null && !me) throw new Bad('请先登录', 401);
      if (r[0] && !has(me, r[0])) throw new Bad('您的账号没有这个权限', 403);
      if (me) await auth.gate(req, d, me, r[0], r[2]);
      const b = req.method === 'POST' ? r[2]?.raw ? await readRaw(req, url, r[2].raw) : await readBody(req, url, r[0] === null ? 4096 : id === 'POST /api/restore' ? 30e6 : 2e6, r[2]?.web ? web.SITES : []) : null;
      let loud = false; const c = { req, env: { ...env, keys }, keys, raw, rev, url, d, b, me, ip, headers, by: { name: me?.name, ip, place: req.cf?.country || '', agent: (req.headers.get('User-Agent') || '').slice(0, 250) }, modules: MODULES, routes: ROUTES, quiet: QUIET, loud: () => { loud = true; } };
      await asks.needAsk(c, r); const out = await r[1](c);
      // 有人改了东西，版本号加一。页面定时刷新时先对版本号，没变就不用重新读
      if (req.method === 'POST' && (!QUIET.has(id) || loud)) await d.run("INSERT INTO meta(k,v) VALUES('rev','1') ON CONFLICT(k) DO UPDATE SET v=v+1");
      if (out instanceof Response) { for (const [k, v] of headers) if (!out.headers.has(k)) out.headers.set(k, v); return out; }
      return json(200, out);
    } catch (e) {
      if (e instanceof Bad) return json(e.code, { error: e.message, ...e.extra });
      console.error(e?.stack || e); return json(500, { error: isErr(e, 'overloaded') || isErr(e, 'timed out') ? '服务器正忙，请稍后再点一次，不会重复记' : '服务器出错了，请稍后再试' });
    }
  },
};
