# 官网提交的询价

客户在官网的“报价”里填零件、数量和联系方式，不用登录。内容先进“待收”（表 `web_enquiries`，加密），业务点“收下”才变成客户和询价。

## 官网用，不用登录
只有 `src/web.js` 里 `SITES` 列出的网址能用（跨站只放开这两个接口，不带登录信息）。换了官网域名要在那里加。
- `GET /api/web/start` → `{id, ts, sig, bits}`：一道考题。找一个整数 `n`，让 `SHA-256(id + '.' + n)` 的前 `bits` 位是 0。2 小时内有效，只能用一次。
- `POST /api/web/enquiry {id, ts, sig, n, part, qty, name, company, contact, note, agree:true}` → `{}`。同一道题重复提交只记一条。409 带 `again:true` 表示要换一道题再交。同一道题再交一次会用新内容换掉旧的。429 是没记上，要请客户打电话：同一网络一小时 5 次、一天 10 次，全站一天 100 次，或者没处理的堆到 300 条，或者隐藏的格子被填了。

## 内部用（`crm`）
- `GET /api/web/list?before=` → `{rows:[{id, ts, part, qty, name, company, contact, note}], more, late}`，一次 50 条，`late` 是过几小时再提醒。
- `POST /api/web/take {id, customer?, name, title}` → 询价 `{id, no}`。`customer` 空着就按 `name` 建新客户。谁收下归谁负责；两个人同时点只有一个成功，另一个收到 409，写着是谁收下的。
- `POST /api/web/drop {ids}`，一次最多 50 个。

通知：每条都提醒所有有 `crm` 权限的人，有人收下就消失；过了 `late` 小时（默认 2，管理员用 `POST /api/enquiry/late` 改）还没人收下，再提醒一次。官网提交不动版本号，铃铛最多 5 分钟后看到。

没收下的留 90 天，每天凌晨的定时任务会清。收下或删掉后，这里的内容马上清空。

收下后变成客户和询价，当客户资料一直留着；备份里最多再留半年左右。

以后如果在前面加 Cloudflare Access，`/api/web/start` 和 `/api/web/enquiry` 要单独放行，不然官网的表单会失效。
