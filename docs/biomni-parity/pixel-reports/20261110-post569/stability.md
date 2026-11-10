# 像素 + DOM 对比报告

- 生成时间：2026-11-10T02:44:11.344Z
- 基线目录：`E:\ResDomain\_parity\_scratch\b1\current-final\out`
- 当前目录：`E:\ResDomain\_parity\_scratch\b1\run3\out-run3`
- 判定阈值：像素差 ≤ 2%；单像素阈值 30（sum）
- 判定：**PASS**（1/1 个 state 通过）

| 视口 | 状态 | 像素差 % | DOM 文本 | 控件 | 环境 | 判定 |
|---|---|---:|---|---|---|---|
| desktop-1680x1050 | pipelines.tab-pipelines | 0 | 一致 | 一致 | 一致 | PASS |

## 捕获环境

- 当前侧浏览器：Chrome/131.0.6778.33
- 基线侧浏览器：Chrome/131.0.6778.33
- 当前侧 capture-summary 浏览器：Chrome/131.0.6778.33

## 运行说明

- self-stability: aligned PipelinesView, same state captured twice in the same image/container settings

## 阈值来源

- 像素差 ≤ 2%，同时 DOM 文本与控件数量完全一致：`docs/biomni-1to1-agent-handoff-20261109.md` §4.3。
- 单像素阈值 30（sum RGB）：沿用 `docs/biomni-parity/PIXEL-DIFF-20261106.md` 的既有做法。

> 只满足像素差或 DOM 任一项不算通过；两项必须同时满足。
