# 客户、询价、图纸的接口

除了 `GET /api/customers`，都要 `crm` 权限；示例数据和删除图纸只给管理员。报价金额只发给有 `money` 权限的人，没有的人改询价时金额保持不动。

## 客户
- `GET /api/customers?q=`（`order` 权限）→ `{rows:[{id,name,off}]}`，有 `crm` 的多给 `demo, open（没结束的询价数）, next（最近的跟进日期）`。`q` 只按名称搜。
- `GET /api/contacts?after=` → `{rows:[{id,contact,phone}], more}`，按编号一次 100 个。
- `GET /api/customer?id=` → `{customer, enquiries, follows, more, drawings, space}`
- `POST /api/customer {key | id+rev, name, contact, phone, email, address, note}` → `{id}`；`/api/customer/off {id, off}`；`/api/customer/delete {id}`（有任何记录就不能删）。

**按电话、联系人找客户：** 这些内容是加密的，数据库里搜不了。不另外存一份能搜的明文或指纹，因为电话号码很短，指纹能被试出来。做法是有权限的人打开客户名单时，页面分批读联系人和电话，在浏览器里搜。

## 询价和跟进
- 状态：`new` 新询价，`quoting` 报价中，`quoted` 已报价，`won` 已成交，`lost` 未成交。
- `GET /api/enquiries?status=&customer=&q=` → `{rows, more}`，没结束的在前，最多 1000 条；`GET /api/enquiry?id=`，带详细要求、联系方式、跟进、图纸和订单。
- `POST /api/enquiry {key+customer | id+rev, title, detail, due, next, amount}` → `{id, no}`，单号以 XJ 开头。
- `POST /api/enquiry/status {id, from, status, amount?, next?, note?}`：`from` 是页面上看到的状态，对不上返回 409。成交和未成交会清掉下次跟进。
- `POST /api/enquiry/delete {id}`：没有跟进、图纸、订单才能删。
- `GET /api/follows?customer=|enquiry=&before=`；`POST /api/follow {key, customer | enquiry, text, next?}`。跟进只加不改。
- 通知：到了或过了跟进日期；新询价超过 1 天没处理。

带 `rev` 的修改，如果别人先改过，返回 409，不会互相盖掉。

## 图纸
一个客户的一个图号是一张图，每传一次新文件多一个版本（A、B……），最新的是当前版本，旧版都能下载。

1. `POST /api/drawing/start {key, customer, enquiry?, drawing? | no+title, note, name, size, hashes:[每块的 SHA-256]}` → `{part, parts}`
2. `POST /api/drawing/part?key=&n=`，内容就是这一块的字节，类型 `application/octet-stream`
3. `POST /api/drawing/finish {key}` → `{drawing, ver}`；不传了用 `/api/drawing/cancel {key}`

- `GET /api/drawing/file?id=&n=`：下载第 n 块，浏览器拼起来。总是附件、总是 `application/octet-stream`，不会在页面里打开。
- `POST /api/drawing {id, no, title, enquiry}`；`POST /api/drawing/delete {id}`（管理员，连同全部版本）。

为什么这样做：
- **直接收字节，不用 base64：** base64 多三分之一流量，解码还占计算时间。worker.js 只给写了 `raw` 的接口放行，照样查登录、权限、来源、类型和大小。
- **一块 512 KB：** 免费版每次请求只有 10 毫秒计算时间。上传下载都分块，每次只加密或解密一小块。
- **校验：** 每块到了就对 SHA-256，最后再对块数和总大小。加密时绑定了文件编号和第几块，换位置就解不开。没有再算一次整个文件的 SHA-256，因为那要把 10 MB 一次读回来。
- **大小：** 一个文件 10 MB，全部图纸 350 MB，数据库快到 450 MB 时也不再收。没传完的过 6 小时，在下次有人上传时清掉。
- **备份：** 备份文件只有图纸记录，没有文件内容。恢复后，页面会把这些版本标成“没有文件”。图纸请自己另外留一份。

加密的内容：联系人、电话、邮箱、地址、备注、询价详细要求、跟进记录、图纸文件、文件名、版本说明。客户名称、询价标题、图号、图名、金额和日期没有另外加密，因为要用来搜索和排序。

## 负责人和回复时间
`enquiries.owner` 是谁在办，空着就是没人接手。录入和收下的人就是负责人；没人接手的，谁先开始报价、改状态或回复，就归谁。
- `GET /api/enquiry/people` → `{names}`，能管询价的同事。
- `POST /api/enquiry/owner {id, from, to}`：`from` 是页面上看到的负责人，`to` 空着是放回去。负责人自己和管理员能转，没人接手的谁都能自己接手。别人抢先了返回 409。
- `POST /api/follow` 带 `replied:true` 是已经回复客户；改成“已报价”、把报价标成已发，也算回复。第一次回复的人和时间记在 `replier`、`replied`。

新增、收下、接手、转交、放回、改状态、回复，和报价的新增、发给客户、转成订单，都和改动一起写进审计日志。日志里不写客户名和金额。
