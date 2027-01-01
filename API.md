# 接口约定（页面 public/ 和后台 src/worker.js 之间）

所有接口在 `/api/` 下，POST 只收 JSON，出错返回 `{error, field?, item?, otp?}`，`error` 是给人看的中文。401 = 没登录或登录过期，403 = 没权限；403 带 `need` 表示要先做一步：`pass` 换初始密码，`otp` 管理员开动态码，`sure` 用 `/api/confirm` 确认是本人。429 = 试太多次或请求太多。
页面自己定时刷新的请求带 `X-Auto: 1`，不算有人在用。
每个回应都带 `X-Version`（Cloudflare 的版本号）。和页面打开时的不一样，就提示“有新版本”，点“更新”重新载入页面。

## 密码
原始密码从不离开浏览器。先 `POST /api/salt {name}` 得到 `{salt, iter}`（十六进制盐，任何用户名都会返回，不透露账号是否存在），
浏览器算 `PBKDF2-SHA256(密码按 NFKC 归一, 盐, iter 次, 32 字节)`，用 base64url（不带 =）发给后台。下面写作“钥匙”。
设新密码时，浏览器自己随机取 16 字节的盐，发 `次数.盐（十六进制）.钥匙`，次数不能少于 60 万。下面写作“新钥匙”。新密码的规矩由页面检查，见 `public/password.js`。

## 登录
- `GET /api/status` → `{setup, ready, locked, old}`。`setup` 还没有管理员；`ready:false` 部署时没设好密钥（PEPPER 至少 32 个字符、10 种不同字符；SETUP_CODE 至少 12 个，建好管理员后就不用了）；`locked` 主密钥和数据库对不上，这时除了下面的 `recover`，别的接口都回 503，也不写任何东西。
- `POST /api/setup {code, name, pass:新钥匙}` → `{recovery}`：用 SETUP_CODE 建第一个管理员，建好即登录。`recovery` 是恢复码，只给这一次。
- `POST /api/recover {recovery}`：`locked` 时用恢复码接上现在的 PEPPER。没有 `locked` 时要带 `{recovery, name, pass:新钥匙}`，重设这个管理员的密码，清掉动态码，退出所有设备。
- `POST /api/recovery/new {}`（要先确认本人） → `{recovery}`：管理员换一个恢复码，旧的作废。`POST /api/recovery/ok {}`：确认抄好了，不再提醒。
- `POST /api/login {name, pass:钥匙, as:'staff'|'admin', otp?}`。两个入口：员工 `/`，管理员 `/admin`。管理员账号只能从管理员入口登录，反过来也不行。
  账号开了动态码时返回 401 `{error, otp:true}`，再带上 `otp`（6 位）提交一次。429 = 试太多次。
- `POST /api/logout {}`
- `POST /api/password {old:钥匙, pass:新钥匙}`：其他设备退出。
- `GET /api/me` → `{id, name, role, otp, must, last:{ts, at}|null}`：`must` 要换初始密码，`last` 上次登录。
- `POST /api/confirm {pass:钥匙, code?}`：确认是本人，10 分钟内有效；开了动态码要带 `code`。刚登录的不用。
- 通行密钥（WebAuthn，只在登记时的那个网址能用，必须用指纹、人脸或 PIN 确认过）。二进制都用 base64url：
  - `POST /api/passkey/start {}` → `{challenge, host}`：拿一道考题，5 分钟内有效，只能用一次。不用登录。
  - `POST /api/passkey/login {id, client, auth, sig, user?, as, name?}`：登录，不再问动态码。带 `name` 时必须是这个人。
  - `POST /api/passkey/confirm {id, client, auth, sig, user?}`：代替 `/api/confirm`。
  - `GET /api/passkeys` → `{host, keys:[{id,name,host,made,used}]}`；下面三个要先确认本人：`POST /api/passkey/new {}` → `{challenge, host, user, have:[]}`；`POST /api/passkey/add {name, id, client, auth, pub（SPKI）, alg:-7|-257}`；`POST /api/passkey/del {id}`。
  - 停用账号、管理员重设密码或动态码、用恢复码重设后，这个人的通行密钥全部作废。
- `POST /api/otp/new {pass:钥匙, code?}` → `{secret, uri}`（Base32 和 otpauth:// 地址，供动态码 App 扫码）；`POST /api/otp/on {code}` 确认后生效；`POST /api/otp/off {pass:钥匙, code}`，管理员不能关。已经开着时，这两个都要带现在的动态码 `code`。

## 数据
- `GET /api/data?v=上次的v` → 没人改过就只回 `{same:true}`，否则 `{v, me:{id,name,role,otp}, today, kinds:{in:[],out:[]}, cats:[], items:[{id,code,name,spec,cat,unit,owner,loc,min,note,off,demo,qty}], demo, inToday, outToday, recent:[记录]}`
- `GET /api/moves?item=&type=in|out|count|void&q=&from=&to=&before=&all=` → `{rows:[记录], more, near}`，每次 100 条，`before` 传最后一条的 `id`。只搜文字时先看最近 3000 条，`near:true` 表示还有更早的没搜，传 `all=1` 全搜。
  记录 = `{id,doc,no,type,kind,date,party,ref,person,note,user,ts,item,qty,after,batch,code,name,spec,unit,void_no,voided_by}`
- `GET /api/items.csv`、`GET /api/moves.csv`（条件同上）

## 改数据（仓管和管理员）。带 `key` 的（16 到 64 位字母数字）重复提交不会记两次
- `POST /api/item {id?, code,name,spec,cat,unit,owner,loc,min,note}` → `{id}`；`/api/item/off {id, off}`；`/api/item/delete {id}`
- `POST /api/import {key, rows:[物料字段 + qty]}` → `{n, again?}`
- `POST /api/doc {key, type:'in'|'out', kind, date, party, ref, person, note, lines:[{item, qty, batch}]}` → `{no}`
- `POST /api/void {key, doc, note}` → `{no}`
- `POST /api/count {key, person, note, lines:[{item, book, actual}]}` → `{no}`（全部一致时 `no:null`）；账面已变时 409 带 `item`

## 只有管理员
- `GET /api/users` → `{users:[{id,name,role,off,otp}]}`；`POST /api/user {id?, name, role:'admin'|'staff'|'sales'|'viewer', pass?:新钥匙, off, otpReset?}`
- `POST /api/cats {cats:[]}`；`POST /api/demo {}`；`POST /api/demo/clear {}`
- `GET /api/audit?q=&before=` → `{rows:[{id,ts,user,ip,place,agent,act,detail}], more}`（`agent` 是浏览器报的名字，以前的记录是空的），每次 100 条。
- `GET /api/backup?next=` → `{part, next}`：一次一段，把 `next` 原样交回来拿下一段，`next` 为空就是齐了（同时有 `changed:true` 表示中途有人改过数据，这份作废，要从头再来），按顺序拼起来就是备份文件（加密的，格式写在 `src/backup.js` 开头）；`POST /api/restore {backup:文件全文, recovery?}`：只能恢复到空库。备份来自别的系统时回 409 `{need:'recovery'}`，要带上那个系统的恢复码。
- `GET /api/backups` → `{list: [{at, parts, size, by, until}]}`：云端的备份，`by` 是空的就是自动做的。没接上 KV 时有 `off:true`
- `POST /api/backups` → `{more:true, parts}` 一次做一段，一直叫到返回 `{at, parts, size, by, until}`；`{changed:true}` 表示中途有人改过数据，要从头再来。定时任务（每天凌晨）走的是同一段代码
- `GET /api/backups/part?at=&n=` → `{part, parts}`：一段一段取，拼起来就是备份文件。做和取都要先确认过是本人
- `POST /api/avatar` `{avatar}`：改自己的头像。空的是按名字自动生成图案；`g:种子` 是换过的图案（1 到 12 个小写字母或数字）；`t:颜色:一两个字`；或 `data:image/jpeg|png|webp;base64,…`，最长 16000 个字符
- `GET /api/sessions`（管理员）→ `{sessions: [{id, name, role, ip4, ip6, place, agent, seen, made, me}], blocks: [{net, until, by, made}]}`
- `POST /api/session/kick`：`{id, made}` 踢一台；`{ip, hours}` 踢整个网络，`hours` 是 0、24、168、720，大于 0 就同时不让这个网络登录。自己在的网络不能封
- `POST /api/block/del` `{net}`：解封
- `GET /api/versions`（管理员）→ `{list, newest}`：`list[0]` 是在用的版本，`newest` 是 GitHub 上最新的，查不到是 `null`
