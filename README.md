# 智生云算（智生 Agent）

一站式 AI 驱动的自动化生信分析平台。用户与 **智生** 对话、上传数据、确认分析计划后，积分预冻结并调度计算（首期 Local/Mock；天河新一代 `yhbatch` 模板见 `pipelines/submit_rna_seq.yhbatch.sh`）。

## 本地运行

```bash
cp .env.example .env
npm install
npx prisma generate
npm run db:reset
npm test
npm run dev
```

打开 http://127.0.0.1:43127

- 演示登录：`13800138000` / `demo1234`（中南大学 · 林研，钱包 200 积分）
- 工作台：左智生对话 · 中文件与计划确认 · 右任务账单
- 钱包 `/wallet` · 运维 `/ops`

未确认计划不会扣费。完成后按实际核时 + Token **多退少补**。欠费熔断不会把可用余额清零。

## 首期范围

- Plot Agent（禁网沙箱出 SVG）与 Bulk RNA-Seq（counts 直入差异分析）
- 路线图分析已上线为可提交目录（单细胞、富集、ChIP、空间转录组、96 核沙箱等）；天河依赖流程以本地/模拟占位交付
- 人源 WGS/WES：目录可见，默认合规拦截（运维可设 `OPS_ALLOW_HUMAN_WGS=1`）

## 计费

`1 积分 = ¥1 = 100 fen`。算力展示价 5 fen / 核时（¥0.05）。
