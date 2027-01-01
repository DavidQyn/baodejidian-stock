// SPDX-License-Identifier: AGPL-3.0-only
// 头像：默认按名字自动生成方块图案（左右对称，同一个名字永远是同一个），也可以换图案、换文字、换照片
// 存的格式：空的是自动；g:种子 是换过的图案；t:颜色:文字；或者一张小图（data:image/...）
'use strict';
const AV_COLORS = { gray: '灰', red: '红', orangered: '朱', orange: '橙', yellow: '黄', green: '绿', teal: '青', blue: '蓝', purple: '紫' };
// 英文名取大写的两个字母（DavidQiu 是 DQ），中文名取最后一个字
function nameText(name) {
  const s = String(name).trim(), caps = s.match(/[A-Z]/g), words = s.match(/[A-Za-z]+/g); if (!/^[\x20-\x7e]+$/.test(s)) return [...s].at(-1) || '?';
  return (caps?.length > 1 ? caps[0] + caps.at(-1) : words?.length > 1 ? words[0][0] + words.at(-1)[0] : [...s].slice(0, 2).join('')).toUpperCase() || '?';
}
// 方块图案：把种子打散成一串数，15 个数决定左边三列，右边两列照着左边翻过来；颜色也从里面来
function pattern(seed, size) {
  let h = 2166136261; for (const c of String(seed)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  const next = () => { h = (h + 0x6d2b79f5) | 0; let t = Math.imul(h ^ (h >>> 15), h | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const color = `hsl(${Math.floor(next() * 360)} ${45 + Math.floor(next() * 25)}% ${42 + Math.floor(next() * 14)}%)`; let on, n = 0;
  do { on = Array.from({ length: 15 }, () => next() < 0.5); n = on.filter(Boolean).length; } while (n < 5 || n > 11); // 太空太满的不要
  const d = on.flatMap((v, i) => { const x = Math.floor(i / 5), y = i % 5; return v ? (x < 2 ? [x, 4 - x] : [x]).map(c => `M${c} ${y}h1v1h-1z`) : []; }).join('');
  return `<svg class="pf-v6-c-avatar pf-m-${size}" viewBox="-1.5 -1.5 8 8" aria-hidden="true" shape-rendering="crispEdges"><path fill="#f0f0f0" d="M-2-2h9v9h-9z"/><path fill="${color}" d="${d}"/></svg>`;
}
function avatar(u, size = 'sm') {
  const v = u.avatar || ''; if (v.startsWith('data:image/')) return `<img class="pf-v6-c-avatar pf-m-${size} avatar-photo" alt="" src="${esc(v)}">`;
  const m = /^t:([a-z]+):(.+)$/u.exec(v); if (!m || !AV_COLORS[m[1]]) return pattern(v.startsWith('g:') ? v : u.name, size);
  return `<div class="pf-v6-c-avatar pf-m-${size} pf-m-colorful pf-m-${m[1]}" aria-hidden="true"><span class="pf-v6-c-avatar__initials">${esc(m[2])}</span></div>`;
}
// 照片在浏览器里裁成正方形、缩小、重新编码，原图不上传，拍照的位置信息也不会带上
async function shrinkPhoto(file) {
  if (!/^image\/(jpeg|png|webp|gif|bmp|avif|heic)$/.test(file.type)) throw new Error('请选一张图片');
  let img; try { img = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw new Error('这张图片打不开，请换成 JPG 或 PNG'); }
  const N = 160, c = Object.assign(document.createElement('canvas'), { width: N, height: N }), g = c.getContext('2d'), side = Math.min(img.width, img.height);
  g.fillStyle = '#fff'; g.fillRect(0, 0, N, N); g.imageSmoothingQuality = 'high'; g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, N, N); img.close();
  for (const q of [0.85, 0.7, 0.5, 0.3]) { const u = c.toDataURL('image/jpeg', q); if (u.length < 16000) return u; } throw new Error('这张图片太复杂，请换一张');
}
ACT.avatar = () => {
  const u = D.me, old = u.avatar || '', m = /^t:([a-z]+):(.+)$/u.exec(old), S = { kind: old.startsWith('data:') ? 'photo' : m ? 'text' : 'pattern', seed: old.startsWith('g:') ? old : '', photo: old.startsWith('data:') ? old : '', color: m?.[1] || 'blue' };
  const L = formModal('改头像', `<div data-av-see></div>
    <div class="pf-v6-c-form__group"><div class="pf-v6-c-form__group-control">${toggles([['pattern', '图案'], ['text', '文字'], ['photo', '照片']].map(([k, t]) => ({ t, on: k === S.kind, act: 'avatar-kind', data: { k } })), 'aria-label="头像用什么"')}</div></div>
    <div data-av="pattern">${actions([btn('随机换一个', 'avatar-random'), btn('用名字生成的', 'avatar-auto', { kind: 'link' })])}</div>
    <div data-av="text">${field('text', '文字', { value: m?.[2] || nameText(u.name), help: '最多 2 个字。', attrs: 'maxlength="4" autocomplete="off"' })}</div>
    <div data-av="text" class="pf-v6-c-form__group"><div class="pf-v6-c-form__group-label" id="av-color"><span class="pf-v6-c-form__label"><span class="pf-v6-c-form__label-text">颜色</span></span></div><div class="pf-v6-c-form__group-control av-colors">${toggles(Object.entries(AV_COLORS).map(([k, t]) => ({ t, on: k === S.color, act: 'avatar-color', data: { k } })), 'aria-labelledby="av-color"')}</div></div>
    <div data-av="photo">${btn('选照片', 'avatar-pick')}<input type="file" accept="image/*" data-av-file hidden></div>`, '保存', async (v, f, box) => {
    if (S.kind === 'photo' && !S.photo) throw new Error('请先选一张照片'); await call('/api/avatar', { avatar: L.value() }); D.me.avatar = L.value(); users = null; draw(); DONE(box, '头像改好了');
  });
  L.value = () => (S.kind === 'photo' ? S.photo : S.kind === 'text' ? `t:${S.color}:${[...$('[name=text]', L.el).value.trim()].slice(0, 2).join('') || nameText(u.name)}` : S.seed);
  L.av = () => { $('[data-av-see]', L.el).innerHTML = avatar({ name: u.name, avatar: L.value() }, 'xl'); for (const x of $$('[data-av]', L.el)) x.hidden = x.dataset.av !== S.kind; };
  L.S = S; L.av(); $('[name=text]', L.el).addEventListener('input', L.av);
  $('[data-av-file]', L.el).addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { S.photo = await shrinkPhoto(f); L.dirty = true; L.av(); } catch (x) { toast('danger', x.message); } });
};
const avSet = o => { const L = top1(); Object.assign(L.S, o); L.dirty = true; L.av(); };
Object.assign(ACT, {
  'avatar-kind'(b) { pressed(b); avSet({ kind: b.dataset.k }); },
  'avatar-random': () => avSet({ seed: 'g:' + [...crypto.getRandomValues(new Uint8Array(8))].map(x => (x % 36).toString(36)).join('') }),
  'avatar-auto': () => avSet({ seed: '' }),
  'avatar-color'(b) { pressed(b); avSet({ color: b.dataset.k }); },
  'avatar-pick': b => $('[data-av-file]', b.closest('form')).click(),
});
const avatarRow = () => `<div class="pf-v6-l-flex pf-m-align-items-center pf-m-space-items-md"><div class="pf-v6-l-flex__item">${avatar(D.me, 'lg')}</div><div class="pf-v6-l-flex__item pf-m-flex-1"><strong class="pf-v6-u-font-size-lg">${esc(D.me.name)}</strong>${small(ROLES[D.me.role])}</div><div class="pf-v6-l-flex__item">${btn('改头像', 'avatar')}</div></div>`;
