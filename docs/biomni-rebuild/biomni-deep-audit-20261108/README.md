# Biomni 深挖增量包（2026-11-08）

> 本包只放**仓库里还没有的增量结论**。先做了覆盖盘点，再只补缺口；与既有轮次重复的内容不重写，只给指针。
> 覆盖盘点见 [`00_COVERAGE_LEDGER.md`](00_COVERAGE_LEDGER.md)。

## 这是什么

对 `docs/biomni-rebuild/` 现有 3,472 个文件、约 100 轮历史深挖做去重后，针对四个真实缺口做的新增分析：

| # | 主题 | 为什么是新的 | 产物 |
|---|---|---|---|
| 1 | 技能目录 91 → 101 的增量 | 旧目录是 2026-10-22 的 91 条；此后新增 10 条，仓库无 diff | [`01_SKILLS_DELTA_91_TO_101.md`](01_SKILLS_DELTA_91_TO_101.md) |
| 2 | 构建期开关层（35 个 `NEXT_PUBLIC_*`） | 既有 26 个是服务端 `/v2/flags`，与前端构建期开关是两个体系 | [`02_FLAGS_BUILD_VS_SERVER.md`](02_FLAGS_BUILD_VS_SERVER.md) |
| 3 | 定价变更（Team $120 → $100） | 2026-10-27 报告写 $120/seat，11-07 文档与应用均为 $100 | [`03_PRICING_DELTA.md`](03_PRICING_DELTA.md) |
| 4 | APP_DIFF 纠偏 + 点击巡览 | #489 的"96 changed"未被质疑；#490 只有原始抓取没有分析 | [`04_APP_DIFF_AND_TOUR.md`](04_APP_DIFF_AND_TOUR.md) |
| 5 | 技能正文层（79 份完整指令） | 仓库只有目录与能力映射，没有"技能里装了什么" | [`06_SKILL_PROMPTS.md`](06_SKILL_PROMPTS.md) |
| 6 | 文档事实表（限额/计费/模型） | 51 篇文档此前只做"变没变"，没有事实抽取 | [`07_DOCS_FACTS.md`](07_DOCS_FACTS.md) |
| 7 | 开源底座源码地图 | 第 81–95 轮做的是行为还原，没有目录/规模全局图 | [`08_SOURCE_MAP.md`](08_SOURCE_MAP.md) |
| 8 | 应用 IA（109 页壳层） | 此前只用过 settings/workspaces/files 少数页 | [`09_APP_IA.md`](09_APP_IA.md) |
| 9 | 技能依赖索引 | 无"技能依赖什么包/数据源"的清单 | [`10_SKILL_DEPENDENCIES.md`](10_SKILL_DEPENDENCIES.md) |
| 10 | 源码函数地图（608 函数） | 只有行为结论，没有函数级分布 | [`11_SOURCE_FUNCTIONS.md`](11_SOURCE_FUNCTIONS.md) |
| 11 | 上游对照（0.0.8） | 此前未与上游 HEAD diff | [`12_UPSTREAM_DIFF.md`](12_UPSTREAM_DIFF.md) |
| 12 | 边界声明 | 明确"还能挖什么、为什么挖不动" | [`13_BOUNDARY.md`](13_BOUNDARY.md) |

## 结论摘要

1. **技能库正在向小分子/药物化学扩张**：91 → 101 全部为新增（0 删除、0 改类目），10 条新技能全部落在 med-chem / 分子设计：`med-chem-filters`、`r-group-decomposition`、`matched-molecular-pairs`、`free-wilson-analysis`、`positional-analog-scanning`、`library-design-enumeration`、`molecule-clustering`、`small-molecule-featurization`、`synthesizability-and-building-block-scoring`、`biomol-structure-prep`。其中 7 条已能抓到完整 skill 指令（9–23 KB），3 条只有占位页。
2. **前端开关自成一层**：35 个 `NEXT_PUBLIC_*` 控制 Apps、Auto Mode、Cron、MCP、年度计费、EU AI Act、企业开通等；与服务端 26 个 flag 不是同一套。企业租户域名 `abbvie.phylo.bio`、`bms.phylo.bio` 首次在 bundle 中出现。
3. **定价已下调**：Team 由 $120/seat/mo 降为 $100/seat/mo；年付 $83.34/seat/mo（$1,000/seat/yr）；学术 $50。Pro 仍 $100/mo。
4. **APP_DIFF 的 96 changed 不可用**：105 条变更只有 13 个不同基线哈希，79 条共用同一个 1,092 字符空壳页；`/` 是根路径重定向造成的伪新增（与 files 页 sha256 相同）。
5. **点击巡览的 15 次 blocked 全在主流程上**（新建任务 ×13、添加文件 ×2），说明"新建任务 → 提交"这段仍未被任何一轮覆盖。
6. **技能是"方法包"而不是提示词**：79 份完整正文中 68 份引用 `scripts/…`、64 份引用 `references/…`，中位数 16.3 KB；40 份写明"不该用什么"。
7. **文档里的硬约束**：单文件 10 GB、并发 10 个 task、写类 60 rpm、读 600 rpm；Pro 日额度是 Free 的 10 倍。
8. **开源底座 0.0.8**：77 个 py、49,158 行、`a1.py` 3,002 行是主循环；商业层（项目/云盘/计费/API/marketplace）不在 OSS 里。
9. **应用 IA 是"壳 + 任务轨道 + 画布"**：109 页共享同一外壳；96 页显示"未发布任何结果"，发布路径从未被使用。
10. **技能依赖两条栈**：pandas/scanpy/AnnData（Python）与 DESeq2/edgeR/limma（R）并存；RDKit + ChEMBL 各 14 条，化学线已成第二大簇。
11. **608 个函数重心在工具层**：`pharmacology.py` 64、`database.py` 50、`tool/` 24 个模块有函数；主循环只占 59+13。
12. **上游无漂移**：与 GitHub HEAD 逐文件比对 231/231 一致（0.0.8）；此前的 8 个"差异"是本地长路径提取出的 0 字节文件，已修复。

## 文件

```
biomni-deep-audit-20261108/
  README.md
  00_COVERAGE_LEDGER.md
  01_SKILLS_DELTA_91_TO_101.md
  02_FLAGS_BUILD_VS_SERVER.md
  03_PRICING_DELTA.md
  04_APP_DIFF_AND_TOUR.md
  05_EVIDENCE.md
  06_SKILL_PROMPTS.md
  07_DOCS_FACTS.md
  08_SOURCE_MAP.md
  09_APP_IA.md
  10_SKILL_DEPENDENCIES.md
  11_SOURCE_FUNCTIONS.md
  12_UPSTREAM_DIFF.md
  13_BOUNDARY.md
  data/
    skills-101.csv
    skill-pages.csv
    skill-prompt-structure.csv
    docs-facts.json
    source-map.csv
    app-ia.csv
    skill-dependencies.csv
    source-functions.csv
    flags-35.csv
    pricing.csv
  scripts/
    parse_skills.py
    scan_bundles.py

  附录（2026-11-08 PR 级深挖，本包的前置材料）
  SUMMARY.md / PR-488.md / PR-489.md / PR-490.md / SOURCE.md
  data/docs-inventory.csv / app-inventory.csv / pr-files.csv / bundle-*.json
```

附录五篇是对 PR #488–#490 的逐 PR 分析：API 契约、应用抓取、点击巡览、前端 bundle 与上游源码。本包的 00–05 只保留其中**未被仓库既有轮次覆盖**的增量，附录保留完整取证过程。

## 边界

- 不做活体调用：无登录态、无 API key；所有结论来自已合并进仓库的抓取与公开静态资源
- 不重复既有轮次已闭环的面（HPC / 模块目录 / ToolUniverse / Deck / Memory / Start 流程等）
- 不写凭据、不贴预签名 URL、不做写操作
