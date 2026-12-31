# 合同和送货单的接口

合同（HT 开头）要同时有 `paper` 和 `money` 权限。送货单（SH 开头）有 `paper` 或 `order.w` 就能看、能开。送货单里没有价格；联系方式只发给有 `crm` 的账号。

- `GET /api/papers?type=contract|delivery&order=&customer=&status=issued|void&q=&before=` → `{rows:[{id,no,type,customer,customer_name,order,order_no,title,date,status,demo,user,ts,stock_no}], more}`，每次 100 条。不写 `type` 就给这个账号能看的全部。
- `GET /api/paper?id=` → 上面那些，加 `{body, void_note, void_user, void_ts}`。
  - 都有：`body.company`、`body.customer{name,contact,phone,address}`、`body.order{no,ref,title}`
  - 合同：`lines[{line,name,drawing,qty,unit,price,amount}]`、`total`、`capital`（大写）、`due`、`pay`、`terms`、`sample`（还是示例条款）
  - 送货单：`lines[{line,name,drawing,qty,unit}]`、`carrier`、`driver`、`note`
- `GET /api/paper/orders?type=` → 可以开单的订单；`GET /api/paper/new?type=&order=` → 开单时要的内容（送货单带还没送的数量）。
- `POST /api/paper {key, type:'contract', order, date, due, pay, terms, total}` → `{id,no}`。`total` 是页面上给人看过的合计，和后台算的不一样就返回 409。
- `POST /api/paper {key, type:'delivery', order, date, carrier, driver, note, post, lines:[{line, qty}]}` → `{id,no}`。`post:true` 时，对应了库存物料、没停用、单位一样的行会同时开“成品发货”出库单。
- `POST /api/paper/void {key, id, note}` → `{no}`。作废送货单会退回已送数量，带出的出库单也一起冲销。
- 管理员：`GET /api/paper/settings`；`POST /api/paper/company {name,address,phone,tax,bank}`；`POST /api/paper/terms {pay, terms, ok}`；`POST /api/papers/demo`（要先有示例订单）；`POST /api/papers/demo/clear`。

## 规矩

- 开出去的单由数据库触发器锁住，只能作废，不能改也不能删（示例除外）。`body` 整份加密存放。
- 开送货单时，单据、已送数量、出库单在同一个 batch 里，有一样不成就全部不算。
- 送货单带出的出库单不能用 `/api/void` 单独冲销，触发器 `papers_docs` 会拦住。
- 公司资料（加密）和条款存在 `meta` 表，现在的备份文件里没有这两项，恢复后要重新填。
- 页面上可以调用 `paperNew('contract' 或 'delivery', {order, customer})` 打开开单窗口。
