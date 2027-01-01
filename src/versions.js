// SPDX-License-Identifier: AGPL-3.0-only
// 版本：在用的是跟着程序一起部署的 versions.json，最新的去 GitHub 的 main 上看
import VERSIONS from '../public/versions.json' with { type: 'json' };

export const VERSION = VERSIONS[0].v;
const NEWEST = 'https://raw.githubusercontent.com/DavidQyn/baodejidian-stock/main/public/versions.json', MAX = 2e5;
// 网上读来的不全信：格式不对就当没查到
const clean = x => (x && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(x.v) && /^\d{4}-\d\d-\d\d$/.test(x.day) && Array.isArray(x.notes) ? { v: x.v, day: x.day, notes: x.notes.slice(0, 20).map(n => String(n).slice(0, 200)) } : null);
async function newest() {
  try {
    // Workers 不认 redirect: 'error'，一用就报错；用 manual，转到别处的会因为不是 2xx 而不算
    const r = await fetch(NEWEST, { signal: AbortSignal.timeout(5000), redirect: 'manual', headers: { 'User-Agent': 'stock-version-check' }, cf: { cacheTtl: 60 } }); if (!r.ok) return null;
    const t = await r.text(); return t.length > MAX ? null : clean(JSON.parse(t)?.[0]);
  } catch (e) { console.error('查新版本', e?.message); return null; }
}
export const routes = { 'GET /api/versions': ['admin', async () => ({ list: VERSIONS.map(clean), newest: await newest() })] };
