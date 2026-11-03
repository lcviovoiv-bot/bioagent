# 逐段语义映射工作队列（历史 1,415 子集）

> **已升级：** 最新计划是 750 资产 / 143 文档 / **2,415 分段** / **41 任务** / **1,686 工作项**。  
> 主队列改为 `section-task-links.json` + `execution-backlog.json`；本文件及 `section-mapping.json` 只是原 86 份报告的 1,415 段历史子集，不能当最新计划的完成状态。  
> 对账见 [LATEST_PLAN_RECONCILIATION_20261030.md](LATEST_PLAN_RECONCILIATION_20261030.md)。

本文件把 `research-coverage.json` 的 1,415 个正文分段变成可追踪的工作队列。**清单覆盖不等于语义裁决，也不等于实现或验收。**

## 状态

- 报告：86
- 分段：1,415
- `pending`：1,246
- `decided`：169
- 已裁决报告：三份试点（R38/R23/R29）+ Batch 1 五份 + Batch 2 的 R09
- Batch 2 其余四份（R07/R10/R11/R13）首次并行失败，改为逐个重试
- 当前 revision：`bff7cbd92dd6b0d412fc23de3a2c0865a8b1e739`

### R38 试点结果

| decision | 数量 |
|---|---|
| `mapped` | 22 |
| `corrected` | 2 |
| `duplicate` | 1 |
| `out_of_scope` | 10 |
| `needs_confirmation` | 2 |

R38 是第三方计费/技能/HPC 观察；22 段 mapped 只表示语义有对应任务，**不表示实现或验收通过**。2 段 corrected 已记录第 51 轮/第 5 轮订正；2 段仍需确认单账户分母与 6 项未闭合未知。

### R23 试点结果

| decision | 数量 |
|---|---|
| `mapped` | 8 |
| `corrected` | 1 |
| `duplicate` | 1 |
| `needs_confirmation` | 1 |
| `out_of_scope` | 0 |

R23 指向 T08/T09/T10/T11/T13/T25 与 A05/A06/A09；其中 1 段是纯标题，实质内容 7 段。corrected 段记录第 24 轮对私有包边界/import 名/HPC 工具面的订正；needs_confirmation 段涉及 `NEW-REA-DIGEST`、T12/T28 backlog 是否立号。

### R29 试点结果

| decision | 数量 |
|---|---|
| `mapped` | 13 |
| `corrected` | 6 |
| `duplicate` | 5 |
| `needs_confirmation` | 1 |
| `out_of_scope` | 2 |

R29 是上游开源 Biomni 的纯静态逆向；mapped 只表示语义可落到 T05/T06/T12/T13/T28，不能作为本项目运行或验收事实。6 处 corrected 全部对归档源码实核（hle `answer_type` 无效、`refrain_label` 未赋值、base_task 5 方法/非 ABC、4 类陷阱、resource 与飞轮无生成关系、飞轮→Eval1 无代码路径）。

新增 3 个验收（无现有 A01–A17 对应）：
- `ACC-NEW-EVAL-INTEGRITY`
- `ACC-NEW-CALIBRATION-ABSTENTION`
- `ACC-NEW-KNOWHOW-PROVENANCE`

未新增 task；这 3 个验收需要后续映射到 T28/T35/T11 或新任务。

### Batch 1 结果（5 报告 / 86 段）

| 报告 | 段数 | mapped | corrected | needs | out | dup |
|---|---:|---:|---:|---:|---:|---:|
| R01 GPU 契约 | 15 | 3 | 5 | 2 | 4 | 1 |
| R03 GPU 沙箱外联 | 17 | 7 | 4 | 0 | 5 | 1 |
| R04 HPC 私有源码 | 16 | 13 | 1 | 1 | 0 | 1 |
| R05 HPC 执行后端 | 21 | 17 | 3 | 0 | 1 | 0 |
| R06 HPC 提交链路 | 17 | 14 | 1 | 0 | 2 | 0 |

Batch 1 的 mapped 只表示语义可落到 T19/T20/T21/T22/T32/T37 等任务，**不代表实现或验收**。R04 的 16 个私有镜像 registry/namespace/许可仍缺证；R06 的 11 态状态机订正已保留。

### 试点 schema 说明

R38 使用 `report/sections` 结构，R23 使用 `report_path/report_sha256/sections`。聚合脚本已兼容两种；**section-mapping.json 是唯一规范队列**，pilot 文件只作证据附件。

## 决策值

| decision | 含义 |
|---|---|
| `pending` | 尚未逐节裁决 |
| `mapped` | 已映射到实现任务 + 验收 |
| `corrected` | 被后续报告订正，已记录修正关系 |
| `duplicate` | 与已映射段落重复，需给出等价证据 |
| `out_of_scope` | 明确不在本项目范围，需给出理由 |
| `needs_confirmation` | 来源/语义无法确认，保留在范围内 |

## 规则

1. 每段必须保留 `id / start_line / end_line / text_sha256`，不得用摘要替代全文。
2. `mapped` 必须有非空 `task_ids` 或 `acceptance_ids`，并附证据路径。
3. `corrected` 必须写 `correction_of`，并指向订正报告/段落。
4. `out_of_scope` 必须写 `notes` 说明原因，不能静默丢弃。
5. `needs_confirmation` 不能算完成；第 90 轮来源未确认项继续保留。
6. 不同提交的证据不能混算：`2169373b` 的天河结果不能计入 `bff7cbd9`。

## 文件

- `section-mapping.json`：1,415 段工作队列
- `research-coverage.json`：750 资产 / 86 报告 / 1,415 段清单
- 校验脚本：`E:\ResDomain\audit_20261029\check_section_mapping.py`

## 建议顺序

1. 先映射 A1/模型账本、运行隔离、科研闭环三组报告。
2. 再映射工作台/文件、后台/产品、发布验证。
3. 每完成一份报告，更新 `decided` 计数并跑校验。
4. 全部 `pending` 清零后，才允许讨论“逐段落实完成”。

## 当前边界

- 本队列是**本地生成**，尚未 commit / push。
- 0 段已裁决；不能把本文件当作实现完成或验收完成。
