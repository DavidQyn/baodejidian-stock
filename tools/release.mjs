// SPDX-License-Identifier: AGPL-3.0-only
// 测试全过以后由 GitHub Action 跑：versions.json 里有哪个版本还没有标签，就打上；最新的版本是新的，就把 release 移过来（Cloudflare 跟着上线），再发 GitHub Release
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
  const tag = 'v' + x.v; if (have.has(tag)) continue;
  // 没写 commit 的旧版本（接连推了两版）：就是加上这一条的那次提交
  const at = i ? x.commit || git('log', '--reverse', '--format=%H', `-S"v": "${x.v}"`, '--', 'public/versions.json').split('\n')[0] : 'HEAD'; if (!at) throw new Error(`找不到 ${tag} 是哪次提交`);
  git('tag', '-a', tag, at, '-m', [`${tag}（${x.day}）`, '', ...x.notes.map(n => '- ' + n)].join('\n')); refs.push(`refs/tags/${tag}`);
  if (!i) refs.push('HEAD:refs/heads/release');
}
console.log(refs.length ? '要推：' + refs.join('，') : '没有新版本，不上线');
if (refs.length && !dry) git('push', '--atomic', 'origin', ...refs); // 不带 --force：只能往前移，标签也不会被改
// 每个标签发一个 GitHub Release，写上改了什么。已经发过的跳过；发不出去不影响上线
const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
if (!dry && process.env.GH_TOKEN) {
  const out = new Set(JSON.parse(gh('release', 'list', '--limit', '200', '--json', 'tagName')).map(r => r.tagName));
  for (const [i, x] of [...list.entries()].reverse()) if (!out.has('v' + x.v)) try { gh('release', 'create', 'v' + x.v, '--verify-tag', '--title', `v${x.v}（${x.day}）`, '--notes', x.notes.map(n => '- ' + n).join('\n'), `--latest=${!i}`); console.log('发了 Release v' + x.v); } catch (e) { console.error('没发成 v' + x.v, String(e.stderr || e.message)); }
}
