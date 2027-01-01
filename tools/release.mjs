// SPDX-License-Identifier: GPL-2.0-only
// 测试全过以后由 GitHub Action 跑：versions.json 里有哪个版本还没有标签，就打上；最新的版本是新的，就把 release 移过来（Cloudflare 跟着上线）
// 没写新版本的提交只测试，不上线。用法：node tools/release.mjs，加 --dry 只看不推
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim(), dry = process.argv.includes('--dry');
const list = JSON.parse(readFileSync(new URL('../public/versions.json', import.meta.url), 'utf8')), num = v => v.split('.').reduce((a, n) => a * 1000 + Number(n), 0);
list.forEach((x, i) => {
  if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(x.v) || !/^\d{4}-\d\d-\d\d$/.test(x.day) || !x.notes?.length || (x.commit && !/^[0-9a-f]{7,40}$/.test(x.commit))) throw new Error(`versions.json 第 ${i + 1} 个版本写得不对`);
  if (i && num(x.v) >= num(list[i - 1].v)) throw new Error('versions.json 要从新到旧排');
});
const have = new Set(git('tag').split('\n')), refs = [];
for (const [i, x] of list.entries()) {
  const tag = 'v' + x.v; if (have.has(tag)) continue; if (i && !x.commit) throw new Error(`${tag} 没有标签，也没写 commit`);
  const at = i ? x.commit : 'HEAD'; git('tag', '-a', tag, at, '-m', [`${tag}（${x.day}）`, '', ...x.notes.map(n => '- ' + n)].join('\n')); refs.push(`refs/tags/${tag}`);
  if (!i) refs.push('HEAD:refs/heads/release');
}
console.log(refs.length ? '要推：' + refs.join('，') : '没有新版本，不上线');
if (refs.length && !dry) git('push', '--atomic', 'origin', ...refs); // 不带 --force：只能往前移，标签也不会被改
