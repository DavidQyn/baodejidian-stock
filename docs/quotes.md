# 报价、单价和预留材料

接口规则见根目录的 `API.md`。报价和单价都要 `money` 权限；成本和利润整份加密存在 `body_x` 里。算法只有一份：`public/quote-calc.js`，页面用来预览，后台用来定金额，页面传来的金额不算数。

## 怎么算
每件材料费 = 净用量 ÷ 利用率 × 单价 − 边角料 × 废料单价（客户供料不算钱）；加工费 = 每件用量 × 单价 + 准备费 ÷ 数量；再加包装、分摊的运费和工装，乘管理费，加利润，乘税率。含税单价先取到分再乘数量。工装单独收时只加税。

## 报价
- `GET /api/quotes?before=&enquiry=` → `{rows, more}`；`GET /api/quote?id=` → 多了 `body`（算价内容）和 `company`（印在报价单上）。
- `POST /api/quote {key, customer, enquiry?, title, drawing, qty, unit, valid, note, materials:[{item?,name,unit,net,util,price,scrap,supplied}], processes:[{name,unit,amount,price,setup}], packing, freight, tooling, toolingMode:'separate'|'share', overhead, profitMode:'cost'|'price', profit, tax}` → `{id,no}`。带 `id`、`rev` 是修改，改完回到草稿；转成订单的不能改。
- `POST /api/quote/status {id, from, to}`：`draft→sent|lost`、`sent→draft|lost`、`lost→draft`。标成 `sent` 时，对应的询价变成“已报价”。`POST /api/quote/delete {id}` 只能删草稿。
- `POST /api/quote/order {key, id, rev, date, due, ref, note, item?, steps:[{name}], holds:[{item, qty}]}` → 订单 `{id,no}`。建订单、预留材料、改报价和询价在同一个 batch 里，要么全成，要么全不成。

## 单价
- `GET /api/quote/set` → `{set:{processes,overhead,profitMode,profit,tax,rev,sample}, prices:[{id,price,scrap,user,ts}]}`，`id` 是物料编号。
- `POST /api/quote/set {rev, ...}`；`POST /api/quote/price {id, price, scrap}`，`price` 空着就是清掉。

## 预留
- 表 `holds`：订单要多少（`qty`）、领了多少（`used`）。只算进行中的订单，订单完成或取消就自动放开。`/api/data` 里每种物料的 `held` 是还没领的预留数。可以预留得比库存多，会出“不够订单用”的通知。
- 预留只提醒，不拦普通出库。
- `GET /api/holds?order=`（`order`）；`POST /api/holds {order, rows:[{item,qty}], was:[{item,qty}]}`（`order.w`），`was` 是页面上看到的，对不上返回 409。
- `POST /api/hold/take {key, order, lines:[{item,qty,batch}], person, note}`（`stock.w`）→ `{no}`：开一张“生产领料”出库单并记到预留上。这张单冲销后，预留会退回来。

## 给别的模块用
`quoteNew({customer, enquiry, title})` 打开填好一部分的新建报价。
