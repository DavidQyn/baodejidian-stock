// SPDX-License-Identifier: AGPL-3.0-only
// 小二维码生成器：字节模式、M 级纠错、1 到 20 号版本，按 ISO/IEC 18004 自己写的，不联网
'use strict';
const qrSvg = (() => {
  // M 级每块的纠错字数和块数，下标是版本号
  const EC_LEN = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26];
  const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16];

  // 这个版本一共能放多少个字节（数据加纠错）
  function capacity(v) {
    let bits = (16 * v + 128) * v + 64;
    if (v > 1) { const n = Math.floor(v / 7) + 2; bits -= (25 * n - 10) * n - 55; }
    if (v > 6) bits -= 36;
    return bits >> 3;
  }

  /* ---------- 里德-所罗门纠错，GF(256)，多项式 0x11D ---------- */
  const mul = (a, b) => { let r = 0; for (let i = 7; i >= 0; i--) { r = (r << 1) ^ ((r >> 7) * 0x11d); if ((b >> i) & 1) r ^= a; } return r; };
  function generator(n) {
    const g = new Array(n).fill(0); g[n - 1] = 1;
    for (let i = 0, root = 1; i < n; i++, root = mul(root, 2))
      for (let j = 0; j < n; j++) { g[j] = mul(g[j], root); if (j + 1 < n) g[j] ^= g[j + 1]; }
    return g;
  }
  function parity(data, g) {
    const r = new Array(g.length).fill(0);
    for (const byte of data) { const f = byte ^ r.shift(); r.push(0); g.forEach((c, i) => { r[i] ^= mul(c, f); }); }
    return r;
  }

  // 数据分块、算纠错、再交错排开
  function codewords(bytes, v) {
    const total = capacity(v), nb = BLOCKS[v], ec = EC_LEN[v], room = total - nb * ec, bits = [];
    const put = (n, len) => { for (let i = len - 1; i >= 0; i--) bits.push((n >> i) & 1); };
    put(4, 4); put(bytes.length, v < 10 ? 8 : 16); bytes.forEach(b => put(b, 8));
    put(0, Math.min(4, room * 8 - bits.length)); while (bits.length % 8) bits.push(0);
    for (let pad = 0xec; bits.length < room * 8; pad ^= 0xec ^ 0x11) put(pad, 8);
    const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    const short = nb - (total % nb), len = Math.floor(total / nb) - ec, g = generator(ec), blocks = [];
    for (let i = 0, at = 0; i < nb; i++) { const n = len + (i < short ? 0 : 1); const d = data.slice(at, at += n); blocks.push({ d, e: parity(d, g) }); }
    const out = [];
    for (let i = 0; i <= len; i++) for (const b of blocks) if (i < b.d.length) out.push(b.d[i]);
    for (let i = 0; i < ec; i++) for (const b of blocks) out.push(b.e[i]);
    return out;
  }

  const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2,
    (x, y) => x * y % 2 + x * y % 3, (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2];

  function draw(v, words, mask) {
    const size = v * 4 + 17, m = Array.from({ length: size }, () => new Array(size).fill(0)), fixed = m.map(r => r.slice());
    const set = (x, y, on) => { if (x >= 0 && y >= 0 && x < size && y < size) { m[y][x] = on ? 1 : 0; fixed[y][x] = 1; } };
    for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); } // 定时线
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) // 三个大方块
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); }
    if (v > 1) { // 小方块
      const n = Math.floor(v / 7) + 2, step = Math.floor((v * 8 + n * 3 + 5) / (n * 4 - 4)) * 2, pos = [6];
      for (let p = size - 7; pos.length < n; p -= step) pos.splice(1, 0, p);
      pos.forEach((x, i) => pos.forEach((y, j) => {
        if ((!i && !j) || (!i && j === n - 1) || (i === n - 1 && !j)) return;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }));
    }
    let f = mask; for (let i = 0; i < 10; i++) f = (f << 1) ^ ((f >> 9) * 0x537); // 格式信息，M 级的两位是 00
    f = ((mask << 10) | f) ^ 0x5412;
    const fb = i => (f >> i) & 1;
    for (let i = 0; i < 6; i++) set(8, i, fb(i));
    set(8, 7, fb(6)); set(8, 8, fb(7)); set(7, 8, fb(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, fb(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, fb(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, fb(i));
    set(8, size - 8, 1);
    if (v > 6) { // 版本信息
      let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >> 11) * 0x1f25);
      const b = (v << 12) | r;
      for (let i = 0; i < 18; i++) { const x = size - 11 + i % 3, y = Math.floor(i / 3), on = (b >> i) & 1; set(x, y, on); set(y, x, on); }
    }
    let at = 0; // 从右下角开始来回走，填数据
    for (let right = size - 1; right > 0; right -= 2) {
      if (right === 6) right = 5;
      for (let k = 0; k < size; k++) for (let j = 0; j < 2; j++) {
        const x = right - j, y = ((right + 1) & 2) ? k : size - 1 - k; if (fixed[y][x]) continue;
        const bit = at < words.length * 8 ? (words[at >> 3] >> (7 - (at & 7))) & 1 : 0; at++;
        m[y][x] = bit ^ (MASKS[mask](x, y) === 0 ? 1 : 0);
      }
    }
    return m;
  }

  // 越花越容易扫，取扣分最少的一种
  function penalty(m) {
    const n = m.length; let p = 0, dark = 0;
    for (const lines of [m, m.map((_, i) => m.map(r => r[i]))]) for (const r of lines) {
      const s = r.join('');
      for (const run of s.match(/0{5,}|1{5,}/g) || []) p += run.length - 2;
      for (const pat of ['10111010000', '00001011101']) for (let i = s.indexOf(pat); i >= 0; i = s.indexOf(pat, i + 1)) p += 40;
    }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      dark += m[y][x];
      if (x && y && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) p += 3;
    }
    return p + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
  }

  return (text, label) => {
    const bytes = [...new TextEncoder().encode(text)];
    let v = 1; while (v <= 20 && 4 + (v < 10 ? 8 : 16) + bytes.length * 8 > (capacity(v) - BLOCKS[v] * EC_LEN[v]) * 8) v++;
    if (v > 20) throw new Error('内容太长，放不进二维码');
    const words = codewords(bytes, v);
    const best = MASKS.map((_, i) => draw(v, words, i)).map(m => [penalty(m), m]).sort((a, b) => a[0] - b[0])[0][1];
    const n = best.length + 8, d = best.map((r, y) => r.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : '')).join('')).join('');
    return `<svg class="qr" viewBox="0 0 ${n} ${n}" width="${n * 4}" height="${n * 4}" shape-rendering="crispEdges" role="img" aria-label="${label}"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  };
})();
