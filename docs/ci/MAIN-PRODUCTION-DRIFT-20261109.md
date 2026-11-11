# main ↔ 生产分支漂移对账（2026-11-09）

> 任务：WP0-reconcile。worktree `E:\ResDomain\_parity\wp0-appframe`，本地分支
> `cursor/main-sync-20261109`（基于 `origin/main`，合并生产分支，未 push）。
> 本文所有 hash / 输出均为本地 git 与命令的真实结果；未执行 push、未开 PR、未碰
> `E:\ResDomain\BioGenius` 主检出。

## 0. 一句话结论

`origin/main`（`1eafa898`）比生产分支 `origin/feat/biomni-a1-strict-20261105`
（`ed1cc6e6`）少 **28 个提交**；main 侧独有内容只有 **2 份 docs**（#493 / #496）。
本次在 `cursor/main-sync-20261109` 上把生产分支合并进来，合并提交 `aa010c75`，
合并结果 = **生产分支内容 + main 独有的 2 份 docs**（`git diff ed1cc6e6 HEAD`
仅有这 2 个文件），`npx tsc --noEmit` 从 main 的 1 个 TS2307 错误恢复为 0。

## 1. 分支关系（已核实）

| 项 | 值 |
|---|---|
| 仓库 | `lcviovoiv-bot/BioGenius`（远端 `origin`，`blob:none` 部分克隆） |
| 共同 merge-base | `0c2065649b7e0be732d99bae295361cb73b85e15` |
| `origin/main` | `1eafa898312fe52443d75cc4ff6fc9816172eca9`（2026-11-09 16:14:36 +0800） |
| 生产分支 | `origin/feat/biomni-a1-strict-20261105` → `ed1cc6e674a849c21878bfe037dbdee72dea7eb1`（2026-11-09 17:48:42 +0800） |
| 生产部署 VERSION（BRIEF 记录） | `ed1cc6e6` |
| main 独有提交 | 6 个（3 个内容提交 + 3 个 merge 提交，见 §2） |
| 生产独有提交 | **28 个**（见 §3） |
| 合并结果（本地） | `cursor/main-sync-20261109` → `aa010c75`（parents：`1eafa898` + `ed1cc6e6`） |

复核命令：

```powershell
git merge-base origin/main origin/feat/biomni-a1-strict-20261105   # 0c2065649b...
git rev-list --count origin/main..origin/feat/biomni-a1-strict-20261105   # 28
git rev-list --count origin/feat/biomni-a1-strict-20261105..origin/main   # 6
```

即 `生产分支 = main 的 merge-base + 28 个提交`，`main = merge-base + 6 个提交`；
两者不是简单快进关系，main 上另有 #493/#496 的 docs 提交，因此需要一次真正的 merge。

## 2. main 独有提交（必须保留）

| hash | 类型 | 内容 |
|---|---|---|
| `236921b3` | 内容 | `docs(parity)`：新增 `docs/biomni-1to1-execution-plan-20261109.md`（#493 执行计划） |
| `2cfd1278` | merge | PR #493 合并提交 |
| `90d5fb64` | 内容 | `docs(parity)`：新增 `docs/biomni-1to1-agent-handoff-20261109.md`（#496 权威手册） |
| `f504328e` | merge | handoff 分支同步 origin/main 的 merge 提交 |
| `69ff6a25` | 内容 | `docs(parity)`：把 #496 handoff 标记为优先于 #493 计划（改上面 2 个文件） |
| `1eafa898` | merge | PR #496 合并提交（`origin/main` HEAD） |

这 6 个提交除上述 2 份 docs 外**没有改动任何其它文件**（`git log --name-status
origin/feat/biomni-a1-strict-20261105..origin/main` 可复核）。因此：

- 合并**无需**人工裁剪 main 侧内容；
- 2 份 docs 在生产分支上不存在，合并后应完整保留（本次已保留）。

## 3. 生产分支独有 28 提交（main 缺失，合并后进入 main）

分类为 6 组，共 28 个（按提交时间正序）：

### 3.1 i18n 框架 / 公共页 / metadata（7）

| hash | 说明 |
|---|---|
| `62a8fda5` | locale-cookie docs + 双语 blog metadata 与 fallback |
| `7a6e7f17` | docs zh fallback 标记 + blog zh metadata 形状测试 |
| `e7e19693` | **build 修复**：纳入 AppFrame surface + i18n 英文文案表（新增 `AppFrame.tsx`、`app-bridge.ts`、`src/lib/i18n/text-en.ts`） |
| `5f01157f` | workbench 应用页全局中英切换 |
| `51868105` | 公共 10 页（营销/法务/登录注册）英文 UI 清零 |
| `8f653fef` | 按 locale 生成根 metadata |
| `ed1cc6e6` | docs metadata title 本地化（生产 HEAD） |

### 3.2 Docs 真实中文正文（7 批提交，共 51 页）

| hash | 批次 |
|---|---|
| `1f42d3ca` | batch 1：get started + 核心功能页 |
| `2c1671eb` | batch 2：pipelines/resources/review/connectors/faq |
| `c8857d2c` | batch 3：skills、pricing FAQ |
| `613d8d8c` | batch 4：support 页 |
| `0642664c` | batch 5：API basics |
| `3d0e8662` | batch 6：batch analysis 与 gene list recipes |
| `2bba66c8` | batch 8：API reference 页（24 文件） |

### 3.3 Blog 真实中文正文（10 批提交，26/26 篇）

| hash | 进度 |
|---|---|
| `543a79d8` | batch 1+2（9/26，结构保持） |
| `ce585ffd` | batch 3（11/26） |
| `009866ec` | batch 4（12/26，TusoAI） |
| `253e87a2` | batch 5（14/26，pipelines、drugdiscoverybench） |
| `c83ebdb9` | batch 6+7（18/26，fundraising/cross-species/IBE/vision） |
| `9c105d1a` | batch 6+7 补充（18/26） |
| `6e2fb335` | batch 8（20/26，ai-agents、scaling-clinical） |
| `ffed265c` | batch 9（22/26，sandboxes、target-atlas） |
| `6f02e908` | batch 10（24/26，ginkgo、hpc） |
| `87a64438` | batch 11（**26/26 完成**） |

### 3.4 SKU 英文名/摘要（1）

| hash | 说明 |
|---|---|
| `792fe950` | 公共 69 SKU 英文名与摘要（新增 `src/lib/capabilities/sku-en.ts`） |

### 3.5 应用面板状态一致 / 数据桥（WP0-a + WP6，已完成，禁止重写）（1）

| hash | 说明 |
|---|---|
| `c44ef905` | Target Atlas 与 MJFF 应用面板状态对齐（WP6 数据桥闭环；`tests/atlas-task-app-panel.test.tsx`） |

> 说明：`e7e19693`（§3.1）同时是 `AppFrame.tsx` / `app-bridge.ts` 首次纳入版本库的提交，
> 属于 WP0-a 的落地；`c44ef905` 完成状态对齐。两者**不得重写/重做**。

### 3.6 构建证据 docs（2）

| hash | 说明 |
|---|---|
| `edeca8a0` | task-12 构建证据（BUILD_ID `Cj2xWJ3o2YDFJAs20IWTr`） |
| `bc66ea1c` | task-11+12 合并构建证据（BUILD_ID `ro_IkCNoAn7zzVwO_JLwX`） |

合计 7 + 7 + 10 + 1 + 1 + 2 = **28**。

## 4. 合并执行记录

实际执行（本 worktree，分支 `cursor/main-sync-20261109`）：

```powershell
git switch -c cursor/main-sync-20261109 origin/main       # HEAD = 1eafa898
git merge --no-ff -m "merge: sync production feat/biomni-a1-strict-20261105 (ed1cc6e6) into main-based cursor/main-sync-20261109" origin/feat/biomni-a1-strict-20261105
# Merge made by the 'ort' strategy.
# 159 files changed, 4338 insertions(+), 2952 deletions(-)
git log --oneline -1   # aa010c75 merge: sync production ...
```

### 冲突情况（如实记录）

**实际合并未产生冲突文件**（`git status --short` 为空，无需人工裁决）。原因是
main 侧 6 个独有提交只新增/修改了 2 份 `docs/biomni-1to1-*.md`，而生产分支 28 个
提交从未触碰这两个路径；其余文件 main 与 merge-base 完全相同，故两侧改动集合
不相交。因此约定的裁决原则——“生产分支为准、main 独有的两份 docs 保留”——在本
次合并中由 ort 自动满足，未做任何手工内容裁决，也没有任何文件被改写。

### 合并结果一致性验证

```powershell
git diff --stat origin/feat/biomni-a1-strict-20261105 HEAD
#  docs/biomni-1to1-agent-handoff-20261109.md  | 406 +++++
#  docs/biomni-1to1-execution-plan-20261109.md | 203 +++++
#  2 files changed, 609 insertions(+)          ← 只有 main 独有的 2 份 docs

git diff --stat origin/feat/biomni-a1-strict-20261105 HEAD -- src public README.md
# （空输出：代码/公共资源/README 与生产分支完全一致）

git diff --stat origin/feat/biomni-a1-strict-20261105 HEAD -- docs/biomni-rebuild
# （空输出：docs 正文与证据与生产分支完全一致）
```

结论：合并结果的**代码与内容以生产分支为准**，`AppFrame.tsx` / `app-bridge.ts` /
`sku-en.ts` / `text-en.ts` / `tests/atlas-task-app-panel.test.tsx` 均为生产分支原样
文件（未重写、未修改），main 的两份 parity docs 原样保留。

## 5. 本地验证结果（HEAD = `aa010c75`）

| 命令 | 退出码 | 摘要 |
|---|---|---|
| `npx tsc --noEmit` | **0** | 无输出（main 上为 1 个 TS2307，见 §6） |
| `node scripts/check-sku-matrix.mjs` | **0** | `wrote docs/sku-capability-matrix.md (68 rows)`；`matches scripts/render-sku-matrix.ts` |
| `npm run check:catalog-drift` | **0** | `catalog billing fields match (68 SKUs)` |
| `node scripts/check-public-brand.mjs` | **1** | **失败，但为两条分支共有的前置缺陷，非本次合并引入**，见 §5.1 |
| `tsx --test tests/atlas-app-pages.test.tsx tests/atlas-task-app-panel.test.tsx` | **0** | `tests 12 / pass 12 / fail 0` |

### 5.1 check-public-brand 失败的真实归因（重要）

合并后运行输出 6 处命中（`src/`、`public/`、`README.md` 三个扫描根）：

| # | 文件（行） | 命中 token | 该文件来源 |
|---|---|---|---|
| 1–4 | `src/lib/i18n/text-en.ts:49,50` | `X @BioGeniusDaily` / `@BioGeniusDaily seed post`（每条行内 2 命中） | 生产分支 `e7e19693` 新增；**main 上不存在** |
| 5–6 | `public/bioagent-apps/atlas/index-ClxJF_0i.js:11` | 捕获快照里的 `mailto:support@phylo.bio` | 两条分支**完全相同**（最后修改 `6663cbcb`，早于 28 提交，位于 merge-base 内） |

脚本白名单只允许 `BioGeniusDaily` 出现在 `public/llms.txt` / `src/lib/geo/facts.ts`，
而 `PATTERN` 显式包含 `support@phylo.bio`；捕获的第三方 app bundle 与 i18n 文案表都
不在白名单内，所以两条分支都会红：

- **main（`1eafa898`）**：`public/` 与生产分支逐字节一致（`git diff origin/main
  origin/feat/biomni-a1-strict-20261105 -- public` 为空），`text-en.ts` 不存在 →
  会命中 2 处（bundle 的 `support@phylo.bio`），**同样是红**（该失败自 `6663cbcb`
  起即存在，早于 #493/#496）。
- **生产（`ed1cc6e6`）**：6 处（bundle 2 + `text-en.ts` 4）。

因此这不是合并回归，也不在本次写作用域（`docs/ci`）内解决：按“生产分支内容为准”
的原则，不能靠改 `text-en.ts` 文案或改 bundle 来消除；正确修法是调整
`scripts/check-public-brand.mjs` 的白名单/扫描范围（把捕获的 `public/bioagent-apps/**`
视为第三方快照，并把 i18n 文案表中的 `@BioGeniusDaily` 视为既有文案的翻译）。该
改动属代码域，未在本次执行，列入 GAP 交后续任务。

## 6. 回滚方式

本次**只在本地建分支/合并，未 push、未开 PR、未改任何远端 ref**，远端毫无影响。

1. 仅丢弃本次合并（本地）：切回原分支后删除新分支

   ```powershell
   git switch cursor/wp0-reconcile-20261109
   git branch -D cursor/main-sync-20261109
   ```

2. 若日后该合并已进入 main：回滚 merge 提交（main 未被他人推进时）

   ```powershell
   git revert -m 1 aa010c75      # 保留 main 侧历史的安全做法
   # 或（仅在 main 仍为 1eafa898 且允许强推时）：
   git reset --hard 1eafa898
   ```

   注意：revert 一个 merge 提交后，若想再次合入同一分支，需要先
   `git revert <revert-sha>`（revert the revert）。生产分支本身不受影响。

## 7. CI 红 / 排队归因（本地可证部分）

工作流事实（`.github/workflows/`）：

| workflow | 触发 | runner |
|---|---|---|
| `ci-linux` | PR、push main、手动 | `ubuntu-latest` |
| `ci-gcp` | PR、push main、手动 | `[self-hosted, linux, gcp-build]` |
| `ci` / `agent-guards` / `public-brand` / `sku-matrix` | PR、push main、手动 | `[self-hosted, Windows, X64]` |
| `biomni-integration` | PR、push main、手动 | `ubuntu-latest` |

归因：

1. **main 红的主因**：`npx tsc --noEmit` 的 1 个 TS2307（见
   `MAIN-BUILD-RESTORE-20261109.md`）。`ci-linux` 的 `Typecheck`、`ci-gcp` 的
   `Typecheck`、`agent-guards` 的 tsc 步骤都会在这里失败。
2. **public-brand 红**：如上 §5.1，main 与生产分支都红（2 / 6 处），是**前置缺陷**，
   与 28 提交合并无因果关系。在 `ci-linux` 里它排在 Typecheck 之后，所以 main 上
   通常先被 tsc 挡住；在 `ci-gcp` 里两处都是红。
3. **排队（queued）归因**：`ci-linux.yml` 头部注释（仓库内既有事实记录）写明
   self-hosted Windows runner 自 **2026-11-04 08:54Z 起离线**，`ci`、`agent-guards`、
   `public-brand`、`sku-matrix` 因此“could never report a verdict”——即这些检查长期
   排队无结论，是 runner 侧问题，不是代码。runner 离线回退方案属 wp0-ci 的任务。
4. `check-sku-matrix`、`check:catalog-drift` 在合并树上本地通过；`npm test` 全量、
   `check-reviewed-ci-coverage.mjs --strict`、`ci-gcp` curated gate、Python 套件本次
   未运行（见下 GAP）。

## 8. 以后以哪条分支为准（建议）

1. **唯一事实来源 = 生产分支 `feat/biomni-a1-strict-20261105`**（当前 `ed1cc6e6`，
   生产 VERSION 一致）。main 落后 28 个提交且当前不可构建，不能作为发布基线。
2. **尽快把本次合并落到 main**：以 `cursor/main-sync-20261109` 为源开一个 PR 合入
   main（本任务只做本地分支，不 push）。合入后 main 内容 = 生产内容 + 2 份 parity docs，
   历史保留双方的 merge 关系。
3. **合入后角色切换**：main 成为唯一集成分支；生产分支转为“只读发布快照/标签”，
   不再直接在其上开发，发布时从 main 打 tag（或把 main 快进到发布点后回写生产分支）。
   之后所有 worktree 从 main 拉出。
4. **main 保护门禁**：合并前要求 `npx tsc --noEmit` = 0；`check-public-brand` 必须先
   修复（见 §5.1 / GAP），否则 main 仍会红；Windows workflow 恢复后补跑
   `ci`、`agent-guards`、`public-brand`、`sku-matrix`。
5. 不建议“main 冻结”作为长期方案：那会让 main 永久不可构建、与生产继续漂移，
   下一个修复者仍要面对同一 28 提交的合并。

## 9. GAP（未做/无证据）

- `check-public-brand` 仍红（前置缺陷，非合并引入），修法需改
  `scripts/check-public-brand.mjs` 的扫描范围/白名单或按策略处理捕获快照；超出本次
  任务写作用域（`docs/ci`），未执行。
- `npm test` 全量、`node scripts/check-reviewed-ci-coverage.mjs --strict`、
  `ci-gcp` curated release gate、Python 套件本次未运行。
- 远端 CI 实际运行状态未查询（无 gh 认证/不允许操作远端；仅按工作流文件与本地
  输出归因）。runner 是否仍离线未实机验证，属 wp0-ci。
- Windows 路径下的中文名打包问题（tar/unzip 对 `docs/biomni-rebuild/**` 中文文件名
  报 “Invalid empty pathname”）只影响我尝试做基线二次抽取的实验，不影响仓库内容，
  也未写入任何提交。
