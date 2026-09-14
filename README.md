# BioMaster · 智生云算

一站式 AI 驱动的自动化生信分析平台（仓库：`lcviovoiv-bot/BioMaster`）。用户与 **智生** 对话、上传数据、确认分析计划后，积分预冻结并调度计算（首期 Local/Mock；天河新一代 `yhbatch` 模板见 `pipelines/submit_rna_seq.yhbatch.sh`）。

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

对话默认走 DeepSeek（`.env` 里的 `LLM_API_KEY` / `DEEPSEEK_API_KEY`）。未配置 Key 时智生回退到规则回复。计划卡片与扣费仍由系统规则生成，模型只负责口播，不能编造价格或声称已提交超算。

- 演示登录：`13800138000` / `demo1234`（中南大学 · 林研，钱包 200 积分）
- 工作台：左智生对话 · 中文件与计划确认 · 右任务账单与结果图
- 钱包 `/wallet` · 运维 `/ops`

未确认计划不会扣费。完成后按实际核时 + Token **多退少补**。欠费熔断不会把可用余额清零。

## 首期范围

- Plot Agent（禁网沙箱出 SVG）
- Bulk RNA-Seq（counts 直入差异分析 + 报告）
- 人源 WGS / 单细胞 / 96 核租用：目录灰显，对话会说明即将上线

## 计费

`1 积分 = ¥1 = 100 fen`。算力展示价 5 fen / 核时（¥0.05）。
