// SPDX-License-Identifier: AGPL-3.0-only
// 桌面版的快速登录：在系统浏览器里登录，点“允许”，再凭一次性的码回到桌面版。做法和 OAuth 的 PKCE（RFC 7636、RFC 8252）一样
// 桌面版自己留着一串随机数（verifier），只把它的 SHA-256（proof）放进网址。码被别的程序截走，没有那串随机数也换不到登录
import { Bad, audit } from './lib.js';
import { enterAs, sessionOf, sha, SURE } from './auth.js';

const LIFE = 60e3, HEX = /^[0-9a-f]{64}$/, KEY = /^[\w-]{43}$/;
const is = (re, v) => typeof v === 'string' && re.test(v);
const key = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

export const schema = [['applogin-1', ['CREATE TABLE app_codes(hash TEXT PRIMARY KEY, proof TEXT NOT NULL, user INTEGER NOT NULL UNIQUE, session TEXT NOT NULL, exp INTEGER NOT NULL)']]];

export const routes = {
  // 已经登录的人点了“允许”。管理员要在 10 分钟内确认过是本人。一个人只留最新的一个码
  'POST /api/app/allow': ['stock', async ({ d, b, me, by, req }) => {
    if (!is(HEX, b.proof)) throw new Bad('桌面版给的网址不对，请回到桌面版再点一次“快速登录”');
    if (me.role === 'admin' && me.sure < Date.now() - SURE) throw new Bad('请先确认是您本人', 403, { need: 'sure' });
    const code = key(), now = Date.now();
    await d.batch([d.q('DELETE FROM app_codes WHERE exp<? OR user=?', now, me.id), d.q('INSERT INTO app_codes(hash,proof,user,session,exp) VALUES(?,?,?,?,?)', await sha(code), b.proof, me.id, await sessionOf(req), now + LIFE), audit(d, by, '允许桌面版登录')]);
    return { code };
  }],
  // 桌面版拿码来换登录。码用一次就删，随机数不对也删；允许它的那个浏览器要还登录着
  'POST /api/app/login': [null, async c => {
    const { d, b } = c, no = () => new Bad('这次快速登录过期了，请再点一次“快速登录”', 401); if (!is(KEY, b.code) || !is(KEY, b.verifier)) throw no();
    const hash = await sha(b.code); if (!await d.one('SELECT 1 x FROM app_codes WHERE hash=?', hash)) throw no(); // 乱试的不写数据库
    const r = await d.one('DELETE FROM app_codes WHERE hash=? RETURNING proof, user, session, exp', hash); if (!r || r.exp < Date.now() || r.proof !== await sha(b.verifier)) throw no();
    const u = await d.one('SELECT u.*, s.sure FROM users u JOIN sessions s ON s.user=u.id WHERE u.id=? AND u.off=0 AND s.hash=? AND s.exp>?', r.user, r.session, Date.now()); if (!u) throw no();
    await enterAs(c, u, '桌面版，在浏览器里允许的', u.sure); return {};
  }],
};
