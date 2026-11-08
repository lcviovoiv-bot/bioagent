# 定价变更：Team $120 → $100，年付 $83.34，学术 $50

## 结论

| 计划 | 旧（2026-10-27 报告） | 新（2026-11-07 文档 + 应用） | 变化 |
|---|---:|---:|---|
| Free | 有 | 有 | 不变 |
| Pro | 未见明确标价 | **$100/月** | — |
| Pro（学术） | 未见 | **$50/月**（50% off） | — |
| Team 标准席位 | **$120/seat/月** | **$100/seat/月** | **−$20（−16.7%）** |
| Team 年付 | 未见 | **$83.34/seat/月**，$1,000/seat/年 | 年付再省 ≈16.7%（"2 months free"） |
| Team 学术席位 | 未见 | **$50/seat/月** | — |

## 证据

**旧价**——`reverse-20261028/Biomni产品还原与深挖增量_20261027.md` 第 146 行：

> `| Team | $120/seat/mo | 初创/学术实验室 | 集中管理、管理员控制、团队协作 |`

**新价**——`phylo-lab-docs/pricing-faq.md` 第 11 行（与 11-07 快照一致）：

> "Phylo offers an Individual Free plan at no cost, an Individual Pro plan at $100/month, and a Team plan at $100/month per standard seat. Researchers at eligible academic or research institutions receive 50% off eligible paid plans, paying $50/month for Individual Pro or $50/month per academic Team seat."

**年付**——`biomni-full-audit-20261107/app/pages/workspaces_new.txt`：

> "MONTHLY $100 /seat/mo … ANNUAL $83.34 /seat/mo $1,000/seat/year · 2 months free … $50/month per academic seat"

**免费额度**——`app/pages/settings.txt`：

> "免费访问包含每日使用限额。超出限额后响应可能变慢，使用量过高时将暂停至次日。" / "每日用量 0% 2h 1m 后重置"

**Pro 的额度口径**——`pricing-faq.md` 第 19 行：

> "Pro includes a standard daily usage allowance of 10x the Free plan's allowance."

## 解读

1. **Team 降价 16.7%**：从 $120 降到 $100，恰好与 Pro 单人价持平（$100/seat），定价从"团队溢价"改成"按人头平价 + 管理能力"。
2. **年付是第二层折扣**：$100 → $83.34 等于 10 个月价买 12 个月（"2 months free"），与月付的价差约 16.7%。
3. **学术 50% 是硬规则**：按邮箱域名自动判定（`.edu`、`.ac.uk`、`.edu.au` 等），不需要 coupon；文档明说覆盖 10,000+ 学校、200+ 国家。
4. **免费档的限制是"日额度 + 降速 + 暂停"三段式**，不是硬性封锁；Pro 的差异是"10 倍日额度 + 更高并发"。
5. **API 计费独立**：Pro/Team 才可用 API，走预付费余额，不动每日额度（见 `docs/api/authentication.md`）。

## 注意

- 旧价来自 10-27 的一份"计划对比表"，未注明是月付还是年付；本报告按"月付 Team 席位"理解，若旧表是年付折算，则变化幅度会不同。
- 新价同时出现在文档与应用两处，互相印证；应用侧还多出年付价，文档只写"支持年付"未给数字。
- 价格为公开页面文本，未做支付流程验证（无付费账号）。

## 复现

```powershell
Select-String -Path 'docs\biomni-rebuild\phylo-lab-docs\pricing-faq.md' -Pattern 'seat|month|academic' | Select-Object -First 5
Get-Content 'docs\biomni-rebuild\biomni-full-audit-20261107\app\pages\workspaces_new.txt'
```

结构化：`data/pricing.csv`。
