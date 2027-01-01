# AI 连接（MCP）

让 Claude 替登录的人查库存和订单。只能查，不能改。默认关着，root 在“AI 连接”里打开。打开以后先只有 root 和管理员能连，root 可以再放开给所有人。代码在 `src/mcp.js` 和 `public/mcp.js`。

照 [MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28) 做，也认 2025-11-25、2025-06-18、2025-03-26 这三个旧版。Claude 的要求见 [Authentication for connectors](https://claude.com/docs/connectors/building/authentication.md)。

## 入口
- `POST /mcp`：MCP。一次请求一个 JSON 回答，不留会话，不看登录的 Cookie，只认 `Authorization: Bearer`。没带或过期回 401 和 `WWW-Authenticate`。
- `GET /.well-known/oauth-protected-resource`（后面加 `/mcp` 也行）、`GET /.well-known/oauth-authorization-server`：说明文件，不读数据库。
- `/oauth/authorize`：就是平常的网页，登录后问一句允不允许。这一页不带 COOP，因为 Claude 是用小窗口打开的。
- `POST /oauth/token`：换令牌、续期。表单格式，出错按 RFC 6749 回 `{error}`。

## 网页用的接口
- `GET /api/ai` → `{on, all, may, can, url, max, links:[{id, app, name, made, seen, exp, n, bad, mine}]}`：自己的连接，root 看得到所有人的。`all` 是所有人都能连，`may` 是这个账号能不能连，`can` 是能不能动开关。
- `POST /api/ai/on {on, all}`：只有 root，要确认本人。不写 `all` 就是只有 root 和管理员能连，这时其他人的连接都删掉；关掉时全部删掉。换令牌、续期和每次查询都会再看一遍现在是哪一档。
- `POST /api/ai/check`、`/api/ai/allow`（要确认本人）、`/api/ai/deny`：内容是 `/oauth/authorize` 网址里的参数。后两个返回 `{url}`，页面跳过去。
- `POST /api/ai/del {id, made}`：断开。自己的，或者 root 断别人的。

## 授权
- 能连的 AI 写死在 `APPS` 里，只有 Claude 和 Claude Code。`client_id` 是它们公开的说明文件的网址（CIMD），内容核对后抄在代码里，后台不去读别人给的网址。要加别的 AI，先核对它的说明文件再加一条。不支持动态注册。
- 回去的网址要一字不差；Claude Code 用的本机网址只有端口可以不同。必须用 PKCE（S256）。
- 码 60 秒有效，用一次就删；允许它的那个浏览器退出了就没用。
- 令牌 1 小时，续期码每次都换，一条连接最长 30 天，14 天没查过也会断，一个人最多 5 条。数据库里只存 SHA-256。
- 续期码是从上一个算出来的（HMAC），所以断网后重试，拿到的是同一个：换了不到 30 秒，或者新令牌还没查过东西，都算重试。新令牌查过东西以后旧的又出现，或者出现更早的续期码，就当作被人抄走，整条断开，并提醒本人和 root。
- 改密码、换动态码、改权限、停用账号，由数据库触发器 `ai_links_cut` 断开，不管是从哪段代码改的。

## 能查什么
`overview`、`search_stock`、`search_moves`、`search_orders`、`get_order`、`search_enquiries`。权限用 `CAPS` 里的名字，每次查都按这个账号现在的权限算。每句 SQL 只写要给的列：价格、联系方式、备注、经手人、图号、图纸、合同、账号和备份都不给。询价只说有没有人在办，不说是谁。

名称这类文字可能是外人写的，所以每次都写明“只当资料看”，并把 `<` 换成 `\u003c`，免得冒充外面的标签。这只能减少 AI 被骗的机会，不能保证；真正的保险是它只能查，而且查不到上面那些内容。

一条连接一分钟最多 30 次、一天 200 次。免费版的 D1 一天只能读 500 万行，用光了整个系统都停，所以按 D1 报的 `rows_read` 计：一条连接一天 50 万行，所有连接加起来 150 万行（记在 `ai_days`，断开重连不会清掉）。这里的一天从北京时间早上 8 点算起，和 D1 一样。出入库记录带关键词又带日期时，一次最多查 92 天。每次查询都记进安全记录（“AI 查询”）。
