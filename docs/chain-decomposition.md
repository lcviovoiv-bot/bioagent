# Chain decomposition（自然语言 → 多 Skill 链）

BioGenius workbench 支持用一句自然语言描述复杂课题，系统自动匹配 **canonical chain template**，起草包含多个 FI SKU 步骤的分析计划。

## 触发方式

在智生云算 **对话栏**输入研究问题，例如：

```text
帮我分析肺癌空间单细胞数据，找出免疫抑制微环境并寻找潜在生物标志物
```

系统会：

1. `decomposeQuery()` 检测多域意图
2. 匹配模板（如 `lung-cancer-tme-demo`）
3. 起草 **draft plan**，步骤按 **scRNA / Spatial / TME** 分组展示
4. 参数含 `chainSteps`、`chainGroups`、`parentSku` / `delegateSku`

**确认 + 积分冻结** 仍为硬门。

## P1 取长补短（已实现）

| 建议 | 落地 |
| --- | --- |
| Mapping vs Deconv | `spatial-deconv-v1` params `mode=mapping\|deconv`；计划标签区分 #19 / #22 |
| QC 子步骤 | Plan 展示 `io → qc → normalize`（`spatial-tx-v1`）；scrna #14+#16 双 QC 角色 |
| spatialagent → stagent | Visium/Xenium → `parentSku=spatial-agent-v1`, `delegateSku=st-agent-v1` |
| 混淆对路由 | CellPhoneDB→`cell-comm-v1`；COMMOT→`spatial-comm-v1`；Bulk2Single→`bulk-bridge-v1`；RCTD→`spatial-deconv-v1` |
| Plan UI 分组 | `chainGroups` + `chainStepsByGroup` in plan params；PlanPane 渲染分组 |
| Template-first PLAN | gateway `/plan` + `chainSteps`；LLM 不发明步骤 |

## 模板

| templateId | 主 hub | 典型触发 |
| --- | --- | --- |
| `lung-cancer-tme-demo` | `tme-immune-v1` | 肺癌 + 空间/单细胞 + TME/标志物 |
| `spatial-tme` | `tme-immune-v1` | 空间 + 微环境/免疫 |
| `spatial-only` | `spatial-agent-v1` | 多域空间；Visium 时 delegate `st-agent-v1` |
| `scrna-only` | `scrna-seq-v1` | 多域单细胞 |

## 层级说明（spatial-agent / st-agent）

- **spatial-agent-v1**：宽编排 + 假说合成（`CHAIN_HUBS.spatial`）
- **st-agent-v1**：ST 专精工作流；catalog `PIPELINE_PARENT_HUB` 指向伞 hub
- **计划 UI**：目录点选 / retrieve 起草时也会写入 `parentSku` / `delegateSku` + `gatewayDelegateNote`（见 `hubHierarchyParams`）
- **Gateway 缺口（仍未全接线）**：
  - `/execute-step` 尚未按 parent→child 把 spatial-agent 步真实委派给 st-agent runner
  - 逐步 meta 里的 delegate 进度与 FI `codegen: STAgent` 差异仍依赖 stub / 文档诚实说明
  - 不破坏现有 spatial-only 模板；缺 env 时保持 needs_env / stub，不伪造天河

## 源码

| 模块 | 路径 |
| --- | --- |
| 模板 | `src/lib/agent/chain-templates.ts` |
| 分解 | `src/lib/agent/decompose-query.ts` |
| 混淆对 | `src/lib/agent/routing-hints.ts`, `src/lib/pipelines/intents.ts` |
| Hub 参数 | `src/lib/pipelines/hub-hierarchy.ts` |
| Draft | `src/lib/agent/engine.ts` |
| UI | `src/components/workbench/PlanPane.tsx` |
| Gateway | `integrations/biogenius/gateway.py` |
| 测试 | `tests/chain-decompose.test.ts` |
