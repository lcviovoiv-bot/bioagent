# 上游 GA 项跟进清单（2026-11-28）

上游 11-20 之后的一次重新部署，把一批模型与 HPC 工具从内部面推到了 GA。这份清单只回答一件事：**哪些现在就该跟，哪些明确不跟，理由是什么**。

证据来源：`E:/biomni-dive-20261128/reports/INCREMENT-20261128.md` §5，机读增量在 `evidence/hpc-tools-delta.json` 与 `evidence/model-catalog-delta.json`（两侧同为首页壳层 chunk，同口径对比）。

## 1. 就绪度判定

上游前端的 HPC 工具目录条目带 `availability` 字段，取值三态：

| 取值 | 含义 | 本轮数量 |
|---|---|---|
| 字段缺省 | 已 GA | 7（本次新增） |
| `dev` | 开发中，未对外 | 2（GROMACS 两条） |
| `dev_and_prod` | 双环境并存 | 4（既有：BioEmu2、GigaPath-Flash、GigaTIME-Flash、Syntheseus+RetroChimera） |

**GROMACS 两条是 `dev`，所以本轮不接**：目录总数 61 → 66，其中 `gromacs-cpu`/`gromacs-gpu` 明确标 `dev`，文案也已写明"one GPU + checkpoint 续跑"，属于未定型能力。等它转 GA 再跟，避免按 dev 语义写死参数。

## 2. 该跟的 7 项

### 2.1 HPC 工具（3，均 GA）

| hpcToolId | 显示名 | 类别 | 说明（上游原文要点） |
|---|---|---|---|
| `openmm-cpu` | OpenMM (CPU) | Drug Discovery | AmberTools + OpenFF 建系与参数化，CPU 上跑能量最小化 |
| `openmm-gpu` | OpenMM (GPU) | Drug Discovery | GPU 上跑 MD，Amber / OpenFF 力场，支持 ML/MM 势 |
| `opendde` | OpenDDE | Structure Prediction | 全原子结构预测，覆盖蛋白 / DNA / RNA / 配体及复合物，含抗体-抗原 checkpoint |

### 2.2 模型（4，均在新模型选择器里，无删除无改名）

| model id | 显示名 |
|---|---|
| `gemini-4-neon-low` | Gemini 4 Neon Low |
| `gemini-4-neon-medium` | Gemini 4 Neon Medium |
| `gemini-4-neon-high` | Gemini 4 Neon High |
| `gemini-4-neon-xhigh` | Gemini 4 Neon XHigh |

选择器总数 45 → 50，另有一个 `tinker/inkling-2-small-high`（Tinker 采样 checkpoint 专用，随 checkpoint 功能一起，不在本清单）。

## 3. 为什么这批没有直接写进代码

`src/lib/agent/biomni/a1-capabilities.ts` 的边界声明里有一条硬约束：**明确不复刻 GPU / data-lake / external lists**。A1 沙箱用 `--unshare-net` 挂载只读树，GPU 类工具在本项目运行时根本无法执行。把 `openmm-*` / `opendde` 写进能力边界，会变成"列了但不能跑"的假声明——这正是该文件开头禁止的做法（"A tool being listed as importable is not evidence that a particular function ran successfully"）。

因此本轮的处理是：

- **工具侧**：只登记在本清单，不进入 `A1_TOOL_CATALOG` / `a1-capabilities` 的可执行边界；它们在上游是 `toolType:"hpc"` 的远端算力工具，不是本地 Python 函数。
- **模型侧**：`gemini-4-neon-*` 属于上游模型选择器目录，我方 `/v1` 的 `model` 是**档位**（standard/fast/max/adaptive）而非具体模型名，映射由 `BIOAGENT_MODEL_*` 环境变量决定；因此"跟"的方式是部署时把 `BIOAGENT_MODEL_ADAPTIVE` 等指到等效模型，不是在代码里加四个字符串。
- **`adaptive` 本身**：已进 `/v1` 白名单（`src/lib/api-keys/task-input.ts`、`src/lib/agent/biomni/model-tier.ts`），但只做"接受 + 按档位解析"，不做逐消息重选；`model-tier.ts` 的头注释已写明这条边界。

## 4. 触发复查的条件

1. `gromacs-*` 的 `availability` 从 `dev` 变为缺省 → 回来读这一页，按 GA 语义补。
2. 上游文档站出现 OpenDDE / OpenMM 的独立页（当前只有目录文案）→ 需要重新核对参数面。
3. 我方若决定引入 GPU 远端算力（当前明确不做）→ `a1-capabilities.ts` 的边界声明必须先改，否则新工具无处安放。

## 5. 复跑

```bash
# 两侧同时抓首页壳层，再按 hpcToolId 与 model id 求差
# 基线（2026-11-20）：biomni-dive-20261120/snapshots/20261120/frontend/app/2132-*.js（HPC）、5315-*.js（模型）
# 本轮（2026-11-28）：biomni-dive-20261128/snapshots/app-20261128/7100-*.js（HPC）、3707-*.js（模型）
```

抓取脚本与哈希清单见 `E:/biomni-dive-20261128/snapshots/manifest-20261128.json`。
