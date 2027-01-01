// SPDX-License-Identifier: AGPL-3.0-only
// 在线设备：看谁在哪里登录着，踢下线
'use strict';
const ON = { rows: null, blocks: [] };
ON_LOGOUT.push(() => Object.assign(ON, { rows: null, blocks: [] }));
PAGES.at(-1)[1].splice(3, 0, ['sessions', '在线设备', 3]);
NOTE_KIND.sessions = '在线设备';
const loadOn = fetchInto('/api/sessions', r => { ON.rows = r.sessions || []; ON.blocks = r.blocks || []; }, 'sessions');
// 从浏览器报的名字里认出是什么设备、什么浏览器。这个名字可以作假，只当参考
const AGENT_TIP = '按浏览器自己报的名字认的，可以作假，只当参考。Windows 10 和 11 报的一样，分不出来。';
function deviceOf(ua) {
  const ver = re => { const v = re.exec(ua)?.[1]; return v ? ' ' + v.replace('_', '.') : ''; };
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? '安卓手机' : '安卓平板') + ver(/Android (\d+)/) : /Windows/.test(ua) ? 'Windows 电脑' : /Mac OS/.test(ua) ? 'Mac 电脑' : /Linux/.test(ua) ? 'Linux 电脑' : '';
  const app = /BaodejidianWrapper\//.test(ua) ? '桌面版' : /MicroMessenger/.test(ua) ? '微信' : /Edg(A|iOS)?\//.test(ua) ? 'Edge' + ver(/Edg(?:A|iOS)?\/(\d+)/) : /Firefox\/|FxiOS/.test(ua) ? 'Firefox' + ver(/(?:Firefox|FxiOS)\/(\d+)/) : /Chrome\/|CriOS/.test(ua) ? 'Chrome' + ver(/(?:Chrome|CriOS)\/(\d+)/) : /Safari\//.test(ua) ? 'Safari' + ver(/Version\/([\d.]+)/) : '';
  return [os, app].filter(Boolean).join('，') || '不知道是什么设备';
}
// 打开页面时查一次自己的 IPv4 和 IPv6（icanhazip 是 Cloudflare 办的，只回一个地址）。查不到就算了，不影响用
async function sayIp() {
  if (sayIp.who === D.me.id) return; sayIp.who = D.me.id;
  const got = await Promise.all(['ipv4', 'ipv6'].map(k => fetch(`https://${k}.icanhazip.com`, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(6000) }).then(r => (r.ok ? r.text() : '')).then(t => t.trim()).catch(() => '')));
  const ips = got.filter(x => x && x.length <= 45); if (ips.length && D) await call('/api/session/addr', { ips }, true, true).catch(() => {});
}
ON_LOAD.push(sayIp); ON_LOGOUT.push(() => { sayIp.who = 0; });
const ipCell = (ip, say) => (ip ? esc(ip) : say ? `${esc(say)}${small('浏览器自己查的')}` : '没看到');
const ago = ts => { const m = Math.round((Date.now() - ts) / 60000); return m < 6 ? '刚刚' : m < 60 ? `${m} 分钟前` : stamp(ts); };
VIEW.sessions = () => {
  if (!ON.rows) queueMicrotask(loadOn);
  return head('现在登录着的手机和电脑。不认识的就踢下线，再让那个人改密码。', actions([btn('刷新', 'on-load')])) + section(table('在线设备', [
    { t: '账号', c: s => `${esc(s.name)}${small(s.me ? '就是您这台' : ROLES[s.role])}` }, { t: '设备', tip: AGENT_TIP, c: s => esc(deviceOf(s.agent)) },
    { t: 'IPv4', tip: '一次连接只用一种地址，另一种由浏览器自己去查，可以作假，只当参考。', c: s => ipCell(s.ip4, s.say4) }, { t: 'IPv6', tip: '同一家宽带的设备，前面一半是一样的，按同一个网络算。', td: 'pf-m-break-word', c: s => ipCell(s.ip6, s.say6) }, { t: '地方', td: 'pf-m-nowrap', c: s => esc(s.place && s.place !== 'XX' ? place(s.place) : '不知道') },
    { t: '最近在用', td: 'pf-m-nowrap', c: s => ago(s.seen) }, { say: '操作', td: 'pf-v6-c-table__action', c: s => kebab(`on:${s.id}`, `${s.name} 这台的操作`) },
  ], ON.rows))
    + (ON.blocks.length ? section(table('暂时不能登录的网络', [{ t: '网络', c: b => esc(b.net) }, { t: '到什么时候', c: b => stamp(b.until) }, { t: '谁封的', c: b => esc(b.by) }, { say: '操作', c: b => btn('解封', 'unblock', { kind: 'link inline', data: { net: b.net } }) }], ON.blocks)) : '');
};
const onRow = b => ON.rows.find(s => s.id === Number(b.dataset.id));
MENUS.on = id => { const s = ON.rows.find(x => x.id === Number(id)); return [[{ t: '踢下线', act: 'on-kick', data: { id }, off: s.me, sub: s.me ? '这是您正在用的这台' : '' }, ...(s.ip4 || s.ip6 ? [{ t: '踢掉整个网络', act: 'on-net', data: { id }, danger: true }] : [])]]; };
const aiLeft = r => (r.ai ? `。还有 ${r.ai} 条 AI 连接没断，要断请重设密码` : '');
Object.assign(ACT, {
  'on-load': async b => { busy(b, true); await loadOn(); },
  'on-kick'(b) { const s = onRow(b); confirmBox(`把${s.name}的这台踢下线？`, `${esc(deviceOf(s.agent))}，${esc(s.ip4 || s.ip6)}。知道密码的话还能再登录，要拦住请同时重设密码。`, '踢下线', async () => { const r = await call('/api/session/kick', { id: s.id, made: s.made }); await loadOn(); toast('success', '已踢下线' + aiLeft(r)); }, 'danger'); },
  'on-net'(b) {
    const s = onRow(b), ips = [s.ip4, s.ip6].filter(Boolean), w = '只踢下线';
    formModal('踢掉整个网络', `<p>用下面${ips.length > 1 ? '这两个地址' : '这个地址'}的设备都会下线，您自己这台除外。公司里的人多半共用一个网络，封之前请先看清楚。</p><ul class="pf-v6-c-list" role="list">${ips.map(ip => `<li>${esc(ip)}</li>`).join('')}</ul><p>换个网络就能绕过，真正要拦住一个人，请同时重设密码。</p>${field('hours', '之后', { options: [['0', w], ['24', '踢下线，1 天内不能登录'], ['168', '踢下线，7 天内不能登录'], ['720', '踢下线，30 天内不能登录']], value: '0' })}`, '踢下线', async (v, f, L) => {
      const r = await call('/api/session/kick', { id: s.id, made: s.made, net: true, hours: Number(v.hours) }); await loadOn(); DONE(L, `踢了 ${r.n} 台${v.hours === '0' ? '' : '，这个网络暂时不能登录'}${aiLeft(r)}`);
    }, { kind: 'warning', okKind: 'danger' });
  },
  async unblock(b) { await call('/api/block/del', { net: b.dataset.net }); await loadOn(); toast('success', '已解封'); },
});
