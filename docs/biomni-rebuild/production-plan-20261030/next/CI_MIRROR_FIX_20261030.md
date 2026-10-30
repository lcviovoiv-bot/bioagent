# CI mirror 修复（2026-10-30）

## 根因

main `d2bebf3c` 的四个 workflow 在 checkout 失败：

```text
git fetch origin +d2bebf3c...:refs/remotes/origin/main
fatal: git upload-pack: not our ref d2bebf3c...
```

本地 mirror 仍停在 `f9764eb6`，没有 `d2bebf3c`。

## 修复

```text
git --git-dir=E:\ResDomain\_ci\mirror\BioGenius.git fetch origin +refs/heads/main:refs/heads/main
mirror main -> d2bebf3c
```

同时补取 PR #362 merge ref：

```text
refs/pull/362/merge -> 9a2f19106d27cfa4fb8ff15c0a63edf1b1f06a7a
```

## 重跑

对 `d2bebf3c` 重跑：

- agent-guards `41021394436`
- sku-matrix `41021394411`
- public-brand `41021394512`
- ci `41021394508`

结果：

- public-brand：**Succeeded**
- sku-matrix：in_progress
- agent-guards：queued
- ci：queued

## 仍阻塞

- `biomni-integration`：GitHub-hosted 仍因 spending limit/额度失败（0 steps）
- 其余 workflow 需等 sku/agent/ci 完成
- 只有同一 SHA 全部通过才算 exact-head 绿

## 边界

- 这是 CI 基础设施修复，不是代码测试通过
- public-brand 成功只覆盖该 workflow
- 其他失败/排队不能算通过
