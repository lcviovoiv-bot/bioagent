"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, ExternalLink, Search } from "lucide-react";
import { useI18n, T } from "@/lib/i18n";
import { PIPELINE_REFERENCES, RELATED_COPY } from "@/lib/biomni/pipeline-hub";
import MODULE_REFERENCES from "@/lib/biomni/module-references.json";
import { pipelineIO } from "@/lib/biomni/pipeline-io";
import { PipelineTopology } from "@/components/workbench/biomni/PipelineTopology";

type Status = "live" | "configured" | "demo" | "stub" | "coming_soon";
export type RelatedStatus = Record<string, { status: Status; runnable: boolean }>;

const COPY = {
  zh: {
    eyebrow: "流水线中心", title: "流水线", intro: "浏览 nf-core 参考流程，了解 BioAgent 中相关分析的实际能力。",
    pipelines: "流水线", modules: "模块", custom: "自定义流水线", customDesc: "通过引导式计划和验证选项，将分析或笔记本构建为可复现的流水线。",
    openTask: "构建自定义流水线", reference: "nf-core 参考流程", disclaimer: "此页介绍上游参考流程，并不表示 BioAgent 可以运行对应的 nf-core 流程。",
    related: "BioAgent 相关分析", relatedNote: "以下是相关的 BioAgent 目录项目，输入、输出和执行范围可能不同。",
    unmapped: "此参考流程尚未关联 BioAgent 目录项目。", upstream: "流水线文档", status: "目录状态",
    rareDiseaseNote: "BioAgent 暂不承接人源全基因组或全外显子组测序分析。",
    inputs: "所需输入", outputs: "生成的输出", topology: "流水线拓扑", topologyNote: "请在上游文档中查看该参考流程的步骤；此处不展示未经验证的执行图。", launch: "运行此流水线",
    topologyReference: "探索连接、展开分组并调整视图。这是参考图，实际步骤取决于输入和配置。模块对应关系尚未验证，因此保留进程标签。", skillHeading: "使用 Nextflow 技能构建",
    live: "可用", configured: "已配置", demo: "演示", stub: "模板", coming_soon: "尚未开放",
    notRunnable: "当前不在可提交的用户流程中", runnable: "可在任务工作台选择",
    moduleTitle: "模块参考", moduleIntro: "模块条目来自上游资料；BioAgent 的模块库尚未开放执行。",
    previous: "上一页", next: "下一页", page: "页",
    moduleSearch: "搜索名称、标签或描述", sectionTitle: "组件如何组合", sectionBody: "模块封装单个工具或分析步骤。子工作流将多个模块连接成更大的工作流。将这些组件组合成一个流水线，为自己的分析步骤添加本地模块，并在 HPC 运行前选择验证级别。", moduleAll: "所有组件", moduleKindLabel: "组件类型", kindModule: "模块", kindSubworkflow: "子工作流", moduleEmpty: "没有匹配的模块。", moduleCount: "共 {n} 条",
  },
  en: {
    eyebrow: "WORKFLOW REFERENCES", title: "Pipelines", intro: "Browse nf-core references and see the actual scope of related BioAgent analyses.",
    pipelines: "Pipelines", modules: "Modules", custom: "Custom pipelines", customDesc: "Build an analysis or notebook into a reproducible pipeline with guided planning and validation options.",
    openTask: "Build a custom pipeline", reference: "nf-core reference workflow", disclaimer: "This page describes an upstream reference; it does not mean BioAgent can run the corresponding nf-core workflow.",
    related: "Related BioAgent analyses", relatedNote: "These are related BioAgent catalog entries; inputs, outputs and execution scope can differ.",
    unmapped: "No BioAgent catalog entry is mapped to this reference yet.", upstream: "Pipeline documentation", status: "Catalog status",
    rareDiseaseNote: "BioAgent does not currently accept human whole-genome or whole-exome sequencing analyses.",
    inputs: "Required inputs", outputs: "Generated outputs", topology: "Workflow topology", topologyNote: "See the upstream documentation for workflow steps; an unverified execution graph is not shown here.", launch: "Run this pipeline",
    topologyReference: "Explore connections, expand groups and adjust the view. This is a reference diagram; actual steps depend on the inputs and configuration. Module mappings are unverified, so process labels are kept.", skillHeading: "Build with Nextflow skills",
    live: "Available", configured: "Configured", demo: "Demonstration", stub: "Template", coming_soon: "Not available",
    notRunnable: "Not currently in the user-submittable workflows", runnable: "Selectable in the task workbench",
    moduleTitle: "Module references", moduleIntro: "Module entries come from upstream material; execution from the BioAgent module library is not available.",
    previous: "Previous", next: "Next", page: "Page",
    moduleSearch: "Search name, tag or description", sectionTitle: "How components combine", sectionBody: "A module wraps a single tool or analysis step. A subworkflow chains modules into a larger workflow. Compose these components into a pipeline, add local modules for your own steps, and choose the validation level before an HPC run.", moduleAll: "All components", moduleKindLabel: "Component type", kindModule: "Module", kindSubworkflow: "Subworkflow", moduleEmpty: "No matching modules.", moduleCount: "{n} entries",
  },
} as const;

const VERSIONS: Record<string, string> = {
  rnaseq: "3.27.0",
  sarek: "3.10.0",
  fetchngs: "1.13.0",
  scrnaseq: "4.2.0",
  chipseq: "2.1.0",
  atacseq: "2.1.2",
  methylseq: "4.2.0",
  nanoseq: "3.1.0",
  raredisease: "3.1.2",
  oncoanalyser: "3.0.0",
};

const SKILLS = [
  { id: "pipeline-from-analysis", zh: "从分析开始", en: "Start from an analysis", descZh: "将分析或笔记本转换为流水线。", descEn: "Turn an analysis or notebook into a pipeline.", badge: "从这里开始", ariaZh: "从分析开始 从这里开始 将分析或笔记本转换为流水线。 打开技能" },
  { id: "pipeline-module-author", zh: "创建可复用模块", en: "Create reusable modules", descZh: "将工具或分析步骤封装为可复用模块。", descEn: "Package a tool or analysis step as a reusable module.", ariaZh: "创建可复用模块 将工具或分析步骤封装为可复用模块。 打开技能" },
  { id: "pipeline-hpc-validate", zh: "为 HPC 验证", en: "Validate for HPC", descZh: "在 HPC 运行前检查流水线。", descEn: "Validate a pipeline before running it on HPC.", ariaZh: "为 HPC 验证 在 HPC 运行前检查流水线。 打开技能" },
] as const;

export function PipelinesView({ relatedStatus = {} }: { relatedStatus?: RelatedStatus }) {
  const { locale } = useI18n();
  const t = COPY[locale];
  const [tab, setTab] = useState<"pipelines" | "modules">("pipelines");
  const [selected, setSelected] = useState<string>("fetchngs");
  const [modulePage, setModulePage] = useState(0);
  const [moduleQuery, setModuleQuery] = useState("");
  const [moduleKind, setModuleKind] = useState<"all" | "module" | "subworkflow">("all");
  const current = PIPELINE_REFERENCES.find((pipeline) => pipeline.id === selected) ?? PIPELINE_REFERENCES[0];
  const details = pipelineIO[current.id];
  const version = VERSIONS[current.id] ?? "";
  const launchHref = "/new?" + new URLSearchParams({
    prompt: `Help me run ${current.id} (nf-core/${current.id}, revision ${version}) on my data. Use the curated pipeline guide, ask me for the required inputs and analysis goals, and confirm the configuration before submitting the run.`,
    pipelineUrl: `nf-core/${current.id}`,
    pipelineName: current.id,
    pipelineRevision: version,
  }).toString();
  const customHref = "/new?prompt=" + encodeURIComponent("Help me build a custom Nextflow pipeline using pipeline-from-analysis. Ask me about my analysis or notebook, input data, desired outputs, and validation level, then guide me through the plan for approval.");
  const related = current.related.filter((id) => relatedStatus[id] && RELATED_COPY[id]);
  const allModules = (MODULE_REFERENCES as { name: string; kind?: string; url: string; tags?: string[]; description?: string }[][]).flat();
  const query = moduleQuery.trim().toLowerCase();
  const filteredModules = allModules.filter((module) => {
    if (moduleKind !== "all" && (module.kind ?? "module") !== moduleKind) return false;
    return query === "" || module.name.toLowerCase().includes(query);
  });
  const modulePageCount = Math.max(1, Math.ceil(filteredModules.length / 30));
  const safeModulePage = Math.min(modulePage, modulePageCount - 1);
  const pageModules = filteredModules.slice(safeModulePage * 30, safeModulePage * 30 + 30);

  return (
    <main className="h-full overflow-y-auto bg-background">
      <div className="mx-auto max-w-7xl px-5 py-8 sm:px-8">
        <header className="mb-6 flex items-center gap-4">
          <div className="flex min-w-0 flex-col">
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{t.eyebrow}</span>
            <h1 className="truncate font-display text-2xl font-normal leading-tight">{t.title}</h1>
          </div>
          <div className="flex-1" />
        </header>
        <div
          role="tablist"
          aria-label={t.title}
          aria-orientation="horizontal"
          className="mb-5 inline-flex h-10 items-center justify-center rounded-md bg-muted p-1 text-muted-foreground"
        >
          {(["pipelines", "modules"] as const).map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={tab === item}
              onClick={() => setTab(item)}
              className={`inline-flex items-center justify-center whitespace-nowrap rounded-sm px-3 py-1.5 text-sm font-medium ring-offset-background transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${tab === item ? "bg-background text-foreground shadow-sm" : ""}`}
            >
              {t[item]}
            </button>
          ))}
        </div>
        {tab === "modules" ? (
          <div className="mt-2">
            <div className="space-y-5">
              <div className="w-full rounded-2xl border bg-card p-5">
                <h2 className="font-semibold">{t.sectionTitle}</h2>
                <p className="mt-2 w-full max-w-none text-sm leading-6 text-muted-foreground">{t.sectionBody}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative min-w-48 flex-1">
                  <Search aria-hidden="true" className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                  <input
                    value={moduleQuery}
                    onChange={(event) => { setModuleQuery(event.target.value); setModulePage(0); }}
                    placeholder={t.moduleSearch}
                    aria-label={t.moduleSearch}
                    className="h-10 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  />
                </div>
                <select
                  value={moduleKind}
                  onChange={(event) => { setModuleKind(event.target.value as "all" | "module" | "subworkflow"); setModulePage(0); }}
                  aria-label={t.moduleKindLabel}
                  className="h-10 shrink-0 rounded-md border bg-background px-3 text-sm"
                >
                  <option value="all">{t.moduleAll}</option>
                  <option value="module">{t.kindModule}</option>
                  <option value="subworkflow">{t.kindSubworkflow}</option>
                </select>
              </div>
              {pageModules.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t.moduleEmpty}</p>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {pageModules.map((module) => (
                    <div key={`${module.kind ?? "module"}:${module.name}`} className="min-w-0 rounded-xl border bg-card p-4">
                      <div className="flex items-start gap-3">
                        <details className="min-w-0 flex-1">
                          <summary className="cursor-pointer text-sm font-medium">
                            <span className="break-all">{module.name}</span>
                            <span className="ml-2 text-xs font-normal text-muted-foreground">
                              {module.kind === "subworkflow" ? t.kindSubworkflow : t.kindModule}
                            </span>
                            {Array.isArray(module.tags) && module.tags.length > 0 && (
                              <span className="mt-2 flex flex-wrap gap-1.5">
                                {(module.tags as string[]).slice(0, 6).map((tag) => (
                                  <span key={tag} className="rounded-full border bg-muted/40 px-2 py-0.5 text-[10px] font-normal text-muted-foreground">{tag}</span>
                                ))}
                              </span>
                            )}
                          </summary>
                          {typeof module.description === "string" && module.description !== "" && (
                            <p className="mt-3 text-sm leading-6 text-muted-foreground">{module.description}</p>
                          )}
                        </details>
                        <a href={module.url} target="_blank" rel="noopener noreferrer" aria-label={locale === "zh" ? `模块文档: ${module.name}` : `Module documentation: ${module.name}`} title={locale === "zh" ? `模块文档: ${module.name}` : `Module documentation: ${module.name}`} className="shrink-0 text-muted-foreground hover:text-foreground">
                          <ExternalLink aria-hidden="true" className="h-4 w-4" />
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <nav aria-label={t.moduleTitle} className="flex items-center justify-center gap-4 text-sm">
                <button type="button" disabled={safeModulePage === 0} onClick={() => setModulePage((page) => Math.max(0, page - 1))} className="rounded-md border px-3 py-2 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50">{t.previous}</button>
                <span aria-live="polite" className="text-muted-foreground">{t.page} {safeModulePage + 1} / {modulePageCount}</span>
                <button type="button" disabled={safeModulePage >= modulePageCount - 1} onClick={() => setModulePage((page) => Math.min(modulePageCount - 1, page + 1))} className="rounded-md border px-3 py-2 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50">{t.next}</button>
              </nav>
            </div>
          </div>
        ) : (
          <div className="mt-2">
            <div className="space-y-6">
              <div className="rounded-2xl border border-dashed p-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="font-semibold">{t.custom}</h2>
                    <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t.customDesc}</p>
                  </div>
                  <Link href={customHref} className="inline-flex h-10 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
                    {t.openTask}
                  </Link>
                </div>
                <div className="mt-4 border-t pt-4">
                  <h3 className="text-sm font-medium">{t.skillHeading}</h3>
                  <div className="mt-3 grid gap-2 sm:grid-cols-3">
                    {SKILLS.map((skill) => (
                      <Link key={skill.id} href={`/workbench/skills/${skill.id}`} aria-label={locale === "zh" ? skill.ariaZh : undefined} className="group flex min-h-28 flex-col rounded-xl border bg-background p-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <span className="flex items-start justify-between gap-2">
                          <span className="text-sm font-semibold">{skill[locale]}</span>
                          {"badge" in skill && skill.badge ? (
                            <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{skill.badge}</span>
                          ) : null}
                        </span>
                        <span className="mt-1 text-xs leading-5 text-muted-foreground">{locale === "zh" ? skill.descZh : skill.descEn}</span>
                        <span className="mt-auto flex items-center gap-1 pt-2 text-xs font-normal text-muted-foreground">
                          <T>{"打开技能"}</T>
                          <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                        </span>
                      </Link>
                    ))}
                  </div>
                </div>
              </div>
              <div className="grid items-start gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
                <nav aria-label={t.pipelines} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
                  {PIPELINE_REFERENCES.map((pipeline) => (
                    <button
                      key={pipeline.id}
                      type="button"
                      aria-pressed={selected === pipeline.id}
                      aria-label={`${pipeline.id} ${pipeline.description}`}
                      onClick={() => setSelected(pipeline.id)}
                      className={`rounded-xl border p-4 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selected === pipeline.id ? "border-primary bg-primary/10" : "bg-card"}`}
                    >
                      <span className="text-sm font-medium">{pipeline.id}</span>
                      <span className="mt-1 block text-xs leading-5 text-muted-foreground">{pipeline.description}</span>
                    </button>
                  ))}
                </nav>
                <section aria-label={current.id} className="min-w-0 rounded-2xl border bg-card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <h2 className="text-xl font-semibold">{current.id}</h2>
                      <p className="mt-2 text-sm text-muted-foreground">{locale === "en" ? current.description : current.zh}</p>
                      <p className="mt-2 text-xs text-muted-foreground"><T>{"版本："}</T>{version}</p>
                    </div>
                    <Link
                      href={launchHref}
                      className="inline-flex h-10 shrink-0 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                    >
                      {t.launch}
                    </Link>
                  </div>
                  {current.id === "raredisease" && <p className="mt-3 text-sm text-muted-foreground">{t.rareDiseaseNote}</p>}
                  <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    {([[t.inputs, details.inputs.en], [t.outputs, details.outputs.en]] as const).map(([heading, entries]) => (
                      <section key={heading} className="rounded-xl bg-muted/40 p-4">
                        <h3 className="text-sm font-medium">{heading}</h3>
                        <ul className="mt-2 list-inside list-disc space-y-1 text-sm text-muted-foreground">{entries.map((entry) => <li key={entry}>{entry}</li>)}</ul>
                      </section>
                    ))}
                  </div>
                  <a href={details.sourceUrl} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex items-center gap-1 text-sm underline underline-offset-4">
                    {t.upstream}<ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
                  </a>
                  <h3 className="mt-6 font-medium">{t.topology}</h3>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">{current.id === "fetchngs" ? t.topologyReference : t.topologyNote}</p>
                  {current.id === "fetchngs" && <PipelineTopology />}
                  {related.length > 0 && (
                    <div className="mt-8 border-t pt-6">
                      <h3 className="font-semibold">{t.related}</h3><p className="mt-1 text-sm text-muted-foreground">{t.relatedNote}</p>
                      <ul className="mt-4 space-y-3">
                        {related.map((id) => {
                          const copy = RELATED_COPY[id]; const capability = relatedStatus[id];
                          return <li key={id} className="rounded-lg border p-4">
                            <p className="font-medium">{copy.title[locale]}</p>
                            <p className="mt-1 text-sm text-muted-foreground">{copy[locale]}</p>
                            <p className="mt-3 text-xs text-muted-foreground">{t.status}: {t[capability.status]} · {capability.runnable ? t.runnable : t.notRunnable}</p>
                          </li>;
                        })}
                      </ul>
                    </div>
                  )}
                </section>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
