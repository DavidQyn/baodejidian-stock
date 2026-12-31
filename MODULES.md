# 模块约定

每个模块一套文件：后台 `src/<名字>.js`，页面 `public/<名字>.js`，测试 `test/<名字>.test.mjs`，接口写在 `docs/<名字>.md`。

- 后台模块导出 `schema`、`tables`、`routes`、`notices`，在 `src/worker.js` 的 `MODULES` 里登记。
- **建表只加不改**：已经推上去的 `schema` 条目不能动。要加列或表，就在后面加一条新的，例如 `['orders-2', ['ALTER TABLE ...']]`，新列要有默认值，这样代码撤回后旧代码照样能用。
- 权限用 `src/lib.js` 里 `CAPS` 的名字。价格只给 `money`，联系方式、询价和图纸只给 `crm`，合同和送货单只给 `paper`。没权限的人，后台就不能把这些内容发出去，光在页面上藏起来不算。
- 要改数据的提交带 `key`，重复提交不记两次。几个写操作放进一个 `d.batch()`，前提条件用 `d.guard()` 或触发器检查，不能先读后写指望中间没人动。
- 敏感内容用 `src/vault.js` 加密后再存，列名以 `_x` 结尾。`seal(env, '表.列', 值, 行的 key)`、`open(env, '表.列', 密文, 行的 key)`。每一行都要有一个不变的随机 `key`，换一行就解不开。`env` 用处理函数收到的那个，里面带着打开好的密钥。
- `notices(d, me, env)` 返回 `[{id, level: 'danger'|'warning'|'info', title, text, hash}]`。`id` 要稳定（同一件事不变，情况变了就换），`hash` 是点开后去的页面。
- 页面模块是普通脚本，在 `app.js` 之后、`boot.js` 之前加载，直接往 `PAGES`、`VIEW`、`ACT`、`MENUS` 里加自己的东西，退出时要清掉的放进 `ON_LOGOUT`。名字前面带上模块名，免得撞名。
- 带编号的地址写成 `#orders/12`，编号在全局变量 `subId` 里。
- 示例数据一律 `demo=1`，名称带“示例”。
