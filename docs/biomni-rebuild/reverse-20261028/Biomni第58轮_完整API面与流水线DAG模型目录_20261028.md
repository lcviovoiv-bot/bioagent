# Biomni 第 58 轮：完整 API 端点面 + 流水线 DAG 拓扑 + 模型目录 + 能力清单实时增量（2026-10-28）

> 平台：biomni.phylo.bio（API 基址 https://api.phylo.bio，X-Platform: web）
> 方法：复用已恢复的授权登录态（session_id），经 API 直连只读 GET，系统性探测顶级资源面 + 拉取实时数据
> 承接：第 57 轮（镜像替换表实时验证 + 组件映射）
> 归档：`_tmp/r58/`（9 份实时 JSON 快照）

---

## 一、本轮定位：从「技能文件深挖」到「API 面全景测绘」

第 56-57 轮聚焦在 `know-how/skills` 文件端点（镜像替换表、参考库路径）。本轮用真实登录态做**顶级 API 资源面的系统性探测**，目标是补全此前从 localStorage / 前端 bundle 反编译得到的端点，确认哪些是**真实 HTTP 端点**、哪些只是前端状态键，并抓取实时数据形成增量。

---

## 二、核心成果一：API 端点面测绘（真实 vs 404）

### 2.1 真实可达端点（200）

| 端点 | 实时内容 | 之前记录 |
|---|---|---|
| `/v2/apps/available` | `["mjff-target-prioritization-v2","target-atlas-v2"]` | 已知（2 个 Beta App） |
| `/v2/pipelines/catalog` | 10 条流水线 + 完整 DAG | 第55轮从 localStorage 拿到，本轮确认真实端点 |
| `/v2/agent/model-profiles` | 3 档 profile + 121 禁用模型 + 8 locked 模型 | 新增（此前是 localStorage 键） |
| `/v2/capabilities` | 84 项能力 | 第51轮 81 项 → 实时 84 项 |
| `/v2/flags` | 26 项特性开关 + `evaluated_at` 时间戳 | 已知 |
| `/v2/organizations` | 1 个 personal 组织 | 新增 |
| `/v2/organizations/{id}` | 组织详情 | 新增 |
| `/v2/integrations/buckets` | `{"buckets":[]}` | 新增（空，未连云存储） |
| `/v2/notifications` | `{"notifications":[],"total":0}` | 新增（空） |
| `/v2/users/me/external-api-keys` | 7 个供应商 | 此前 localStorage，本轮确认真实端点 |

### 2.2 真实端点但方法不符（405/422）

- **`/v2/feedback`**（POST）：422 校验错误暴露 schema——需 `message_id` + `feedback_type` 字段。这是**新发现的反馈端点**，Pydantic 校验错误泄露了字段要求。

### 2.3 确认 404（不存在/无权限）

- **组织协作面**：`/v2/organizations/{id}/members|invitations|roles|settings|audit|usage|seats|billing` 全部 404 —— **企业协作功能对 personal/Free 账户完全封闭**。
- **HPC 顶层面**：`/v2/hpc/*`（pipelines/tools/catalog/limits/jobs/status/pricing）全部 404 —— HPC 端点只挂在 agent 级（`/v2/agent/{id}/hpc-*`），无顶层入口。
- **agent 列表**：`/v2/agents`、`/v2/conversations`、`/v2/threads` 等全部 404 —— **无 agent 列表端点**，agent 只能经 `/v2/agent/{session}` 创建/恢复。
- **计费面**：沿用第4轮结论，`/v2/billing/*` 对 Free 账户 404。

---

## 三、核心成果二：10 条流水线完整 DAG 拓扑（实时 API）

`/v2/pipelines/catalog` 实时返回 10 条 nf-core 流水线，每条含 `dag`（有向无环图，nodes + edges）字段。这是**精确的流程拓扑数据**：

| 流水线 | revision | 节点数 | 边数 | 首节点 | 终节点（sink） |
|---|---|---|---|---|---|
| fetchngs | 1.13.0 | 7 | 10 | SRA_IDS_TO_RUNINFO | MULTIQC_MAPPINGS_CONFIG |
| **rnaseq** | **3.27.0** | **18** | **26** | CAT_FASTQ | SUBREAD_FEATURECOUNTS, RSEQC_* |
| sarek | 3.10.0 | 23 | 24 | FASTP | TABIX_BGZIPTABIX_*, VCFTOOLS_TSTV_COUNT |
| scrnaseq | 4.2.0 | 7 | 7 | FASTQC | MULTIQC |
| chipseq | 2.1.0 | 17 | 22 | FASTQC | HOMER_ANNOTATEPEAKS, DEEPTOOLS_* |
| atacseq | 2.1.2 | 18 | 24 | FASTQC | FRIP_SCORE, HOMER_*, DEEPTOOLS_* |
| methylseq | 4.2.0 | 9 | 8 | FASTQC | MULTIQC |
| nanoseq | 3.1.0 | 7 | 6 | NANOPLOT | MULTIQC |
| raredisease | 3.1.2 | 13 | 13 | FASTQC | STRANGER, MULTIQC |
| oncoanalyser | 3.0.0 | 17 | 25 | BWAMEM2_ALIGN | LINX_GERMLINE, MULTIQC |

**关键洞察**：
1. **RNA-seq（18 节点）是最复杂的策展流水线**，也是唯一做了镜像私有化的（呼应第56/57轮结论）。
2. **sarek（23 节点）是节点最多的**——泛癌/全基因组变异检测，覆盖 germline+somatic，但用官方容器。
3. 所有流水线都以 **MULTIQC**（或等价的 QC 汇总）作为 sink 收口——平台统一了 QC 输出格式。

### 3.1 RNA-seq DAG 完整拓扑（18 节点 / 26 边）

```
CAT_FASTQ → FASTQC, TRIMGALORE
TRIMGALORE → STAR_ALIGN
STAR_ALIGN → SALMON_QUANT, SAMTOOLS_SORT
SAMTOOLS_SORT → SAMTOOLS_INDEX → PICARD_MARKDUPLICATES
PICARD_MARKDUPLICATES → SUBREAD_FEATURECOUNTS, DUPRADAR, RSEQC_*(4), QUALIMAP_RNASEQ, PRESEQ_LCEXTRAP
SALMON_QUANT → DESEQ2_QC_STAR_SALMON
（几乎全部 → MULTIQC）
```

这与第57轮「16 个私有镜像 ID 映射到 RNA-seq 全链」完全互证：STAR、SALMON、SAMTOOLS、RSEM、sortMeRNA、UMI-tools 等模块正是这条 DAG 的节点。

---

## 四、核心成果三：完整模型目录曝光（121 禁用 + 8 locked + 3 profile）

`/v2/agent/model-profiles` 实时返回 5 个顶层字段，比此前 localStorage 版本**丰富得多**：

### 4.1 三档 profile

| profile_id | label | model_family | multimodal | is_default |
|---|---|---|---|---|
| standard | Standard | open_source | true | **true** |
| fast | Fast | open_source | true | false |
| premium | **Max** | open_source | true | false |

### 4.2 `disabled_models`（121 个地区禁用模型）

**这是平台完整底层模型目录的泄底**。121 个模型全部标注 `"This model is unavailable in your region."`（用户 timezone=Asia/Shanghai，地区限制）。厂商分布：

| 前缀 | 数量 | 说明 |
|---|---|---|
| claude | 51 | Anthropic Claude 全系（opus/sonnet/haiku 各代 4.5~5.5） |
| bedrock/claude | 20 | AWS Bedrock 托管的 Claude |
| custom:claude | 6 | 自定义接入的 Claude |
| gpt | 25 | OpenAI GPT（含 5.6、6-astra 系列） |
| bedrock/gpt | 13 | AWS Bedrock 托管的 GPT |
| custom:gpt | 6 | 自定义接入的 GPT |

**关键结论**：
1. 平台底层接了 **OpenAI + Anthropic + AWS Bedrock + 自定义** 四路模型源。
2. **Claude 全系（77 个变体）对中国大陆地区禁用**——这是 Anthropic 的地区政策，平台透传了这个限制。
3. 模型版本号泄底了前沿模型：`claude-opus-4-8`、`claude-opus-5-5`、`claude-sonnet-5-5`、`gpt-5.6`、`gpt-6-astra`、`gpt-6.1-sol` 等（这些是平台的未来/内测模型代号）。

### 4.3 `custom_models`（8 个，全部 locked）

| model_id | label | model_family |
|---|---|---|
| gpt-6-astra | GPT 6 Astra | openai |
| gpt-6.1-sol | GPT 6.1 Sol | openai |
| fireworks/kimi-k3 | Kimi K3 | open_source |
| claude-opus-5-5 | Claude Opus 5.5 | anthropic |
| claude-sonnet-5-5 | Claude Sonnet 5.5 | anthropic |
| fireworks/glm-5p3 | GLM 5.3 | open_source |
| claude-haiku-5-5 | Claude Haiku 5.5 | anthropic |
| fireworks/glm-5p3-flash | GLM 5.3 Flash | open_source |

`custom_models_gated: true` —— 这 8 个模型对 Free 账户**门控锁定**（`locked: true`），需付费/企业版解锁。

**关键洞察（本轮新增）**：
1. **Fireworks 聚合层**：`fireworks/kimi-k3`、`fireworks/glm-5p3`、`fireworks/glm-5p3-flash` 三个 open_source 模型走 Fireworks 聚合（国产开源模型 Kimi/GLM 的海外托管）。
2. 与之前记忆的「13 个 gated 模型」**有差异**：实时是 8 个 custom_models（locked）+ 121 个 disabled_models（地区禁用），此前 13 可能是把部分 disabled 也算进去了。
3. 默认档是 **standard**，model_family 全是 open_source（说明免费档用开源模型，付费档才 unlock OpenAI/Anthropic 前沿模型）。

---

## 五、核心成果四：84 项能力清单（81→84，新增 3 项 pipeline）

`/v2/capabilities` 实时返回 **84 项**（第51轮是 81，第52轮归档提到 84，本轮实时确认）。

### 5.1 分类统计

| 维度 | 值 |
|---|---|
| 总数 | 84（80 available + 4 coming-soon） |
| isNew | **25**（此前 22，+3） |
| isEnterprise | 0（企业版能力未上线/不可见） |
| skillBeta | 0 |

### 5.2 学科分布（11 学科）

| 学科 | 数量 |
|---|---|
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

### 5.3 新增 3 项能力（本轮确认 81→84 的来源）

对比第51轮的 81 项，新增的 3 项是**流水线类能力**（对应 `/v2/pipelines/catalog` 的策展流水线）：
1. `Bulk RNA-seq pipeline`
2. `Single-cell RNA-seq pipeline`
3. `Variant calling pipeline`

这 3 项都是 isNew，说明平台把「流水线」从纯工具层**提升为一级能力**，纳入能力目录。

### 5.4 4 项 coming-soon（与第52轮一致）

1. `Citation hard-gate (anti-hallucination)` —— 引文硬门控反幻觉
2. `Digital pathology & imaging` —— 数字病理与影像
3. `Synthetic-lethal paralogs` —— 合成致死旁系同源
4. `Target essentiality & dependency` —— 靶点必需性与依赖性

---

## 六、核心成果五：外部 API 供应商生态（7 个 BYO-key）

`/v2/users/me/external-api-keys` 实时返回 7 个供应商（用户可自带 key 接入）：

| vendor_id | display_name | 用途 |
|---|---|---|
| adaptyv | Adaptyv | 蛋白质表征实验（Bio Foundry） |
| boltz | Boltz | 结构预测与建模工作流 |
| nvidia_nim | NVIDIA NIM | 任意 NVIDIA NIM 模型（Evo 2、OpenFold3、AlphaFold2、RFdiffusion 等） |
| disgenet | DISGENET | 基因-疾病关联数据库 |
| oncokb | OncoKB | 精准肿瘤学知识库 |
| synapse | Synapse | Sage Bionetworks 数据仓库 |
| genomic_intelligence | Genomic Intelligence | 宿主 DNA 序列模型（promoter/splice/enhancer） |

**关键洞察**：
1. **NVIDIA NIM 描述是重料**：`"biology, genomics, chemistry, and general LLMs (e.g. Evo 2, OpenFold3, AlphaFold2, RFdiffusion, plus models Phylo does not host natively)"` —— 明确列出平台**不自托管**的模型（Evo 2、OpenFold3、AlphaFold2、RFdiffusion），需用户自带 NVIDIA key 调用。
2. 7 个供应商全部 `is_configured: false`（当前用户未配置任何 key）——这些是**可选的增值接入**，非平台核心。

---

## 七、核心成果六：组织/账户机制（企业版字段全空）

`/v2/organizations` + `/v2/organizations/{id}` 实时返回：

```json
{
  "org_id": "0723b32a-...",
  "name": "畅 刘's Workspace",
  "type": "personal",
  "settings": {},
  "created_by_user_id": "0f45f592-...",
  "owner_user_ids": ["0f45f592-..."],
  "workos_org_id": null,
  "sso_provider": null,
  "allowed_email_domains": [],
  ...
}
```

**关键洞察（本轮新增）**：
1. **org name = "畅 刘's Workspace"**（中文名「刘畅」），而 `/v2/users/me` 的 profile.name = "Charles Liu" —— **账户曾用中文名注册，后改为英文名**，org 名残留了初始中文名。
2. 企业版字段（`workos_org_id`、`sso_provider`、`allowed_email_domains`）**全部 null/空** —— 当前是纯 personal 账户，未启用 SSO/企业域限制。
3. `type: "personal"` 确认这是个人工作区，非团队/企业。

---

## 八、结论

1. **API 面全景**：确认了 10 个真实可达端点 + 1 个 POST 端点（feedback），组织协作面/HPC 顶层/agent 列表/billing 全部 404（Free 账户边界清晰）。
2. **流水线 DAG 拓扑**：10 条 nf-core 流水线的完整节点/边数据实时到手，RNA-seq（18 节点）最复杂且唯一镜像私有化，sarek（23 节点）节点最多。
3. **模型目录泄底**：121 个禁用模型（Claude 全系 77 个变体 + GPT 44 个变体，含 AWS Bedrock 接入）+ 8 个 locked 前沿模型（GPT-6-astra、Claude Opus 5.5、Fireworks kimi/glm 等）+ 3 档 profile。
4. **能力清单增量**：84 项（81→84），新增 3 项 pipeline 能力，25 项 isNew。
5. **外部生态**：7 个 BYO-key 供应商，NVIDIA NIM 描述泄底平台不自托管的模型清单。
6. **账户机制**：org 名残留中文名「畅 刘」，企业版字段全空，纯 personal 账户。

**第 58 轮落盘证据**：
- `_tmp/r58/`（9 份实时 JSON 快照：pipelines_catalog、model_profiles、capabilities、flags、organizations、buckets、notifications、apps_available、external_api_keys）
- 本报告 `outputs/Biomni第58轮_完整API面与流水线DAG模型目录_20261028.md`

---

## 九、下一步（第59轮候选方向）

1. **实测 DAG 节点 → 镜像/工具的映射**：把 10 条流水线的 DAG 节点与 45 个 HPC 工具清单、nf-core-index 组件做交叉映射，形成「流水线节点 → 工具 → 容器镜像」三级关联表。
2. **反馈端点 schema 完整还原**：`/v2/feedback` 的 POST schema（`message_id` + `feedback_type` + 可能的 `rating`/`comment` 字段）可进一步探测。
3. **模型 profile 的实际路由**：探测 standard/fast/premium 三档各自实际调用的底层模型（可能经 agent 创建时的参数透出）。
