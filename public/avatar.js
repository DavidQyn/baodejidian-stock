// SPDX-License-Identifier: GPL-2.0-only
// 头像：默认按名字自动生成（PatternFly 的文字头像），也可以自己换颜色、换字、换照片
// 存的格式：空的是自动；t:颜色:文字；或者一张小图（data:image/...）
'use strict';
const AV_COLORS = { gray: '灰', red: '红', orangered: '朱', orange: '橙', yellow: '黄', green: '绿', teal: '青', blue: '蓝', purple: '紫' };
const AV_AUTO = ['blue', 'teal', 'green', 'purple', 'orange', 'orangered', 'red', 'yellow'];
// 英文名取大写的两个字母（DavidQiu 是 DQ），中文名取最后一个字
function autoAvatar(name) {
  const s = String(name).trim(), caps = s.match(/[A-Z]/g), words = s.match(/[A-Za-z]+/g); let t = [...s].at(-1) || '?';
  if (/^[\x20-\x7e]+$/.test(s)) t = (caps?.length > 1 ? caps[0] + caps.at(-1) : words?.length > 1 ? words[0][0] + words.at(-1)[0] : [...s].slice(0, 2).join('')).toUpperCase();
  let n = 7; for (const c of s) n = (n * 31 + c.codePointAt(0)) % 9973; return { color: AV_AUTO[n % AV_AUTO.length], text: t };
}
function avatar(u, size = 'sm') {
  const v = u.avatar || ''; if (v.startsWith('data:image/')) return `<img class="pf-v6-c-avatar pf-m-${size} avatar-photo" alt="" src="${esc(v)}">`;
  const m = /^t:([a-z]+):(.+)$/u.exec(v), a = m && AV_COLORS[m[1]] ? { color: m[1], text: m[2] } : autoAvatar(u.name);
  return `<div class="pf-v6-c-avatar pf-m-${size} pf-m-colorful pf-m-${a.color}" aria-hidden="true"><span class="pf-v6-c-avatar__initials">${esc(a.text)}</span></div>`;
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
  const u = D.me, auto = autoAvatar(u.name), m = /^t:([a-z]+):(.+)$/u.exec(u.avatar || ''), S = { photo: u.avatar?.startsWith('data:') ? u.avatar : '', color: m?.[1] || auto.color };
  const L = formModal('改头像', `<div class="pf-v6-l-flex pf-m-align-items-center"><div class="pf-v6-l-flex__item" data-av-see></div><div class="pf-v6-l-flex__item">${actions([btn('选照片', 'avatar-pick'), btn('不用照片', 'avatar-nophoto', { kind: 'link' })])}<input type="file" accept="image/*" data-av-file hidden></div></div>
    <div data-av-text>${field('text', '文字', { value: m?.[2] || auto.text, help: '最多 2 个字。', attrs: 'maxlength="4" autocomplete="off"' })}</div>
    <div data-av-text class="pf-v6-c-form__group"><div class="pf-v6-c-form__group-label" id="av-color"><span class="pf-v6-c-form__label"><span class="pf-v6-c-form__label-text">颜色</span></span></div><div class="pf-v6-c-form__group-control av-colors">${toggles(Object.entries(AV_COLORS).map(([k, t]) => ({ t, on: k === S.color, act: 'avatar-color', data: { k } })), 'aria-labelledby="av-color"')}</div></div>`, '保存', async (v, f, box) => {
    const t = [...v.text.trim()].slice(0, 2).join(''); await call('/api/avatar', { avatar: S.photo || (!t || (t === auto.text && S.color === auto.color) ? '' : `t:${S.color}:${t}`) }); users = null; await load(); DONE(box, '头像改好了');
  });
  L.av = () => {
    const t = [...$('[name=text]', L.el).value.trim()].slice(0, 2).join('') || auto.text; $('[data-av-see]', L.el).innerHTML = avatar({ name: u.name, avatar: S.photo || `t:${S.color}:${t}` }, 'xl');
    for (const x of $$('[data-av-text]', L.el)) x.hidden = !!S.photo; $('[data-act="avatar-nophoto"]', L.el).hidden = !S.photo;
  };
  L.S = S; L.av(); $('[name=text]', L.el).addEventListener('input', L.av);
  $('[data-av-file]', L.el).addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { S.photo = await shrinkPhoto(f); L.dirty = true; L.av(); } catch (x) { toast('danger', x.message); } });
};
Object.assign(ACT, {
  'avatar-pick': b => $('[data-av-file]', b.closest('form')).click(),
  'avatar-nophoto'() { const L = top1(); L.S.photo = ''; L.dirty = true; L.av(); $('[data-act="avatar-pick"]', L.el).focus(); },
  'avatar-color'(b) { const L = top1(); L.S.color = b.dataset.k; L.dirty = true; pressed(b); L.av(); },
});
const avatarCard = () => card('头像', `<div class="pf-v6-l-flex pf-m-align-items-center"><div class="pf-v6-l-flex__item">${avatar(D.me, 'lg')}</div><div class="pf-v6-l-flex__item pf-m-flex-1">${D.me.avatar ? '右上角和账号管理里显示的就是它。' : '现在是按名字自动生成的，可以换颜色、文字或照片。'}</div></div>`, btn('改头像', 'avatar'));
