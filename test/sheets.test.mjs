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
  vm.runInContext(src('xlsx.js') + src('tidy.js') + src('sheets.js') + ';globalThis.T={shSame,readBook,shPlan,shOrder,shLeft,xlDay,shWords,tdDay,tdNum,tdRows}', c); return c.T;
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
  // 别的客户、手工建的物料，不能混进来
  const mix = (code, party) => staff.post('/api/sheets', { ...b, key: key(), party, items: [[code, '料', '']], docs: [['in', '客户来料', '2026-12-31', '', key(), [[0, 7]]]] }); const no = await mix('X1长料有槽-甲件', '别的客户'); assert.equal(no.s, 409); assert.match(no.o.error, /示例客户/); await staff.ok('/api/item', { code: 'OWN-1', name: '自己的', unit: '件' }); assert.equal((await mix('OWN-1', '示例客户')).s, 409); { const own = (await admin.ok('/api/data')).items.find(i => i.code === 'OWN-1'); assert.equal(own.qty, 0); await staff.ok('/api/item/delete', { id: own.id }); }
  const c = await staff.ok('/api/sheets/check', { party: '示例客户', keys: b.docs.slice(1).map(d => d[4]), codes: ['X1长料有槽-甲件', '没有'] }); assert.ok(c.past.length >= 2 && c.past.every(x => x.imp && x.ls.some(l => l[0] === 'X1长料有槽-甲件'))); assert.equal(c.gone.length, 1); assert.deepEqual(c.items.map(i => [i.qty, i.imp]), [[15, true]]);
  const row = (await staff.ok('/api/sheets')).rows[0]; assert.equal(row.items, 4); assert.equal(row.docs, b.docs.length); assert.match(row.note, /X4/);
  const moves = (await staff.ok('/api/moves')).rows, nos = moves.map(m => m.no); assert.ok(nos.every(n => /^(RK|CK|PD)\d{8}-\d{3}$/.test(n)), nos.join());
  // 后来又动过，不能整批撤；冲销以后账上还有记录，也不行
  const item = (await admin.ok('/api/data')).items.find(i => i.code === 'X1长料有槽-甲件'), one = { type: 'in', kind: '客户来料', date: '2026-12-31', lines: [{ item: item.id, qty: 1 }], key: key() }; const r = await staff.post('/api/doc', one); assert.equal(r.s, 200, JSON.stringify(r.o)); assert.equal((await admin.post('/api/sheets/undo', { id: row.id })).s, 409);
  const u = await admin.ok('/api/sheets/uses', { id: row.id }); assert.deepEqual([u.n, u.rows[0].no], [1, r.o.no]); assert.equal((await staff.post('/api/sheets/uses', { id: row.id })).s, 403);
  // 还是要撤：单据留着，另开一张盘点单减回去；单独冲销过的不再减第二次
  const d = (await staff.ok('/api/moves?item=' + item.id)).rows.find(m => m.kind === '其他入库'); await staff.ok('/api/void', { doc: d.doc, key: key(), note: '错了' }); await admin.ok('/api/sheets/undo', { id: row.id, force: true });
  assert.deepEqual(await stock(), { 'X1长料有槽-甲件': 1, 'X1长料有槽-乙件': 0, 'X3长料-甲件': 0, 'X3长料-乙件': 0 }); assert.equal((await admin.post('/api/sheets/undo', { id: row.id, force: true })).s, 404); const log = (await staff.ok('/api/sheets')).rows[0]; assert.ok(log.undone); assert.equal(log.undone_by, '老板');
  // 撤回了的单子、撤回时开的盘点单，都不能再单独冲销
  const rows = (await staff.ok('/api/moves?item=' + item.id)).rows; for (const m of [rows.find(x => x.kind === '成品发货'), rows.find(x => x.kind === '盘点调整')]) { assert.ok(m.back); const v = await staff.post('/api/void', { doc: m.doc, key: key(), note: '再冲' }); assert.equal(v.s, 409); assert.match(v.o.error, /一起撤回/); } assert.equal((await stock())['X1长料有槽-甲件'], 1);
  await staff.ok('/api/sheets', { ...b, key: key() }); assert.equal((await stock())['X1长料有槽-甲件'], 16); // 撤回以后可以重新导
  // 已经发掉一部分，退回去会变负数
  await staff.ok('/api/doc', { ...one, key: key(), type: 'out', kind: '成品发货', lines: [{ item: item.id, qty: 10 }] }); const two = (await staff.ok('/api/sheets')).rows[0].id; assert.equal((await admin.post('/api/sheets/undo', { id: two, force: true })).s, 409); assert.equal((await stock())['X1长料有槽-甲件'], 6);
});
test('找重复：一模一样的、像的都认出来，一张只配一张', () => {
  const T = page(), doc = (date, q, type = 'in', k = 'n') => ({ type, date, lines: [['A', q], ['B', q]], key: k }), old = (no, date, q, k = 'o' + no, type = 'in') => ({ no, key: k, date, type, ls: [['B', q], ['A', q]] });
  const run = (docs, past) => docs.map(d => { const x = T.shSame(docs, past, y => y.key).get(d); return x ? [x.o.no, x.same] : null; }).map(x => x && [...x]);
  assert.deepEqual(run([doc('2026-01-05', 5, 'in', 'k1')], [old('1', '2026-01-05', 5, 'k1')]), [['1', true]]);
  assert.deepEqual(run([doc('2026-01-05', 5)], [old('1', '2026-01-07', 5)]), [['1', false]]); assert.deepEqual(run([doc('2026-01-05', 5)], [old('1', '2026-01-09', 5)]), [null]); assert.deepEqual(run([doc('2026-01-05', 5)], [old('1', '2026-01-05', 6)]), [['1', false]]); assert.deepEqual(run([doc('2026-01-05', 5)], [old('1', '2026-01-05', 5, 'z', 'out')]), [null]);
  assert.deepEqual(run([doc('2026-01-05', 5, 'in', 'a'), doc('2026-01-05', 5, 'in', 'b')], [old('1', '2026-01-05', 5)]), [['1', false], null]); // 同一天两笔一样的，库里只有一笔，只提醒一张
});
test('撤回：没人动过就全退回去，还能重新导', async () => {
  const T = page(), { admin } = await (await boot()).team(), b = body(T, T.readBook(fake())); await admin.ok('/api/sheets', b); const id = (await admin.ok('/api/sheets')).rows[0].id;
  await admin.ok('/api/sheets/undo', { id }); assert.equal((await admin.ok('/api/data')).items.length, 0); assert.equal((await admin.ok('/api/moves')).rows.length, 0); assert.ok((await admin.ok('/api/sheets')).rows[0].undone); assert.equal((await admin.post('/api/sheets/undo', { id })).s, 404);
  await admin.ok('/api/sheets', { ...b, key: key() }); assert.equal((await admin.ok('/api/data')).items.length, 4); const f = await admin.backup(), now = JSON.stringify((await admin.ok('/api/data')).items.map(i => [i.code, i.qty])), again = (await admin.ok('/api/sheets')).rows[0].id;
  await admin.ok('/api/sheets/undo', { id: again }); await admin.ok('/api/restore', { backup: f }); assert.equal(JSON.stringify((await admin.ok('/api/data')).items.map(i => [i.code, i.qty])), now);
  await admin.ok('/api/sheets/undo', { id: again }); assert.equal((await admin.ok('/api/data')).items.length, 0); // 恢复以后也还能撤回
});
test('物料用在订单里：撤回不删物料，开盘点单减回去', async () => {
  const T = page(), { admin, sales } = await (await boot()).team(), b = body(T, T.readBook(fake())); await admin.ok('/api/sheets', b); const id = (await admin.ok('/api/sheets')).rows[0].id, item = (await admin.ok('/api/data')).items.find(i => i.code === 'X1长料有槽-甲件').id;
  const customer = (await sales.ok('/api/customer', { name: '示例客户', key: key() })).id; await sales.ok('/api/order', { key: key(), customer, title: '单', date: '2026-12-31', due: '2099-01-01', lines: [{ name: '件', qty: 1, unit: '件', item }], steps: [{ name: '下料' }] });
  assert.equal((await admin.ok('/api/sheets/uses', { id })).tied, true); assert.equal((await admin.post('/api/sheets/undo', { id })).s, 409); await admin.ok('/api/sheets/undo', { id, force: true }); assert.ok((await admin.ok('/api/data')).items.every(i => i.qty === 0));
});
test('格式整理：流水账、表头换了叫法、日期和数量写成文字都能读；认不出的行单独列出来', () => {
  const T = page(), J = x => JSON.parse(JSON.stringify(x)), flat = [['某某公司收发记录'], [], ['送货日期', '产品型号', '品 名', '来料数量', '出货数量(件)', '备注', '车牌'],
    ['2026.1.5', 'Y1', '甲件', '1,200件'], ['', '', '乙件', '１００'], ['1月8日', 'Y1', '甲件', , '30', '加急'], [20260109, 'Y2', '甲件', 5], ['下周三', 'Y2', '甲件', 1], ['2026-01-10', 'Y2', '甲件', '约50'], ['2026-02-30', 'Y2', '甲件', 1], ['合计', , , 1300, 30]];
  const b = T.readBook([{ name: '流水', old: false, rows: flat }]), p = T.shPlan(b), i = b.infos[0];
  assert.deepEqual(J([...p.left]), [['Y1-甲件', 1170], ['Y1-乙件', 100], ['Y2-甲件', 5]]); assert.equal(p.docs.length, 3); assert.equal(p.docs[0].date, '2026-01-05'); assert.equal(p.docs[0].line, 4);
  assert.deepEqual(J(i.lost.map(x => x.line)), [8, 9, 10]); assert.ok(i.fixes.date.length && i.fixes.num.length && i.fixes.down.length); assert.match(i.say.join(), /车牌/); assert.match(p.docs[1].w.why.join(), /没写年份/); assert.match(T.shLeft(b), /第 8 行/);
  // 进出写在一列里
  const q = T.shPlan(T.readBook([{ name: 'Z9', old: false, rows: [['日期', '名称', '类型', '数量'], ['2026/1/5', '甲件', '进料', 9], ['2026/1/6', '甲件', '发货', 4], ['2026/1/6', '甲件', '借', 4]] }])); assert.deepEqual(J([...q.left]), [['Z9-甲件', 5]]);
  // 两边零件顺序不一样，备注在中间，表头不在第三行
  const w = T.shPlan(T.readBook([{ name: 'W1', old: false, rows: [['x'], [], [], [, '备注', '进料', , '发货'], ['日期', '备注', '甲件', '乙件', '乙件', '甲件'], ['2026-1-5', , 10, 20], ['2026-1-6', '好', , , 5, 1]] }])); assert.deepEqual(J([...w.left]), [['W1-甲件', 9], ['W1-乙件', 15]]);
  // 标准的表原样不动；整理好的表再读一遍，数不变
  assert.equal(T.readBook(fake()).infos.length, 0); const again = T.shPlan(T.readBook([{ name: '进料发货', old: false, rows: [['日期', '型号', '零件', '进料', '发货', '备注'], ...J(T.tdRows(b)).map(r => r.map(v => v?.day || v))] }])); assert.deepEqual(J([...again.left]), J([...p.left])); assert.deepEqual(J(again.docs.map(d => d.sign)), J(p.docs.map(d => d.sign)));
  for (const [v, n] of [['12', 12], ['1,2', NaN], ['', null], ['-', null], ['3.5kg', 3.5], ['-3', NaN]]) assert.ok(Object.is(T.tdNum(v).n, n), v); assert.equal(T.tdDay('26/3/4').day, '2026-03-04'); assert.equal(T.tdDay('3/4').day, '');
});
test('不声不响漏掉的行：备注里写“累计”的照样读，合计下面又写的要说出来，小计跳过', () => {
  const T = page(), s = (name, rows) => ({ name, old: false, rows }), sum = b => b.sheets.reduce((n, x) => n + x.rows.reduce((m, w) => m + [...w.in.values(), ...w.out.values()].reduce((a, q) => a + q, 0), 0), 0), lost = b => b.infos.flatMap(i => i.lost.map(l => `${i.name}:${l.line}:${l.why}`));
  let b = T.readBook([s('流水', [['日期', '型号', '零件', '进料', '发货', '备注'], ['2026-01-05', 'A1', '甲件', 100], ['2026-01-06', 'A1', '甲件', , 40, '累计差 5 件'], ['小计', , , 100, 40], ['2026-01-07', 'A1', '乙件', 7, , '小计已对过'], [, '合计', , 107, 40]])]); assert.equal(sum(b), 147); assert.equal(lost(b).length, 0);
  b = T.readBook([s('宽表', [[, '进料', , '发货'], ['日期', ...P, '乙件', '甲件', '备注'], ['2026-01-05', 10, 20], ['小计', 10, 20], ['2026-01-06', 1, 1], ['合计', 11, 21], [, 3, 3], ['2026-01-09', 5, 5, , , '后来补的']])]); assert.equal(sum(b), 32); assert.deepEqual([...lost(b)], ['宽表:8:写在合计下面，没有读']);
  b = T.readBook([{ ...sheet('X1进料发货单', [[day(1), 10, 20]]), rows: [...sheet('X1进料发货单', [[day(1), 10, 20]]).rows, [, 4, 4, , , '剩余'], [day(9), 5, 5, , , '后来补的']] }]); assert.equal(sum(b), 30); assert.deepEqual([...lost(b)], ['X1进料发货单:7:写在合计下面，没有读']); assert.match(T.shLeft(b), /第 7 行（写在合计下面/);
  assert.ok(Number.isNaN(T.tdNum('5 5').n)); assert.equal(T.tdNum('1,200 件').n, 1200);
});
