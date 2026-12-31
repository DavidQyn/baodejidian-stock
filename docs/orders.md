# 订单和进度

接口规则（登录、出错格式、提交编号 `key`）见根目录的 `API.md`。数量最多三位小数，价格按元、最多两位小数。

## 查
- `GET /api/orders?status=open|done|cancel&customer=&before=`（`order`）→ `{today, rows:[{id,no,customer,customer_name,title,ref,date,due,status,demo,steps,steps_done,step,step_status}], more}`。`steps` 是工序总数，`step` 是现在做到哪道。进行中的全部给；已结束的每次最多 500 张，`more` 为真时用 `before`（已结束里最小的 `id`）接着要。
- `GET /api/order?id=`（`order`）→ 整张订单：`{id,no,customer,customer_name,enquiry,title,ref,date,due,status,note,demo,rev,user,ts,today, lines:[{id,seq,name,drawing,item,item_name,item_code,qty,unit,sent,price?}], steps:[{id,seq,name,status,ts}], logs:[{id,act,note,user,ts}]}`。`price` 只给有 `money` 的人；没填价格时是 `null`。记录最多给最近 200 条。
- `GET /api/order/steps`（`order`）→ `{steps:[名称], sample}`。`sample:true` 表示还是自带的例子，不是公司的真实工序。

## 改
- `POST /api/order {key, customer, enquiry?, title, ref, date, due, note, lines:[{name,drawing,item?,qty,unit,price?}], steps:[{name}]}`（`crm`）→ `{id,no}`。单号是 `DD` + 下单日期 + 流水。
- 同一个接口带 `id` 和 `rev`（打开时看到的）是修改，明细和工序带上原来的 `id`。`rev` 对不上返回 409。只能改进行中的订单；送过货的明细不能删，数量不能少于已送；开始过的工序不能去掉；开过合同或送货单就不能换客户。
- `POST /api/order/status {id, from, to, note}`（`crm`）：`open→done`、`open→cancel`（要写原因）、`done→open`、`cancel→open`。
- `POST /api/order/step {id, from, to}`（`order.w`）：`todo→doing→done`，退回时反过来，一次一步。
- 状态和工序都要带 `from`，就是页面上看到的状态。中间被别人改过就返回 409，不会盖掉。每次改动都写进记录。
- `POST /api/order/steps {steps:[名称]}`（`admin`）：改常用工序，只影响以后新建的订单。

## 示例
- `POST /api/orders/demo`（`admin`）：要先有示例客户，而且一张订单都没有。`POST /api/orders/demo/clear`：清掉示例订单；给示例客户开的订单也算示例，一起清。开过单据的要先清单据。

## 给别的模块用
- 送货单模块自己在提交里加 `order_lines.sent`，这里只显示。
- 页面函数 `orderNew({customer, enquiry, title})` 打开填好一部分的新建订单。
- 通知：交期过了是 `danger`，三天内到期是 `warning`。
