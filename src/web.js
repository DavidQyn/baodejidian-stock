// SPDX-License-Identifier: AGPL-3.0-only
// 官网客户提交的询价。不用登录，谁都能发，所以先放在单独的“待收”里，业务看过、点了收下才变成客户和询价。
// 防刷有四层：来源一分钟次数（GATE）、签过名的一次性考题加一点计算量、同一网络每小时和每天的条数、全站每天的条数
import { Bad, NO, audit, has, intId, isErr, noPrefix, text, today } from './lib.js';
import { mac, open, rand, seal } from './vault.js';
import { limit, network } from './auth.js';
import { lateHours, took } from './crm.js';

export const schema = [['web-1', [
  // key 是考题编号，用过就不能再用；net 是来源网络加当天日期算出来的，认不回原来的地址；body_x 是加密的内容
  `CREATE TABLE web_enquiries(id INTEGER PRIMARY KEY, key TEXT UNIQUE NOT NULL, status TEXT NOT NULL DEFAULT 'new', body_x TEXT NOT NULL, net TEXT NOT NULL, ts INTEGER NOT NULL)`,
  `CREATE INDEX web_enquiries_status ON web_enquiries(status, ts)`, `CREATE INDEX web_enquiries_ts ON web_enquiries(ts)`,
]]];
export const tables = ['web_enquiries'];

export const SITES = ['https://davidqyn.github.io']; // 只有官网的页面能提交。换了域名在这里加
const BITS = 15, LIFE = 2 * 3600e3, KEEP = 90, HOUR = 5, DAY = 10, ALL = 100, WAITING = 300;
const FULL = '现在提交的人太多，没有记上。请直接打电话或加微信：+86 13961706625';
const enc = new TextEncoder(), sign = async (keys, id, ts) => (await mac(keys.pk, `web-v1|${id}|${ts}`)).toBase64({ alphabet: 'base64url', omitPadding: true });
const same = (a, b) => { let x = a.length ^ b.length; for (let i = 0; i < a.length && i < b.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return !x; };
async function worked(id, n) { const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`${id}.${n}`))); return (h[0] << 8 | h[1]) >>> (16 - BITS) === 0; }
// 没收下的最多留 90 天；处理过的只剩编号，两天后也删
export const sweep = (d, now = Date.now()) => d.q("DELETE FROM web_enquiries WHERE ts<? OR (status<>'new' AND ts<?)", now - KEEP * 864e5, now - 2 * 864e5);

function read(b) {
  const x = { part: text(b.part, '零件名称', 80, true, 'part'), qty: text(b.qty, '数量', 40, true, 'qty'), name: text(b.name, '称呼', 40, true, 'name'), company: text(b.company, '公司名称', 60, false, 'company'), contact: text(b.contact, '联系方式', 60, true, 'contact'), note: text(b.note, '其他要求', 500, false, 'note') };
  if (x.contact.length < 5) throw new Bad('请填能联系到您的电话、微信或邮箱', 400, { field: 'contact' });
  if (b.agree !== true) throw new Bad('请先勾选同意', 400, { field: 'agree' }); return x;
}

export const routes = {
  'GET /api/web/start': [null, async ({ keys }) => { const id = rand(16).toHex(), ts = Date.now(); return { id, ts, sig: await sign(keys, id, ts), bits: BITS }; }, { web: true }],
  'POST /api/web/enquiry': [null, async ({ d, env, keys, b, ip }) => {
    const { id, ts, sig, n } = b, now = Date.now(), retry = new Bad('页面放太久了，请再点一次提交', 409, { again: true });
    if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id) || !Number.isSafeInteger(ts) || typeof sig !== 'string' || !Number.isSafeInteger(n) || n < 0 || !same(sig, await sign(keys, id, ts)) || now - ts > LIFE || !await worked(id, n)) throw retry;
    const x = read(b); if (b.site) throw new Bad(FULL, 429); // site 是藏起来的格子，人看不到，填了的多半是程序。也可能是自动填表插件，所以照实说没记上
    // 先记次数再做别的：超了只读几行、不写，免得被人拿来耗光当天的额度
    const net = (await mac(keys.pk, `web-net|${today()}|${network(ip)}`)).toHex().slice(0, 24);
    await limit(d, [['w|h|' + net, HOUR]], null, 3600e3, FULL); await limit(d, [['w|d|' + net, DAY], ['w|all', ALL]], null, 864e5, FULL);
    // 同一道题再交一次，就用新填的内容换掉旧的
    const [, r] = await d.batch([sweep(d, now), d.q(`INSERT INTO web_enquiries(key,body_x,net,ts) SELECT ?1,?2,?3,?4 WHERE (SELECT COUNT(*) FROM web_enquiries WHERE status='new')<${WAITING} ON CONFLICT(key) DO UPDATE SET body_x=excluded.body_x WHERE status='new'`, id, await seal(env, 'web_enquiries.body', JSON.stringify(x), id), net, now)]);
    if (!r.meta.changes && !await d.one('SELECT 1 x FROM web_enquiries WHERE key=?', id)) throw new Bad(FULL, 429); return {};
  }, { web: true }],

  'GET /api/web/list': ['crm', async ({ d, env, url }) => {
    const before = Number(url.searchParams.get('before')) || Number.MAX_SAFE_INTEGER, [rows, late] = await Promise.all([d.all("SELECT id, key, body_x, ts FROM web_enquiries WHERE status='new' AND id<? ORDER BY id DESC LIMIT 51", before), lateHours(d)]);
    return { rows: await Promise.all(rows.slice(0, 50).map(async r => ({ id: r.id, ts: r.ts, ...JSON.parse(await open(env, 'web_enquiries.body', r.body_x, r.key)) }))), more: rows.length > 50, late };
  }],
  // 收下：建询价，没选老客户就顺便建客户
  'POST /api/web/take': ['crm', async ({ d, env, b, me, by }) => {
    const id = intId(b.id), row = await d.one('SELECT key, status, body_x, ts FROM web_enquiries WHERE id=?', id), gone = new Bad('这一条已经有人处理了', 409);
    // 自己重复点的，当作成功；别人先收下的，告诉是谁
    const old = async () => { const e = await d.one('SELECT id, no, user FROM enquiries WHERE key=?', 'web-' + row.key); if (e && e.user !== me.name) throw new Bad(`${e.user}已经收下了，单号 ${e.no}`, 409, { taken: e.id }); return e && { id: e.id, no: e.no }; };
    if (!row) throw gone; if (row.status !== 'new') { const was = await old(); if (was) return was; throw gone; }
    const x = JSON.parse(await open(env, 'web_enquiries.body', row.body_x, row.key)), key = 'web-' + row.key, now = Date.now(), fresh = b.customer == null || b.customer === '', customer = fresh ? null : intId(b.customer, '客户'), name = fresh ? text(b.name, '客户名称', 60, true, 'name') : '', title = text(b.title, '要做什么', 100, true, 'title');
    const mail = x.contact.includes('@'), phone = !mail && /^[+\d][\d\s()-]{5,}$/.test(x.contact), c = { contact: x.name, phone: phone ? x.contact : '', email: mail ? x.contact : '', address: '', note: mail || phone ? '' : `联系方式：${x.contact}` };
    const detail = [`官网提交`, `零件：${x.part}`, `数量：${x.qty}`, x.company && `公司：${x.company}`, `称呼：${x.name}`, `联系方式：${x.contact}`, x.note && `其他要求：${x.note}`].filter(Boolean).join('\n'), F = Object.keys(c), p = noPrefix('XJ', today()), WHO = fresh ? 'key=?' : 'id=? AND off=0', who = fresh ? key : customer;
    try {
      await d.batch([d.guard("EXISTS(SELECT 1 FROM web_enquiries WHERE id=? AND status='new')", id), ...(fresh ? [d.q(`INSERT INTO customers(name,${F.map(k => k + '_x')},key,user,ts) VALUES(?,?,?,?,?,?,?,?,?)`, name, ...await Promise.all(F.map(k => seal(env, 'customers.' + k, c[k], key))), key, me.name, now)] : []), d.guard(`EXISTS(SELECT 1 FROM customers WHERE ${WHO})`, who),
        d.q(`INSERT INTO enquiries(no,customer,title,due,next,detail_x,user,ts,key,owner,got,took) SELECT ${NO('enquiries')},id,?,'','',?,?,?,?,?,?,? FROM customers WHERE ${WHO}`, p, p, title, await seal(env, 'enquiries.detail', detail, key), me.name, now, key, me.name, row.ts, now, who), took(d, by, key), d.q("UPDATE web_enquiries SET status='taken', body_x='' WHERE id=?", id)]);
    } catch (e) {
      if (isErr(e, 'customers.name')) throw new Bad('已经有这个客户了，请在上面选他', 409, { field: 'name' });
      if (isErr(e, 'guard') || isErr(e, '.key')) { const was = await old(); if (was) return was; throw (await d.one('SELECT status s FROM web_enquiries WHERE id=?', id))?.s === 'new' ? new Bad('这个客户已停用或找不到了', 409, { field: 'customer' }) : gone; } throw e;
    }
    return old();
  }],
  'POST /api/web/drop': ['crm', async ({ d, b, by }) => {
    if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > 50) throw new Bad('请先勾选，一次最多删 50 条'); const ids = b.ids.map(x => intId(x)).join(',');
    const r = await d.run(`UPDATE web_enquiries SET status='dropped', body_x='' WHERE id IN (${ids}) AND status='new'`); if (r.meta.changes) await audit(d, by, '删掉官网询价', `${r.meta.changes} 条，编号 ${ids}`).run(); return { n: r.meta.changes };
  }],
};
// 每条都提醒所有能管询价的人，有人收下就没了；太久没人收下（默认 2 小时），换成红色再提醒一次
const SHOW = 10;
export async function notices(d, me, env) {
  if (!has(me, 'crm')) return [];
  const [list, all] = await d.batch([d.q(`SELECT id, key, body_x, ts FROM web_enquiries WHERE status='new' ORDER BY ts LIMIT ${SHOW}`), d.q("SELECT COUNT(*) n, MAX(id) id FROM (SELECT id FROM web_enquiries WHERE status='new' ORDER BY ts DESC LIMIT 110)")]), hours = await lateHours(d), rows = list.results, { n, id } = all.results[0], now = Date.now();
  return [...await Promise.all(rows.map(async r => { const x = JSON.parse(await open(env, 'web_enquiries.body', r.body_x, r.key)), late = r.ts < now - hours * 3600e3; return { id: `web:${r.id}${late ? ':late' : ''}`, level: late ? 'danger' : 'warning', title: late ? `官网询价超过 ${hours} 小时没人收下` : '官网来了新询价', text: `${x.part}，${x.qty}，${x.company || x.name}`, hash: '#enquiries' }; })),
    ...(n > SHOW ? [{ id: `web:more:${id}`, level: 'warning', title: `官网还有 ${n > 109 ? '99+' : n - SHOW} 条询价没人收下`, text: '请到“询价”里看一下。', hash: '#enquiries' }] : [])];
}
