// SPDX-License-Identifier: AGPL-3.0-only
// 系统自己的事：版本管理、备份和恢复、关于
'use strict';
const REPO = 'https://github.com/DavidQyn/baodejidian-stock';
// 在 Cloudflare 里退回旧版的那一页，:account 会自动换成登录的账号
const CF_DEPLOYS = 'https://dash.cloudflare.com/?to=/:account/workers/services/view/baodejidian-stock/production/deployments';
const SYS = { vers: null, checking: false, backups: null, off: false };
ON_LOGOUT.push(() => Object.assign(SYS, { vers: null, backups: null, off: false }));
PAGES.at(-1)[1].push(['versions', '版本管理', 3]);
const outLink = (to, text) => `<a href="${esc(to)}" target="_blank" rel="noopener">${esc(text)}</a>`;
const sizeOf = n => (n < 1048576 ? `${fmt(Math.max(1, Math.round(n / 1024)))} KB` : `${fmt(Math.round(n / 104857.6) / 10)} MB`);

/* ---------- 版本管理：版本就是 Git 的 tag，说明写在 versions.json 里 ---------- */
// 页面打开时是哪一版。后台更新以后，页面还是旧的，要刷新才换
const myVersion = () => (myVersion.v ??= D.version);
const verNum = v => v.split('.').reduce((a, n) => a * 1000 + Number(n), 0);
const verNotes = x => `<ul class="pf-v6-c-list" role="list">${x.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>`;
async function loadVersions() {
  if (SYS.checking) return; SYS.checking = true;
  try { SYS.vers = await call('/api/versions'); } catch (e) { SYS.vers ??= { list: [], newest: null }; if (D) toast('danger', e.message); } finally { SYS.checking = false; if (D && page === 'versions') draw(); }
}
VIEW.versions = () => {
  const s = SYS.vers, me = myVersion(); if (!s) { queueMicrotask(loadVersions); return head('正在查有没有新版本', '') + section(`<div class="pf-v6-c-empty-state"><div class="pf-v6-c-empty-state__content">${spinner()}</div></div>`); }
  const live = s.list[0]?.v || me, prev = s.list[1], fresh = live !== me, coming = s.newest && verNum(s.newest.v) > verNum(live);
  const [kind, now, more] = coming ? ['info', `${s.newest.v} 正在上线`, `测试通过后会自动换上，一般几分钟。很久没好，可以看${outLink(REPO + '/actions', '测试结果')}。`]
    : fresh ? ['info', `可以更新到 ${live}`, '后台已经换好了，点“更新”重新打开页面就行。'] : s.newest ? ['success', '已经是最新版', '新版本测试通过后自动上线，您的数据不会动。'] : ['warning', '查不到有没有新版本', '后台连不上 GitHub，正在用的版本不受影响。'];
  const X = 'pf-v6-c-accordion', open = SYS.open ??= new Set([(coming ? s.newest : s.list[0])?.v]);
  const one = x => { const on = open.has(x.v), id = `ver-${x.v.replaceAll('.', '-')}`; return `<div class="${X}__item ${on ? 'pf-m-expanded' : ''}"><h2><button class="${X}__toggle" type="button" id="${id}" data-act="version-open" data-v="${esc(x.v)}" aria-expanded="${on}"><span class="${X}__toggle-text"><span class="ver"><strong>${esc(x.v)}</strong><span class="ver-day">${esc(x.day)}</span><span class="ver-say" data-say ${on ? 'hidden' : ''}>${esc(x.notes[0])}</span><span class="ver-n">${x.v === live ? label('正在用', 'green') : ''} ${x.notes.length} 条</span></span></span><span class="${X}__toggle-icon">${icon('caret')}</span></button></h2><div class="${X}__expandable-content" ${on ? '' : 'hidden'}><div class="${X}__expandable-content-body">${stack(verNotes(x), outLink(`${REPO}/releases/tag/v${x.v}`, '在 GitHub 上看这一版'))}</div></div></div>`; };
  return head('每个版本改了什么，都记在这里。', '')
    + section(`<div class="pf-v6-c-card"><div class="pf-v6-c-card__body"><div class="pf-v6-l-flex pf-m-align-items-center pf-m-row-gap-md"><div class="pf-v6-l-flex__item pf-m-flex-1 ver-now"><div class="pf-v6-l-flex pf-m-space-items-sm pf-m-align-items-center"><strong>正在用 ${esc(me)}</strong>${status(now, kind)}</div>${small(more)}</div><div class="pf-v6-l-flex__item">${actions([fresh && btn(`更新到 ${live}`, 'reload', { kind: 'primary' }), btn('再查一次', 'versions-check'), prev && btn('退回上一版', 'versions-back', { kind: 'link' })])}</div></div></div></div>`)
    + section(`<div class="${X} pf-m-bordered">${(coming ? [s.newest, ...s.list] : s.list).map(one).join('')}</div>`);
};
Object.assign(ACT, {
  'version-open'(b) {
    const v = b.dataset.v, on = !SYS.open.has(v), it = b.closest('.pf-v6-c-accordion__item'); if (on) SYS.open.add(v); else SYS.open.delete(v);
    it.classList.toggle('pf-m-expanded', on); b.setAttribute('aria-expanded', on); $('[data-say]', b).hidden = on; $('.pf-v6-c-accordion__expandable-content', it).hidden = !on;
  },
  async 'versions-check'(b) { busy(b, true); await loadVersions(); },
  'versions-back'() {
    const prev = SYS.vers.list[1];
    modal(`退回 ${prev.v}`, stack('<p>这一步要在 Cloudflare 里点，只有您登录得了，系统自己没有这个权限，这样别人拿到管理员账号也换不掉程序。</p>', `<ol class="pf-v6-c-list" role="list"><li>打开 Cloudflare 的部署记录，登录。</li><li>找到现在这一条下面的那条，点右边的三个点，选 Rollback。</li><li>回到这里刷新页面，看看版本是不是 ${esc(prev.v)}。</li></ol>`, '<p>数据不会跟着退。下次有新版本上线时，会再换成新的。</p>'),
      `<a class="pf-v6-c-button pf-m-primary" href="${CF_DEPLOYS}" target="_blank" rel="noopener"><span class="pf-v6-c-button__text">打开 Cloudflare</span></a>${btn('关闭', 'close', { kind: 'link' })}`);
  },
});

/* ---------- 备份和恢复 ---------- */
async function loadBackups() {
  try { const r = await call('/api/backups'); SYS.backups = r.list; SYS.off = !!r.off; } catch (e) { SYS.backups ??= []; if (D) toast('danger', e.message); }
  if (D && page === 'backup') draw();
}
VIEW.backup = () => {
  const full = D.items.length, l = SYS.backups, last = l?.[0]; if (!l) queueMicrotask(loadBackups);
  return head('每天凌晨自动备份到云端。建议每月再下载一份，存到自己的电脑上。', '') + section(two(setList('做备份和恢复', [
    setRow('自动备份', SYS.off ? '这个系统没有配云端的备份空间，请先自己下载。' : `每天凌晨 2 点（北京时间）做一份，留 15 天，每个月第一份留半年。${small(l ? last ? `最近一次：${stamp(last.at)}，${sizeOf(last.size)}` : '还没有做过' : '正在读取')}`, SYS.off ? '' : btn('现在备份一份', 'backup-now'), { state: SYS.off ? status('还没有接上', 'warning') : '' }),
    setRow('下载到自己的电脑', '里面有库存、客户、询价、订单和单据，整个文件是加密的。<strong>不包含图纸文件</strong>，图纸请自己另外留一份。恢复到新系统时要用恢复码。', btn('下载备份', 'backup')),
    setRow('从备份恢复', full ? '只能恢复到空的库存里。现在已经有物料了，不能恢复。' : '用以前下载的备份文件恢复。只能恢复到空的库存里。', full ? '' : can('root') ? btn('恢复', 'restore') : '', full || can('root') ? {} : { state: label('只有 root 能做') }),
  ]), card('云端的备份', SYS.off ? '还没有接上云端的备份空间。' : table('云端的备份', [
    { t: '时间', c: x => stamp(x.at) }, { t: '大小', c: x => sizeOf(x.size) }, { t: '怎么来的', c: x => (x.by ? `${label('手动')} ${esc(x.by)}` : label('自动', 'blue')) }, { t: '留到', c: x => stamp(x.until).slice(0, 10) },
    { say: '操作', c: x => btn('下载', 'backup-get', { kind: 'link inline', data: { at: x.at } }) },
  ], l, { none: '还没有备份。每天凌晨会自动做一份，也可以现在就做。' }))));
};
const segText = (b, n, all) => { $(`.${B}__text`, b).textContent = `第 ${n} 段${all ? `，共 ${all} 段` : ''}`; };
Object.assign(ACT, {
  async 'backup-now'(b) {
    busy(b, true, '正在准备'); try {
      for (let tries = 0, r; ; ) { r = await call('/api/backups', {}); if (r.at) { SYS.backups = [r, ...(SYS.backups || []).filter(x => x.at !== r.at)]; break; } if (r.parts) segText(b, r.parts); if (r.changed && ++tries > 2) throw new Error('一直有人在改数据，请在没人用的时候再做。'); }
      toast('success', '备份好了');
    } finally { if (b.isConnected) busy(b, false); } if (page === 'backup') draw();
  },
  'backup-get': b => backupCloud(Number(b.dataset.at), b),
});
async function backupCloud(at, b, first) {
  const got = [], pass = first?.pass ? '&pass=' + encodeURIComponent(first.pass) : ''; if (b) busy(b, true, '正在准备');
  try { for (let n = 0, all = 1; n < all; n++) { const r = first || await call(`/api/backups/part?at=${at}&n=${n}${pass}`); first = null; got.push(r.part); all = r.parts; if (b) segText(b, n + 1, all); } saveBlob(new Blob(got), `库存备份-${stamp(at).slice(0, 16).replace(' ', '-').replace(':', '')}.kucun`); toast('success', '备份已下载'); }
  finally { if (b?.isConnected) busy(b, false); }
}

/* ---------- 关于：PatternFly 的 About modal ---------- */
ACT.about = () => {
  const id = newId(), rows = [
    ['版本', `${esc(myVersion())}${can(3) ? small('<a href="#versions" data-act="close">看每个版本改了什么</a>') : ''}`],
    ['设计系统', outLink('https://www.patternfly.org', 'PatternFly 6.7.0')],
    ['数据放在哪里', 'Cloudflare 的数据库（D1），不在您的电脑上。联系方式、合同和图纸在存进去以前已经加密。'],
    ['外部加载', '字体、样式和脚本都从本系统加载，没有装统计工具。登录后会向 icanhazip.com（Cloudflare 办的）查一次这台设备的网络地址，给管理员看在线设备用。'],
    ['保存在您的设备上', '登录用的 Cookie，和您选的主题、深浅色。'],
    ['授权', `代码用 ${outLink(`${REPO}/blob/main/LICENSE`, 'AGPL-3.0')}。谁改了这套代码、放到网上给人用，就要把改过的源代码也给他们。宝德机电的名称和标志、文案、照片和数据不在内。David Qiu 的个人标志用 ${outLink('https://creativecommons.org/licenses/by-nc-nd/4.0/deed.zh-hans', 'CC BY-NC-ND 4.0')}，不能商用，也不能改。`],
    ['源代码', outLink(`${REPO}/tree/v${myVersion()}`, `DavidQyn/baodejidian-stock，版本 ${myVersion()}`)],
  ];
  openLayer(`<div class="pf-v6-c-modal-box pf-m-lg about" role="dialog" aria-modal="true" aria-labelledby="${id}"><div class="pf-v6-c-about-modal-box"><div class="pf-v6-c-about-modal-box__brand about-row"><a class="brand" href="${SITE}" target="_blank" rel="noopener" aria-label="宝德机电，打开公司官网">${brand('lg', 1)}</a><a class="engineered-link" href="https://github.com/DavidQyn" target="_blank" rel="noopener" aria-label="Engineered by David Qiu，在 GitHub 上看"><img class="pf-v6-c-about-modal-box__brand-image engineered" src="/engineered-light.svg" alt=""></a></div><div class="pf-v6-c-about-modal-box__close">${iconBtn('close', 'close', '关闭')}</div><div class="pf-v6-c-about-modal-box__header"><h1 class="pf-v6-c-title pf-m-4xl" id="${id}">宝德机电 库存管理系统</h1></div><div class="pf-v6-c-about-modal-box__content"><div class="pf-v6-c-about-modal-box__body">${describe(rows, 'pf-m-horizontal')}</div><p class="pf-v6-c-about-modal-box__strapline">宝德机电内部使用。来图代工，长期做新能源汽车电池包的金属外框架。</p></div></div></div>`);
};
