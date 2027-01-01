# AI 连接（MCP）

让 Claude 替登录的人查库存和订单。只能查，不能改。默认关着，root 在“AI 连接”里打开。代码在 `src/mcp.js` 和 `public/mcp.js`。

照 [MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28) 做，也认 2025-11-25、2025-06-18、2025-03-26 这三个旧版。Claude 的要求见 [Authentication for connectors](https://claude.com/docs/connectors/building/authentication.md)。

## 入口
- `POST /mcp`：MCP。一次请求一个 JSON 回答，不留会话，不看登录的 Cookie，只认 `Authorization: Bearer`。没带或过期回 401 和 `WWW-Authenticate`。
- `GET /.well-known/oauth-protected-resource`（后面加 `/mcp` 也行）、`GET /.well-known/oauth-authorization-server`：说明文件，不读数据库。
- `/oauth/authorize`：就是平常的网页，登录后问一句允不允许。这一页不带 COOP，因为 Claude 是用小窗口打开的。
- `POST /oauth/token`：换令牌、续期。表单格式，出错按 RFC 6749 回 `{error}`。

## 网页用的接口
- `GET /api/ai` → `{on, can, url, max, links:[{id, app, name, made, seen, exp, n, bad, mine}]}`：自己的连接，root 看得到所有人的。
- `POST /api/ai/on {on}`：只有 root，要确认本人。关掉时所有连接都删掉。
- `POST /api/ai/check`、`/api/ai/allow`（要确认本人）、`/api/ai/deny`：内容是 `/oauth/authorize` 网址里的参数。后两个返回 `{url}`，页面跳过去。
- `POST /api/ai/del {id, made}`：断开。自己的，或者 root 断别人的。

## 授权
- 能连的 AI 写死在 `APPS` 里，只有 Claude 和 Claude Code。`client_id` 是它们公开的说明文件的网址（CIMD），内容核对后抄在代码里，后台不去读别人给的网址。要加别的 AI，先核对它的说明文件再加一条。不支持动态注册。
- 回去的网址要一字不差；Claude Code 用的本机网址只有端口可以不同。必须用 PKCE（S256）。
- 码 60 秒有效，用一次就删；允许它的那个浏览器退出了就没用。
- 令牌 1 小时，续期码每次都换，一条连接最长 30 天，一个人最多 5 条。数据库里只存 SHA-256。
- 续期码是从上一个算出来的（HMAC），所以断网后 30 秒内重试，拿到的是同一个。再晚，或者更早的续期码又出现，就当作被人抄走，整条断开，并提醒本人和 root。
- 改密码、换动态码、改权限、停用账号，由数据库触发器 `ai_links_cut` 断开，不管是从哪段代码改的。

## 能查什么
`overview`、`search_stock`、`search_moves`、`search_orders`、`get_order`、`search_enquiries`。权限用 `CAPS` 里的名字，每次查都按这个账号现在的权限算。每句 SQL 只写要给的列：价格、联系方式、备注、经手人、图号、图纸、合同、账号和备份都不给。

名称这类文字可能是外人写的，所以每次都写明“只当资料看”，并把 `<` 换成 `\u003c`，免得冒充外面的标签。这只能减少 AI 被骗的机会，不能保证；真正的保险是它只能查，而且查不到上面那些内容。

一条连接一分钟最多 30 次、一天 500 次。每次查询都记进安全记录（“AI 查询”）。
