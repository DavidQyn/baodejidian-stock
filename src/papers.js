// SPDX-License-Identifier: GPL-2.0-only
// 合同和送货单
export const schema = [['papers-1', [
  // type：contract 合同，delivery 送货单。body_x 是加密的整份内容（JSON），出单后不再变；stock 是送货单带出的出库单
  `CREATE TABLE papers(id INTEGER PRIMARY KEY, no TEXT UNIQUE NOT NULL, type TEXT NOT NULL, customer INTEGER NOT NULL REFERENCES customers(id), ord INTEGER REFERENCES orders(id), date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'issued', body_x TEXT NOT NULL, stock INTEGER REFERENCES docs(id), demo INTEGER NOT NULL DEFAULT 0, user TEXT NOT NULL, ts INTEGER NOT NULL, key TEXT UNIQUE NOT NULL)`,
  `CREATE INDEX papers_customer ON papers(customer)`, `CREATE INDEX papers_ord ON papers(ord)`,
]]];
export const tables = ['papers'];
export const routes = {};
