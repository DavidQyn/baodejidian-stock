// SPDX-License-Identifier: AGPL-3.0-only
// 各个模块共用的小工具：检查输入、权限、写数据库
export class Bad extends Error { constructor(msg, code = 400, extra) { super(msg); this.code = code; this.extra = extra; } }

// 每种账号能做什么。加新角色只改这里。
// stock 看库存 / stock.w 出入库和盘点 / order 看订单进度 / order.w 改订单进度 / crm 客户和询价 / paper 合同和送货单 / money 看价格 / admin 管账号和备份
export const CAPS = {
  admin: ['stock', 'stock.w', 'order', 'order.w', 'crm', 'paper', 'money', 'admin'],
  sales: ['stock', 'order', 'order.w', 'crm', 'paper', 'money'],
  staff: ['stock', 'stock.w', 'order', 'order.w'],
  viewer: ['stock', 'order'],
};
// root 不是另一种角色，是管理员里再加一项（users.root），所以管理员能做的 root 都能做
export const has = (me, cap) => !!me && (cap === 'root' ? me.role === 'admin' && !!me.root : (CAPS[me.role] || []).includes(cap));

export const text = (v, label, max = 100, need = false, field) => {
  v = v == null ? '' : String(v).normalize('NFC').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim();
  if (need && !v) throw new Bad(`请填写${label}`, 400, { field });
  if (v.length > max) throw new Bad(`${label}太长，最多 ${max} 个字`, 400, { field });
  return v;
};
// 数量在库里按千分之一存成整数，避免小数误差
export const milli = (v, label, { zero = false, field } = {}) => {
  const s = String(v ?? '').trim();
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(s)) throw new Bad(`${label}要填数字，最多三位小数`, 400, { field });
  const n = Math.round(Number(s) * 1000);
  if (!zero && n <= 0) throw new Bad(`${label}要大于 0`, 400, { field });
  return n;
};
// 金额按分存成整数
export const cents = (v, label, field) => {
  const s = String(v ?? '').trim();
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) throw new Bad(`${label}要填金额，最多两位小数`, 400, { field });
  return Math.round(Number(s) * 100);
};
export const intId = (v, label = '编号') => { const n = Number(v); if (!Number.isSafeInteger(n) || n <= 0) throw new Bad(`${label}不对，请刷新页面`); return n; };
// 一律按北京时间算日期
export const today = (ts = Date.now()) => new Date(ts + 8 * 3600e3).toISOString().slice(0, 10);
export const isDay = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
export const day = (v, label = '日期', { future = false, empty = false, field = 'date' } = {}) => {
  if (empty && !v) return '';
  if (!isDay(v)) throw new Bad(`${label}不对`, 400, { field });
  if (!future && v > today()) throw new Bad(`${label}不能晚于今天`, 400, { field });
  return v;
};
export const keyOf = v => { if (typeof v !== 'string' || !/^[\w-]{16,64}$/.test(v)) throw new Bad('提交编号不对，请刷新页面'); return v; };
export const list = (v, max, label) => { if (!Array.isArray(v) || !v.length) throw new Bad(`${label}是空的`); if (v.length > max) throw new Bad(`${label}一次最多 ${max} 行`); return v; };
// D1 的 LIKE 最长 50 字节，按字节截断，不把一个汉字截成半个
export const like = s => {
  const enc = new TextEncoder(); let out = '', n = 0;
  for (const c of String(s).trim()) { const x = /[\\%_]/.test(c) ? '\\' + c : c; if ((n += enc.encode(x).length) > 48) break; out += x; }
  return '%' + out + '%';
};

/* ---------- 数据库。D1 的 batch 是一个整体：有一句失败，全部撤销 ---------- */
export const db = env => ({
  one: (sql, ...a) => env.DB.prepare(sql).bind(...a).first(),
  all: async (sql, ...a) => (await env.DB.prepare(sql).bind(...a).all()).results,
  run: (sql, ...a) => env.DB.prepare(sql).bind(...a).run(),
  q: (sql, ...a) => env.DB.prepare(sql).bind(...a),
  batch: stmts => env.DB.batch(stmts),
  // 放进 batch 里：条件不成立就让整个 batch 撤销，报错信息里有 guard_ok
  guard: (cond, ...a) => env.DB.prepare(`INSERT INTO guard(ok) SELECT CASE WHEN (${cond}) THEN 1 ELSE 0 END`).bind(...a),
});
export const isErr = (e, s) => String(e && e.message).includes(s) || String(e?.cause?.message ?? '').includes(s);
export const audit = (d, who, act, detail = '') => d.q('INSERT INTO audit(ts,user,ip,place,agent,act,detail) VALUES(?,?,?,?,?,?,?)', Date.now(), who.name || '', who.ip || '', who.place || '', who.agent || '', act, String(detail).slice(0, 300));
// 要让管理员马上知道的事，在通知里放 7 天。同一件事、同一个人，一天只记一次。返回两句放进 batch 的话
export const alarm = (d, kind, user, name = '', note = '') => d.q('INSERT INTO alerts(kind,user,day,ts,name,note) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING', kind, user, today(), Date.now(), name, note);
// 单号：前缀 + 日期 + 三位流水，在数据库里算，几个人同时开单也不会重号
export const NO = (table, col = 'no') => `(SELECT ? || printf('%03d', COALESCE(MAX(CAST(substr(${col}, 12) AS INTEGER)), 0) + 1) FROM ${table} WHERE ${col} LIKE ? || '%')`;
// 某种物料被进行中的订单预留、还没领走的数量（表在 quotes.js）
export const HELD = item => `(SELECT COALESCE(SUM(MAX(h.qty-h.used,0)),0) FROM holds h JOIN orders o ON o.id=h.ord WHERE h.item=${item} AND o.status='open')`;
export const noPrefix = (two, date) => two + date.replaceAll('-', '') + '-';

/* ---------- 导出 CSV：在数据库里拼好，后台不用逐行算 ---------- */
// 文字开头是 = + - @（包括全角）、制表符或换行的，前面加 '，防止被 Excel 当公式执行
export const csvText = x => `'"' || CASE WHEN substr(${x},1,1) IN ('=','+','-','@','＝','＋','－','＠',char(9),char(10),char(13)) THEN '''' ELSE '' END || replace(COALESCE(${x},''),'"','""') || '"'`;
export const csvNum = x => `printf('%.15g', ${x} / 1000.0)`;
export function download(name, type, stream) {
  return new Response(stream, { headers: { 'Content-Type': type, 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` } });
}
// pages：异步生成器，一段一段吐文字
export function streamText(pages) {
  const enc = new TextEncoder();
  return new ReadableStream({ async pull(c) { try { const { value, done } = await pages.next(); if (done) c.close(); else c.enqueue(enc.encode(value)); } catch (e) { console.error(e); c.error(e); } } });
}
