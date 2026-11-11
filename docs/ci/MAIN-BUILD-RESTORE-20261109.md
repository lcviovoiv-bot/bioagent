# main 构建恢复报告（2026-11-09）

> 任务：WP0-reconcile。对应漂移对账见
> `docs/ci/MAIN-PRODUCTION-DRIFT-20261109.md`。
> 环境：worktree `E:\ResDomain\_parity\wp0-appframe`，`node_modules` 为共享 junction
> （未执行 `npm ci` / `npm install`），Node v24.19.0，`npx` 11.17.0。

## 1. 现象：main 为什么红

在 `origin/main`（`1eafa898`）的干净树上运行：

```powershell
npx tsc --noEmit
```

真实输出（仅 1 条错误，退出码 **2**）：

```text
src/components/workbench/biomni/BiomniWorkbench.tsx(89,26): error TS2307: Cannot find module
'@/components/workbench/biomni/atlas/AppFrame' or its corresponding type declarations.
```

根因：`BiomniWorkbench.tsx` 第 89 行静态 import 了
`@/components/workbench/biomni/atlas/AppFrame`，而 `AppFrame.tsx`、`app-bridge.ts`
这两个文件**只存在于生产分支**，是 28 个生产提交里的产物（`e7e19693` 首次纳入，
`c44ef905` 完成 Target Atlas / MJFF 面板状态对齐）。main 上没有这些文件，模块解析
失败 → TS2307；`next build` 会在类型/打包阶段同样失败。main 因此不可构建。

也就是说：**main 红不是代码写坏了，而是 main 缺少生产分支上已经修好的文件与提交。**

## 2. 为什么不是“再写一遍 AppFrame / 数据桥”

WP0-a（`AppFrame.tsx` + 三级匹配数据桥）与 WP6（`app.query` 桥、未录制错误态）已在
生产分支完成，并有 `tests/atlas-task-app-panel.test.tsx` 锁定行为。方案必须是
**把生产分支合进 main**，而不是在 main 上重新实现（重写等于重复劳动，且会与生产
内容冲突、破坏“生产分支为准”）。本次未修改这两个文件一个字符（见漂移报告 §4）。

## 3. 修复动作（本地合并）

```powershell
git switch -c cursor/main-sync-20261109 origin/main
git merge --no-ff origin/feat/biomni-a1-strict-20261105
# Merge made by the 'ort' strategy.
# 159 files changed, 4338 insertions(+), 2952 deletions(-)
# HEAD = aa010c75（parents: 1eafa898 + ed1cc6e6）
```

合并零冲突（main 独有改动只有 2 份 docs，与生产提交无路径交集）。合并结果与生产
分支的差异仅为 main 独有的 2 份 docs：

```powershell
git diff --stat origin/feat/biomni-a1-strict-20261105 HEAD
#  docs/biomni-1to1-agent-handoff-20261109.md  | 406 +++++
#  docs/biomni-1to1-execution-plan-20261109.md | 203 +++++
#  2 files changed, 609 insertions(+)
```

## 4. 合并后的真实验证（HEAD = `aa010c75`）

| 命令 | 结果 | 输出摘要 |
|---|---|---|
| `npx tsc --noEmit` | **exit 0** | 无输出 —— 与 main 的 1 个 TS2307 对照，构建错误清零 |
| `node scripts/check-sku-matrix.mjs` | **exit 0** | `wrote docs/sku-capability-matrix.md (68 rows)`；`matches scripts/render-sku-matrix.ts` |
| `npm run check:catalog-drift` | **exit 0** | `catalog billing fields match (68 SKUs)` |
| `npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/atlas-app-pages.test.tsx tests/atlas-task-app-panel.test.tsx` | **exit 0** | `tests 12 / pass 12 / fail 0`（app-pages 7 + task-app-panel 5） |
| `node scripts/check-public-brand.mjs` | **exit 1** | 6 处命中：`text-en.ts:49,50`（生产新增）4 处 + `public/bioagent-apps/atlas/index-ClxJF_0i.js:11`（两分支相同）2 处。**main 本来也红（2 处），非合并引入**，详见漂移报告 §5.1 |

关键点：`tsc` 的 0 错误来自生产分支已修好的文件被真正并入，而不是改类型/加 `// @ts-ignore`。
测试与矩阵检查全部为真实命令输出。

## 5. 合并后 CI 预期（按现有 workflow 逐项）

| workflow / job | 预期 | 依据 |
|---|---|---|
| `ci-linux` / `gates` · Typecheck | ✅ 通过 | 本地 `npx tsc --noEmit` = 0 |
| `ci-linux` / `gates` · Public brand copy | ❌ 仍红 | 本地 6 处命中；修 brand 脚本属代码域，见 §6 |
| `ci-linux` / `gates` · SKU matrix | ✅ 通过 | 本地 exit 0 |
| `ci-linux` / `gates` · catalog drift | ✅ 通过 | 本地 exit 0 |
| `ci-linux` / `gates` · reviewed-CI coverage | ⏳ 未验证 | 本次未运行（需要 CI 上下文/token，source-insufficient） |
| `ci-gcp` / release-gate · Typecheck + Authoring gates | Typecheck ✅，Authoring gates ❌（brand） | 两段在同一个 job；`|` 脚本遇首个失败即中止，sku/catalog 不会执行 |
| `ci` / `agent-guards` / `public-brand` / `sku-matrix`（Windows self-hosted） | ⏳ 排队（无结论） | 仓库 `ci-linux.yml` 注释记录 runner 自 2026-11-04 08:54Z 离线；runner 恢复属 wp0-ci |
| `biomni-integration`（ubuntu） | ⏳ 未验证 | 本次未运行 |

结论：**合并能修掉 main 的构建红（tsc）**，但要让 main 完全绿还需要：
1) 修 `check-public-brand`（§6），2) Windows runner 恢复（wp0-ci），
3) 补跑未验证的 CI 套件（reviewed-CI coverage、curated gate、Python 套件）。

## 6. 残余阻塞与建议修法（不在本任务写作用域）

`check-public-brand` 的 6 处命中均为**既有内容**，两条分支都红：

1. `src/lib/i18n/text-en.ts:49,50` 的 `X @BioGeniusDaily` / `@BioGeniusDaily seed post`
   —— 这是对既有 `public/llms.txt`、`src/lib/geo/facts.ts` 文案的英文翻译副本，现有
   白名单只允许后两个路径出现 `BioGeniusDaily`。建议在 `allowed()` 中把
   `src/lib/i18n/*` 文案表加入 `BioGeniusDaily` 允许路径。
2. `public/bioagent-apps/atlas/index-ClxJF_0i.js` 的 `mailto:support@phylo.bio`
   —— 捕获的第三方 app 快照（上游原始内容，不应改写）。建议把
   `public/bioagent-apps/**` 与 `vendor/`、`upstream/` 一样排除出扫描（或在
   `isSkippedPath` 增加该前缀），而不是改快照内容。

这两处都涉及 `scripts/check-public-brand.mjs` / 内容策略，超出本任务声明的
`docs/ci` 写作用域，故未实施；按“生产分支为准”也不能靠改 `text-en.ts` 文案绕过。
建议单开一个小任务（wp0-ci 或后续）修脚本后复跑。

## 7. 复现 / 回滚

复现：

```powershell
git switch cursor/main-sync-20261109 && git log --oneline -1   # aa010c75
npx tsc --noEmit                                               # exit 0
node scripts/check-sku-matrix.mjs                              # exit 0
node scripts/check-public-brand.mjs                            # exit 1（6 处，前置缺陷）
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/atlas-app-pages.test.tsx tests/atlas-task-app-panel.test.tsx   # 12/12
```

回滚：本次未 push、未开 PR、未改远端。删本地分支即可（先切回原分支）：

```powershell
git switch cursor/wp0-reconcile-20261109
git branch -D cursor/main-sync-20261109
```

若日后合并已进 main：`git revert -m 1 aa010c75`（细则见漂移报告 §6）。

## 8. 未验证 / source-insufficient

- `npm test` 全量未运行；`check-reviewed-ci-coverage.mjs --strict`、`ci-gcp` curated
  suite、`biomni-worker` Python 套件均未运行。
- 远端 GitHub Actions 实际状态未查询；上表是“本地命令结果 + workflow 定义”的推断，
  不是远端 CI 日志。
- Windows runner 离线状态来自仓库内注释记录，未实机验证（wp0-ci 责任域）。
- 未做 `next build` 端到端构建（任务验收只要求 `tsc --noEmit`；`build` 还需
  `prisma generate`，未在本次执行）。
