// SPDX-License-Identifier: AGPL-3.0-only
// 官网客户提交的询价：列在“询价”页最上面，看过以后收下或删掉。接口见 docs/web.md
'use strict';
let webRows = null, webBusy = false;
async function webLoad() { if (webBusy || !D || !can('crm')) return; webBusy = true; try { webRows = (await call('/api/web/list', undefined, false, true)).rows; } catch { webRows ??= []; } finally { webBusy = false; } if (D && page === 'enquiries' && !subId && !layers.length) draw(); }
ON_LOGOUT.push(() => { webRows = null; }); ON_LOAD.push(() => { if (page === 'enquiries' && !subId) webLoad(); }); addEventListener('hashchange', () => { if (webRows && page === 'enquiries' && !subId) webLoad(); });
function webInbox() {
  if (!webRows) { queueMicrotask(webLoad); return ''; } if (!webRows.length) return '';
  return section(card(`官网来的询价 ${webRows.length} 条`, table('官网来的询价', [
    { t: '零件', mod: 'pf-m-width-25', c: r => esc(r.part) + (r.note ? small(esc(r.note)) : '') }, { t: '数量', c: r => esc(r.qty) }, { t: '客户', c: r => esc(r.company || r.name) + (r.company ? small(esc(r.name)) : '') }, { t: '联系方式', c: r => (/^[+\d][\d\s()-]{5,}$/.test(r.contact) ? crmTel(r.contact) : esc(r.contact)) }, { t: '时间', td: 'pf-m-nowrap', c: r => stamp(r.ts) },
    { say: '操作', td: 'pf-m-nowrap', c: r => actions([btn('收下', 'web-take', { kind: 'primary small', data: { id: r.id } }), btn('删掉', 'web-drop', { kind: 'link small', data: { id: r.id } })]) },
  ], webRows, { grid: 'lg' })));
}
async function webTake(r) {
  const cs = (await call('/api/customers')).rows.filter(c => !c.off), same = r.company && cs.find(c => c.name === r.company);
  formModal('收下这条询价', `<p>收下后会变成一条正式询价，可以接着做报价。</p>${field('customer', '客户', { options: [['', '新客户，按下面的名称建'], ...cs.map(c => [c.id, c.name])], value: same?.id ?? '', help: '老客户请在这里选，免得建两个。' })}${field('name', '新客户名称', { value: r.company || r.name, attrs: 'maxlength="60" autocomplete="off"', help: '联系人和联系方式会一起存进去。选了老客户就不用管。' })}${field('title', '要做什么', { need: 1, value: [r.part, r.qty].join(' '), attrs: 'maxlength="100" autocomplete="off"' })}`, '收下', async (v, f, L) => {
    const e = await call('/api/web/take', { id: r.id, customer: v.customer, name: v.name, title: v.title }); DONE(L, `收下了，单号 ${e.no}`); webRows = K.enquiries = K.customers = null; location.hash = 'enquiries/' + e.id;
  }, { check: v => ({ name: !v.customer && !v.name.trim() && '请填写客户名称' }) });
}
const webOne = b => webRows.find(r => r.id === Number(b.dataset.id));
Object.assign(ACT, { 'web-take': b => webTake(webOne(b)), 'web-drop': b => { const r = webOne(b); confirmBox('删掉这条询价？', `${esc(r.part)}，${esc(r.name)}。广告或乱填的可以删，删掉就没有了。`, '删掉', async () => { await call('/api/web/drop', { id: r.id }); await webLoad(); webRows = webRows?.filter(x => x.id !== r.id); draw(); toast('success', '删掉了'); }, 'danger'); } });
