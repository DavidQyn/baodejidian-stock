# 官网提交的询价

客户在官网的“报价”里填零件、数量和联系方式，不用登录。内容先进“待收”（表 `web_enquiries`，加密），业务点“收下”才变成客户和询价。

## 官网用，不用登录
只有 `src/web.js` 里 `SITES` 列出的网址能用（跨站只放开这两个接口，不带登录信息）。换了官网域名要在那里加。
- `GET /api/web/start` → `{id, ts, sig, bits}`：一道考题。找一个整数 `n`，让 `SHA-256(id + '.' + n)` 的前 `bits` 位是 0。2 小时内有效，只能用一次。
- `POST /api/web/enquiry {id, ts, sig, n, part, qty, name, company, contact, note, agree:true}` → `{}`。同一道题重复提交只记一条。409 带 `again:true` 表示要换一道题再交。429 是太多了：同一网络一小时 5 条、一天 10 条，全站一天 100 条。

## 内部用（`crm`）
- `GET /api/web/list` → `{rows:[{id, ts, part, qty, name, company, contact, note}]}`
- `POST /api/web/take {id, customer?, name, title}` → 询价 `{id, no}`。`customer` 空着就按 `name` 建新客户。
- `POST /api/web/drop {id}`

没收下的留 90 天，每天凌晨的定时任务会清。收下或删掉后，这里的内容马上清空。
