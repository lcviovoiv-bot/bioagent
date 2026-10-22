"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";

/* 复刻 /pipelines：流水线中心（自定义流水线 + 技能入口 + 目录 / 详情 / 拓扑） */

type Pipeline = {
  id: string;
  desc: string;
  version?: string;
  inputs?: string[];
  outputs?: string[];
  docs?: string;
};

const PIPELINES: Pipeline[] = [
  {
    id: "fetchngs",
    desc: "Pipeline to fetch metadata and raw FastQ files from public databases",
    version: "1.13.0",
    inputs: ["SRA, ENA, DDBJ, or GEO accessions and download options"],
    outputs: [
      "Downloaded FASTQ files",
      "A samplesheet and study metadata for downstream analysis",
    ],
    docs: "https://nf-co.re/fetchngs/1.13.0/docs/usage",
  },
  {
    id: "rnaseq",
    desc: "RNA sequencing analysis pipeline for gene/isoform quantification and extensive quality control.",
  },
  {
    id: "sarek",
    desc: "An open-source analysis pipeline to detect germline or somatic variants from whole genome or targeted sequencing.",
  },
  {
    id: "scrnaseq",
    desc: "Pipeline for processing 10x Genomics single cell rnaseq data",
  },
  { id: "chipseq", desc: "ChIP-seq peak-calling and differential analysis pipeline." },
  { id: "atacseq", desc: "ATACSeq peak-calling and differential analysis pipeline." },
  {
    id: "methylseq",
    desc: "Methylation (Bisulfite-Sequencing) Best Practice analysis pipeline, part of the nf-core community.",
  },
  { id: "nanoseq", desc: "A pipeline to demultiplex, QC and map Nanopore data" },
  { id: "raredisease", desc: "call and score variants from WGS/WES of rare disease patients" },
  { id: "oncoanalyser", desc: "A comprehensive cancer DNA/RNA analysis and reporting pipeline" },
];

const SKILL_CARDS = [
  {
    href: "/workbench/skills/skill_3b0f28f5e91e373bd891d0fcc1078bde",
    title: "从分析开始",
    badge: "从这里开始",
    desc: "将分析或笔记本转换为流水线。",
  },
  {
    href: "/workbench/skills/skill_a17672704d3aebe3732a6019c9abf454",
    title: "创建可复用模块",
    desc: "将工具或分析步骤封装为可复用模块。",
  },
  {
    href: "/workbench/skills/skill_d4b0864d45f94e9f8e11e696a7908ea5",
    title: "为 HPC 验证",
    desc: "在 HPC 运行前检查流水线。",
  },
];

/* 拓扑节点（取自抓包的真实进程名） */
const NODES = [
  { id: "SRA_IDS_TO_RUNINFO", label: "SRA IDS TO RUNINFO", x: 24, y: 200 },
  { id: "SRA_RUNINFO_TO_FTP", label: "SRA RUNINFO TO FTP", x: 200, y: 200 },
  { id: "SRA_FASTQ_FTP", label: "SRA FASTQ FTP", x: 396, y: 56 },
  {
    id: "FASTQ_DOWNLOAD_PREFETCH_FASTERQDUMP_SRATOOLS",
    label: "FASTQ DOWNLOAD PREFETCH FASTERQDUMP SRATOOLS",
    x: 396,
    y: 148,
  },
  { id: "ASPERA_CLI", label: "ASPERA CLI", x: 396, y: 264 },
  { id: "FASTQDL", label: "FASTQDL", x: 396, y: 344 },
  { id: "MULTIQC_MAPPINGS_CONFIG", label: "MULTIQC MAPPINGS CONFIG", x: 640, y: 200 },
];

const EDGES: [string, string][] = [
  ["SRA_IDS_TO_RUNINFO", "SRA_RUNINFO_TO_FTP"],
  ["SRA_RUNINFO_TO_FTP", "SRA_FASTQ_FTP"],
  ["SRA_RUNINFO_TO_FTP", "FASTQ_DOWNLOAD_PREFETCH_FASTERQDUMP_SRATOOLS"],
  ["SRA_RUNINFO_TO_FTP", "ASPERA_CLI"],
  ["SRA_RUNINFO_TO_FTP", "FASTQDL"],
  ["SRA_RUNINFO_TO_FTP", "MULTIQC_MAPPINGS_CONFIG"],
  ["SRA_FASTQ_FTP", "MULTIQC_MAPPINGS_CONFIG"],
  ["FASTQ_DOWNLOAD_PREFETCH_FASTERQDUMP_SRATOOLS", "MULTIQC_MAPPINGS_CONFIG"],
  ["ASPERA_CLI", "MULTIQC_MAPPINGS_CONFIG"],
  ["FASTQDL", "MULTIQC_MAPPINGS_CONFIG"],
];

const NODE_W = 168;
const NODE_H = 40;

function Topology() {
  const byId = new Map(NODES.map((n) => [n.id, n]));
  return (
    <div
      aria-label="流水线拓扑"
      className="mt-3 h-[480px] overflow-auto rounded-xl border border-border"
      style={{
        backgroundImage:
          "radial-gradient(circle, hsl(30 10% 15% / 0.10) 1px, transparent 1px)",
        backgroundSize: "16px 16px",
      }}
    >
      <div className="relative" style={{ width: 880, height: 460 }}>
        <svg className="absolute inset-0" width={880} height={460} aria-hidden>
          {EDGES.map(([from, to]) => {
            const a = byId.get(from);
            const b = byId.get(to);
            if (!a || !b) return null;
            const x1 = a.x + NODE_W;
            const y1 = a.y + NODE_H / 2;
            const x2 = b.x;
            const y2 = b.y + NODE_H / 2;
            const mid = Math.max(30, (x2 - x1) / 2);
            return (
              <path
                key={`${from}-${to}`}
                d={`M ${x1} ${y1} C ${x1 + mid} ${y1}, ${x2 - mid} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke="hsl(30 10% 15% / 0.28)"
                strokeWidth={1.2}
              />
            );
          })}
        </svg>

        {NODES.map((n) => (
          <div
            key={n.id}
            className="absolute flex items-center rounded-md border border-border bg-background px-3 py-1.5 shadow-sm"
            style={{ left: n.x, top: n.y, width: NODE_W, height: NODE_H }}
          >
            <span className="truncate font-mono text-[11px] font-medium leading-tight">
              {n.label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function PipelinesView() {
  const [tab, setTab] = useState<"pipelines" | "modules">("pipelines");
  const [selected, setSelected] = useState("fetchngs");
  const current = PIPELINES.find((p) => p.id === selected) ?? PIPELINES[0];

  return (
    <main className="h-full overflow-y-auto bg-background">
      <div className="mx-auto max-w-7xl px-5 py-8 sm:px-8">
        <header className="mb-6 flex items-center gap-4">
          <div className="flex min-w-0 flex-col">
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
              流水线中心
            </span>
            <h1 className="truncate text-2xl font-normal leading-tight">流水线</h1>
          </div>
          <div className="flex-1" />
        </header>

        <div
          role="tablist"
          aria-label="流水线"
          className="mb-5 inline-flex h-10 items-center justify-center rounded-md bg-muted p-1 text-muted-foreground"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "pipelines"}
            onClick={() => setTab("pipelines")}
            className={cn(
              "inline-flex items-center justify-center whitespace-nowrap rounded-sm px-3 py-1.5 text-sm font-medium transition-colors",
              tab === "pipelines" ? "bg-background text-foreground shadow-sm" : "hover:text-foreground",
            )}
          >
            流水线
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "modules"}
            onClick={() => setTab("modules")}
            className={cn(
              "inline-flex items-center justify-center whitespace-nowrap rounded-sm px-3 py-1.5 text-sm font-medium transition-colors",
              tab === "modules" ? "bg-background text-foreground shadow-sm" : "hover:text-foreground",
            )}
          >
            模块
          </button>
        </div>

        {tab === "modules" ? (
          <div className="rounded-2xl border border-dashed border-border p-8 text-sm text-muted-foreground">
            模块库尚未开放。可先用「创建可复用模块」技能把工具封装成模块。
          </div>
        ) : (
          <div className="space-y-6">
            {/* 自定义流水线 */}
            <div className="rounded-2xl border border-dashed border-border p-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-semibold">自定义流水线</h2>
                  <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
                    通过引导式计划和验证选项，将分析或笔记本构建为可复现的流水线。
                  </p>
                </div>
                <Link
                  href="/workbench/new"
                  className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-[var(--accent-hover)]"
                >
                  构建自定义流水线
                </Link>
              </div>

              <div className="mt-4 border-t border-border pt-4">
                <h3 className="text-sm font-medium">使用 Nextflow 技能构建</h3>
                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  {SKILL_CARDS.map((s) => (
                    <Link
                      key={s.href}
                      href={s.href}
                      className="group flex min-h-28 flex-col rounded-xl border border-border bg-background p-3 transition-colors hover:bg-muted/50"
                    >
                      <span className="flex items-start justify-between gap-2">
                        <span className="text-sm font-semibold">{s.title}</span>
                        {s.badge && (
                          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                            {s.badge}
                          </span>
                        )}
                      </span>
                      <span className="mt-1 text-xs leading-5 text-muted-foreground">
                        {s.desc}
                      </span>
                      <span className="mt-auto flex items-center gap-1 pt-2 text-xs font-normal text-muted-foreground">
                        打开技能
                        <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            </div>

            {/* 目录 + 详情 */}
            <div className="grid items-start gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
              <nav aria-label="流水线" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
                {PIPELINES.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelected(p.id)}
                    className={cn(
                      "rounded-xl border p-4 text-left transition-colors",
                      p.id === selected
                        ? "border-border bg-accent"
                        : "border-border hover:bg-muted",
                    )}
                  >
                    <span className="text-sm font-medium">{p.id}</span>
                    <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                      {p.desc}
                    </span>
                  </button>
                ))}
              </nav>

              <section
                aria-label={current.id}
                className="min-w-0 rounded-2xl border border-border bg-card p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <h2 className="text-xl font-semibold">{current.id}</h2>
                    <p className="mt-2 text-sm text-muted-foreground">{current.desc}</p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      版本：{current.version ?? "—"}
                    </p>
                  </div>
                  <Link
                    href="/workbench/new"
                    className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-[var(--accent-hover)]"
                  >
                    运行此流水线
                  </Link>
                </div>

                {current.inputs && current.outputs ? (
                  <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    <section className="rounded-xl bg-muted/40 p-4">
                      <h3 className="text-sm font-medium">所需输入</h3>
                      <ul className="mt-2 list-inside list-disc space-y-1 text-sm text-muted-foreground">
                        {current.inputs.map((t) => (
                          <li key={t}>{t}</li>
                        ))}
                      </ul>
                    </section>
                    <section className="rounded-xl bg-muted/40 p-4">
                      <h3 className="text-sm font-medium">生成的输出</h3>
                      <ul className="mt-2 list-inside list-disc space-y-1 text-sm text-muted-foreground">
                        {current.outputs.map((t) => (
                          <li key={t}>{t}</li>
                        ))}
                      </ul>
                    </section>
                  </div>
                ) : (
                  <p className="mt-5 rounded-xl bg-muted/40 p-4 text-sm text-muted-foreground">
                    该流水线的输入/输出清单尚未采集，接入后在此展示。
                  </p>
                )}

                {current.docs && (
                  <a
                    href={current.docs}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-4 inline-flex items-center gap-1 text-sm underline underline-offset-4"
                  >
                    流水线文档
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </a>
                )}

                {current.id === "fetchngs" && (
                  <>
                    <h3 className="mt-6 font-medium">流水线拓扑</h3>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      探索连接、展开分组并调整视图。这是参考图，实际步骤取决于输入和配置。模块对应关系尚未验证，因此保留进程标签。
                    </p>
                    <Topology />
                  </>
                )}
              </section>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
