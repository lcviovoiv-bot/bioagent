---
id: lung-tme-exploration
title: 肺癌 TME 探索清单（非金样结论）
tags: [lung, tme, 肺癌, 微环境, 免疫, 空间, 单细胞, 探索, 假设, biomarker]
---

# 肺癌 TME 探索清单（非金样结论）

本篇是**假设与流程清单**，不是已验证的生物标志物结论，也不是天河金样。

## 常见探索问题（可先讨论再升级草案）

1. 免疫抑制微环境如何用 **单细胞组成 + 空间邻域** 描述？
2. 冷 / 热 / 排斥表型是否需要 **bulk 免疫组成** 与空间分布交叉核对？
3. 候选标志物应先定 **可复现的 QC 与对照设计**，再谈差异基因名单

## 平台对应（演示链）

- 自然语言多域课题 → 模板 `lung-cancer-tme-demo`（主 hub `tme-immune-v1`）
- 确认后才走 Plan→Confirm→Exec→Debug→Check；Check 失败须修订并再确认
- 本地 / mock 可演示编排壳；**真 Scanpy/Squidpy 步依赖 conda Phase**，未装则勿宣称科学结果

## 勿声称

- 勿把 stub / needs_env 交付包说成临床可用标志物
- 勿在无确认时声称已提交超算或已扣费
