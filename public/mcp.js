// SPDX-License-Identifier: AGPL-3.0-only
// AI 连接：总开关、怎么连、谁连着；Claude 打开 /oauth/authorize 时问一句允不允许
'use strict';
PAGES.at(-1)[1].splice(1, 0, ['ai', 'AI 连接', 1]);
NOTE_KIND.ai = 'AI 连接';
const AI = { r: null, ask: null };
const loadAi = fetchInto('/api/ai', r => { AI.r = r; }, 'ai');
ON_LOGOUT.push(() => { AI.r = null; });
const AI_SEE = '库存、出入库记录、订单进度；能管询价的人，还有询价的条数和状态', AI_NOT = '价格、联系方式、备注、图纸、合同、账号和备份';
VIEW.ai = () => {
  const r = AI.r; if (!r) { queueMicrotask(loadAi); return head('正在读取', '') + section(`<div class="pf-v6-l-bullseye">${spinner('lg')}</div>`); }
  if (!r.links) return head('', '') + section(empty('没有读出来', '请稍后刷新页面再试。', '', { size: 'pf-m-sm' }));
  const all = r.can, steps = [`打开${outLink('https://claude.ai/customize/connectors', 'Claude 的连接器设置')}，点“添加自定义连接器”（Add custom connector）。`, '把上面的地址贴进去，点“添加”，再点“连接”。', '浏览器会回到这里，登录以后点“允许”。', '在 Claude 里直接问，比如“哪些订单拖期了”“铝型材还有多少”。'];
  return head('让 Claude 替您查库存和订单，用平常说话的方式问就行。只能查，不能改。', actions([btn('刷新', 'ai-load')])) + section(two(setList('开关和范围', [
    setRow('AI 连接', r.on ? '关掉后，所有连接马上断开。' : all ? '现在没有人能连。' : '还没有打开。要用的话，请找 root。', all ? r.on ? btn('关掉', 'ai-off', { kind: 'secondary' }) : btn('打开', 'ai-on', { kind: 'primary' }) : '', { state: r.on ? status('开着', 'success') : label('关着') }),
    ...(r.on ? [setRow('谁能连', r.all ? '所有人，各人连自己的 Claude。' : `只有 root 和管理员。${r.may ? '' : '您要用的话，请找 root。'}`, all ? btn(r.all ? '只留管理员' : '放开给所有人', r.all ? 'ai-few' : 'ai-all', { kind: 'secondary' }) : '')] : []),
    setRow('能查什么', `${AI_SEE}。每个人能查到的，和自己在网页上能看到的一样。`), setRow('不给的', `${AI_NOT}。`), setRow('要知道的', `查到的内容会发给 Claude 的公司 Anthropic。每次查询都记进安全记录，一个连接一天最多查 ${r.max} 次，满 30 天，或者 14 天没用，要重新连。`),
  ]), stack(r.may ? card('怎么连', stack(copyBox(r.url, '连接地址'), `<ol class="pf-v6-c-list" role="list">${steps.map(s => `<li>${s}</li>`).join('')}</ol>`)) : '', card(all ? '连着的 AI' : '我连着的 AI', table('连着的 AI', [
    ...(all ? [{ t: '账号', c: l => esc(l.name) }] : []), { t: 'AI', c: l => `${esc(l.app)}${l.bad ? small(esc(l.bad)) : ''}` }, { t: '最近在查', td: 'pf-m-nowrap', c: l => (l.seen > l.made ? ago(l.seen) : '还没查过') }, { t: '今天查了', td: 'pf-m-nowrap', c: l => `${l.n} 次` }, { t: '连到', td: 'pf-m-nowrap', c: l => (l.bad ? status('已断开', 'danger') : stamp(l.exp).slice(0, 10)) },
    { say: '操作', c: l => btn(l.bad ? '去掉' : '断开', 'ai-del', { kind: 'link inline', data: { id: l.id } }) },
  ], r.links, { none: '还没有人连。' })))));
};
Object.assign(ACT, {
  'ai-load': async b => { busy(b, true); await loadAi(); },
  'ai-on'() { confirmBox('打开 AI 连接？', `打开后，root 和管理员可以让 Claude 用自己的账号查：${AI_SEE}。查到的内容会发给 Claude 的公司 Anthropic。${AI_NOT}不给。`, '打开', async () => { await call('/api/ai/on', { on: true }); await loadAi(); toast('success', '打开了'); }); },
  'ai-all'() { confirmBox('放开给所有人？', '员工能把自己看得到的库存、订单和客户名称，接到他自己的 Claude 账号里。人离职以后，查过的内容还在他那边，这里删不掉。', '放开', async () => { await call('/api/ai/on', { on: true, all: true }); await loadAi(); toast('success', '所有人都能连了'); }); },
  'ai-few'() { confirmBox('只留 root 和管理员？', '其他人的连接马上断开。', '只留管理员', async () => { await call('/api/ai/on', { on: true }); await loadAi(); toast('success', '改好了'); }); },
  'ai-off'() { confirmBox('关掉 AI 连接？', '所有人的连接马上断开。以后再打开，要重新连。', '关掉', async () => { await call('/api/ai/on', { on: false }); await loadAi(); toast('success', '关掉了'); }, 'danger'); },
  'ai-del'(b) {
    const l = AI.r.links.find(x => x.id === Number(b.dataset.id)), go = async () => { await call('/api/ai/del', { id: l.id, made: l.made }); await loadAi(); toast('success', '断开了'); }; if (l.bad) return go();
    confirmBox(`断开${l.mine ? '' : l.name + '的 '}${l.app}？`, '断开后它马上查不了。要再用，重新连一次就行。', '断开', go);
  },
});

/* ---------- 允不允许 ---------- */
if (location.pathname === '/oauth/authorize') { AI.ask = Object.fromEntries(new URLSearchParams(location.search)); history.replaceState(null, '', '/' + location.hash); } // 收进来，免得刷新又问
ON_LOAD.push(async () => {
  if (!AI.ask || layers.length) return; const p = AI.ask; AI.ask = null; let r; try { r = await call('/api/ai/check', p); } catch (e) { modal('不能连', `<p>${esc(e.message)}</p>`, btn('知道了', 'close', { kind: 'primary' }), { kind: 'warning' }); return; }
  if (!r.on) { modal('AI 连接还没有打开', `<p>${can('root') ? '请先到“AI 连接”里打开，再回到 Claude 连一次。' : '请找 root 打开，再回到 Claude 连一次。'}</p>`, btn('知道了', 'close', { kind: 'primary' }), { kind: 'warning' }); return; }
  if (!r.may) { modal('现在不能连', '<p>AI 连接现在只给 root 和管理员用。您要用的话，请找 root 放开。</p>', btn('知道了', 'close', { kind: 'primary' }), { kind: 'warning' }); return; }
  const back = async how => { location.href = (await call('/api/ai/' + how, p)).url; };
  const L = formModal(`让 ${r.app} 查库存系统？`, `<p>它会用<strong>${esc(D.me.name)}</strong>的身份查，只能查，不能改：</p><ul class="pf-v6-c-list" role="list">${r.tools.map(t => `<li>${esc(t)}</li>`).join('')}</ul><p>查到的内容会发给 ${esc(r.maker)}。${AI_NOT}不给。</p><p>允许以后回到：<strong>${esc(r.host)}</strong>${r.local ? '，也就是您正在用的这台电脑。刚才不是您自己在 Claude Code 里点的连接，就不要允许。' : '。刚才不是您自己在 Claude 里点的连接，就不要允许。'}</p>`, '允许', async (v, f, M) => { M.onclose = null; try { await back('allow'); } catch (e) { M.onclose = no; throw e; } }, r.local ? { kind: 'warning' } : {});
  // 显示出来 1 秒以后才能点，防止别的网页骗人连点两下，第二下正好点在“允许”上
  const ok = $('footer button[type=submit]', L.el), hold = () => { if (!ok.isConnected) return removeEventListener('focus', hold); ok.disabled = true; clearTimeout(hold.t); hold.t = setTimeout(() => { ok.disabled = false; }, 1000); }; hold(); addEventListener('focus', hold);
  const no = () => { back('deny').catch(() => {}); }; L.onclose = no; // 点取消也告诉 Claude 一声，免得它一直等
});
