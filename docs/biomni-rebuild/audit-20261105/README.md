# Biomni 源码与运行证据审查 · 2026-11-05

本目录归档针对 BioGenius 固定提交 `614f223784f3dc48daa777192fe4237ca8aca1b7` 的审查资料。

- [还原执行计划](EXECUTION-PLAN.md)与[原有 41 项执行合同](41-task-execution-contracts.md)
- [A1 注册失败修复方案](A1-REGISTRATION-RECOVERY.md)与[核心源码审查](core-source-review.md)
- [主要发现](FINDINGS.md)与[产品源码审查](product-source-review.md)
- [159 篇报告索引](report-reading-index.json)、[早期报告记录](early-review.json)及[增量审读](incremental-review.md)
- [固定源码资产清单](fixed-source-inventory.json)、[上游函数索引](upstream-functions.json)及[工具实施工单](tool-execution-workitems.json)
- [离线验签复现](a1-verifier-repro/a1-binding-v2.test.ts)。在本目录运行 `node --test a1-verifier-repro/a1-binding-v2.test.ts`。

生成脚本保留原本地路径，以记录审查时的生成环境。实施工单中的历史状态与已验证结果分别记录。
