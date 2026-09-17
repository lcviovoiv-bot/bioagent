---
id: spatial-st-hierarchy
title: 空间伞 hub 与 ST 专精层级
tags: [spatial, st-agent, spatial-agent, visium, xenium, 空间转录组, hub, 编排, 探索]
---

# 空间伞 hub 与 ST 专精层级

智生云算把空间相关能力拆成两层，避免「一个大黑盒」：

| SKU | 角色 |
| --- | --- |
| `spatial-agent-v1` | 伞 hub：假说合成 + 宽编排（neighbors → domains → viz/comm） |
| `st-agent-v1` | ST 专精子节点：Visium / Xenium 等工作流；父 hub 为 spatial-agent |

## 探索时怎么用

- 问「空间与单细胞如何互补」→ 先谈设计与假设，不必立即冻结作业
- Visium / Xenium 专精 → 倾向 `st-agent-v1`（父→子层级会在计划 UI 展示）
- 宽假说 / 多模态空间 → 倾向 `spatial-agent-v1`

## 诚实边界

- 目录可点 ≠ 本机已装 Squidpy / spatial-r
- Gateway **逐步 parent→child delegate 尚未全接线**；UI 与 stub 已展示层级
- 真算需 `sc-base` / `spatial-r` 等环境；未确认不扣计算费
