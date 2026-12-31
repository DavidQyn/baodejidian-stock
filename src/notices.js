// SPDX-License-Identifier: GPL-2.0-only
// 通知：把各个模块的 notices() 汇总起来，按权限给
export const schema = [['notices-1', [`CREATE TABLE notice_read(user INTEGER NOT NULL REFERENCES users(id), id TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY(user, id))`]]];
export const routes = {};
