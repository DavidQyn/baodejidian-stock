# 总览、通知和新密码

## 总览
`GET /api/home`，能看库存的都能读。日期按北京时间。

- `days`：最近 30 天，每天一条 `{date, in, out}`，是入库单和出库单的张数，冲销过的不算。物料单位不同，所以不加数量。
- `orders`（要 `order`）：`{open, overdue, soon, next}`。`overdue` 是过了交期的，`soon` 是今天起 7 天内要交的，`next` 是最先要交的 6 个：`{id, no, title, due, customer_name, steps, done}`。
- `enquiries`（要 `crm`）：`{new, quoting, quoted}`，还没结果的询价各有几个。
- `money`（要 `money`）：进行中订单的金额 `{sum, blank, lines}`，`blank` 是没填单价、没算进去的行数。没有明细时是 `null`。

没有权限的部分，后台不会发出来。物料种类、低库存、今天的张数在 `/api/data` 里已经有了，页面直接用。

## 通知
- `GET /api/notices` → `{rows:[{id, kind, level, title, text, hash, read}], failed}`。`kind` 是点开后去的页面名，也用来分组。`failed:true` 表示有模块没读出来，其他的照样给。
- `POST /api/notices/read {ids:[]}`：标成已读，一次最多 500 条，按人记。

各模块的 `notices()` 由 `src/notices.js` 汇总。它按 `hash` 指向的页面检查权限，页面名要先写进里面的 `NEED`，没写的不会显示。事情过去以后，已读标记会自动清掉，再发生就算新的。

## 物料状态
每种物料只有一种状态，页面都用 `stLabel()`：正常；不足（少于安全库存）；没有了（数量是 0）；已停用。

## 新密码
规矩在 `public/password.js` 的 `passRules()` 里，输入时的提示、提交检查和“生成一个”都用它。后台收不到原始密码，所以没法再查一遍。
