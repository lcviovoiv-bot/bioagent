# BioGenius · 智生云算

**BioGenius: AI-Driven Bioinformatics Agent Platform**  
**智生：AI 智能体驱动的生信分析平台**

一站式 AI 智能体驱动的自动化生信分析平台（仓库：[lcviovoiv-bot/BioGenius](https://github.com/lcviovoiv-bot/BioGenius)）。用户与 **智生** 对话、上传/登记数据、确认分析计划后，积分预冻结并调度计算。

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

## 数据接入（TB 级最优方案）

| 场景 | 做法 |
|------|------|
| **最优**：数据已在 Server/超算 | CLI / 工作台 **登记绝对路径**（`hpc:///...`），不搬字节，任务就近读 |
| **兜底**：必须进平台对象存储 | `biogenius sync` 流式直传（不经网页表单、不经 Next 内存） |
| 小文件 counts/metadata | 网页上传，**≤50MB** |

```bash
# 登录（凭证写入 ~/.biogenius/config.json）
npm run biogenius -- login --phone 13800138000 --password demo1234

# 1) 就近计算：只登记路径
npm run biogenius -- dataset register-path /data/wgs/sample_R1.fastq.gz

# 2) 必须上传时：直传对象存储
npm run biogenius -- dataset create --name cohort-A
npm run biogenius -- sync ./fastq --dataset <dataset-id>

npm run biogenius -- dataset list
```

默认 `OBJECT_STORE=local`（落盘 `blobs/object-store/`）。生产可切 S3/OSS 兼容存储（同 CLI 契约）。

## 首期范围

- Plot Agent（禁网沙箱出 SVG）
- Bulk RNA-Seq（counts 直入差异分析 + 报告）
- **BioGenius 多智能体**：单细胞 / ChIP-seq / Hi-C 等由 Plan Agent 起草，确认后 Execute + Debug + Check。人源 WGS/WES 仍因合规不开放。96 核租用即将上线。
- 完整 FASTQ 工具链（bwa、macs 等）需在运行 BioGenius 的环境自行安装；网关会记录 Debug/Check 结果。

## 计费

`1 积分 = ¥1 = 100 fen`。算力展示价 5 fen / 核时（¥0.05）。BioGenius 任务按次预估冻结。
