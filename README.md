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

## 智生（Agent）能力

智生借鉴 Biomni 的「检索 → 计划 → 执行反馈」思路，但产品边界不变：确认计划后才冻结积分；人源 WGS / 单细胞 / 96 核租用保持关闭。

1. **检索选流程**：对话先对 `src/lib/pipelines/catalog.ts` 做词法检索（别名、关键词、参数模板），正则只作弱匹配兜底。
2. **失败回环**：Plot / Bulk RNA-Seq 失败后，可根据任务日志起草**修订计划**；再次确认才会预冻结。
3. **Know-How**：`data/knowledge/`（QC 标准、物种默认参数、报告清单、人类遗传资源）检索片段会写入回复与引用卡片。
4. **Plot 禁网沙箱**：`runPlotInSandbox` 限制作业目录、拦截 `fetch`、120s 超时；自由脚本 `refuseFreeExec` 未开放。

## 验证

```bash
npx prisma generate
npm test
```

评测用例在 `tests/agent-eval.test.ts`（RNA-Seq vs 画图、WGS 拒绝、失败→修订且不扣费）与 `tests/sandbox.test.ts`（路径逃逸 / 禁网 / 自由脚本拒绝）。

## 首期范围

- Plot Agent（禁网沙箱出 SVG）
- Bulk RNA-Seq（counts 直入差异分析 + 报告）
- 人源 WGS / 单细胞 / 96 核租用：目录灰显，不开放

## 计费

`1 积分 = ¥1 = 100 fen`。算力展示价 5 fen / 核时（¥0.05）。
