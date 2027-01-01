// SPDX-License-Identifier: AGPL-3.0-only
// 官网客户提交的询价：列在“询价”页最上面，看过以后收下或删掉。接口见 docs/web.md
'use strict';
let webRows = null, webMore = false, webBusy = false; const webPick = new Set();
async function webLoad() {
  if (webBusy || !D || !can('crm')) return; webBusy = true;
  try { const r = await call('/api/web/list', undefined, false, true); webRows = r.rows; webMore = r.more; } catch { webRows ??= []; } finally { webBusy = false; }
  for (const id of webPick) if (!webRows.some(r => r.id === id)) webPick.delete(id); if (D && page === 'enquiries' && !subId && !layers.length) draw();
}
ON_LOGOUT.push(() => { webRows = null; webPick.clear(); }); const webHere = () => page === 'enquiries' && !subId;
ON_LOAD.push(() => { if (webHere()) webLoad(); }); addEventListener('hashchange', () => { if (webRows && webHere()) webLoad(); }); setInterval(() => { if (D && !document.hidden && webHere() && !layers.length && !typing() && !webPick.size) webLoad(); }, 120000);
const webDropBtn = () => btn(webPick.size ? `删掉选中的 ${webPick.size} 条` : '删掉选中的', 'web-drops', { kind: 'link danger small', attrs: webPick.size ? '' : 'disabled' });
function webInbox() {
  if (!webRows) { queueMicrotask(webLoad); return ''; } if (!webRows.length) return '';
  return section(card(`官网来的询价 ${webRows.length}${webMore ? '+' : ''} 条`, stack('<p>谁收下就归谁负责，别人会看到。</p>', `<div id="web-drops">${webDropBtn()}</div>`, table('官网来的询价', [
    { say: '选择', td: 'pf-v6-c-table__check', c: r => `<label class="pf-v6-c-check pf-m-standalone"><input class="pf-v6-c-check__input" type="checkbox" data-web-pick="${r.id}" aria-label="选中 ${esc(r.part)}" ${webPick.has(r.id) ? 'checked' : ''}></label>` },
    { t: '零件', mod: 'pf-m-width-25', c: r => esc(r.part) + (r.note ? small(esc(r.note)) : '') }, { t: '数量', td: 'pf-m-nowrap', c: r => esc(r.qty) }, { t: '客户', c: r => esc(r.company || r.name) + (r.company ? small(esc(r.name)) : '') }, { t: '联系方式', c: r => (/^[+\d][\d\s()-]{5,}$/.test(r.contact) ? crmTel(r.contact) : esc(r.contact)) }, { t: '时间', td: 'pf-m-nowrap', c: r => stamp(r.ts) },
    { say: '操作', td: 'pf-m-nowrap', c: r => actions([btn('收下', 'web-take', { kind: 'primary small', data: { id: r.id } }), btn('删掉', 'web-drop', { kind: 'link small', data: { id: r.id } })]) },
  ], webRows, { grid: 'lg' }), webMore ? btn('再看更早的', 'web-more', { kind: 'link' }) : '')));
}
async function webTake(r) {
  const cs = (await call('/api/customers')).rows.filter(c => !c.off), same = r.company && cs.find(c => c.name === r.company);
  formModal('收下这条询价', `<p>收下后归您负责，会变成一条正式询价，可以接着做报价。</p>${same ? alertBox('warning', '已经有同名的客户', '官网上谁都能填公司名。请先核对联系方式，确定是同一家再选他。') : ''}${field('customer', '客户', { options: [['', '新客户，按下面的名称建'], ...cs.map(c => [c.id, c.name])], value: '', help: '老客户请在这里选，免得建两个。' })}${field('name', '新客户名称', { value: r.company || r.name, attrs: 'maxlength="60" autocomplete="off"', help: '联系人和联系方式会一起存进去。选了老客户就不用管。' })}${field('title', '要做什么', { need: 1, value: [r.part, r.qty].join(' '), attrs: 'maxlength="100" autocomplete="off"' })}`, '收下', async (v, f, L) => {
    const e = await call('/api/web/take', { id: r.id, customer: v.customer, name: v.name, title: v.title }); DONE(L, `收下了，单号 ${e.no}`); webRows = K.enquiries = K.customers = null; location.hash = 'enquiries/' + e.id;
  }, { check: v => ({ name: !v.customer && !v.name.trim() && '请填写客户名称' }), onclose: () => setTimeout(webLoad, 400) });
}
const webOne = b => webRows.find(r => r.id === Number(b.dataset.id));
async function webDrop(ids) { await call('/api/web/drop', { ids }); ids.forEach(id => webPick.delete(id)); webRows = webRows.filter(x => !ids.includes(x.id)); draw(); toast('success', '删掉了'); setTimeout(webLoad, 400); }
document.addEventListener('change', e => { const id = Number(e.target.dataset?.webPick); if (!id) return; if (e.target.checked && webPick.size >= 50) { e.target.checked = false; return toast('info', '一次最多删 50 条'); } if (e.target.checked) webPick.add(id); else webPick.delete(id); $('#web-drops').innerHTML = webDropBtn(); });
Object.assign(ACT, {
  'web-take': b => webTake(webOne(b)),
  'web-drop': b => { const r = webOne(b); confirmBox('删掉这条询价？', `${esc(r.part)}，${esc(r.name)}。广告或乱填的可以删，删掉就没有了。`, '删掉', () => webDrop([r.id]), 'danger'); },
  'web-drops': () => confirmBox(`删掉选中的 ${webPick.size} 条？`, '广告或乱填的可以删，删掉就没有了。', '删掉', () => webDrop([...webPick]), 'danger'),
  async 'web-more'() { const r = await call('/api/web/list?before=' + webRows.at(-1).id); webRows.push(...r.rows); webMore = r.more; draw(); },
});
