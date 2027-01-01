// SPDX-License-Identifier: AGPL-3.0-only
// 报价算法：材料费加各道工序的加工费。页面和后台用同一份，所以页面上看到的数和存进去的一定一样
'use strict';
(() => {
  const num = v => Number(String(v ?? '').normalize('NFKC').replace(/[,\s]/g, '') || 0);
  // 四舍五入到分。先去掉小数误差，不然 1.005 会变成 1.00
  const r2 = n => Math.round(Number(n.toFixed(8) + 'e2')) / 100;
  // 每件要领多少料：净用量 ÷ 利用率
  const gross = m => num(m.net) / (num(m.util) / 100);
  const material = m => (m.supplied ? 0 : gross(m) * num(m.price) - (gross(m) - num(m.net)) * num(m.scrap)); // 边角料卖掉的钱减掉
  const process = (p, qty) => num(p.amount) * num(p.price) + num(p.setup) / qty; // 准备费按数量分摊
  // 整批要领多少料，最多三位小数，往上取，免得不够
  const need = (m, qty) => Math.ceil(Number((gross(m) * num(qty) * 1000).toFixed(4))) / 1000;
  function calc(q) {
    const qty = num(q.qty), sum = (a, f) => a.reduce((n, x) => n + f(x), 0), t = num(q.tax) / 100, p = num(q.profit) / 100;
    const materials = sum(q.materials, material), processes = sum(q.processes, x => process(x, qty)), other = num(q.packing) + num(q.freight) / qty + (q.toolingMode === 'share' ? num(q.tooling) / qty : 0);
    const direct = materials + processes + other, overhead = direct * num(q.overhead) / 100, cost = direct + overhead, profit = q.profitMode === 'price' ? cost / (1 - p) - cost : cost * p, net = cost + profit;
    // 含税单价先取到分，再乘数量，报价单上才乘得出来
    const unit = r2(net * (1 + t)), goods = r2(unit * qty), tooling = q.toolingMode === 'separate' ? r2(num(q.tooling) * (1 + t)) : 0, total = r2(goods + tooling), bare = r2(total / (1 + t));
    return { materials, processes, other, direct, overhead, cost, profit, net, unit, goods, tooling, total, bare, tax: r2(total - bare) };
  }
  globalThis.quoteMath = { num, r2, gross, material, process, need, calc };
})();
