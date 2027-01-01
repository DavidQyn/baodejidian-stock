// SPDX-License-Identifier: AGPL-3.0-only
// 导入统计表：数据全是编的
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { boot, key } from './helper.mjs';

const src = f => readFileSync(new URL('../public/' + f, import.meta.url), 'utf8');
function page(today = '2026-12-31') {
  const c = vm.createContext({ document: { addEventListener() {} }, ON_LOGOUT: [], PAGES: [['', []]], NOTE_KIND: {}, ACT: {}, VIEW: {}, fetchInto: () => 0, fmt: String, D: { today } });
  vm.runInContext(src('xlsx.js') + src('sheets.js') + ';globalThis.T={readBook,shPlan,shOrder,shLeft,xlDay,shWords}', c); return c.T;
}
const P = ['甲件', '乙件'], day = n => 46000 + n, sheet = (name, rows, sum) => ({ name, old: false, rows: [[name], ['', '进料', , '发货'], ['日期', ...P, ...P, '备注'], ...rows, ['合计', ...(sum || [1, 2, 3, 4].map(i => rows.reduce((a, r) => a + (Number(r[i]) || 0), 0)))]] });
const fake = () => [
  { name: '总表', old: false, rows: [['分表名称', '是否计入'], ['X3（长料）进料发货单', '否']] }, sheet('模板-X', []),
  sheet('X1（长料、有槽）进料发货单', [[day(3), , , 40, 30, ''], [day(5), 50, 50], [, , , 5, , ''], [day(9), , , , 2, '报废'], [day(9), 3, , , , '补报废']]),
  sheet('X1（长料、有槽）进料发货单2', [[day(20), 7, 7, , , '']], [0, 0, 0, 0]),
  sheet('X2进料发货单', [['此单作废'], [day(3), 9, 9]]), sheet('X3（长料）进料发货单', [[day(3), 20, 20], [day(4), , , 15, 20]]), sheet('X4进料发货单', [[day(1), '五个', 1]]),
];
const body = (T, b, x = {}) => { const p = T.shPlan(b), { out, wait } = T.shOrder(p.docs, []), at = p.items.map(i => i[0]); assert.equal(wait.length, 0); return { key: key(), name: '假的.xlsx', party: '示例客户', note: T.shLeft(b), items: p.items, docs: out.map((d, i) => [d.type, d.kind, d.date, d.note, `sheet-${i}-0123456789`, d.lines.map(([c, q]) => [at.indexOf(c), q])]), ...x }; };

test('读统计表：表头、合计、没写日期、作废、补报废、不计入都认得', () => {
  const T = page(), b = T.readBook(fake()), s = n => b.sheets.find(x => x.name.startsWith(n)), p = T.shPlan(b);
  assert.equal(T.xlDay(45658), '2025-01-01'); assert.equal(T.xlDay('2026年1月5日'), '2026-01-05'); assert.equal(T.xlDay('明天'), '');
  assert.equal(b.skipped.length, 2); assert.equal(s('X1').rows[2].date, s('X1').rows[1].date); assert.match(s('X1').rows[2].why[0], /没写日期/); assert.equal(s('X2').mode, 'no'); assert.equal(s('X3').mode, 'level'); assert.equal(s('X4').mode, 'no'); assert.match(s('X4').errors[0], /五个/);
  assert.equal(s('X1').totalOk, true); assert.equal(s('X1（长料、有槽）进料发货单2').totalOk, false); assert.match(T.shLeft(b), /X2.*作废/);
  assert.deepEqual({ ...Object.fromEntries(p.left) }, { 'X1长料有槽-甲件': 15, 'X1长料有槽-乙件': 25, 'X3长料-甲件': 0, 'X3长料-乙件': 0 });
  assert.deepEqual(Object.fromEntries(['报废', '其他入库', '盘点调整'].map(k => [k, p.docs.filter(d => d.kind === k).length])), { 报废: 1, 其他入库: 1, 盘点调整: 1 });
  const o = T.shOrder(p.docs, []).out.map(d => d.date + d.type); assert.ok(o.indexOf(T.xlDay(day(5)) + 'in') < o.indexOf(T.xlDay(day(3)) + 'out'), '发货比进料早登记的往后放');
});
test('导入：整批写进去，重复不记两次，少一件都不写；撤回退干净', async () => {
  const T = page(), { admin, staff, sales, viewer } = await (await boot()).team(), b = body(T, T.readBook(fake())), stock = async () => Object.fromEntries((await admin.ok('/api/data')).items.map(i => [i.code, i.qty]));
  for (const c of [sales, viewer]) for (const u of ['/api/sheets', '/api/sheets/check', '/api/sheets/undo']) assert.equal((await c.post(u, b)).s, 403); assert.equal((await staff.post('/api/sheets/undo', { id: 1 })).s, 403);
  for (const x of [{ docs: null }, { docs: [] }, { items: [] }, { party: '' }, { docs: [['in', '盘点调整', '2026-01-01', '', key(), [[0, 1]]]] }, { docs: [['constructor', 'x', '2026-01-01', '', key(), [[0, 1]]]] }, { docs: [['in', '客户来料', '2999-01-01', '', key(), [[0, 1]]]] }, { docs: [['in', '客户来料', '2026-01-01', '', key(), [[99, 1]]]] }, { docs: [['in', '客户来料', '2026-01-01', '', key(), [[0, -1]]]] }, { docs: [5] }]) assert.equal((await staff.post('/api/sheets', { ...b, key: key(), ...x })).s, 400, JSON.stringify(x));
  assert.equal((await staff.post('/api/sheets', { ...b, docs: [['out', '成品发货', '2026-01-01', '', key(), [[0, 1]]]] })).s, 409); assert.deepEqual(await stock(), {});
  await staff.ok('/api/sheets', b); const want = { 'X1长料有槽-甲件': 15, 'X1长料有槽-乙件': 25, 'X3长料-甲件': 0, 'X3长料-乙件': 0 }; assert.deepEqual(await stock(), want);
  assert.equal((await staff.ok('/api/sheets', b)).again, true); assert.equal((await staff.post('/api/sheets', { ...b, key: key() })).s, 409); assert.deepEqual(await stock(), want);
  const c = await staff.ok('/api/sheets/check', { party: '示例客户', keys: b.docs.slice(1).map(d => d[4]), codes: ['X1长料有槽-甲件', '没有'] }); assert.equal(c.have.length, b.docs.length - 1); assert.equal(c.gone.length, 1); assert.deepEqual(c.items.map(i => [i.qty, i.imp]), [[15, true]]);
  const row = (await staff.ok('/api/sheets')).rows[0]; assert.equal(row.items, 4); assert.equal(row.docs, b.docs.length); assert.match(row.note, /X4/);
  const moves = (await staff.ok('/api/moves')).rows, nos = moves.map(m => m.no); assert.ok(nos.every(n => /^(RK|CK|PD)\d{8}-\d{3}$/.test(n)), nos.join());
  // 后来又动过，不能整批撤；冲销以后账上还有记录，也不行
  const item = (await admin.ok('/api/data')).items.find(i => i.code === 'X1长料有槽-甲件'), one = { type: 'in', kind: '客户来料', date: '2026-12-31', lines: [{ item: item.id, qty: 1 }], key: key() }; const r = await staff.post('/api/doc', one); assert.equal(r.s, 200, JSON.stringify(r.o)); assert.equal((await admin.post('/api/sheets/undo', { id: row.id })).s, 409);
});
test('撤回：没人动过就全退回去，还能重新导', async () => {
  const T = page(), { admin } = await (await boot()).team(), b = body(T, T.readBook(fake())); await admin.ok('/api/sheets', b); const id = (await admin.ok('/api/sheets')).rows[0].id;
  await admin.ok('/api/sheets/undo', { id }); assert.equal((await admin.ok('/api/data')).items.length, 0); assert.equal((await admin.ok('/api/moves')).rows.length, 0); assert.equal((await admin.post('/api/sheets/undo', { id })).s, 404);
  await admin.ok('/api/sheets', { ...b, key: key() }); assert.equal((await admin.ok('/api/data')).items.length, 4); const f = await admin.backup(), now = JSON.stringify((await admin.ok('/api/data')).items.map(i => [i.code, i.qty])), again = (await admin.ok('/api/sheets')).rows[0].id;
  await admin.ok('/api/sheets/undo', { id: again }); await admin.ok('/api/restore', { backup: f }); assert.equal(JSON.stringify((await admin.ok('/api/data')).items.map(i => [i.code, i.qty])), now);
  await admin.ok('/api/sheets/undo', { id: again }); assert.equal((await admin.ok('/api/data')).items.length, 0); // 恢复以后也还能撤回
});
