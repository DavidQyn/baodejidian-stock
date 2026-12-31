// SPDX-License-Identifier: GPL-2.0-only
// 订单和生产进度
export const schema = [['orders-1', [
  `CREATE TABLE orders(id INTEGER PRIMARY KEY, no TEXT UNIQUE NOT NULL, customer INTEGER NOT NULL REFERENCES customers(id), enquiry INTEGER REFERENCES enquiries(id), title TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', date TEXT NOT NULL, due TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', note TEXT NOT NULL DEFAULT '', demo INTEGER NOT NULL DEFAULT 0, user TEXT NOT NULL, ts INTEGER NOT NULL, key TEXT UNIQUE NOT NULL)`,
  `CREATE INDEX orders_status ON orders(status, due)`, `CREATE INDEX orders_customer ON orders(customer)`,
  // qty、sent 是千分之一；price 是单价，按分存，只有 money 权限能看；item 可以对应到库存里的物料
  `CREATE TABLE order_lines(id INTEGER PRIMARY KEY, ord INTEGER NOT NULL REFERENCES orders(id), seq INTEGER NOT NULL, name TEXT NOT NULL, drawing TEXT NOT NULL DEFAULT '', item INTEGER REFERENCES items(id), qty INTEGER NOT NULL CHECK(qty>0), unit TEXT NOT NULL, price INTEGER, sent INTEGER NOT NULL DEFAULT 0 CHECK(sent>=0))`,
  `CREATE INDEX order_lines_ord ON order_lines(ord)`,
  `CREATE TABLE order_steps(id INTEGER PRIMARY KEY, ord INTEGER NOT NULL REFERENCES orders(id), seq INTEGER NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'todo', ts INTEGER)`,
  `CREATE INDEX order_steps_ord ON order_steps(ord)`,
  // 进度变动记录，只加不改
  `CREATE TABLE order_logs(id INTEGER PRIMARY KEY, ord INTEGER NOT NULL REFERENCES orders(id), act TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', user TEXT NOT NULL, ts INTEGER NOT NULL)`,
  `CREATE INDEX order_logs_ord ON order_logs(ord)`,
]]];
export const tables = ['orders', 'order_lines', 'order_steps', 'order_logs'];
export const routes = {};
