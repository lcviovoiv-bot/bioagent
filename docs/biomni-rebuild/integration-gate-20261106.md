# Integration gate · 2026-11-06

## 集成树

- Worktree: `E:\BioGenius-integration-20261105`
- Branch: `merge/a1-tianhe-main-integration-20261105`
- HEAD: `a80093a2`（strict `5882d9ff` + Tianhe/main 集成）
- 已含：W5 API/SSE、W0、Atlas/MJFF 1:1、Settings、ShareLink、Fork、Results grid/sort、Pipeline launch prompt。

## 通过

| Gate | 命令 | 结果 |
|---|---|---|
| Prisma client | `npx prisma generate` | OK |
| TypeScript | `npx tsc -p tsconfig.json --noEmit` | **exit 0** |
| W5 API inventory + fail-closed | `tests/api-route-smoke.test.ts` | **3/3** |
| Panel states | `tests/biomni-panel-states.test.tsx` | **17/17** |
| Settings/skills | `tests/settings-api.test.ts` / `skill-gaps` | **45/45（含 email）** |
| Full key suite | settings + API + panel + Atlas + MJFF | **61/61（exit 0）** |
| Atlas/MJFF | `tests/atlas-app-pages.test.tsx` / `mjff-target-detail` | **12/12 + 4/4** |

## 已知红/限制

- 科学审查四段：抓包无打开态 DOM，标记 n/a，不凭空实现。
- 账单月/年方案卡：上游 Stripe/Phylo 与 BioAgent CNY 钱包是产品分叉。
- Windows 环境 `python` 可能是 Store stub；worker 测试需真实 Python 3.12。
- 暗色不是抓包参照；默认 light。

## 结论

集成树已达到 **TypeScript + W5 API + 右栏状态 + Settings + Atlas/MJFF** 的绿色门；页面级 1:1 还剩科学审查/账单两类明确分叉，目标保持 active。
