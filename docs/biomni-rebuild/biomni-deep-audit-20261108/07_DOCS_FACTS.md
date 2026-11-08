# 文档事实表：限额、计费、模型、并发

> 51 篇文档此前只做过"是否变化"的比对，没有做事实抽取。本表把可执行数字挑出来，并标出处。

## 语料

| 区块 | 页数 |
|---|---:|
| `api-reference/pages/`（每个 API 操作一页） | 24 |
| `features/` | 10 |
| `api/`（认证、错误、限流、4 篇 recipes） | 8 |
| `support/` | 4 |
| 顶层（intro/quickstart/prompt/FAQ/pricing） | 5 |

## 硬事实

| 事实 | 值 | 出处 |
|---|---|---|
| 单文件上传上限 | **10 GB**（超过联系支持） | `faq.md` |
| API 并发任务上限 | **10 个 task 同时运行** | `api/rate-limits.md`、`api/recipes/batch-analysis.md` |
| 写类端点限流 | 60 次/分（建 task、发消息、review） | `api/rate-limits.md` |
| 取消/删除限流 | 120 次/分 | 同上 |
| 上传三段限流 | 300 次/分 | 同上 |
| 下载限流 | 300 次/分 | 同上 |
| 其余 GET | 600 次/分 | 同上 |
| API 计划要求 | **Pro / Team** | `api/authentication.md` |
| API 计费 | 预付费余额，不动每日额度；余额空 → `400 payment_required` | 同上 |
| 超限错误 | `429 rate_limit_error` + `retry-after` | `api/rate-limits.md` |
| Pro 日额度 | **Free 的 10 倍** | `pricing-faq.md` |
| 免费档超限 | 队列等待次日重置（可能降速/暂停） | `faq.md`、`app/pages/settings.txt` |
| 模型档 | **Standard / Fast / Max**，部分工作区有 Custom | `features/models-and-compute.md` |
| 计算形态 | 隔离云工作区；可加 CPU/高内存/GPU 机器；支持 nf-core 流水线 | 同上 |
| Pro 价格 | $100/月；学术 $50/月 | `pricing-faq.md` |
| Team 价格 | $100/seat/月；学术席位 $50/月 | `pricing-faq.md` |
| 席位按比例计费 | 例：第 10 天加 1 席 ≈ 21/30×$100=$70；第 25 天 ≈ 6/30×$100=$20 | `pricing-faq.md` |

## 三个跨文档一致性检查

1. **并发 10** 在 `rate-limits`、`recipes/batch-analysis` 两处一致，且 recipe 补充了"每个 study 一次只跑一个 task"。
2. **价格**在 `pricing-faq` 与 `app/pages/settings.txt`、`workspaces_new.txt` 三处一致（$100 / $50），但**年付 $83.34 只在应用里出现**，文档只说"支持年付"。
3. **模型档**在文档、应用首页（"自动 / Standard"）、bundle 的 `SHOW_MODEL_SELECTOR` 三处呼应。

## 营销页的定位表述（`phylo-biomni/phylo-bio-biomni.md`）

- **自我定位**："the first Integrated Biology Environment (IBE)"——不是"AI 助手"，而是"研究工作区"（文献、实验设计、数据分析、结果解释、下一步计划）
- **目标用户**：bench scientist、计算生物学家、生物信息工程师、转化研究者、生命科学 R&D 团队
- **与开源 Biomni 的关系**：同一研究血统；开源是"可自托管/定制"的社区代码，Lab 是"托管环境 + 协作 + 弹性基础设施 + 持续更新能力"
- **可复现性承诺**：引用原始文献；保留工具、代码、方法、执行细节，供第三方复核与重跑
- **企业版**：专属基础设施、定制 agent、高级安全、优先支持，可接企业内部数据与工具

这四条与文档页、API 字段（`Message.ai_disclosure`、`Task.reviews`）能对上；"IBE"是产品叙事里最值得注意的新词。

## 文档没写的（缺口）

- **文件/结果保留期**：未找到明确的"结果保留 N 天"表述；`faq` 只讲上传上限与用量
- **API 版本策略**：`openapi` 是 `0.1.0`，但无 changelog/弃用策略页
- **SLA / 可用性**：未找到
- **单 task 超时**：文档未给；只在 API schema 里见过 `expires_at`（上传）

这些缺口不是"没找到入口"，而是文档本身没有承诺；对外做集成时应按"未承诺"处理。

## 复现

```powershell
python extract_all.py    # data/docs-facts.json：51 页的 rate/size/price/limit 命中行
```
