# 文档矛盾清理记录（2026-11-10）

对应审计 `_plan_status_20261110.md` §4 的 9 条过时/矛盾声明。审计基线是
`origin/main` @ `513d1b86`；本次清理基于 `974c624f`，只改文档与 manifest 生成脚本里的
陈述，产品代码未动。逐条给出 `git` 证据；无法用仓库内证据闭合的写明"未验证"。

## 1. 九条逐一处理

| # | 过时声明 | 修正后 | git 证据 |
|---|---|---|---|
| 1 | `api.public` 24 个操作只实现 18 个（方案 §1.4/§4、`MANIFEST-20261110-COMPARISON.md`、`FLAGS-35-MAP.md`） | 24/24 已实现；manifest 为 24 `partial` / 0 `missing` | `453874be`（#551）补齐 6 个操作并新增 `tests/public-api-openapi-contract.test.ts`；`f8c7a59c`（#576）重生成 manifest；本次生成输出 `api.public 24 partial / 0 missing` |
| 2 | `BiomniWorkbench.tsx` 3,393 / 3,491 行未拆分（方案 §1.4、手册 §1.2/§WP5） | 42 行 barrel（37 行非空）+ `task/` 五文件 | `f2adc18b`（#565）：该文件 3,428 → 42 行（`--numstat` 为 +40 / −3426），`task/{TaskShell,ChatColumn,TaskDock,TaskComposer,TaskTrace}.tsx` +3,565 行 |
| 3 | handoff §1.2 的 rail 100px、侧栏 280/470px、聊天列 760、dock 488 | rail 60px、sidebar 320px、task 66%/34%（min 250/200）、compute/notes 默认折叠 | `513d1b86`（#569）新增 `src/components/workbench/biomni/layout-spec.ts`；`ec9f9b70` 新增 `tests/biomni-layout-lock.test.ts`；`ac609623` 把同一冻结写进 `AGENTS.md` |
| 4 | 方案 §1.4 WP5"一张对比结果都没有" | 已有 3 态像素报告（0/3 通过），早于 #569，数字不代表当前树 | `f5c82033`（#568）：`docs/biomni-parity/pixel-reports/20261110/report.{json,md}`，10.76% / 11.73% / 51.53% |
| 5 | `CI-THROUGHPUT-20261110.md` §3 把 workflow 改动记成 PR #545 | PR #547；实际提交为 `ba0e5cbc`（#550），`79a215bf` 是空合并提交；#545 是 cloud-drive eye 预览 | `git show --stat 79a215bf` 无文件；`git show ba0e5cbc -- .github/workflows/agent-guards.yml` 含 `paths:`/`schedule:`/`cancel-in-progress`；`git show -s d3d48aa9` = Merge PR #545 |
| 6 | `HEAD-VERIFY-20261110.md` 标题泛称"main HEAD 构建与测试验证" | 标题限定 `d40ff4de6..79a215bf3`，并加"不覆盖 513d1b86 / 当前 HEAD"的范围更正 | `1d64b767`（#559）的标题即 `d40ff4de6..79a215bf3`；该文件 §2 的 SHA 表只列到 `79a215bf3` |
| 7 | 方案 §2 硬规则 1"A2 通过之前不得合并任何功能 PR"与合并历史矛盾 | 规则保留，下面加"执行记录"：A2 未通过期间已合并 9 个 B 阶段 PR | `453874be` #551、`f5dc83f5` #552、`c38af0a4` #553、`993c1895` #555、`77b5a68b` #556、`2022418c` #557、`f2adc18b` #565、`f2770819` #566、`2d833e34` #567 |
| 8 | `A1-KERNEL-FORMALIZATION-20261109.md:519` 的 `divergent-ux` 仍未在 manifest 落账 | manifest 已有 `kernel.a1.solution-display-last-block`（`status=full`，`divergence=divergent-ux`，备注上游 first-match 写法） | `d635de22`（#548）改 `a1_kernel_adapter.py::_solution_text` 并加 `test_a1_kernel_isolation.py` Q5 用例；`scripts/biomni-parity-manifest.mjs` 生成该行，本次 `MANIFEST-20261110.json:3430` 起可查 |
| 9 | `WP7-FEATURE-AUDIT-20261109.md` WP7-b 写 19/24、WP7-f 写"执行器未接" | WP7-b 24/24（#551）；WP7-f 执行器 #536 + UI #553；顺带修正同表 WP7-a/h/j/l 的同类过时缺口 | `453874be` #551、`6aba2f45` Merge #536、`c38af0a4` #553、`993c1895` #555、`2022418c` #557、`2d833e34` #567；`6efdc051`/`60552cf4` 为 #534/#535 选择器接线 |

## 2. 验收：manifest 连跑两次哈希一致

在 `_wt/doc-cleanup-20261110` 上执行两次：

```powershell
node scripts/biomni-parity-manifest.mjs
Get-FileHash docs/biomni-parity/MANIFEST-20261110.json -Algorithm SHA256
node scripts/biomni-parity-manifest.mjs
Get-FileHash docs/biomni-parity/MANIFEST-20261110.json -Algorithm SHA256
```

两次 SHA-256 完全相同（3 个生成物都一致）：

| 文件 | SHA-256 |
|---|---|
| `docs/biomni-parity/MANIFEST-20261110.json` | `AD12EE8D9A3349ED4625D29EFCF641553879663457A431CE1C223871B1CADD15` |
| `docs/biomni-parity/MANIFEST-20261110-COMPARISON.md` | `7EF2E0E945FE8C842107935080D0FF3AA1B07EFBDD7166C0411D60E321762184` |
| `docs/biomni-parity/FLAGS-35-MAP.md` | `A39A765F0400864C54DF72E82BBC9D83298F2A988505B1539A2CA9484FC888A3` |

生成摘要：`rows 1756`、`full 123 / partial 980 / missing 516 / fail-closed 131 / n/a 6`、
`api.public 24 partial / 0 missing`、`kernel.a1 13` 行。与本次改动前的 1,755 行相比，
多出的一行就是 `kernel.a1.solution-display-last-block`。

## 3. 未处理 / 残留

1. **`HEAD-VERIFY-20261110.md` 正文编码仍是乱码。** #559 写入时把 UTF-8 中文按 GBK
   解码后再存成 UTF-8，回退会丢 387 个字符（`?`），无法机械还原。本次只改了标题并加了
   范围更正段；正文内容与乱码保持原样。修复需要单独 PR 重写全文，不能在"低风险清理"里做。
2. **更早的 11-09 快照文档未改。** `docs/biomni-1to1-execution-plan-20261109.md`、
   `docs/biomni-rebuild/PARITY-REMAINING-20261109.md`、`rea-20261109/.../STATES.md`
   仍保留当时的 3,491 行 / rail 100px 等数字；它们是带日期的快照，不是当前状态声明。
   方案 §1.4 同样只更新了 §4 涉及的 WP5/WP7 行，WP1/WP3/WP4/WP6 仍是 11-09 快照
   （这些任务的最新状态见审计 §1，不在本次 9 条内）。
3. **`_plan_status_20261110.md` 不在 git 仓库内**（位于 `D:\Bioserver` 根），本次未改，
   保留为审计原件。
