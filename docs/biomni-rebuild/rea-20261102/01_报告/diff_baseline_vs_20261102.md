# Biomni 站点增量逆向报告

**生成时间**：2026-11-02 13:15
**对比基准**：2026-10-20 逆向抓证 baseline（27 个 API JSON）
**当前快照**：2026-11-02 登录态实时抓取（25 个端点，账号 lc.viovoiv@gmail.com / admin）
**目标**：`https://biomni.phylo.bio`（api.phylo.bio）

---

## 一、前端资源增量（构建层面，最灵敏哨兵）

| 维度 | 上次（10-20） | 现在（11-02） | 结论 |
|---|---|---|---|
| chunk 命名格式 | `2076.b87ca08797c75553.js`（点号分隔） | `1059-022d18d54f514eff.js`（连字符分隔） | **构建配置重大变更** |
| CSS 清单 | 4 个（含 `0c08848b`、`e07f2bf4`） | 3 个（`d7d1bfa5` 替换） | 1 增 2 删，前端整体重构建 |
| JS chunk | 63 个（历史记录） | 44 个 | 重新打包 |

**结论**：站点前端自 10-20 后经历了一次**整体重新构建**，与 GitHub 仓库「BioAgent 品牌统一」「HeroUI 迁移」等提交（#407/#413 等）吻合。

---

## 二、feature flags 增量（/v2/flags，26 → 27 个）

### 新增 3 个
| flag | 值 | 含义 |
|---|---|---|
| `agent-publication-proposals` | false | AI 生成发表提案功能（灰度中） |
| `artifact-sharing` | false | 产物分享功能（灰度中） |
| `enable-citation-at-markers` | true | **已开启**：在标记处引用文献 |

### 删除 2 个
- `enable-review-cache-fork`（原 true）
- `literature-title-matching-v2`（原 true）

### 值变化 2 个
| flag | 变化 |
|---|---|
| `compute-utilization-billing` | false → **true**（**计算用量计费已启用**） |
| `enable-html-decks` | false → **true**（**HTML 幻灯片/Deck 功能已启用**） |

---

## 三、capabilities 增量（/v2/capabilities，81 → 84 个）

### 新增 3 个能力
1. `Bulk RNA-seq pipeline`
2. `Single-cell RNA-seq pipeline`
3. `Variant calling pipeline`

**结论**：新增了 3 个可复现流水线能力（RNA-seq、单细胞、变异检测），这是实质性的产品能力扩展。

---

## 四、know-how 技能库增量（/v2/know-how/all-skills，102 → 104 个）

### 新增 5 个技能
- `pipeline-hpc-validate`（HPC 流水线验证）
- `pipeline-module-author`（流水线模块编写）
- `med-chem-filters`（药物化学过滤）
- `scaffold-and-ring-systems-analysis`（支架与环系分析）
- `pipeline-from-analysis`（从分析生成流水线）

### 删除 3 个技能
- `nextflow-from-analysis`
- `nextflow-module-author`
- `nextflow-hpc-validate`

**结论**：技能体系从「Nextflow 专用」泛化为「pipeline 通用」+ 新增药物化学/支架分析两个科研技能。命名从 `nextflow-*` 迁移到 `pipeline-*`。

---

## 五、model-profiles 增量（模型配置）

| profile | 变化 |
|---|---|
| `premium`（Max 档） | `model_family` 从 `open_source` → **`openai`** |

**结论**：「Max」档从开源模型切换到 **OpenAI 模型**。这是后端模型路由的实质变化。

---

## 六、新增端点（本次抓取发现）

以下端点在本次登录态下可访问，且是站点新暴露的能力面：

| 端点 | 内容 |
|---|---|
| `/v2/changelogs/latest` | **产品更新日志**（揭示了最新功能） |
| `/v2/projects` | 项目列表 |
| `/v2/files/tree` | 文件树 |
| `/v2/cloud-storage/connections` | 云存储连接 |
| `/v2/cloud-storage/imports/active` | 云存储导入 |

### changelogs/latest 揭示的最新功能（关键增量情报）

站点最新上线了 **Deck（幻灯片）编辑功能**：
- 直接在 Phylo 里编辑幻灯片和图表（Deck tab）
- 支持选中元素直接评论（Comment）来指示 AI 修改
- 支持导出 PowerPoint (.pptx) 和 PDF
- 支持 SVG 图表精修（无需重跑分析）

---

## 七、综合结论

**biomni.phylo.bio 自 2026-10-20 以来的核心增量**：

1. **前端整体重构**：chunk 命名规则变更 + 全量重打包（品牌/UI 迁移）
2. **计费体系升级**：启用 `compute-utilization-billing`（计算用量计费）
3. **核心新功能**：Deck 幻灯片编辑 + HTML decks + 引用标注（citation-at-markers）
4. **能力扩展**：新增 RNA-seq / 单细胞 / 变异检测 3 条流水线
5. **技能库重组**：Nextflow 技能泛化为 pipeline 技能 + 新增药物化学分析
6. **模型切换**：Max 档改用 OpenAI 模型
7. **新 API 面**：changelogs、projects、files/tree、cloud-storage 等端点

---

*本报告基于登录态实时抓取与 baseline 的三维度 diff 生成。baseline 数据来源于 2026-10-20 逆向归档，当前快照存于 `D:/Bioserver/_rea_web/snapshots/20261102/`。*
