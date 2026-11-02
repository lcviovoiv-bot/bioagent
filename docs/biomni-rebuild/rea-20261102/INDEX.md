# Biomni 站点增量深挖归档（2026-11-02）

> 本次为 **站点增量深挖**，基准对齐上次逆向（`rea-20261020`，2026-10-20 收官）。
> 对象：线上站点 `https://biomni.phylo.bio` + 后端 `https://api.phylo.bio`
> 方法：复用上次的站点 diff 机制（三维度 diff）+ 前端 chunk 静态逆向 + 登录态 API 抓取

## 一、结论速览

站点自 2026-10-20 以来发生了显著迭代（与 GitHub 仓库「BioAgent 品牌统一 / HeroUI 迁移」提交吻合）：

1. **前端整体重构**：chunk 命名规则从点号（`2076.b87ca...`）改为连字符（`1059-022d...`），全量重打包（44 JS + 3 CSS）。
2. **功能开关**（26→27）：新增 `enable-citation-at-markers`、`agent-publication-proposals`、`artifact-sharing`；开启 `compute-utilization-billing`（计算用量计费）、`enable-html-decks`（HTML 幻灯片）。
3. **能力扩展**（81→84）：新增 Bulk RNA-seq / Single-cell RNA-seq / Variant calling 三条流水线能力。
4. **技能库重组**（102→104）：`nextflow-*` 泛化为 `pipeline-*`，新增 `med-chem-filters`、`scaffold-and-ring-systems-analysis`。
5. **模型切换**：Max 档 `model_family` 从 `open_source` → `openai`；接入 8 个具体模型（GPT-6 Astra/Sol、Claude Opus/Sonnet/Haiku 5.5、Kimi K3、GLM 5.3）。
6. **新 API 面**：`/v2/changelogs/latest` 揭示 Deck 幻灯片编辑器（10-28 发布）；`/v2/admin/*`（15 端点，需 superadmin）；`/v2/files/*`（20+ 文件端点）；7 个外部生物信息 API vendor。

## 二、目录结构

```
rea-20261102/
├── INDEX.md                         本索引
├── 01_报告/
│   ├── 增量深挖报告_20261102.md      主报告（四主线：前端/API/模型/新功能）
│   ├── diff_baseline_vs_20261102.md  三维度 diff 结果（flags/capabilities/pipelines/skills）
│   └── UI捕获对齐记录_commit78b926e.md 与上次 UI 捕获（commit 78b926e）的去重对齐
├── 02_API快照/                        本次登录态抓取的 API 响应（59 端点 + 汇总）
│   ├── v2_*.json                      /v2/ 业务端点（含 capabilities/pipelines/model-profiles 等）
│   ├── v2_admin_*.json                /v2/admin/*（403，需 superadmin）
│   ├── pipelines_dag_full.json        10 条流水线完整 DAG（136 节点 / 165 边）
│   └── _summary.json / _new_summary.json  抓取汇总
├── 03_前端逆向/
│   ├── api_paths_full.txt            完整 API 路径清单（87 个）
│   ├── chunk_urls.txt                首页 JS chunk 清单（44 个）
│   ├── deep_chunks.txt               深层页面 chunk 清单（61 个）
│   └── css_urls.txt                  CSS 清单（3 个）
├── 04_Skill正文/
│   └── entrypoints/                   104 个 know-how skill 的完整 SKILL.md 正文
├── 05_流水线解析/
│   ├── pipelines_full_parsed.json     68 个 PipelineDef 完整解析（含商业字段）
│   ├── skills_full_manifest.json      104 个 skill 完整清单（正文/脚本覆盖）
│   ├── pipelines_business_ids.txt     62 个业务流水线 id 清单
│   └── sourcecode/                    13 个 TS 源码（catalog/upstream-map/analysis-chain 等）
├── 线上功能与源码实现映射报告_20261102.md   线上功能↔源码映射（skill 正文 + 62 流水线）
└── 源码三层深挖报告_20261102.md           真实运行层/Agent编排层/HPC天河层（36 新增源码）
```

## 三、增量关键发现（详见 01_报告）

### 3.1 流水线板块（全新页面）
`/pipelines?tab=modules` 是**上次完全没有的新板块**，含三大 tab：
- **流水线**：10 条 nf-core 流水线（fetchngs/rnaseq/sarek/scrnaseq/chipseq/atacseq/methylseq/nanoseq/raredisease/oncoanalyser），数据源 `GET /v2/pipelines/catalog`
- **模块**：74 页 nf-core 模块（前端静态索引，点击跳 nf-co.re 官方）
- **自定义流水线**：3 个引导入口（从分析开始 / 创建模块 / HPC 验证）
- 拓扑图用 React Flow（`@xyflow/react`）渲染，完整 DAG 已存入 `pipelines_dag_full.json`

### 3.2 模型路由升级
- Max 档 `model_family`：`open_source` → `openai`
- 8 个锁定模型：`gpt-6-astra`、`gpt-6.1-sol`、`claude-opus-5-5`、`claude-sonnet-5-5`、`claude-haiku-5-5`、`kimi-k3`（fireworks）、`glm-5p3`、`glm-5p3-flash`

### 3.3 权限模型
`/v2/admin/*` 返回 `Superadmin privileges required`，揭示「组织 admin / 平台 superadmin」两级权限。

### 3.4 外部集成
7 个外部生物信息 API vendor：Adaptyv、Boltz、NVIDIA NIM、DISGENET、OncoKB、Synapse、Genomic Intelligence。

## 四、已到边界（当前登录态无法继续）

1. HPC 运行时数据（需先跑流水线产生 session）
2. `admin/*` 具体配置（需 superadmin 权限）
3. 灰度功能实际数据（`artifact-sharing`、`agent-publication-proposals` 已实现但 flag 关闭）
4. billing 真实路径（上次就 404，需付费流程触发）
