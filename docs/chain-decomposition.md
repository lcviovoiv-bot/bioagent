# Chain decomposition（自然语言 → 多 Skill 链）

BioGenius /workbench 支持用一句自然语言描述复杂课题，系统自动匹配 **canonical chain template**，起草包含多个 FI SKU 步骤的分析计划，无需用户记忆 10+ skill 名称。

## 触发方式

在智生云算 workbench **对话栏**输入研究问题，例如：

```text
帮我分析肺癌空间单细胞数据，找出免疫抑制微环境并寻找潜在生物标志物
```

系统会：

1. `decomposeQuery()` 检测多域意图（spatial + TME + biomarker + 肺癌等）
2. 匹配 `lung-cancer-tme-demo` 模板（见 `src/lib/agent/chain-templates.ts`）
3. 起草 **draft plan**，主 hub 为 `tme-immune-v1`，步骤列表展示全部 Skill 标签
4. 计划参数附带 `chainSteps` / `chainTemplateId` / 模板版 `plan`

**确认 + 积分冻结** 仍为硬门：未点击「批准进入逐步编排」不会扣费、不会 Execute。

## 模板一览

| templateId | 主 hub SKU | 典型触发词 |
| --- | --- | --- |
| `lung-cancer-tme-demo` | `tme-immune-v1` | 肺癌 + 空间/单细胞 + TME/标志物 |
| `spatial-tme` | `tme-immune-v1` | 空间 + 微环境/免疫/标志物 |
| `spatial-only` | `spatial-agent-v1` | 多域空间组学（需 ≥2 域信号） |
| `scrna-only` | `scrna-seq-v1` | 多域单细胞（需 ≥2 域信号） |

简单单点请求（如「画火山图」）仍走 `selectPipelineFromQuery()` 单 hub 路由。

## 肺癌 canonical 链（11 步）

绑定 FI SKU，顺序与用户叙事一致：

```text
data-io → spatial QC → deconv → domains → neighbors → statistics → communication
  → sc annotation → TME profiling → biomarker → visualization
```

对应 SKU 包括 `spatial-tx-v1`、`spatial-deconv-v1`、`spatial-stats-v1`、`spatial-comm-v1`、`sc-annotation-v1`、`tme-immune-v1`、`plot-pro-v1` 等。

## 执行与 L3/L4 门禁

确认后，若计划含 `chainSteps` 且 hub 属于逐步编排流程（`spatial-agent-v1` / `tme-immune-v1` / `biogenius-v1`）：

- 适配器切换为 **biogenius**，向 gateway `/plan` 提交 **template-first** PLAN（`chainSteps` 字段）
- Gateway **不** 让 LLM 发明步骤，仅写入绑定 SKU 的 PLAN.json
- 仍逐步经过 **Execute → Debug → Check**（`src/lib/hpc/orchestration.ts`）

## 源码锚点

| 模块 | 路径 |
| --- | --- |
| 模板定义 | `src/lib/agent/chain-templates.ts` |
| 复杂度检测 | `src/lib/agent/decompose-query.ts` |
| Draft 计划 | `src/lib/agent/engine.ts` |
| Gateway 绑定 | `integrations/biogenius/gateway.py` `/plan` + `chainSteps` |
| 作业确认 | `src/lib/hpc/jobs.ts` |
| 测试 | `tests/chain-decompose.test.ts` |

## 与 `SPATIAL_PIPELINE_ORDER` 的关系

`spatial-only` / 肺癌链的空间段复用 `analysis-chain.ts` 中的 `SPATIAL_PIPELINE_ORDER` 定义；肺癌 demo 在用户叙事顺序上插入 **deconv 侧车**、**sc 注释** 与 **TME/biomarker** 节点。
