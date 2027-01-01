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
const AV_SIZE = 160;
async function openPhoto(file) {
  if (!/^image\/(jpeg|png|webp|gif|bmp|avif|heic|heif)$/.test(file.type)) throw new Error('请选一张图片');
  let img; try { img = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw new Error('这张图片打不开，请换成 JPG 或 PNG'); }
  const k = Math.min(1, 1024 / Math.min(img.width, img.height)); if (k === 1) return img; // 手机原图很大，先缩一次，拖的时候才不卡
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) }), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height); img.close(); return c;
}
// 框里露出哪一块：x、y 是中心在图里的位置，zoom 是放大几倍。不让图的边缘露进框里
const cropBox = p => { const side = Math.min(p.img.width, p.img.height) / p.zoom, half = side / 2; p.x = Math.min(p.img.width - half, Math.max(half, p.x)); p.y = Math.min(p.img.height - half, Math.max(half, p.y)); return [p.x - half, p.y - half, side]; };
function drawCrop(c, p) { const [x, y, side] = cropBox(p), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(p.img, x, y, side, side, 0, 0, c.width, c.height); }
function cropPhoto(p) {
  const c = Object.assign(document.createElement('canvas'), { width: AV_SIZE, height: AV_SIZE }); drawCrop(c, p);
  for (const q of [0.85, 0.7, 0.5, 0.3]) { const u = c.toDataURL('image/jpeg', q); if (u.length < 16000) return u; } throw new Error('这张图片太复杂，请换一张');
}
// 拖动、双指、滚轮、滑块、方向键都能调
function cropStart(L) {
  const S = L.S, c = $('[data-av-crop]', L.el), bar = $('[data-av-zoom]', L.el), on = new Map(); let gap = 0;
  const show = () => { drawCrop(c, S.crop); bar.value = S.crop.zoom; }, zoom = z => { S.crop.zoom = Math.min(4, Math.max(1, z)); show(); }, per = () => Math.min(S.crop.img.width, S.crop.img.height) / S.crop.zoom / boxOf(c).width; // 屏幕上一个点合图里几个点
  const move = (dx, dy) => { const k = per(); S.crop.x -= dx * k; S.crop.y -= dy * k; show(); }, wide = () => { const [a, b] = [...on.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  c.addEventListener('pointerdown', e => { c.setPointerCapture(e.pointerId); on.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (on.size === 2) gap = wide(); });
  c.addEventListener('pointermove', e => { const was = on.get(e.pointerId); if (!was || !S.crop) return; const n = on.size; on.set(e.pointerId, { x: e.clientX, y: e.clientY }); move((e.clientX - was.x) / n, (e.clientY - was.y) / n); if (n === 2) { const w = wide(); if (gap) zoom(S.crop.zoom * w / gap); gap = w; } });
  for (const t of ['pointerup', 'pointercancel']) c.addEventListener(t, e => { on.delete(e.pointerId); gap = 0; });
  c.addEventListener('wheel', e => { if (!S.crop) return; e.preventDefault(); zoom(S.crop.zoom * Math.exp(-e.deltaY / 400)); }, { passive: false });
  c.addEventListener('keydown', e => { const k = { ArrowLeft: [8, 0], ArrowRight: [-8, 0], ArrowUp: [0, 8], ArrowDown: [0, -8] }[e.key]; if (k) { e.preventDefault(); move(...k); } else if (e.key === '+' || e.key === '=') zoom(S.crop.zoom * 1.1); else if (e.key === '-') zoom(S.crop.zoom / 1.1); });
  bar.addEventListener('input', () => zoom(Number(bar.value)));
  L.crop = show;
}
ACT.avatar = () => {
  const u = D.me, old = u.avatar || '', m = /^t:([a-z]+):(.+)$/u.exec(old), S = { kind: old.startsWith('data:') ? 'photo' : m ? 'text' : 'pattern', seed: old.startsWith('g:') ? old : '', photo: old.startsWith('data:') ? old : '', color: m?.[1] || 'blue' };
  const L = formModal('改头像', `<div data-av-see></div>
    <div class="pf-v6-c-form__group"><div class="pf-v6-c-form__group-control">${toggles([['pattern', '图案'], ['text', '文字'], ['photo', '照片']].map(([k, t]) => ({ t, on: k === S.kind, act: 'avatar-kind', data: { k } })), 'aria-label="头像用什么"')}</div></div>
    <div data-av="pattern">${actions([btn('随机换一个', 'avatar-random'), btn('用名字生成的', 'avatar-auto', { kind: 'link' })])}</div>
    <div data-av="text">${field('text', '文字', { value: m?.[2] || nameText(u.name), help: '最多 2 个字。', attrs: 'maxlength="4" autocomplete="off"' })}</div>
    <div data-av="text" class="pf-v6-c-form__group"><div class="pf-v6-c-form__group-label" id="av-color"><span class="pf-v6-c-form__label"><span class="pf-v6-c-form__label-text">颜色</span></span></div><div class="pf-v6-c-form__group-control av-colors">${toggles(Object.entries(AV_COLORS).map(([k, t]) => ({ t, on: k === S.color, act: 'avatar-color', data: { k } })), 'aria-labelledby="av-color"')}</div></div>
    <div data-av="photo"><div class="av-crop" data-av-box hidden><canvas data-av-crop width="320" height="320" tabindex="0" role="img" aria-label="照片。拖动或按方向键挪位置"></canvas><label class="av-zoom"><span>缩放</span><input type="range" min="1" max="4" step="0.01" value="1" data-av-zoom aria-label="缩放"></label>${small('拖动照片挪位置，双指、滚轮或滑块放大。')}</div>${btn('选照片', 'avatar-pick')}<input type="file" accept="image/*" data-av-file hidden></div>`, '保存', async (v, f, box) => {
    if (S.kind === 'photo' && S.crop) S.photo = cropPhoto(S.crop); if (S.kind === 'photo' && !S.photo) throw new Error('请先选一张照片'); await call('/api/avatar', { avatar: L.value() }); D.me.avatar = L.value(); users = null; draw(); DONE(box, '头像改好了');
  });
  L.value = () => (S.kind === 'photo' ? S.photo : S.kind === 'text' ? `t:${S.color}:${[...$('[name=text]', L.el).value.trim()].slice(0, 2).join('') || nameText(u.name)}` : S.seed);
  L.av = () => { $('[data-av-see]', L.el).innerHTML = avatar({ name: u.name, avatar: L.value() }, 'xl'); for (const x of $$('[data-av]', L.el)) x.hidden = x.dataset.av !== S.kind; const crop = S.kind === 'photo' && !!S.crop; $('[data-av-see]', L.el).hidden = crop; $('[data-av-box]', L.el).hidden = !crop; if (crop) L.crop(); };
  L.S = S; cropStart(L); L.av(); $('[name=text]', L.el).addEventListener('input', L.av);
  $('[data-av-file]', L.el).addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { const img = await openPhoto(f); S.crop = { img, x: img.width / 2, y: img.height / 2, zoom: 1 }; L.dirty = true; L.av(); } catch (x) { toast('danger', x.message); } });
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
