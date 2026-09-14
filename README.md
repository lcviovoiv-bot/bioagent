# BioGenius · 智生云算

**BioGenius: AI-Driven Bioinformatics Agent Platform**  
**智生：AI 智能体驱动的生信分析平台**

一站式 AI 智能体驱动的自动化生信分析平台。用户与 **智生** 对话、上传数据、确认分析计划后，积分预冻结并调度计算。

内置 Plan / Execute / Debug / Check 多智能体引擎（Patterns 论文实现），源码在 `vendor/biogenius/`。

## 本地运行

```bash
cp .env.example .env   # 填 LLM_API_KEY
npm install
python3 -m venv vendor/biogenius/.venv \
  || (python3 -m pip install --user virtualenv && python3 -m virtualenv vendor/biogenius/.venv)
vendor/biogenius/.venv/bin/pip install -r integrations/biogenius/requirements.txt
npx prisma generate
npm run db:reset
npm test
npm run biogenius:gateway   # :43128 Plan/Execute/Debug/Check
npm run dev                 # :43127 工作台
```

打开 http://127.0.0.1:43127

- 演示登录：`13800138000` / `demo1234`（中南大学 · 林研，钱包 200 积分）
- 工作台：左智生对话 · 中文件与计划确认 · 右任务账单与结果图
- 钱包 `/wallet` · 运维 `/ops`
- BioGenius 网关健康检查：http://127.0.0.1:43128/health

未确认计划不会扣费。完成后按实际核时 + Token **多退少补**。欠费熔断不会把可用余额清零。

对话默认走 DeepSeek（`.env` 里的 `LLM_API_KEY` / `DEEPSEEK_API_KEY`）。未配置 Key 时智生回退到规则回复。计划卡片与扣费仍由系统规则生成。

## 首期范围

- Plot Agent（禁网沙箱出 SVG）
- Bulk RNA-Seq（counts 直入差异分析 + 报告）
- **BioGenius 多智能体**：单细胞 / ChIP-seq / Hi-C 等由 Plan Agent 起草，确认后 Execute + Debug + Check。人源 WGS/WES 仍因合规不开放。96 核租用即将上线。
- 完整 FASTQ 工具链（bwa、macs 等）需在运行 BioGenius 的环境自行安装；网关会记录 Debug/Check 结果。

## 计费

`1 积分 = ¥1 = 100 fen`。算力展示价 5 fen / 核时（¥0.05）。BioGenius 任务按次预估冻结。
