// SPDX-License-Identifier: AGPL-3.0-only
// 管理员向 root 申请，root 批准；root 的移交、加第二个、去掉、退出
'use strict';
const AS = { rows: null, root: null };
ON_LOGOUT.push(() => Object.assign(AS, { rows: null, root: null }));
ON_LOAD.push(() => { AS.rows = AS.root = null; });
PAGES.at(-1)[1].splice(2, 0, ['asks', '申请和批准', 3]);
NOTE_KIND.asks = '申请';
const loadAsks = fetchInto('/api/asks', r => { AS.rows = r.rows || []; }, 'asks'), loadRoot = fetchInto('/api/root', r => { AS.root = r.roots ? r : { roots: [], fit: [], ask: null }; }, 'users');
const ASK_ST = { wait: ['等 root 批准', 'info'], ok: ['批准了，还没执行', 'success'], no: ['拒绝了', 'danger'], used: ['已执行', 'success'], off: ['作废了'], late: ['过期了'] };
const askState = r => { const [t, k] = ASK_ST[r.state] || ASK_ST.off; return `${k ? status(t, k) : label(t)}${small([r.state === 'wait' && `${stamp(r.until)} 前有效`, r.state === 'ok' && `${stamp(r.until)} 前能执行，只能用一次`, r.by && `${esc(r.by)}，${stamp(r.at)}`, r.reply && `说明：${esc(r.reply)}`].filter(Boolean).join('<br>'))}`; };
VIEW.asks = () => {
  if (!AS.rows) queueMicrotask(loadAsks); const boss = can('root'), rows = AS.rows, todo = rows && rows.filter(r => r.state === 'wait' || r.state === 'ok'), old = rows && rows.filter(r => r.state !== 'wait' && r.state !== 'ok');
  const cols = act => [{ t: '要做什么', td: 'pf-m-break-word', c: r => esc(r.say) }, { t: '原因', td: 'pf-m-break-word', c: r => esc(r.why) }, { t: '谁申请的', td: 'pf-m-nowrap', c: r => `${esc(r.name)}${small(stamp(r.ts))}` }, { t: '状态', c: askState }, ...(act ? [{ say: '操作', td: 'pf-m-nowrap act', c: r => (r.mine ? actions([r.state === 'ok' && btn('执行', 'ask-run', { kind: 'primary small', data: { id: r.id } }), btn('撤回', 'ask-cancel', { kind: 'link small', data: { id: r.id } })]) : boss && r.state === 'wait' ? actions([btn('批准', 'ask-yes', { kind: 'primary small', data: { id: r.id } }), btn('拒绝', 'ask-no', { kind: 'link small', data: { id: r.id } })]) : boss && r.state === 'ok' ? actions([btn('收回', 'ask-back', { kind: 'link small', data: { id: r.id } })]) : '') }] : [])];
  return head(boss ? '管理员要做这几件事时先向您申请：下载备份，改员工的权限或停用，整批撤回导入，删图纸，封网络。批准一次只能做一次。' : '下载备份、改员工的权限或停用、整批撤回导入、删图纸、封网络，要 root 批准才能做。去做那件事时会让您填原因。', '')
    + section(card('没办完的', table('没办完的申请', cols(true), todo, { none: boss ? '没有等您批准的申请。' : '没有在等的申请。' }))) + (old?.length ? section(card('办完的', table('办完的申请', cols(), old))) : '');
};
// 后台说要批准：填原因，发给 root。返回的错误带 asked，调用的地方收到就安静地关掉
function askRoot(say, url, body) {
  return new Promise((ok, stop) => {
    const no = Object.assign(new Error('没有申请，所以没有做'), { status: 403 }), u = new URL(url, location.origin), q = Object.fromEntries(u.searchParams); delete q.pass;
    formModal('这件事要 root 批准', `<p>${esc(say)}。</p>${field('why', '原因', { need: 1, area: 1, attrs: 'rows="3" maxlength="200"', help: 'root 会看到您的名字、要做的事和这个原因。' })}`, '申请', async (v, f, L) => {
      await call('/api/asks', { route: `${body === undefined ? 'GET' : 'POST'} ${u.pathname}`, q, b: body, why: v.why }); AS.rows = null; L.onclose = () => stop(Object.assign(new Error('已经发给 root'), { asked: true, status: 403 })); DONE(L, '已经发给 root，批准后铃铛里会提醒您'); if (page === 'asks') draw();
    }, { onclose: () => stop(no) });
  });
}
const askOf = b => AS.rows.find(r => r.id === Number(b.dataset.id)), asksAgain = async () => { await loadAsks(); noteLoad(); };
const decide = (b, yes) => { const r = askOf(b); formModal(yes ? '批准这个申请？' : '拒绝这个申请？', `<p>${esc(r.name)}要${esc(r.say)}。</p><p>原因：${esc(r.why)}</p>${field('reply', '说明', { attrs: 'maxlength="200" autocomplete="off"', help: '可以不填，对方会看到。' })}`, yes ? '批准' : '拒绝', async (v, f, L) => { await call('/api/asks/decide', { id: r.id, ok: yes, reply: v.reply }); DONE(L, yes ? `批准了，${r.name} 24 小时内能做一次` : '拒绝了'); await asksAgain(); }, { kind: yes ? '' : 'warning', okKind: yes ? 'primary' : 'danger' }); };
Object.assign(ACT, {
  'ask-yes': b => decide(b, true), 'ask-no': b => decide(b, false),
  'ask-cancel'(b) { const r = askOf(b); confirmBox('撤回这个申请？', esc(r.say), '撤回', async () => { await call('/api/asks/cancel', { id: r.id }); toast('success', '撤回了'); await asksAgain(); }); },
  'ask-back'(b) { const r = askOf(b); confirmBox('收回这次批准？', `${esc(r.name)}：${esc(r.say)}。收回以后对方不能再做，要重新申请。`, '收回', async () => { await call('/api/asks/cancel', { id: r.id }); toast('success', '收回了'); await asksAgain(); }); },
  'ask-run'(b) {
    const r = askOf(b); confirmBox('现在执行？', `${esc(r.say)}。只能用这一次。`, '执行', async () => {
      const o = await call('/api/asks/run', { id: r.id }); users = audit = M.rows = AS.rows = null; if (typeof SH !== 'undefined') SH.rows = null;
      if (o.route === 'GET /api/backup') await backupAll(null, o); else if (o.route === 'GET /api/backups/part') await backupCloud(o.q.at, null, o); else toast('success', '做好了'); await load(); noteLoad();
    });
  },
});

/* ---------- root ---------- */
const rootUser = id => AS.root.roots.find(u => u.id === id);
function rootCard() {
  const r = AS.root; if (!r) { queueMicrotask(loadRoot); return card('root', spinner('md')); } const boss = can('root'), x = r.ask, two = r.roots.length > 1, last = { add: `请${x?.to}做第二个 root`, give: `把 root 移交给${x?.to}`, drop: `去掉${x?.to}的 root` }[x?.kind], ready = x && x.ready < Date.now();
  const wait = x && setRow(esc(`${x.from}发起：${last}`), x.me ? { add: '答应以后，您和对方权限一样。您在别的设备上的登录会退出。', give: '答应以后您是 root，对方变成管理员，并给您一个新的恢复码。您在别的设备上的登录会退出。', drop: '答应就马上生效。不回应，24 小时后也会生效。' }[x.kind] : x.kind === 'drop' ? (ready ? '对方 24 小时没有回应，可以办完了。' : `等对方回应。${stamp(x.ready)} 以后没回应，也能办完。`) : `等对方答应，${stamp(x.until)} 前有效。`,
    x.me ? `${btn('答应', 'root-yes', { kind: 'primary' })} ${btn('不答应', 'root-no', { kind: 'link' })}` : boss ? `${x.kind === 'drop' && x.mine && ready ? `${btn('办完', 'root-drop', { kind: 'primary' })} ` : ''}${btn('取消', 'root-cancel', { kind: 'link' })}` : '');
  return setList('root', [wait, ...r.roots.map(u => setRow(esc(u.name), u.id === D.me.id ? '就是您' : 'root 能做所有的事', !boss || x ? '' : u.id === D.me.id ? (two ? btn('退出 root', 'root-quit', { kind: 'link' }) : '') : btn('去掉', 'root-ask', { kind: 'link', data: { kind: 'drop', id: u.id } }))),
    boss && !x && setRow('移交给别人', '对方答应以后是 root，您变成管理员。', btn('移交', 'root-ask', { data: { kind: 'give' } })), boss && !x && !two && setRow('加第二个', '两个 root 权限一样，任意一个都能批准申请。最多两个。', btn('加一个', 'root-ask', { data: { kind: 'add' } }))]);
}
// 新恢复码只显示一次，抄好了才算
const newRecovery = (code, why, ok) => { formModal('抄下新的恢复码', `<p>${why}请抄在纸上，或者存进密码管理器。它只显示这一次。</p>${codeFields(code)}`, '抄好了', async (w, g, L) => { await call('/api/recovery/ok', {}); DONE(L, ok); noteLoad(); }, { check: checkLast(code) }).dirty = true; };
const OLD_CODE = '旧的恢复码已经作废，以前下载的备份还是要用当时的恢复码。', rootAgain = async say => { AS.root = users = null; await load(); toast('success', say); noteLoad(); };
Object.assign(ACT, {
  'root-ask'(b) {
    const kind = b.dataset.kind, id = Number(b.dataset.id), name = id && rootUser(id)?.name;
    if (kind === 'drop') return confirmBox(`去掉${esc(name)}的 root？`, '对方会收到通知。答应就马上生效，拒绝就取消，24 小时不回应您可以来办完。', '发起', async () => { await call('/api/root/ask', { kind, to: id }); await rootAgain('已经通知对方'); }, 'danger');
    const fit = AS.root.fit.filter(u => u.fit); if (!fit.length) return toast('info', '还没有合适的人', '先建一个管理员账号，让本人登录、换掉初始密码、开好动态码，再来选。');
    formModal(kind === 'give' ? '移交 root' : '加第二个 root', `<p>${kind === 'give' ? '对方登录后答应才生效。生效以后您变成管理员，恢复码换成新的，由对方保管。在那以前您随时能取消。' : '对方登录后答应才生效。以后两个人权限一样，互相不能直接降级。'}</p>${field('to', '给谁', { need: 1, options: [['', '请选择'], ...fit.map(u => [u.id, u.name])], help: '只列开好了动态码的管理员。' })}${kind === 'give' ? '<p>要是 Cloudflare 账号和主密钥（PEPPER）也归对方管，请另外当面交接，这里换不了。</p>' : ''}`, '发起', async (v, f, L) => { await call('/api/root/ask', { kind, to: Number(v.to) }); DONE(L, ''); await rootAgain('发给对方了，24 小时内有效'); }, { kind: kind === 'give' ? 'warning' : '' });
  },
  async 'root-yes'() { const k = AS.root.ask.kind, r = await call('/api/root/answer', { ok: true }); await rootAgain(k === 'drop' ? '您现在是管理员' : '您现在是 root'); if (r.recovery) newRecovery(r.recovery, OLD_CODE, '恢复码换好了'); },
  async 'root-no'() { await call('/api/root/refuse', {}); await rootAgain('没有答应，已经告诉对方'); },
  async 'root-cancel'() { await call('/api/root/cancel', {}); await rootAgain('取消了'); },
  async 'root-drop'() { const r = await call('/api/root/drop', {}); await rootAgain('办完了'); newRecovery(r.recovery, OLD_CODE, '恢复码换好了'); },
  'root-quit': () => confirmBox('退出 root？', '您会变成管理员，要紧的事要向另一位 root 申请。想再当 root，要对方来加。', '退出', async () => { await call('/api/root/quit', {}); await rootAgain('您现在是管理员'); }, 'danger'),
});
