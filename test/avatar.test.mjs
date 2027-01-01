// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helper.mjs';

test('头像：只能改自己的，只收文字和真的小图', async () => {
  const { admin, staff, viewer } = await (await boot()).team(), set = (c, avatar) => c.post('/api/avatar', { avatar }), J = (w, h, n = 1) => [255, 216, ...Array(n).fill([255, 192, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 0, 17, 0]).flat(), 255, 218, 0, 8, 1, 1, 0, 0, 63, 0, 1, 2, 3, 255, 217], jpg = b => 'data:image/jpeg;base64,' + Buffer.from(b).toString('base64');
  assert.equal((await staff.ok('/api/data')).me.avatar, '');
  for (const v of ['g:k3x9', 't:blue:仓', 't:red:AB', jpg(J(160, 160)), '']) { assert.equal((await set(viewer, v)).s, 200, v); assert.equal((await viewer.ok('/api/data')).me.avatar, v); }
  for (const v of ['g:', 'g:A', 'g:abcdefghijklm', 'g:a"b', 't:pink:A', 't:blue:', 't:blue:ABC', 't:blue:\u202eA', 'x', null, 5, 'javascript:1', 'https://x/a.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PHN2Zz4=', jpg([60, 115, 118, 103]), jpg([255, 216, 255, 224, 1, 2]), jpg(J(9000, 9000)), jpg(J(160, 513)), jpg(J(0, 160)), jpg(J(160, 160, 2)), jpg(J(160, 160)).replace('jpeg', 'png'), jpg(J(160, 160)).replace('jpeg', 'webp'), jpg([255, 216, 255]) + '" onerror="x', jpg([255, 216, 255, ...new Uint8Array(20000)])]) assert.equal((await set(staff, v)).s, 400, String(v).slice(0, 60));
  await set(staff, 't:teal:仓'); const { users } = await admin.ok('/api/users'); assert.equal(users.find(u => u.role === 'staff').avatar, 't:teal:仓'); assert.equal(users.find(u => u.role === 'admin').avatar, '');
});
