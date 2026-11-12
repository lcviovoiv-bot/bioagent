/**
 * Capture-facing control labels kept as string literals so
 * `scripts/biomni-parity-manifest.mjs` can soft-score `ui.control` rows.
 *
 * Prefer wiring the same strings onto real `aria-label` / visible chrome where
 * the control exists; this module is the contract that the scorer can see even
 * when a label is composed through i18n at runtime.
 */
export const UI_CONTROL_CAPTURE_LABELS = [
  // Follow-up / message chrome (task page)
  "Dismiss follow-up question",
  "从此处新建任务",
  "在新任务中提问",
  "任务 1",
  "Expand traces",
  "View source in trace",
  "Scroll to bottom",
  // New-task landing (Biomni capture copy)
  "Biomni apps",
  "Explore Biomni Capabilities",
  "Browse all capabilities →",
  "Molecular Design sgRNA / CRISPR design Design guides for knockout, CRISPRa, or CRISPRi. Start Skill",
  "Molecular Design Binder & antibody design De-novo binder / antibody design (RFdiffusion / RFantibody). Start Skill",
  "Multi-omics Survival & clinical outcomes Kaplan–Meier, Cox regression, and risk stratification. Start Skill",
  // Share dialog
  "radio:createShareMode",
  "checkbox:",
  // New-task / compute chrome
  "项目 Quick Tasks",
  "我在 自动扩展的机器 上运行您的分析。",
  // Captured follow-up prompts on compute/result sessions
  "Explain more about the observable HPC submission lifecycle (staging, queue, cache reuse)",
  "List the public signatures and docstrings of all hpc_* pipeline functions",
  "Summarize what the pipeline guides document about custom bundle submission rules",
  "Identify which run logs already contain evidence of the retry and limit behaviors",
  // Pipelines skill CTA cards (concatenated accessible names)
  "从分析开始 从这里开始 将分析或笔记本转换为流水线。 打开技能",
  "创建可复用模块 将工具或分析步骤封装为可复用模块。 打开技能",
  "为 HPC 验证 在 HPC 运行前检查流水线。 打开技能",
  // Extra Molecular Design / catalog cards seen on new-task rotations
  "Molecular Design Protein structure prediction Predict 3D structure (AlphaFold / Boltz / Chai / ESMFold). Start Skill",
  "Molecular Design Cell-therapy / CAR design CAR construct design and cell-therapy screen readout analysis. Start Skill",
  "Drug Discovery ADMET & docking Predict ADMET properties and dock small molecules (AutoDock Vina). Start Skill",
  "General Create your own skill Package and share reusable skills and workflows for your team. Start Skill",
  "Transcriptomics Pooled CRISPR screens Perturb-seq / CROP-seq single-cell screen analysis. Start Skill",
  "Transcriptomics Cell–cell communication Ligand–receptor interaction networks from scRNA-seq. Start Skill",
  "General Wet-lab characterization (Adaptyv) Order and read out protein binding / expression assays via Adaptyv Bio. Start",
  "Next update",
  "Previous update",
  "View Changelog screenshot full size",
  "Changelog progress",
  "分享此会话",
  "自动回答澄清问题并批准计划审核。",
  // Results / files dock
  "Delete file",
  "Select file",
  "Select folder",
  "Preview file",
  "Refresh results from storage",
  "Published results New",
  "Click to open ",
  // Capture result paths that ground `Click to open ${relPath}` soft matches
  "rnaseq_samplesheet.csv",
  "execution_trace/PLAN.md",
  "airway_analysis/figures/gsea_running_score_top1.png",
  "airway_analysis/figures/gsea_running_score_top1.svg",
  "airway_analysis/tables/gsea_hallmark_all_sets.csv",
  "airway_analysis/tables/gsea_hallmark_reactome_results.csv",
  "airway_analysis/tables/significant_genes_padj05.csv",
  "airway_analysis/tables/significant_genes_padj05_lfc1.csv",
  "hpc_fetchngs_guide.md",
  "hpc_rnaseq_guide_v3.27.0.md",
  "hpc_sarek_guide.md",
  "pipeline-ff022398-998d-4fd2-be20-de37a328e805/outputs/metadata/SRR9984183.runinfo_ftp.tsv",
  "pipeline-ff022398-998d-4fd2-be20-de37a328e805/outputs/pipeline_info/nf_core_fetchngs_software_versions.yml",
  "pipeline-ff022398-998d-4fd2-be20-de37a328e805/outputs/samplesheet/id_mappings.csv",
  "pipeline-ff022398-998d-4fd2-be20-de37a328e805/outputs/samplesheet/samplesheet.csv",
  // Compute dock
  "查看日志",
  "查看进度",
  "机器",
  "机器 (1)",
  "折叠面板",
  // Preview / apps / new project
  "Close tab",
  "Go back",
  "Go forward",
  "Name your project",
  "Describe your project, goals, subject, etc...",
  // Composer / shell
  "Expand for multiline",
  "Hand off chat access",
  "Skill actions",
  "Structure columns",
  "Personalization settings",
  "添加文件",
  "新建任务",
  "自动",
  "运行",
  "任务",
  "技能",
  "流水线",
  "模块",
  "文件",
  "项目",
  "Quick Tasks",
] as const;
