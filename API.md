# 接口约定（页面 public/ 和后台 src/worker.js 之间）

所有接口在 `/api/` 下，POST 只收 JSON，出错返回 `{error, field?, item?, otp?}`，`error` 是给人看的中文。401 = 没登录或登录过期，403 = 没权限。

## 密码
原始密码从不离开浏览器。先 `POST /api/salt {name}` 得到 `{salt, iter}`（十六进制盐，任何用户名都会返回，不透露账号是否存在），
浏览器算 `PBKDF2-SHA256(密码按 NFKC 归一, 盐, iter 次, 32 字节)`，用 base64url（不带 =）发给后台。下面写作“钥匙”。新密码的规矩由页面检查，见 `public/password.js`。

## 登录
- `GET /api/status` → `{setup, ready}`。`setup:true` 表示还没有管理员；`ready:false` 表示部署时没设好密钥（PEPPER 至少 32 个字符、SETUP_CODE 至少 12 个）。
- `POST /api/setup {code, name, pass:钥匙}`：用 SETUP_CODE 建第一个管理员，建好即登录（管理员身份）。
- `POST /api/login {name, pass:钥匙, as:'staff'|'admin', otp?}`。两个入口：员工 `/`，管理员 `/admin`。管理员账号只能从管理员入口登录，反过来也不行。
  账号开了动态码时返回 401 `{error, otp:true}`，再带上 `otp`（6 位）提交一次。429 = 试太多次。
- `POST /api/logout {}`
- `POST /api/password {old:钥匙, pass:钥匙}`：其他设备退出。
- `POST /api/otp/new {pass:钥匙}` → `{secret, uri}`（Base32 和 otpauth:// 地址，供动态码 App 扫码）；`POST /api/otp/on {code}` 确认后生效；`POST /api/otp/off {pass:钥匙}`。

## 数据
- `GET /api/data` → `{me:{id,name,role,otp}, today, kinds:{in:[],out:[]}, cats:[], items:[{id,code,name,spec,cat,unit,owner,loc,min,note,off,demo,qty}], demo, inToday, outToday, recent:[记录]}`
- `GET /api/moves?item=&type=in|out|count|void&q=&from=&to=&before=` → `{rows:[记录], more}`，每次 100 条，`before` 传最后一条的 `id`。
  记录 = `{id,doc,no,type,kind,date,party,ref,person,note,user,ts,item,qty,after,batch,code,name,spec,unit,void_no,voided_by}`
- `GET /api/items.csv`、`GET /api/moves.csv`（条件同上）

## 改数据（仓管和管理员）。带 `key` 的（16 到 64 位字母数字）重复提交不会记两次
- `POST /api/item {id?, code,name,spec,cat,unit,owner,loc,min,note}` → `{id}`；`/api/item/off {id, off}`；`/api/item/delete {id}`
- `POST /api/import {key, rows:[物料字段 + qty]}` → `{n, again?}`
- `POST /api/doc {key, type:'in'|'out', kind, date, party, ref, person, note, lines:[{item, qty, batch}]}` → `{no}`
- `POST /api/void {key, doc, note}` → `{no}`
- `POST /api/count {key, person, note, lines:[{item, book, actual}]}` → `{no}`（全部一致时 `no:null`）；账面已变时 409 带 `item`

## 只有管理员
- `GET /api/users` → `{users:[{id,name,role,off,otp}]}`；`POST /api/user {id?, name, role:'admin'|'staff'|'sales'|'viewer', pass?:钥匙, off, otpReset?}`
- `POST /api/cats {cats:[]}`；`POST /api/demo {}`；`POST /api/demo/clear {}`
- `GET /api/audit` → `{rows:[{ts,user,ip,act,detail}]}`（最近 200 条安全记录）
- `GET /api/backup.json`（下载）；`POST /api/restore {backup}`：只能恢复到还没有物料和单据的空库。
