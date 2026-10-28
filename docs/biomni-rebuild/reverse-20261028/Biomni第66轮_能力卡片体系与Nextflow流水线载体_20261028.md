# Biomni 第66轮：能力卡片体系与 Nextflow 流水线载体

> 时间：2026-10-28
> 登录态：session_id=`bOATABbkzT6vp0QuAdsOcsc9vvx1Yd-SBnf3aur1eFo`

---

## 一、核心结论：`/v2/capabilities` 是 skill 系统的对外窗口

Biomni 的「能力」对外暴露为 **84 张能力卡片（capability cards）**，每张卡片是一个可执行的科学分析任务入口。卡片通过 `skillId` 字段引用**后端内部 skill 系统**，但 skill 系统本身**不对外暴露任何端点**（`/v2/skills`、`/v2/agent/skills`、`/v2/marketplace` 等全部 404）。

**关键发现：`enable-general-subagents` 的实际载体是这套 skill/能力卡片体系**——前端不直接调 subagent，而是通过能力卡片的 `skillId` 触发后端 skill 执行。

---

## 二、84 张能力卡片的结构

每张卡片统一字段（15 个）：

| 字段 | 说明 |
|------|------|
| `id` | 唯一标识（kebab-case） |
| `name` | 展示名 |
| `description` | 能力描述 |
| `discipline` | 学科分类 |
| `stages` / `stageLabels` | 研发阶段（小写key/展示label） |
| `facets` | 多维标签（含 Pipeline） |
| `status` | available / coming-soon |
| `isNew` / `isEnterprise` | 新上线标记 / 企业专属标记 |
| `prompt` | 示例提示词（含固定结尾模板） |
| `skillId` / `skillName` | 后端 skill 引用 |
| `skillBeta` / `skillPreview` | skill 状态标记 |

---

## 三、分类体系（四维标签）

### 3.1 discipline（11 类）

| 学科 | 数量 |
|------|------|
| Drug Discovery | 17 |
| Transcriptomics | 16 |
| Genomics & Genetics | 11 |
| Multi-omics | 10 |
| Molecular Design | 9 |
| Literature | 6 |
| General | 6 |
| Epigenomics | 4 |
| Experimental Design | 3 |
| Functional enrichment | 1 |
| Proteomics & Metabolomics | 1 |

### 3.2 stages（研发阶段，6 类）

| 阶段 | 数量 |
|------|------|
| target（靶点发现） | 47 |
| translational（转化） | 9 |
| hitlead（先导物） | 8 |
| clinical（临床） | 7 |
| moldesign（分子设计） | 7 |
| build（平台级） | 6 |

**核心洞察**：84 张卡片中 47 张（56%）集中在 **target（靶点发现）** 阶段，说明产品当前重心是早期药物研发的靶点识别与验证。

### 3.3 facets（多维标签，12 类）

facets 与 discipline 高度重合，唯一新增维度是 **`Pipeline`（3 项）**——这是识别「计算型流水线能力」的专属标签。

### 3.4 status / 标记

- `available`：80 项
- `coming-soon`：4 项
- `isNew=True`：25 项
- `isEnterprise=True`：**0 项**（无企业专属能力，个人账户可见全部）

---

## 四、9 张 `skillId=None` 的能力卡（关键发现）

这 9 张卡片**未绑定后端 skill**，分两类性质：

### 4.1 Nextflow 流水线卡（3 张，prompt 驱动）

| id | 名称 | 流水线 | status | isNew |
|----|------|--------|--------|-------|
| bulk-rnaseq-nextflow-pipeline | Bulk RNA-seq pipeline | nf-core/rnaseq | available | true |
| single-cell-rnaseq-nextflow-pipeline | Single-cell RNA-seq pipeline | nf-core/scrnaseq | available | true |
| sarek-variant-calling-nextflow-pipeline | Variant calling pipeline | nf-core/sarek | available | true |

**关键洞察**：这 3 张卡 `isNew=true` 且 `status=available`，**不依赖 skillId，而是通过 prompt 直接驱动 Nextflow 流水线**。prompt 中都包含「Build and validate the required samplesheet... Show me the configured pipeline plan and expected outputs for approval before running it」——即**运行前需用户审批流水线计划**，这是 `compute-utilization-billing=True` 计费的实际触发点。

这 3 张卡与第59轮发现的 `htslib_samtools:1.24` 共享镜像直接呼应：rnaseq + sarek 正是共享该镜像的四流水线之二。

### 4.2 未落地能力卡（6 张）

| id | 名称 | status | 性质 |
|----|------|--------|------|
| citation-hard-gate-anti-hallucination | 引用硬门禁（反幻觉） | coming-soon | 平台级 |
| branded-deliverables-and-figures | 品牌化交付物 | available | 平台级（PDF/DOCX/PPTX） |
| wet-lab-characterization-adaptyv | 湿实验表征（Adaptyv Bio） | available | 第三方集成 |
| digital-pathology-imaging | 数字病理（Cellpose） | coming-soon | 平台级 |
| synthetic-lethal-paralogs | 合成致死旁系同源 | coming-soon | 靶点 |
| target-essentiality-dependency | 靶点必需性（DepMap） | coming-soon | 靶点 |

其中 4 张 `coming-soon`，说明这些能力**已规划但尚未上线**。

---

## 五、端点面增量测绘（本轮）

**skill 系统端点全部 404**（后端内部实现，不对外）：
`skills`、`skills/catalog`、`skills/list`、`agent/skills`、`skills/available`、`marketplace`、`marketplace/skills`、`skills/installed`

**计费/用量端点全部 404**（个人账户无计费 UI）：
`billing/overview`、`billing/usage`、`usage/compute`、`compute/usage`、`credits/balance`、`credits`、`account/credits`、`organization/billing`、`org/billing`、`billing/summary`、`usage/current`、`compute-utilization`

**流水线端点**：`pipelines/catalog` 存在（200，18KB），`pipelines`、`pipelines/list`、`nextflow`、`workflows`、`runs`、`jobs`、`compute` 均 404。

**agent 端点**：仅 `agent/model-profiles` 存在，`agent`、`agent/config`、`agent/capabilities`、`agent/tools`、`agent/models`、`agent/settings`、`agent/runtime`、`agent/profiles` 均 404。

---

## 六、本轮新增结论汇总

1. **能力卡片 = skill 系统的对外窗口**：84 张卡片通过 `skillId` 引用后端 skill，skill 端点不对外暴露。
2. **产品重心在靶点发现**：47/84（56%）能力卡属 target 阶段。
3. **3 张 Nextflow 流水线卡是计费载体**：prompt 驱动（非 skillId），运行前强制审批流水线计划，对应 `compute-utilization-billing=True`。
4. **9 张 skillId=None 卡分两类**：3 张 prompt 驱动的流水线卡 + 6 张未落地/平台级卡（4 张 coming-soon）。
5. **无企业专属能力**：`isEnterprise` 全为 0，个人账户可见全部 84 项。
6. **25 项 isNew 能力**：含靶点可成药性、知识图谱推理、CAR-T 设计、生成式逆合成、免疫组库等，反映近期产品扩张方向。

---

*数据来源：`E:/ResDomain/_tmp/r66/capabilities.json`（84 张能力卡全量）*
