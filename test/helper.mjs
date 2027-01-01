// SPDX-License-Identifier: AGPL-3.0-only
// 测试共用：起一个本地的 Workers + D1，每个测试文件各用各的空数据库
import { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, createCipheriv, createDecipheriv, createHash, hkdfSync, pbkdf2Sync, randomBytes } from 'node:crypto';
import { unstable_startWorker } from 'wrangler';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const PEPPER = 'test-only-Pepper-0123456789-abcdefgh', CODE = 'setup-code-123', PASS = 'abcdefghij';
// 传 dir 和 pepper 可以用同一个数据库、换一把主密钥再开一次
export async function boot({ dir = mkdtempSync(path.join(tmpdir(), 'kucun-')), pepper = PEPPER } = {}) {
  const w = await unstable_startWorker({ config: 'wrangler.jsonc', dev: { persist: dir, server: { port: 0 }, inspector: false, logLevel: 'error', watch: false }, bindings: { PEPPER: { type: 'plain_text', value: pepper }, SETUP_CODE: { type: 'plain_text', value: CODE }, GATE: { type: 'plain_text', value: '' } } });
  const base = String(await w.url).replace(/\/$/, '');
  let on = true; const stop = async () => { if (on) { on = false; await w.dispose(); } };
  after(async () => { await stop(); rmSync(dir, { recursive: true, force: true }); });
  class Client {
    jar = {}; get cookie() { return Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '); }
    async go(method, url, body, headers = {}) {
      const r = await fetch(base + url, { method, headers: { ...(body ? { 'Content-Type': 'application/json', Origin: base } : {}), Cookie: this.cookie, ...headers }, body: body && JSON.stringify(body) });
      for (const c of r.headers.getSetCookie()) { const [, k, v] = /^([^=]+)=([^;]*)/.exec(c); this.jar[k] = v; } const t = await r.text(); let o; try { o = JSON.parse(t); } catch { o = t; } return { s: r.status, o, h: r.headers };
    }
    get = u => this.go('GET', u); post = (u, b = {}, h) => this.go('POST', u, b, h);
    async ok(u, b) { const r = b ? await this.post(u, b) : await this.get(u); assert.equal(r.s, 200, JSON.stringify(r.o)); return r.o; }
    async backup() { let all = '', next = ''; do { const r = await this.ok('/api/backup' + (next && '?next=' + encodeURIComponent(next))); assert.ok(!r.changed); all += r.part; next = r.next; } while (next); return all; }
    // 测试里少算几次，省时间。pass 是登录用的，fresh 是设新密码用的（次数.盐.结果）
    async pass(name, p) { const { salt, iter } = await this.ok('/api/salt', { name }); assert.equal(iter, 600000); return kdf(p, salt); }
    fresh(name, p) { const salt = createHash('sha256').update(name + p).digest('hex').slice(0, 32); return `600000.${salt}.${kdf(p, salt)}`; }
    async otp(name = '老板', p = PASS) { this.secret = secretOf((await this.ok('/api/otp/new', { pass: await this.pass(name, p) })).secret); await this.ok('/api/otp/on', { code: codeAt(this.secret, -1) }); } // 用上一个 30 秒的码，后面马上还能再用两个
    async login(name, p, as, otp) { return this.post('/api/login', { name, pass: await this.pass(name, p), as, otp }); }
  }
  // 建好管理员，再按权限各建一个账号并登录：const { admin, staff, sales, viewer } = await team()
  async function team() {
    const c = { admin: new Client() }; c.recovery = (await c.admin.ok('/api/setup', { code: CODE, name: '老板', pass: c.admin.fresh('老板', PASS) })).recovery; await c.admin.otp();
    for (const role of ['staff', 'sales', 'viewer']) { await c.admin.ok('/api/user', { name: role, role, pass: c.admin.fresh(role, 'first ' + PASS) }); c[role] = await join(role, 'first ' + PASS); }
    return c;
  }
  // 第一次登录：换掉初始密码
  async function join(name, first, as = 'staff') { const x = new Client(); assert.equal((await x.login(name, first, as)).s, 200); await x.ok('/api/password', { old: await x.pass(name, first), pass: x.fresh(name, PASS) }); return x; }
  return { join, Client, base, team, dir, stop, cron: () => fetch(base + '/cdn-cgi/handler/scheduled?cron=*+18-20+*+*+*') };
}
const kdf = (p, salt) => pbkdf2Sync(p, Buffer.from(salt, 'hex'), 1000, 32, 'sha256').toString('base64url');
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', secretOf = s => Buffer.from([...s].map(c => B32.indexOf(c).toString(2).padStart(5, '0')).join('').match(/.{8}/g).map(x => parseInt(x, 2)));
export function codeAt(raw, n = 0) { const m = Buffer.alloc(8); m.writeUInt32BE(Math.floor(Date.now() / 30000) + n, 4); const h = createHmac('sha1', raw).update(m).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0'); }
export { secretOf };
export const key = () => crypto.randomUUID();

/* ---------- 备份文件：照格式自己解一遍、包一遍，好查里面的内容和做假数据 ---------- */
const hkdf = (secret, info) => Buffer.from(hkdfSync('sha256', secret, 'baodejidian-stock', info, 32));
const gcmOpen = (k, aad, u) => { const c = createDecipheriv('aes-256-gcm', k, u.subarray(0, 12)); c.setAAD(Buffer.from(aad)); c.setAuthTag(u.subarray(-16)); return Buffer.concat([c.update(u.subarray(12, -16)), c.final()]); };
const gcmSeal = (k, aad, b) => { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', k, iv); c.setAAD(Buffer.from(aad)); return Buffer.concat([iv, c.update(b), c.final(), c.getAuthTag()]); };
export function readBackup(text, code) {
  const [first, ...rest] = text.trimEnd().split('\n'), head = JSON.parse(first), root = gcmOpen(hkdf(code.replaceAll('-', ''), 'recover-v1'), `vault|spare|${head.vault.id}`, Buffer.from(head.vault.spare, 'base64')), k = hkdf(root.subarray(32), 'field-v1');
  return { head, k, parts: rest.map((l, i) => JSON.parse(gcmOpen(k, `backup|${head.at}|${i}`, Buffer.from(l, 'base64').subarray(5)))) };
}
export const writeBackup = ({ head, k, parts }) => [JSON.stringify(head), ...parts.map((p, i) => Buffer.concat([Buffer.from([1]), Buffer.from(head.vault.id, 'hex'), gcmSeal(k, `backup|${head.at}|${i}`, JSON.stringify(p))]).toString('base64'))].join('\n') + '\n';
