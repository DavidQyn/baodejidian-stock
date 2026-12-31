// SPDX-License-Identifier: GPL-2.0-only
// 客户、询价、图纸
export const schema = [['crm-1', [
  // *_x 列是加密过的，见 vault.js
  `CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE NOT NULL, contact_x TEXT NOT NULL DEFAULT '', phone_x TEXT NOT NULL DEFAULT '', email_x TEXT NOT NULL DEFAULT '', address_x TEXT NOT NULL DEFAULT '', note_x TEXT NOT NULL DEFAULT '', off INTEGER NOT NULL DEFAULT 0, demo INTEGER NOT NULL DEFAULT 0, user TEXT NOT NULL, ts INTEGER NOT NULL)`,
  `CREATE TABLE enquiries(id INTEGER PRIMARY KEY, no TEXT UNIQUE NOT NULL, customer INTEGER NOT NULL REFERENCES customers(id), title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', due TEXT NOT NULL DEFAULT '', next TEXT NOT NULL DEFAULT '', detail_x TEXT NOT NULL DEFAULT '', amount INTEGER, demo INTEGER NOT NULL DEFAULT 0, user TEXT NOT NULL, ts INTEGER NOT NULL, key TEXT UNIQUE NOT NULL)`,
  `CREATE INDEX enquiries_customer ON enquiries(customer)`,
  // 跟进记录：customer 必有，enquiry 可以没有
  `CREATE TABLE follows(id INTEGER PRIMARY KEY, customer INTEGER NOT NULL REFERENCES customers(id), enquiry INTEGER REFERENCES enquiries(id), text_x TEXT NOT NULL, user TEXT NOT NULL, ts INTEGER NOT NULL)`,
  `CREATE INDEX follows_customer ON follows(customer)`,
]]];
export const tables = ['customers', 'enquiries', 'follows'];
export const routes = {};
