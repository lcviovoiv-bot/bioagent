<!-- category: 分析测试 -->

# ICP-OES/MS 委托与报价

关键词：ICP 报价、检测报价、按元素计价、OES 30、MS 50、TS-ICP-OES-MS。

委托 schema：`data/test-intakes/icp-oes-ms.json`（id=`icp-oes-ms`，TestService=`t-icp-oes-ms` / `TS-ICP-OES-MS`）。

## 计价公式（现行）

测试项目选项**不展示、不计**固定加价（`priceFen: 0` + `hideOptionPrice`）。

按周期表「选择元素」确认后的元素个数收费：

```
元素费 = selectedElementCount × pricePerElementFen
  - ICP-OES 路径（icpoes / full_oes）：3000 分/元素（¥30）
  - ICP-MS 路径（icpms / full_ms）：5000 分/元素（¥50）
其它费 = Σ 前处理、平行等选项价（仍可按样）
小计   = 元素费 + 其它费（基础价 baseFen 默认 0）
税额   = round(小计 × 13%)
应付   = 小计 + 税额
```

履约台「检测报价」可改 OES/MS 每元素单价；多样品组按组分别累计。

## 其它选项占位价（分，可改）

- **前处理（按样）**：酸溶/碱溶 3000；干灰化 4000；微波 5000；反应釜 6000；超级微波/高温碱熔融 8000；干灰化后微波 9000；其它前处理方式默认 0（留言说明后人工核价）
- **平行**：2 次 +5000/样；3 次 +10000/样；其他请留言
