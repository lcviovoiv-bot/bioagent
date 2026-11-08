# 覆盖台账：仓库里已有什么，本包只补什么

> 盘点范围：`docs/biomni-rebuild/` 共 3,472 个文件（其中 855 篇带标题 Markdown）。
> 结论：主体面已被约 100 轮历史深挖覆盖；本包只做 4 个**未被覆盖或已过期**的缺口。

## 1. 已覆盖（本包不重做）

| 面 | 既有证据（仓库路径） | 状态 |
|---|---|---|
| 文档站 51 页镜像 | `phylo-lab-docs/`（54 md）、`phylo-lab-docs-zh/`（52 md） | 已覆盖；与 11-07 快照同源，**不重抓** |
| OpenAPI 契约 | `phylo-lab-docs/api-reference/openapi.json`（111,216 B，SHA256 `99da8e30…`） | 与 11-07 `openapi.json` **字节相同**，不重做 |
| 服务端 feature flags（26 项） | `reverse-20261028/Biomni第64轮_*.md`、`Biomni第65轮_双flag体系全景与账户配额画像_20261028.md` | 已覆盖（`/v2/flags` 26 项 + per-user flags） |
| 审查 / review | `rea-20261102/01_报告/深挖报告_审查流程_20261102.md` | 已覆盖 |
| HPC 运行时与执行链 | 第 2/30/36/45–51 轮（`rea-20261102`、`rea-20261103`） | 已覆盖，含 rnaseq 全链路 |
| 模块目录 2088 / 容器 / subworkflow | 第 22–29、38–44、49–51 轮 | 已覆盖 |
| 文件/上传/下载/multipart | 第 3、11、14、16–20、47 轮 | 已覆盖 |
| Deck / Memory / Changelog | 第 7、31–34、48、50、52–56 轮 | 已覆盖 |
| Start 流程 / 加号面板 | 第 60、61 轮 | 已覆盖 |
| 能力-技能映射 | 第 62 轮 `深挖报告_20261105能力技能映射_20261105.md` | 已覆盖（84 能力 ↔ 技能） |
| ToolUniverse / 上游源码 | 第 81–95 轮（`reverse-20261028`） | 已覆盖（源码级还原） |
| 权限 / 计费边界 | 第 4 轮 + `billing-404-evidence-20261106.md` | 已覆盖（读端点 404 的结论） |
| 11-06 新增面 | `rea-20261102/01_报告/深挖报告_20261106*.md`（Atlas/AgentRuns/AuthSession/PaymentsWallet 等） | 已覆盖 |

## 2. 半覆盖（有旧结论，但已过期，需要纠偏）

| 面 | 旧结论 | 现状 | 本包动作 |
|---|---|---|---|
| 技能目录 | 91 条 / 15 类（`Biomni产品还原与深挖增量_20261027.md` §2.3，数据源 `skills_catalog.json`，2026-10-22） | 101 条 / 15 类（2026-11-07） | **做增量 diff**（`01_SKILLS_DELTA_91_TO_101.md`） |
| 定价 | Team `$120/seat/mo`（2026-10-27 报告表格） | Team `$100/seat/mo`；年付 $83.34；学术 $50；Pro $100 | **做价格变更取证**（`03_PRICING_DELTA.md`） |
| 应用面 | 路由清单 12 条（`REA检查_biomni_登录态_20261020.md`） | 109 页抓取（11-07）含 settings/workspaces 等 | 只做差异与纠偏（`04_APP_DIFF_AND_TOUR.md`） |

## 3. 未覆盖（本包新增）

| 缺口 | 为什么没被覆盖 | 本包产物 |
|---|---|---|
| 构建期 UI 开关（`NEXT_PUBLIC_*`，35 个） | 历史只做了服务端 `/v2/flags` 26 项，未触及前端 bundle 层 | `02_FLAGS_BUILD_VS_SERVER.md` |
| 技能目录 91→101 的 10 条新增 | 旧目录停在 10-22；11-07 目录未做 diff | `01_SKILLS_DELTA_91_TO_101.md` |
| APP_DIFF 的基线完整性 | #489 直接采信"96 changed"，无人校验基线 | `04_APP_DIFF_AND_TOUR.md` §1 |
| 点击巡览（#490） | 只有原始抓取，仓库无分析 | `04_APP_DIFF_AND_TOUR.md` §2 |
| 根路径伪新增 | 无 | 同上（sha256 取证） |

## 4. 明确不做（边界）

- **不重抓**：文档 51 页、OpenAPI、HPC 历史 run —— 既有材料已足
- **不重复**：ToolUniverse/源码还原、Deck、Memory、模块目录结论
- **不做**：需要额度/权限/付费的活体验证（GPU run、cancel、resume、billing 读、admin、deck player、>200MB 上传）——这些是历史矩阵已标注的"解锁条件"，不是"没找入口"
- **不写入**：任何 token、Cookie、预签名 URL

## 5. 复跑方式

```powershell
# 旧技能目录
python -c "import json;print(len(json.load(open(r'E:\ResDomain\_ui_capture\skills_catalog.json',encoding='utf-8'))))"   # 91
# 新技能目录
python -c "import csv;print(len(list(csv.DictReader(open(r'E:\ResDomain\biomni-audit-20261108\data\skills-101.csv',encoding='utf-8-sig')))))"  # 101
```
