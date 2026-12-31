// SPDX-License-Identifier: GPL-2.0-only
// 测试共用：起一个本地的 Workers + D1，每个测试文件各用各的空数据库
import { after } from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { unstable_startWorker } from 'wrangler';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const PEPPER = 'p'.repeat(40), CODE = 'setup-code-123', PASS = 'abcdefghij';
export async function boot() {
  const dir = mkdtempSync(path.join(tmpdir(), 'kucun-'));
  const w = await unstable_startWorker({ config: 'wrangler.jsonc', dev: { persist: dir, server: { port: 0 }, inspector: false, logLevel: 'error', watch: false }, bindings: { PEPPER: { type: 'plain_text', value: PEPPER }, SETUP_CODE: { type: 'plain_text', value: CODE } } });
  const base = String(await w.url).replace(/\/$/, '');
  after(async () => { await w.dispose(); rmSync(dir, { recursive: true, force: true }); });
  class Client {
    cookie = '';
    async go(method, url, body, headers = {}) {
      const r = await fetch(base + url, { method, headers: { ...(body ? { 'Content-Type': 'application/json', Origin: base } : {}), Cookie: this.cookie, ...headers }, body: body && JSON.stringify(body) });
      const c = r.headers.get('set-cookie'); if (c) this.cookie = c.split(';')[0]; const t = await r.text(); let o; try { o = JSON.parse(t); } catch { o = t; } return { s: r.status, o, h: r.headers };
    }
    get = u => this.go('GET', u); post = (u, b = {}, h) => this.go('POST', u, b, h);
    async ok(u, b) { const r = b ? await this.post(u, b) : await this.get(u); assert.equal(r.s, 200, JSON.stringify(r.o)); return r.o; }
    async pass(name, p) { const { salt, iter } = await this.ok('/api/salt', { name }); assert.equal(iter, 600000); return pbkdf2Sync(p, Buffer.from(salt, 'hex'), 1000, 32, 'sha256').toString('base64url'); } // 测试里少算几次，省时间
    async login(name, p, as, otp) { return this.post('/api/login', { name, pass: await this.pass(name, p), as, otp }); }
  }
  // 建好管理员，再按权限各建一个账号并登录：const { admin, staff, sales, viewer } = await team()
  async function team() {
    const c = { admin: new Client() }; await c.admin.ok('/api/setup', { code: CODE, name: '老板', pass: await c.admin.pass('老板', PASS) });
    for (const role of ['staff', 'sales', 'viewer']) { await c.admin.ok('/api/user', { name: role, role, pass: await c.admin.pass(role, PASS) }); c[role] = new Client(); assert.equal((await c[role].login(role, PASS, 'staff')).s, 200); }
    return c;
  }
  return { Client, base, team };
}
export const key = () => crypto.randomUUID();
