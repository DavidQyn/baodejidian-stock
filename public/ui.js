// SPDX-License-Identifier: AGPL-3.0-only
// 界面零件：HTML 结构照 PatternFly 6.7.0 官方示例写，图标路径也取自官方示例（MIT）。
// 约定：凡是名字叫 text、title 的参数会自动转义；叫 html、body 的要自己先用 esc() 处理。
'use strict';

/* ---------- 小工具 ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = n => Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 3 });
const pad2 = n => String(n).padStart(2, '0');
const clock = d => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const stamp = ts => { const d = new Date(ts); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${clock(d)}`; };
// 提交编号：一张表单只生成一次，重试时用同一个，后台靠它防止记两次
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
// 数量：全角数字、千分位逗号都认
const num = s => String(s ?? '').normalize('NFKC').replace(/[,，\s]/g, '');
const isQty = (s, zeroOk) => /^\d{1,9}(\.\d{1,3})?$/.test(num(s)) && (zeroOk || Number(num(s)) > 0);
const milli = n => Math.round(Number(n) * 1000);
const minus = (a, b) => (milli(a) - milli(b)) / 1000;
const plus = (a, b) => (milli(a) + milli(b)) / 1000;
const data = o => Object.entries(o || {}).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
let uid = 0;
const newId = () => 'id' + ++uid;

/* ---------- 图标 ---------- */
const CIRCLE = 'M16 1C7.729 1 1 7.729 1 16s6.729 15 15 15 15-6.729 15-15S24.271 1 16 1Z';
const SORTED = 'M30 16a1 1 0 0 1-1 1H15a1 1 0 0 1 0-2h14a1 1 0 0 1 1 1Zm-5 5H15a1 1 0 1 0 0 2h10a1 1 0 1 0 0-2Zm-4 6h-6a1 1 0 1 0 0 2h6a1 1 0 1 0 0-2Zm-6-17a.999.999 0 0 0 .707-1.707l-5.646-5.646a1.501 1.501 0 0 0-2.121 0L2.294 8.293a.999.999 0 1 0 1.414 1.414l4.293-4.293V29a1 1 0 1 0 2 0V5.414l4.293 4.293a.997.997 0 0 0 .707.293Z';
const ICON = {
  help: ['0 0 32 32', 'M16 1C7.729 1 1 7.729 1 16s6.729 15 15 15 15-6.729 15-15S24.271 1 16 1Zm0 28C8.832 29 3 23.168 3 16S8.832 3 16 3s13 5.832 13 13-5.832 13-13 13Zm5-17a5.008 5.008 0 0 1-4 4.899V19a1 1 0 0 1-2 0v-3a1 1 0 0 1 1-1c1.654 0 3-1.346 3-3s-1.346-3-3-3-3 1.346-3 3a1 1 0 0 1-2 0c0-2.757 2.243-5 5-5s5 2.243 5 5Zm-3.25 12a1.75 1.75 0 1 1-3.501-.001A1.75 1.75 0 0 1 17.75 24Z'],
  trash: ['0 0 32 32', 'M12 24v-8a1 1 0 1 1 2 0v8a1 1 0 1 1-2 0Zm7 1a1 1 0 0 0 1-1v-8a1 1 0 1 0-2 0v8a1 1 0 0 0 1 1Zm8-14a1 1 0 0 1-1 1h-1v16.5c0 .827-.673 1.5-1.5 1.5h-15c-.827 0-1.5-.673-1.5-1.5V12H6a1 1 0 1 1 0-2h20a1 1 0 0 1 1 1Zm-4 1H9v16h14V12ZM5 6a1 1 0 0 1 1-1h5.101c.465-2.279 2.484-4 4.899-4s4.434 1.721 4.899 4H26a1 1 0 1 1 0 2H6a1 1 0 0 1-1-1Zm8.184-1h5.631c-.414-1.161-1.514-2-2.816-2s-2.402.839-2.816 2Z'],
  close: ['0 0 20 20', 'M17.8 16.2 11.59 10l6.21-6.21c.42-.46.39-1.17-.07-1.59-.43-.4-1.09-.4-1.52 0l-6.2 6.2-6.22-6.19c-.44-.44-1.15-.44-1.59 0-.44.44-.44 1.15 0 1.59l6.2 6.21-6.2 6.2c-.42.46-.39 1.17.07 1.59.43.4 1.09.4 1.52 0L10 11.59l6.2 6.2c.44.44 1.15.44 1.59 0 .44-.45.44-1.16 0-1.6Z'],
  toggle: ['0 0 20 20', 'M18.71 5.29a.996.996 0 0 0-1.41 0l-7.29 7.29-7.3-7.29a.987.987 0 0 0-1.41-.02.987.987 0 0 0-.02 1.41l.02.02 7.65 7.65c.29.29.68.44 1.06.44s.77-.15 1.06-.44l7.65-7.65a.996.996 0 0 0 0-1.41Z'],
  dash: ['0 0 32 32', 'M29 17H3a1 1 0 0 1 0-2h26a1 1 0 0 1 0 2Z'],
  bell: ['0 0 32 32', 'M28.75 22v3.5c0 .689-.561 1.25-1.25 1.25h-7.521c.005.084.021.166.021.25 0 2.206-1.794 4-4 4s-4-1.794-4-4c0-.084.016-.166.021-.25H4.5c-.689 0-1.25-.561-1.25-1.25V22a.75.75 0 0 1 .75-.75c1.24 0 2.25-1.009 2.25-2.25v-4c0-4.826 3.528-8.833 8.138-9.605A2.482 2.482 0 0 1 13.5 3.5C13.5 2.122 14.621 1 16 1s2.5 1.122 2.5 2.5c0 .761-.349 1.436-.888 1.895 4.61.772 8.138 4.779 8.138 9.605v4c0 1.241 1.01 2.25 2.25 2.25a.75.75 0 0 1 .75.75Z'],
  caret: ['0 0 20 20', 'm17.65 8.76-6.674 5.72a1.496 1.496 0 0 1-.976.365c-.347 0-.694-.122-.978-.366l-6.673-5.72A1 1 0 0 1 3 7h14a1 1 0 0 1 .65 1.76Z'],
  check: ['0 0 20 20', 'M18.71 4.27c-.4-.38-1.03-.37-1.41.02L7 14.59 2.71 10.3l-.02-.02c-.4-.38-1.03-.37-1.41.02-.38.4-.37 1.03.02 1.41l4.65 4.65a1.499 1.499 0 0 0 2.12 0L18.72 5.71l.02-.02c.38-.4.37-1.03-.02-1.41Z'],
  first: ['0 0 20 20', 'M10 19a.997.997 0 0 1-.707-.293l-7.647-7.646c-.283-.284-.439-.66-.439-1.061s.156-.777.44-1.06l7.646-7.647a1 1 0 1 1 1.414 1.414L3.414 10l7.293 7.293A1 1 0 0 1 10 19Zm8.707-.293a1 1 0 0 0 0-1.414L11.414 10l7.293-7.293a1 1 0 1 0-1.414-1.414L9.646 8.939c-.283.284-.439.66-.439 1.061s.156.777.44 1.06l7.646 7.647a.997.997 0 0 0 1.414 0Z'],
  last: ['0 0 20 20', 'M10 19a1 1 0 0 1-.707-1.707L16.586 10 9.293 2.707a1 1 0 1 1 1.414-1.414l7.647 7.646c.283.284.439.66.439 1.061s-.156.777-.44 1.06l-7.646 7.647A.997.997 0 0 1 10 19Zm-7.293-.293 7.647-7.646c.283-.284.439-.66.439-1.061s-.156-.777-.44-1.06L2.708 1.292a1 1 0 1 0-1.414 1.414L8.586 10l-7.293 7.293a1 1 0 1 0 1.414 1.414Z'],
  prev: ['0 0 20 20', 'm6.41 10 7.29-7.29.02-.02c.38-.4.37-1.03-.02-1.41-.4-.38-1.03-.37-1.41.02L4.64 8.95a1.49 1.49 0 0 0 0 2.12l7.65 7.65c.19.19.44.29.71.29.27 0 .52-.11.71-.29a.996.996 0 0 0 0-1.41l-7.29-7.29Z'],
  next: ['0 0 20 20', 'M14.35 8.94 6.71 1.29l-.02-.02c-.4-.38-1.03-.37-1.41.02-.38.4-.37 1.03.02 1.41l7.29 7.29-7.29 7.29a1.003 1.003 0 0 0 1.42 1.42l7.65-7.65c.59-.59.59-1.54 0-2.12Z'],
  more: ['0 0 32 32', 'M12.25 5c0-2.068 1.683-3.75 3.75-3.75S19.75 2.932 19.75 5 18.067 8.75 16 8.75 12.25 7.068 12.25 5ZM16 12.25c-2.067 0-3.75 1.682-3.75 3.75s1.683 3.75 3.75 3.75 3.75-1.682 3.75-3.75-1.683-3.75-3.75-3.75Zm0 11c-2.067 0-3.75 1.682-3.75 3.75s1.683 3.75 3.75 3.75 3.75-1.682 3.75-3.75-1.683-3.75-3.75-3.75Z'],
  filter: ['0 0 32 32', 'M29.875 3.5V7a.876.876 0 0 1-.256.619l-9.744 9.744v10.638a.875.875 0 0 1-.599.83l-6 2a.876.876 0 0 1-.788-.12.874.874 0 0 1-.363-.71V17.363L2.381 7.619A.876.876 0 0 1 2.125 7V3.5c0-.758.617-1.375 1.375-1.375h25c.758 0 1.375.617 1.375 1.375Z'],
  find: ['0 0 32 32', 'm30.796 29.205-8.557-8.557A11.945 11.945 0 0 0 25 13c0-6.617-5.383-12-12-12S1 6.383 1 13s5.383 12 12 12c2.904 0 5.57-1.038 7.648-2.761l8.556 8.556a1.122 1.122 0 0 0 1.592 0 1.127 1.127 0 0 0 0-1.591ZM3 13C3 7.486 7.486 3 13 3s10 4.486 10 10-4.486 10-10 10S3 18.514 3 13Z'],
  cubes: ['0 0 32 32', 'm29.5 17.01-6-3.464V6.62a.998.998 0 0 0-.5-.866l-6.5-3.753a1.003 1.003 0 0 0-1 0L9 5.754a1 1 0 0 0-.5.866v6.926l-6 3.464a1 1 0 0 0-.5.866v7.505c0 .357.19.688.5.866L9 30a1.003 1.003 0 0 0 1 0l6-3.464L22 30a1.003 1.003 0 0 0 1 0l6.5-3.753a1 1 0 0 0 .5-.866v-7.505a.998.998 0 0 0-.5-.866ZM16 4.021l5.5 3.176v6.349L16 16.722l-5.5-3.176V7.197L16 4.021ZM9.5 27.979 4 24.803v-6.351l5.499-3.175L15 18.453v6.349l-5.5 3.176ZM28 24.804l-5.5 3.176-5.5-3.176v-6.349l5.501-3.176L28 18.454v6.351Z'],
  copy: ['0 0 32 32', 'M28 7v22.607c0 .768-.622 1.393-1.387 1.393H10a1 1 0 1 1 0-2h16V7a1 1 0 1 1 2 0Zm-6.5 19h-16c-.827 0-1.5-.673-1.5-1.5V8a1.001 1.001 0 0 1 .294-.708l5.998-5.998A1.001 1.001 0 0 1 11 1h10.5c.827 0 1.5.673 1.5 1.5v22c0 .827-.673 1.5-1.5 1.5ZM7.414 7H10V4.414L7.414 7ZM21 3h-9v4.614C12 8.378 11.378 9 10.613 9H6v15h15V3Z'],
  unsorted: ['0 0 32 32', 'M21.293 23.293 17 27.586V4.414l4.293 4.293a.997.997 0 0 0 1.414 0 .999.999 0 0 0 0-1.414l-5.646-5.646a1.5 1.5 0 0 0-2.121 0L9.294 7.293a.999.999 0 1 0 1.414 1.414l4.293-4.293v23.172l-4.293-4.293a.999.999 0 1 0-1.414 1.414l5.646 5.646c.292.293.676.438 1.061.438s.768-.146 1.061-.438l5.646-5.646a.999.999 0 1 0-1.414-1.414Z'],
  up: ['0 0 32 32', SORTED],
  down: ['0 0 32 32', SORTED, 'matrix(1 0 0 -1 0 32)'],
  eye: ['0 0 576 512', 'M572.52 241.4C518.29 135.59 410.93 64 288 64S57.68 135.64 3.48 241.41a32.35 32.35 0 0 0 0 29.19C57.71 376.41 165.07 448 288 448s230.32-71.64 284.52-177.41a32.35 32.35 0 0 0 0-29.19zM288 400a144 144 0 1 1 144-144 143.93 143.93 0 0 1-144 144zm0-240a95.31 95.31 0 0 0-25.31 3.79 47.85 47.85 0 0 1-66.9 66.9A95.78 95.78 0 1 0 288 160z'],
  'eye-off': ['0 0 640 512', 'M320 400c-75.85 0-137.25-58.71-142.9-133.11L72.2 185.82c-13.79 17.3-26.48 35.59-36.72 55.59a32.35 32.35 0 0 0 0 29.19C89.71 376.41 197.07 448 320 448c26.91 0 52.87-4 77.89-10.46L346 397.39a144.13 144.13 0 0 1-26 2.61zm313.82 58.1l-110.55-85.44a331.25 331.25 0 0 0 81.25-102.07 32.35 32.35 0 0 0 0-29.19C550.29 135.59 442.93 64 320 64a308.15 308.15 0 0 0-147.32 37.7L45.46 3.37A16 16 0 0 0 23 6.18L3.37 31.45A16 16 0 0 0 6.18 53.9l588.36 454.73a16 16 0 0 0 22.46-2.81l19.64-25.27a16 16 0 0 0-2.82-22.45zm-183.72-142l-39.3-30.38A94.75 94.75 0 0 0 416 256a94.76 94.76 0 0 0-121.31-92.21A47.65 47.65 0 0 1 304 192a46.64 46.64 0 0 1-1.54 10l-73.61-56.89A142.31 142.31 0 0 1 320 112a143.92 143.92 0 0 1 144 144c0 21.63-5.29 41.79-13.9 60.11z'],
  user: ['0 0 830 1024', 'M0,1024 C7.8,907.1 37.3,664.2 147.8,568.3 C147.8,568.3 207.5,511.5 298.4,512 L530.3,512 C621.3,512 680.9,568.3 680.9,568.3 C680.9,568.3 813.9,680.1 830,1024 L0,1024 Z M639.4,224 C639.4,347.7 539.1,448 415.4,448 C291.7,448 191.4,347.7 191.4,224 C191.4,100.3 291.9,0 415.6,0 C539.3,0 639.4,100.3 639.4,224 Z'],
  moon: ['0 0 512 512', 'M283.211 512c78.962 0 151.079-35.925 198.857-94.792 7.068-8.708-.639-21.43-11.562-19.35-124.203 23.654-238.262-71.576-238.262-196.954 0-72.222 38.662-138.635 101.498-174.394 9.686-5.512 7.25-20.197-3.756-22.23A258.156 258.156 0 0 0 283.211 0c-141.309 0-256 114.511-256 256 0 141.309 114.511 256 256 256z'],
  sun: ['0 0 32 32', 'M16 7c-4.963 0-9 4.038-9 9s4.037 9 9 9 9-4.038 9-9-4.037-9-9-9Zm0 16c-3.859 0-7-3.14-7-7s3.141-7 7-7 7 3.14 7 7-3.141 7-7 7ZM15 4V1a1 1 0 1 1 2 0v3a1 1 0 1 1-2 0Zm2 24v3a1 1 0 1 1-2 0v-3a1 1 0 1 1 2 0Zm15-12a1 1 0 0 1-1 1h-3a1 1 0 1 1 0-2h3a1 1 0 0 1 1 1ZM4 17H1a1 1 0 1 1 0-2h3a1 1 0 1 1 0 2Zm3.707 7.293a.999.999 0 0 1 0 1.414l-2 2a.997.997 0 0 1-1.414 0 .999.999 0 0 1 0-1.414l2-2a.999.999 0 0 1 1.414 0ZM24.293 7.707a.999.999 0 0 1 0-1.414l2-2a.999.999 0 1 1 1.414 1.414l-2 2a.997.997 0 0 1-1.414 0Zm-20-2a.999.999 0 1 1 1.414-1.414l2 2a.999.999 0 1 1-1.414 1.414l-2-2Zm23.414 20.586a.999.999 0 1 1-1.414 1.414l-2-2a.999.999 0 1 1 1.414-1.414l2 2Z'],
  info: ['0 0 32 32', CIRCLE + 'm1.5 22a1.5 1.5 0 1 1-3 0v-5.157l-.188.04a1.5 1.5 0 0 1-.625-2.934l1.956-.416c.112-.024.223-.032.333-.03l.024-.002a1.5 1.5 0 0 1 1.5 1.5v7Zm-.08-12.58c-.38.37-.89.58-1.42.58a1.998 1.998 0 0 1-1.851-2.76c.051-.13.11-.24.19-.35.07-.11.15-.21.25-.3.74-.75 2.08-.75 2.83 0 .09.09.17.19.24.3.08.11.14.22.189.35.05.12.09.24.11.37.03.13.04.26.04.39 0 .53-.21 1.04-.58 1.42Z'],
  success: ['0 0 32 32', CIRCLE + 'm7.795 11.795-8.646 8.646c-.317.317-.733.475-1.149.475s-.832-.158-1.149-.475l-4.646-4.646a1.126 1.126 0 0 1 1.591-1.591l4.205 4.205 8.205-8.205a1.126 1.126 0 0 1 1.591 1.591Z'],
  warning: ['0 0 32 32', 'm31.874 28.514-15.011-27a1.001 1.001 0 0 0-1.748 0l-15.011 27A1 1 0 0 0 .978 30H31a1 1 0 0 0 .874-1.486ZM14.5 12a1.5 1.5 0 0 1 3 0v5a1.5 1.5 0 0 1-3 0v-5ZM16 26.001a2 2 0 1 1-.001-3.999A2 2 0 0 1 16 26.001Z'],
  danger: ['0 0 32 32', CIRCLE + 'm-1.5 8a1.5 1.5 0 1 1 3 0v7a1.5 1.5 0 1 1-3 0V9ZM16 25.001a2 2 0 1 1-.001-3.999A2 2 0 0 1 16 25.001Z'],
};
const icon = name => {
  const [box, d, flip] = ICON[name];
  return `<svg class="pf-v6-svg" fill="currentColor" viewBox="${box}" aria-hidden="true" width="1em" height="1em"><path d="${d}"${flip ? ` transform="${flip}"` : ''}/></svg>`;
};
const SAY = { danger: '出错：', warning: '注意：', success: '成功：', info: '提示：' }; // 给读屏软件听的

/* ---------- 按钮、标签、提醒 ---------- */
const B = 'pf-v6-c-button';
// o：kind 样式，cls 另加的样式名，data 附加数据，icon 图标，attrs 其他属性，submit 是否提交按钮
function btn(text, act, o = {}) {
  const kind = (o.kind || 'secondary').split(' ').map(k => 'pf-m-' + k).join(' ');
  return `<button type="${o.submit ? 'submit' : 'button'}" class="${B} ${kind} ${o.cls || ''}"${act ? ` data-act="${act}"` : ''}${data(o.data)} ${o.attrs || ''}>${o.icon ? `<span class="${B}__icon pf-m-start">${icon(o.icon)}</span>` : ''}<span class="${B}__text">${esc(text)}</span></button>`;
}
const link = (text, act, d) => btn(text, act, { kind: 'link inline', data: d });
const iconBtn = (name, act, title, o = {}) => `<button type="button" class="${B} pf-m-${o.kind || 'plain'}" data-act="${act}"${data(o.data)} aria-label="${esc(title)}" ${o.attrs || ''}><span class="${B}__icon">${icon(name)}</span></button>`;
const spinner = (size = 'xl', text = '正在读取') => `<svg class="pf-v6-c-spinner pf-m-${size}" role="progressbar" viewBox="0 0 100 100" aria-label="${text}"><circle class="pf-v6-c-spinner__path" cx="50" cy="50" r="45" fill="none"/></svg>`;
// 忙的时候按钮里转圈，文字可以换成“正在……”
function busy(b, on, text) {
  if (!b) return; const t = $(`.${B}__text`, b);
  b.classList.toggle('pf-m-progress', on); b.classList.toggle('pf-m-in-progress', on); $(`.${B}__progress`, b)?.remove();
  if (on) { b.dataset.text ??= t.textContent; b.insertAdjacentHTML('afterbegin', `<span class="${B}__progress">${spinner('md', '请稍等')}</span>`); b.setAttribute('aria-disabled', 'true'); if (text) t.textContent = text; }
  else { b.removeAttribute('aria-disabled'); if (b.dataset.text) t.textContent = b.dataset.text; delete b.dataset.text; }
}
const actions = (...groups) => `<div class="pf-v6-c-action-list">${groups.filter(Boolean).map(g => `<div class="pf-v6-c-action-list__group">${[].concat(g).filter(Boolean).map(x => `<div class="pf-v6-c-action-list__item">${x}</div>`).join('')}</div>`).join('')}</div>`;
const label = (text, color = '') => `<span class="pf-v6-c-label pf-m-compact ${color && 'pf-m-' + color}"><span class="pf-v6-c-label__content"><span class="pf-v6-c-label__text">${esc(text)}</span></span></span>`;
const status = (text, kind) => `<span class="pf-v6-c-label pf-m-compact pf-m-${kind}"><span class="pf-v6-c-label__content"><span class="pf-v6-c-label__icon">${icon(kind)}</span><span class="pf-v6-c-label__text">${esc(text)}</span></span></span>`;
const alertBox = (kind, title, html = '', acts = '') => `<div class="pf-v6-c-alert pf-m-${kind} pf-m-inline"><div class="pf-v6-c-alert__icon">${icon(kind)}</div><p class="pf-v6-c-alert__title"><span class="pf-v6-screen-reader">${SAY[kind]}</span>${esc(title)}</p>${html ? `<div class="pf-v6-c-alert__description"><p>${html}</p></div>` : ''}${acts ? `<div class="pf-v6-c-alert__action-group">${acts}</div>` : ''}</div>`;
function toast(kind, text, say = SAY[kind]) {
  const li = document.createElement('li'); li.className = 'pf-v6-c-alert-group__item';
  li.innerHTML = `<div class="pf-v6-c-alert pf-m-${kind}"><div class="pf-v6-c-alert__icon">${icon(kind)}</div><p class="pf-v6-c-alert__title"><span class="pf-v6-screen-reader">${say}</span>${esc(text)}</p><div class="pf-v6-c-alert__action">${iconBtn('close', '', '关掉提醒')}</div></div>`;
  $('button', li).onclick = () => leave(li);
  $('#toasts').append(li); setTimeout(() => leave(li), kind === 'success' ? 6000 : 12000);
}
// 一直留着、带按钮的提醒，只能自己关
function stay(id, text, actions) {
  const li = document.createElement('li'); li.className = 'pf-v6-c-alert-group__item'; li.id = id;
  li.innerHTML = `<div class="pf-v6-c-alert pf-m-info"><div class="pf-v6-c-alert__icon">${icon('info')}</div><p class="pf-v6-c-alert__title"><span class="pf-v6-screen-reader">${SAY.info}</span>${esc(text)}</p><div class="pf-v6-c-alert__action">${iconBtn('close', '', '关掉提醒')}</div><div class="pf-v6-c-alert__action-group">${actions}</div></div>`;
  $('button', li).onclick = () => leave(li);
  $('#toasts').append(li);
}
const small = html => `<div class="pf-v6-u-font-size-sm pf-v6-u-text-color-subtle">${html}</div>`;
const digits = n => `<span class="pf-v6-m-tabular-nums">${fmt(n)}</span>`;
// 带正负号的数量，增加用绿、减少用红
const signed = n => (n ? `<span class="pf-v6-m-tabular-nums pf-v6-u-text-color-status-${n > 0 ? 'success' : 'danger'}">${n > 0 ? '+' : '−'}${fmt(Math.abs(n))}</span>` : digits(0));

/* ---------- 卡片、说明列表、空状态 ---------- */
// flush：表格直接贴着卡片放，第一列正好和标题对齐
const card = (title, body, foot = '', flush) => `<div class="pf-v6-c-card pf-m-full-height">${title ? `<div class="pf-v6-c-card__title"><h2 class="pf-v6-c-card__title-text">${esc(title)}</h2></div>` : ''}${flush ? body : `<div class="pf-v6-c-card__body">${body}</div>`}${foot ? `<div class="pf-v6-c-card__footer">${foot}</div>` : ''}</div>`;
// rows: [名称, 内容 HTML]，内容空的不显示
const describe = (rows, mod = 'pf-m-2-col-on-md') => `<dl class="pf-v6-c-description-list ${mod}">${rows.filter(r => r[1]).map(([t, v]) => `<div class="pf-v6-c-description-list__group"><dt class="pf-v6-c-description-list__term"><span class="pf-v6-c-description-list__text">${esc(t)}</span></dt><dd class="pf-v6-c-description-list__description"><div class="pf-v6-c-description-list__text">${v}</div></dd></div>`).join('')}</dl>`;
const empty = (title, html, acts = '', o = {}) => `<div class="pf-v6-c-empty-state ${o.size || ''} ${o.kind ? 'pf-m-' + o.kind : ''}"><div class="pf-v6-c-empty-state__content"><div class="pf-v6-c-empty-state__header"><div class="pf-v6-c-empty-state__icon">${o.icon === 'spin' ? spinner() : icon(o.icon || 'cubes')}</div><div class="pf-v6-c-empty-state__title"><h2 class="pf-v6-c-empty-state__title-text">${esc(title)}</h2></div></div>${html ? `<div class="pf-v6-c-empty-state__body">${html}</div>` : ''}${acts ? `<div class="pf-v6-c-empty-state__footer"><div class="pf-v6-c-empty-state__actions">${acts}</div></div>` : ''}</div></div>`;
const stack = (...parts) => `<div class="pf-v6-l-stack pf-m-gutter">${parts.filter(Boolean).map(p => `<div class="pf-v6-l-stack__item">${p}</div>`).join('')}</div>`;
// 两栏网格，窄屏变一栏。第二项写成 [内容, 'pf-m-12-col'] 可以占整行
// 设置项：一行一件事，左边名称、状态、说明，右边按钮（手机上换到下面），再往下可以接一段内容。PatternFly 的 Data list
const setRow = (title, text, buttons = '', { state = '', pic = '', below = '' } = {}) => { const X = 'pf-v6-c-data-list', id = newId(); return `<li class="${X}__item" aria-labelledby="${id}"><div class="${X}__item-row"><div class="${X}__item-content">${pic ? `<div class="${X}__cell pf-m-icon">${pic}</div>` : ''}<div class="${X}__cell"><div class="pf-v6-l-flex pf-m-space-items-sm pf-m-align-items-center"><strong id="${id}">${esc(title)}</strong>${state}</div>${small(text)}</div>${buttons ? `<div class="${X}__cell pf-m-no-fill pf-m-align-right">${buttons}</div>` : ''}</div></div>${below ? `<section class="set-below" aria-label="${esc(title)}">${below}</section>` : ''}</li>`; };
const setList = (title, rows) => card(title, `<ul class="pf-v6-c-data-list pf-m-compact set-list" role="list" aria-label="${esc(title)}">${rows.filter(Boolean).join('')}</ul>`);
// 宽屏分两栏，左窄右宽，各按自己的内容高；窄了就一列。even 是两栏一样宽
const two = (left, right, even) => `<div class="two">${grid([[left, even ? 'pf-m-6-col-on-xl' : 'pf-m-5-col-on-xl pf-m-4-col-on-2xl'], [right, even ? 'pf-m-6-col-on-xl' : 'pf-m-7-col-on-xl pf-m-8-col-on-2xl']], 'pf-m-all-12-col')}</div>`;
const grid = (items, mod = 'pf-m-all-6-col-on-md') => `<div class="pf-v6-l-grid ${mod} pf-m-gutter">${items.filter(Boolean).map(x => { const [h, m] = [].concat(x); return `<div class="pf-v6-l-grid__item ${m || ''}">${h}</div>`; }).join('')}</div>`;

/* 选项卡。items: [编号, 名称, 内容 HTML]，点一下只换显示哪块，不重画 */
function tabset(name, items, now = items[0][0]) {
  const id = newId();
  return `<div><div class="pf-v6-c-tabs" role="region" aria-label="${esc(name)}"><ul class="pf-v6-c-tabs__list" role="tablist" aria-label="${esc(name)}">${items.map(([k, t]) => `<li class="pf-v6-c-tabs__item ${k === now ? 'pf-m-current' : ''}" role="presentation"><button type="button" class="pf-v6-c-tabs__link" role="tab" id="${id}-${k}" aria-controls="${id}-${k}-p" aria-selected="${k === now}" ${k === now ? '' : 'tabindex="-1"'} data-act="tab"><span class="pf-v6-c-tabs__item-text">${esc(t)}</span></button></li>`).join('')}</ul></div>${items.map(([k, , html]) => `<section class="pf-v6-c-tab-content" id="${id}-${k}-p" role="tabpanel" aria-labelledby="${id}-${k}" tabindex="0" ${k === now ? '' : 'hidden'}><div class="pf-v6-c-tab-content__body pf-m-padding">${html}</div></section>`).join('')}</div>`;
}
function pickTab(b, focus) {
  const was = $('.pf-m-current > [role="tab"]', b.closest('[role="tablist"]')), from = was && was !== b && boxOf(was);
  for (const x of $$('[role="tab"]', b.closest('[role="tablist"]'))) {
    const on = x === b; x.parentElement.classList.toggle('pf-m-current', on); x.setAttribute('aria-selected', on); if (on) x.removeAttribute('tabindex'); else x.tabIndex = -1;
    document.getElementById(x.getAttribute('aria-controls')).hidden = !on;
  }
  if (from) tabFrom(b, from); if (focus) b.focus(); b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
document.addEventListener('keydown', e => {
  if (!e.target.matches?.('[role="tab"][data-act="tab"]')) return; const all = $$('[role="tab"]:enabled', e.target.closest('[role="tablist"]')), i = all.indexOf(e.target);
  const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key]; if (to !== undefined) { e.preventDefault(); pickTab(all[(to + all.length) % all.length], true); }
});

/* ---------- 表单 ---------- */
const helperItem = (html, kind) => `<div class="pf-v6-c-helper-text__item ${kind ? 'pf-m-' + kind : ''}">${kind ? `<span class="pf-v6-c-helper-text__item-icon">${icon(kind === 'error' ? 'danger' : kind)}</span>` : ''}<span class="pf-v6-c-helper-text__item-text">${kind ? `<span class="pf-v6-screen-reader">${SAY[kind === 'error' ? 'danger' : kind]}</span>` : ''}${html}</span></div>`;
const helper = (id, html) => `<div class="pf-v6-c-form__helper-text" id="${id}" aria-live="polite"><div class="pf-v6-c-helper-text">${html ? helperItem(html) : ''}</div></div>`;
const selectBox = (options, value, attrs) => `<span class="pf-v6-c-form-control"><select ${attrs}>${options.map(x => { const [v, t] = Array.isArray(x) ? x : [x, x]; return `<option value="${esc(v)}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${esc(t)}</option>`; }).join('')}</select><span class="pf-v6-c-form-control__utilities"><span class="pf-v6-c-form-control__toggle-icon">${icon('caret')}</span></span></span>`;
/* 一个表单项。o：need 必填，type，value，options 下拉，help 说明（HTML），attrs，area 多行 */
function field(name, title, o = {}) {
  const id = newId(), a = `id="${id}" name="${name}" ${o.help ? `aria-describedby="${id}-h"` : ''} ${o.need ? 'required' : ''} ${o.attrs || ''}`, req = o.need ? 'pf-m-required' : '';
  let c;
  if (o.options) c = selectBox(o.options, o.value, a);
  else if (o.area) c = `<span class="pf-v6-c-form-control pf-m-textarea pf-m-resize-vertical ${req}"><textarea ${a}>${esc(o.value)}</textarea></span>`;
  else c = `<span class="pf-v6-c-form-control ${req}"><input type="${o.type || 'text'}" value="${esc(o.value)}" ${a}></span>`;
  if (o.type === 'password') c = `<div class="pf-v6-c-input-group"><div class="pf-v6-c-input-group__item pf-m-fill">${c}</div><div class="pf-v6-c-input-group__item">${iconBtn('eye', 'eye', '显示密码', { kind: 'control' })}</div></div>`;
  return `<div class="pf-v6-c-form__group"><div class="pf-v6-c-form__group-label"><label class="pf-v6-c-form__label" for="${id}"><span class="pf-v6-c-form__label-text">${esc(title)}</span>${o.need ? '&nbsp;<span class="pf-v6-c-form__label-required" aria-hidden="true">*</span>' : ''}</label></div><div class="pf-v6-c-form__group-control">${c}${o.help ? helper(id + '-h', o.help) : ''}</div></div>`;
}
function radios(name, title, options, value) {
  const id = newId();
  return `<div class="pf-v6-c-form__group" role="radiogroup" aria-labelledby="${id}"><div class="pf-v6-c-form__group-label pf-m-no-padding-top" id="${id}"><span class="pf-v6-c-form__label"><span class="pf-v6-c-form__label-text">${esc(title)}</span>&nbsp;<span class="pf-v6-c-form__label-required" aria-hidden="true">*</span></span></div><div class="pf-v6-c-form__group-control pf-m-inline">${options.map(o => [].concat(o)).map(([k, t = k], i) => `<div class="pf-v6-c-radio"><input class="pf-v6-c-radio__input" type="radio" name="${name}" id="${id}-${i}" value="${esc(k)}" ${k === value ? 'checked' : ''}><label class="pf-v6-c-radio__label" for="${id}-${i}">${esc(t)}</label></div>`).join('')}</div></div>`;
}
// 表格里的输入框，出错提示显示在格子里
const cellInput = (attrs, value, title) => `<div><span class="pf-v6-c-form-control"><input ${attrs} aria-label="${esc(title)}" value="${esc(value)}" autocomplete="off"></span></div>`;

/* 出错：输入框变红，原因写在下面。再改字就消掉 */
const helpBox = el => el.closest('.pf-v6-c-form__group-control, .pf-v6-c-table__td > div, .pf-v6-c-toolbar__item');
function setError(el, msg) {
  clearError(el); const ctl = el.closest('.pf-v6-c-form-control'), box = helpBox(el); if (!ctl || !box) return false;
  ctl.classList.add('pf-m-error'); el.setAttribute('aria-invalid', 'true');
  let u = $('.pf-v6-c-form-control__utilities', ctl);
  if (!u) { ctl.insertAdjacentHTML('beforeend', '<span class="pf-v6-c-form-control__utilities" data-tmp></span>'); u = ctl.lastElementChild; }
  u.insertAdjacentHTML('afterbegin', `<span class="pf-v6-c-form-control__icon pf-m-status">${icon('danger')}</span>`);
  let h = $('.pf-v6-c-form__helper-text', box);
  if (!h) { const id = newId(); box.insertAdjacentHTML('beforeend', helper(id, '')); h = box.lastElementChild; h.dataset.tmp = ''; el.setAttribute('aria-describedby', id); }
  if (h.hasAttribute('data-keep')) { if (!$('[data-state="error"]', h)) h.firstElementChild.insertAdjacentHTML('beforeend', `<div data-extra>${helperItem(esc(msg), 'error')}</div>`); return true; } // 密码的几条要求要留着
  h.old ??= h.firstElementChild.innerHTML; h.firstElementChild.innerHTML = helperItem(esc(msg), 'error');
  return true;
}
function clearError(el) {
  const ctl = el.closest('.pf-v6-c-form-control'); if (!ctl?.classList.contains('pf-m-error')) return;
  ctl.classList.remove('pf-m-error'); el.removeAttribute('aria-invalid');
  const u = $('.pf-v6-c-form-control__utilities', ctl); if (u?.hasAttribute('data-tmp')) u.remove(); else $('.pf-m-status', ctl)?.remove();
  const h = $('.pf-v6-c-form__helper-text', helpBox(el)); if (!h) return;
  if (h.hasAttribute('data-keep')) { $('[data-extra]', h)?.remove(); return; }
  if (h.hasAttribute('data-tmp')) { h.remove(); el.removeAttribute('aria-describedby'); } else { h.firstElementChild.innerHTML = h.old || ''; delete h.old; }
}
// 查必填，extra 返回 {字段名: 错在哪}。有错就标出来并跳到第一个
function validate(form, extra) {
  const wrong = {};
  for (const el of $$('[required]', form)) if (!el.value.trim()) wrong[el.name] = el.dataset.miss || `请填写${el.labels[0]?.textContent.replace(/[\s*]+$/, '') || '这一项'}`;
  for (const [k, v] of Object.entries(extra?.(Object.fromEntries(new FormData(form))) || {})) if (v) wrong[k] ??= v;
  $$('[name]', form).forEach(clearError);
  let first = null;
  for (const el of $$('[name]', form)) if (wrong[el.name] && setError(el, wrong[el.name])) first ??= el;
  first?.focus(); return !first;
}

/* ---------- 表格 ----------
   cols: { t 标题, c 单元格函数, sort 排序名, mod 样式 }；o：list 列表名，state 排序状态，grid 几时变卡片，row 行属性 */
function table(name, cols, rows, o = {}) {
  if (rows && !rows.length && o.none) return o.none; // 没有内容就不露空表头
  // tip：标题旁边加一个问号，说明这一栏是什么
  const help = (c, html) => (c.tip ? `<div class="pf-v6-c-table__column-help">${html}<span class="pf-v6-c-table__column-help-action">${tipMark(c.tip)}</span></div>` : html);
  const th = c => {
    if (!c.sort) return `<th class="pf-v6-c-table__th ${c.tip ? 'pf-m-help' : ''} ${c.mod || ''}" role="columnheader" scope="col">${c.t ? help(c, c.tip ? `<span class="pf-v6-c-table__text">${esc(c.t)}</span>` : esc(c.t)) : `<span class="pf-v6-screen-reader">${esc(c.say)}</span>`}</th>`;
    const on = o.state.sort === c.sort, asc = o.state.dir > 0;
    return `<th class="pf-v6-c-table__th pf-v6-c-table__sort ${c.tip ? 'pf-m-help' : ''} ${on ? 'pf-m-selected' : ''} ${c.mod || ''}" role="columnheader" aria-sort="${on ? (asc ? 'ascending' : 'descending') : 'none'}" scope="col">${help(c, `<button type="button" class="pf-v6-c-table__button" data-act="sort" data-list="${o.list}" data-key="${c.sort}"><span class="pf-v6-c-table__button-content"><span class="pf-v6-c-table__text">${esc(c.t)}</span><span class="pf-v6-c-table__sort-indicator">${icon(on ? (asc ? 'up' : 'down') : 'unsorted')}</span></span></button>`)}</th>`;
  };
  const td = (c, r) => `<td class="pf-v6-c-table__td ${c.td || c.mod || ''}${c.t ? '' : ' act'}" role="cell"${c.t ? ` data-label="${esc(c.t)}"` : ''}><div>${c.c(r)}</div></td>`;
  const body = rows === null
    ? Array.from({ length: 6 }, () => `<tr class="pf-v6-c-table__tr" role="row">${cols.map(c => `<td class="pf-v6-c-table__td" role="cell"${c.t ? ` data-label="${esc(c.t)}"` : ''}><div class="pf-v6-c-skeleton pf-m-text-sm"></div></td>`).join('')}</tr>`).join('')
    : rows.length ? rows.map(r => `<tr class="pf-v6-c-table__tr" role="row">${cols.map(c => td(c, r)).join('')}</tr>`).join('')
      : `<tr class="pf-v6-c-table__tr" role="row"><td class="pf-v6-c-table__td" role="cell" colspan="${cols.length}">${o.none}</td></tr>`;
  return `<table class="pf-v6-c-table pf-m-compact pf-m-grid-${o.grid || 'md'}" role="grid" aria-label="${esc(name)}"${rows === null ? ' aria-busy="true"' : ''}><thead class="pf-v6-c-table__thead pf-m-nowrap"><tr class="pf-v6-c-table__tr" role="row">${cols.map(th).join('')}</tr></thead><tbody class="pf-v6-c-table__tbody" role="rowgroup">${body}</tbody></table>`;
}
const noMatch = clear => empty('没有找到', '换个词，或者放宽条件再试。', clear ? btn('清除全部筛选', 'clear', { kind: 'link', data: { list: clear } }) : '', { size: 'pf-m-sm', icon: 'find' });

/* ---------- 翻页 ---------- */
const PER = [20, 50, 100];
// s 里有 page、per；total 总数；more 表示后面还有、总数不确定
function pager(list, s, total, bottom, more) {
  if (total <= PER[0] && !more) return '';
  const pages = Math.max(1, Math.ceil(total / s.per)), from = total ? (s.page - 1) * s.per + 1 : 0, to = Math.min(total, s.page * s.per), end = s.page >= pages && !more;
  const go = (cls, ic, title, page, off) => `<div class="pf-v6-c-pagination__nav-control pf-m-${cls}">${iconBtn(ic, 'page', title, { data: { list, page }, attrs: off ? 'disabled' : '' })}</div>`;
  return `<div class="pf-v6-c-pagination ${bottom ? 'pf-m-bottom pf-m-static' : 'pf-m-compact'}">${bottom ? '' : `<div class="pf-v6-c-pagination__total-items">共 ${more ? '超过 ' : ''}<b>${total}</b> 条</div>`}<div class="pf-v6-c-pagination__page-menu"><button class="pf-v6-c-menu-toggle pf-m-text pf-m-plain" type="button" aria-expanded="false" data-menu="per:${list}${bottom ? ':b' : ''}"><span class="pf-v6-c-menu-toggle__text"><b>${from} 到 ${to}</b>&nbsp;/&nbsp;<b>${more ? '超过 ' : ''}${total}</b></span><span class="pf-v6-c-menu-toggle__controls"><span class="pf-v6-c-menu-toggle__toggle-icon">${icon('caret')}</span></span></button></div><nav class="pf-v6-c-pagination__nav" aria-label="翻页">${bottom ? go('first', 'first', '第一页', 1, s.page < 2) : ''}${go('prev', 'prev', '上一页', s.page - 1, s.page < 2)}${bottom && !more ? `<div class="pf-v6-c-pagination__nav-page-select"><span class="pf-v6-c-form-control"><input aria-label="第几页" type="number" min="1" max="${pages}" value="${s.page}" data-page="${list}"></span><span aria-hidden="true">共 ${pages} 页</span></div>` : ''}${go('next', 'next', '下一页', s.page + 1, end)}${bottom && !more ? go('last', 'last', '最后一页', pages, end) : ''}</nav></div>`;
}

/* ---------- 工具栏 ----------
   o：find 搜索框提示，filters 筛选按钮 [{key, t, options}]，extra 其他筛选，count 数量文字，right 右边的 */
const menuToggle = (text, menu, o = {}) => `<button class="pf-v6-c-menu-toggle ${o.mod || ''}" type="button" aria-expanded="false" data-menu="${esc(menu)}" ${o.title ? `aria-label="${esc(o.title)}"` : ''}>${o.icon || o.avatar ? `<span class="pf-v6-c-menu-toggle__icon">${o.avatar || icon(o.icon)}</span>` : ''}${text ? `<span class="pf-v6-c-menu-toggle__text">${esc(text)}</span>` : ''}${text || o.caret ? `<span class="pf-v6-c-menu-toggle__controls"><span class="pf-v6-c-menu-toggle__toggle-icon">${icon('caret')}</span></span>` : ''}</button>`;
const kebab = (menu, title) => menuToggle('', menu, { icon: 'more', mod: 'pf-m-small pf-m-plain', title });
const searchBox = (list, ph, v) => `<div class="pf-v6-c-text-input-group"><div class="pf-v6-c-text-input-group__main pf-m-icon"><span class="pf-v6-c-text-input-group__text"><span class="pf-v6-c-text-input-group__icon">${icon('find')}</span><input class="pf-v6-c-text-input-group__text-input" type="text" enterkeyhint="search" autocomplete="off" data-find="${list}" placeholder="${esc(ph)}" aria-label="${esc(ph)}" value="${esc(v)}"></span></div><div class="pf-v6-c-text-input-group__utilities" ${v ? '' : 'hidden'}>${iconBtn('close', 'find-clear', '清空搜索', { kind: 'plain', data: { list } })}</div></div>`;
function toolbar(list, o) {
  const F = o.filters || [], items = F.map(f => `<div class="pf-v6-c-toolbar__item">${menuToggle(f.t, `f:${list}:${f.key}`)}</div>`).join('') + (o.extra || '');
  return `<div class="pf-v6-c-toolbar ${o.mod || ''}" data-bar="${list}"><div class="pf-v6-c-toolbar__content"><div class="pf-v6-c-toolbar__content-section pf-m-align-items-center">${o.find ? `<div class="pf-v6-c-toolbar__item">${searchBox(list, o.find, o.q)}</div>` : ''}${items ? `<div class="pf-v6-c-toolbar__group pf-m-toggle-group pf-m-show-on-lg"><div class="pf-v6-c-toolbar__toggle"><button class="pf-v6-c-menu-toggle pf-m-plain" type="button" aria-expanded="false" aria-label="筛选" aria-controls="more-${list}" data-act="filters" data-list="${list}"><span class="pf-v6-c-menu-toggle__icon">${icon('filter')}</span></button></div><div class="pf-v6-c-toolbar__group pf-m-filter-group" data-filters>${items}</div></div>` : ''}${o.left || ''}<div class="pf-v6-c-toolbar__item pf-m-pagination" data-count="${list}">${o.count || ''}</div></div><div class="pf-v6-c-toolbar__expandable-content" id="more-${list}"></div></div><div data-chips="${list}" ${o.chips ? '' : 'hidden'}>${o.chips || ''}</div></div>`;
}
// 已选条件，点叉去掉一个，或者一次清掉。chips: [类别, 名称, 字段]
const chips = (list, on, any) => (any ? `<div class="pf-v6-c-toolbar__content"><div class="pf-v6-c-toolbar__content-section"><div class="pf-v6-c-toolbar__group pf-m-label-group pf-m-align-items-center">${on.map(([cat, text, key]) => { const id = newId(); return `<div class="pf-v6-c-toolbar__item"><div class="pf-v6-c-label-group pf-m-category"><div class="pf-v6-c-label-group__main"><span class="pf-v6-c-label-group__label" aria-hidden="true" id="${id}">${esc(cat)}</span><ul class="pf-v6-c-label-group__list" role="list" aria-labelledby="${id}"><li class="pf-v6-c-label-group__list-item"><span class="pf-v6-c-label pf-m-outline"><span class="pf-v6-c-label__content"><span class="pf-v6-c-label__text">${esc(text)}</span></span><span class="pf-v6-c-label__actions"><button class="${B} pf-m-no-padding pf-m-plain" type="button" aria-label="去掉 ${esc(cat)} ${esc(text)}" data-act="unfilter" data-list="${list}" data-key="${key}"><span class="${B}__icon">${icon('close')}</span></button></span></span></li></ul></div></div></div>`; }).join('')}<div class="pf-v6-c-toolbar__item">${btn('清除全部筛选', 'clear', { kind: 'link inline', data: { list } })}</div></div></div></div>` : '');
// 窄屏时把筛选按钮挪进展开区，官方 React 版也是这么做的
const wideBar = matchMedia('(min-width: 62rem)');
function placeFilters(root = document) {
  for (const bar of $$('[data-bar]', root)) {
    const f = $('[data-filters]', bar), box = $('.pf-v6-c-toolbar__expandable-content', bar), t = $('.pf-m-toggle-group', bar); if (!f) continue;
    if (wideBar.matches) { if (f.parentElement !== t) t.append(f); openFilters(bar, false); } else if (f.parentElement !== box) box.append(f);
  }
}
// 展开区会盖住下面的已选条件，所以展开时把条件也放进去
function openFilters(bar, on) {
  const box = $('.pf-v6-c-toolbar__expandable-content', bar), c = $('[data-chips]', bar);
  box.classList.toggle('pf-m-expanded', on); (on ? box : bar).append(c);
  const b = $('.pf-v6-c-toolbar__toggle button', bar); b?.classList.toggle('pf-m-expanded', on); b?.setAttribute('aria-expanded', on);
}
wideBar.addEventListener('change', () => placeFilters());
// 点别处或按 Esc 收起筛选
const shutFilters = keep => $$('.pf-v6-c-toolbar__expandable-content.pf-m-expanded').forEach(x => { const bar = x.closest('[data-bar]'); if (bar !== keep) openFilters(bar, false); });
document.addEventListener('pointerdown', e => { if (!e.target.closest('.menu-pop')) shutFilters(e.target.closest('[data-bar]')); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !popup && !layers.length) shutFilters(); });

/* ---------- 弹出菜单 ----------
   items 是一段 HTML 时，点里面的按钮不收起来；否则是列表：{ t 文字, act, data, on 已选中, sub 说明, danger, off } 或 '-'；select 表示单选列表 */
// 一排按钮里选一个。list：{ t 文字, on 已选中, act, data }
const toggles = (list, attrs = '') => `<div class="pf-v6-c-toggle-group" role="group" ${attrs}>${list.map(x => `<div class="pf-v6-c-toggle-group__item"><button class="pf-v6-c-toggle-group__button ${x.on ? 'pf-m-selected' : ''}" type="button" aria-pressed="${!!x.on}" data-act="${x.act}"${data(x.data)}><span class="pf-v6-c-toggle-group__text">${esc(x.t)}</span></button></div>`).join('')}</div>`;
const pressed = b => { for (const x of $$('button', b.closest('.pf-v6-c-toggle-group'))) { x.classList.toggle('pf-m-selected', x === b); x.setAttribute('aria-pressed', x === b); } };
let popup = null;
function openMenu(toggle, items, select) {
  closeMenu(); const el = document.createElement('div'); el.className = 'pf-v6-c-menu menu-pop';
  const html = typeof items === 'string';
  el.innerHTML = html ? items : `<div class="pf-v6-c-menu__content"><ul class="pf-v6-c-menu__list" role="${select ? 'listbox' : 'menu'}">${items.filter(Boolean).map(m => (m === '-' ? '<li class="pf-v6-c-divider" role="separator"></li>'
    : `<li class="pf-v6-c-menu__list-item ${m.danger ? 'pf-m-danger' : ''} ${m.off ? 'pf-m-disabled' : ''}" role="none"><button class="pf-v6-c-menu__item ${m.on ? 'pf-m-selected' : ''}" type="button" role="${select ? 'option' : 'menuitem'}" ${select ? `aria-selected="${!!m.on}"` : ''} tabindex="-1" data-act="${m.act}"${data(m.data)} ${m.off ? 'disabled' : ''}><span class="pf-v6-c-menu__item-main"><span class="pf-v6-c-menu__item-text">${esc(m.t)}</span>${m.on ? `<span class="pf-v6-c-menu__item-select-icon">${icon('check')}</span>` : ''}</span>${m.sub ? `<span class="pf-v6-c-menu__item-description">${esc(m.sub)}</span>` : ''}</button></li>`)).join('')}</ul></div>`;
  document.body.append(el); popup = { el, toggle, stay: html, top: toggle.getBoundingClientRect().top }; toggle.classList.add('pf-m-expanded'); toggle.setAttribute('aria-expanded', 'true');
  // 靠着按钮放；右边、下边放不下就换边
  const r = toggle.getBoundingClientRect(), gap = 4, W = document.documentElement.clientWidth, H = innerHeight;
  el.style.minWidth = Math.min(r.width, W - 16) + 'px'; el.style.maxWidth = W - 16 + 'px';
  const w = el.offsetWidth, h = el.scrollHeight, below = H - r.bottom - gap - 8, above = r.top - gap - 8, up = h > below && above > below;
  el.style.maxHeight = Math.max(120, up ? above : below) + 'px';
  el.style.left = Math.max(8, Math.min(r.left + w > W - 8 ? r.right - w : r.left, W - w - 8)) + 'px';
  el.classList.toggle('up', up); el.style.top = (up ? r.top - gap - Math.min(h, above) : r.bottom + gap) + 'px';
  ($('.pf-m-selected', el) || $('button:enabled', el))?.focus({ preventScroll: true });
}
function closeMenu(focus) {
  if (!popup) return; const { el, toggle } = popup; popup = null; leave(el);
  toggle.classList.remove('pf-m-expanded'); toggle.setAttribute('aria-expanded', 'false'); if (focus && toggle.isConnected) toggle.focus();
}
document.addEventListener('keydown', e => {
  if (!popup) return; const all = $$('button:enabled', popup.el), i = all.indexOf(document.activeElement);
  const to = { ArrowDown: i + 1, ArrowUp: i - 1, ...(popup.stay && { ArrowRight: i + 1, ArrowLeft: i - 1 }), Home: 0, End: all.length - 1 }[e.key];
  if (to !== undefined) { e.preventDefault(); all[(to + all.length) % all.length]?.focus(); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeMenu(true); }
  else if (e.key === 'Tab') closeMenu(true);
});
addEventListener('resize', () => closeMenu());
// 页面一滚，按钮挪了位置，菜单就收起来
document.addEventListener('scroll', () => { if (popup && Math.abs(popup.toggle.getBoundingClientRect().top - popup.top) > 1) closeMenu(); }, true);

/* ---------- 弹窗 ---------- */
const layers = [];
// 先播完离开的动画再删。这时它已经不算数了：点不到，也不会和新开的撞编号
function leave(el) {
  if (!el.isConnected || el.classList.contains('out')) return; el.inert = true; el.classList.add('out');
  for (const x of $$('[id], [data-act], [data-find], [data-qty], [data-batch], [name]', el)) for (const a of ['id', 'data-act', 'data-find', 'data-qty', 'data-batch', 'name']) x.removeAttribute(a);
  for (const x of [el, ...$$('[role="dialog"]', el)]) x.removeAttribute('role');
  const end = () => el.remove(); el.addEventListener('animationend', e => { if (e.target === el) end(); }); setTimeout(end, 500);
}
function openLayer(html, o = {}) {
  closeMenu(); const el = document.createElement('div'); el.className = 'pf-v6-c-backdrop'; el.innerHTML = `<div class="pf-v6-l-bullseye">${html}</div>`;
  const old = $$('.pf-v6-c-backdrop.out'); if (old.length || layers.length) el.classList.add('next'); old.forEach(x => x.remove());
  const back = document.activeElement; [$('#app'), ...layers.map(l => l.el)].forEach(x => { x.inert = true; });
  document.body.append(el); document.body.classList.add('pf-v6-c-backdrop__open');
  const L = { el, back, dirty: false, busy: false, ...o }; layers.push(L);
  ($('[autofocus]', el) || $('form input:not([type=file]), form select, form textarea', el) || $('footer button', el) || $('button', el))?.focus(); return L;
}
function close(L = layers.at(-1)) {
  if (!L || !layers.includes(L)) return; leave(L.el); layers.splice(layers.indexOf(L), 1);
  (layers.at(-1)?.el || $('#app')).inert = false; if (!layers.length) document.body.classList.remove('pf-v6-c-backdrop__open');
  if (L.back?.isConnected) L.back.focus(); L.onclose?.();
}
const closeAll = () => { while (layers.length) close(); };
/* o：size，desc 标题下的说明，kind 警示图标 warning/danger */
function modal(title, body, foot, o = {}) {
  const id = newId();
  return openLayer(`<div class="pf-v6-c-modal-box ${o.size || 'pf-m-sm'}" role="dialog" aria-modal="true" aria-labelledby="${id}"><div class="pf-v6-c-modal-box__close">${iconBtn('close', 'close', '关闭')}</div><header class="pf-v6-c-modal-box__header"><div class="pf-v6-c-modal-box__header-main"><h1 class="pf-v6-c-modal-box__title ${o.kind ? 'pf-m-icon pf-m-' + o.kind : ''}" id="${id}">${o.kind ? `<span class="pf-v6-c-modal-box__title-icon">${icon(o.kind)}</span><span class="pf-v6-screen-reader">${SAY[o.kind]}</span>` : ''}<span class="pf-v6-c-modal-box__title-text">${esc(title)}</span></h1>${o.desc ? `<div class="pf-v6-c-modal-box__description">${esc(o.desc)}</div>` : ''}</div></header><div class="pf-v6-c-modal-box__body" tabindex="-1">${body}</div>${foot ? `<footer class="pf-v6-c-modal-box__footer">${foot}</footer>` : ''}</div>`, o);
}
/* 带表单的弹窗。send(值, 表单) 做提交，check(值) 返回 {字段: 错误} */
function formModal(title, body, okText, send, o = {}) {
  const id = newId();
  const L = modal(title, `<form class="pf-v6-c-form" novalidate id="${id}"><div class="pf-v6-c-form__alert" data-err aria-live="polite" hidden></div>${body}</form>`,
    `${btn(okText, '', { kind: o.okKind || 'primary', submit: 1, attrs: `form="${id}"` })}${btn('取消', 'close', { kind: 'link' })}`, o);
  L.submit = () => { const f = $('form', L.el); if (validate(f, o.check)) run(L, () => send(Object.fromEntries(new FormData(f)), f, L)); };
  return L;
}
// 只要点一下确认的弹窗
function confirmBox(title, html, okText, fn, kind = 'warning') {
  const L = formModal(title, `<p>${html}</p>`, okText, async () => { await fn(); close(L); }, { kind, okKind: kind === 'danger' ? 'danger' : 'primary' });
  $('footer button', L.el).focus(); return L;
}
// 出错：能对上哪一项就标在那一项下面，对不上就放在最上面
function fail(L, e) {
  if (!L.el.isConnected) return;
  const f = e.field && $(`[name="${CSS.escape(e.field)}"]`, L.el); if (f && setError(f, e.message)) { f.focus(); return; }
  const d = $('[data-err]', L.el); if (!d) return toast('danger', e.message);
  d.hidden = false; d.innerHTML = alertBox('danger', e.message); d.scrollIntoView({ block: 'nearest' });
}
// 提交时按钮转圈，防止连点
async function run(L, fn, text) {
  if (L.busy) return; L.busy = true; const b = $('footer [type=submit], footer .pf-m-primary, footer .pf-m-danger', L.el), d = $('[data-err]', L.el);
  if (d) { d.innerHTML = ''; d.hidden = true; } busy(b, true, text);
  try { await fn(); } catch (e) { if (e.asked) { L.onclose = null; close(L); } else fail(L, e); } finally { L.busy = false; busy(b, false); }
}
