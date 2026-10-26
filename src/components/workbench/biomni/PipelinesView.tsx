"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Focus, Minus, Plus, X } from "lucide-react";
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
    desc: "从公共数据库获取元数据和原始 FastQ 文件的流水线",
    version: "1.13.0",
    inputs: ["SRA、ENA、DDBJ 或 GEO 登录号及下载选项"],
    outputs: [
      "下载的 FASTQ 文件",
      "用于下游分析的样本表（samplesheet）和研究元数据",
    ],
    docs: "https://nf-co.re/fetchngs/1.13.0/docs/usage",
  },
  {
    id: "rnaseq",
    desc: "RNA 测序分析流水线，用于基因/异构体定量与全面质量控制。",
  },
  {
    id: "sarek",
    desc: "开源分析流水线，用于从全基因组或靶向测序中检测种系或体细胞变异。",
  },
  {
    id: "scrnaseq",
    desc: "处理 10x Genomics 单细胞 RNA 测序数据的流水线",
  },
  { id: "chipseq", desc: "ChIP-seq 峰值检测与差异分析流水线。" },
  { id: "atacseq", desc: "ATAC-seq 峰值检测与差异分析流水线。" },
  {
    id: "methylseq",
    desc: "甲基化（亚硫酸氢盐测序）最佳实践分析流水线，属于 nf-core 社区。",
  },
  { id: "nanoseq", desc: "对 Nanopore 数据进行解复用、质控与比对的流水线" },
  { id: "raredisease", desc: "对罕见病患者的全基因组/全外显子组测序进行变异检测与评分" },
  { id: "oncoanalyser", desc: "全面的肿瘤 DNA/RNA 分析与报告流水线" },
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
const WORLD_W = 880;
const WORLD_H = 460;

const MIN_SCALE = 0.4;
const MAX_SCALE = 2.5;

function Topology() {
  const byId = new Map(NODES.map((n) => [n.id, n]));
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [selected, setSelected] = useState<string | null>(null);
  const drag = useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(null);

  const clampScale = useCallback((s: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s)), []);

  /* 居中：把整张图适配到可视区域内 */
  const fitCenter = useCallback(() => {
    const box = boxRef.current;
    if (!box) return;
    const bw = box.clientWidth;
    const bh = box.clientHeight;
    const s = clampScale(Math.min(bw / WORLD_W, bh / WORLD_H, 1));
    setScale(s);
    setOffset({ x: (bw - WORLD_W * s) / 2, y: (bh - WORLD_H * s) / 2 });
  }, [clampScale]);

  /* 初始与窗口尺寸变化时重新居中 */
  useEffect(() => {
    fitCenter();
    const box = boxRef.current;
    if (!box) return;
    const ro = new ResizeObserver(fitCenter);
    ro.observe(box);
    return () => ro.disconnect();
  }, [fitCenter]);

  const zoomBy = (factor: number) => {
    const box = boxRef.current;
    if (!box) return;
    const cx = box.clientWidth / 2;
    const cy = box.clientHeight / 2;
    setScale((prev) => {
      const next = clampScale(prev * factor);
      setOffset((o) => ({
        x: cx - ((cx - o.x) / prev) * next,
        y: cy - ((cy - o.y) / prev) * next,
      }));
      return next;
    });
  };

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const box = boxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    setScale((prev) => {
      const next = clampScale(prev * (e.deltaY < 0 ? 1.12 : 1 / 1.12));
      setOffset((o) => ({
        x: px - ((px - o.x) / prev) * next,
        y: py - ((py - o.y) / prev) * next,
      }));
      return next;
    });
  };

  const selectedNode = selected ? byId.get(selected) : null;

  return (
    <div className="relative mt-3">
      <div
        ref={boxRef}
        aria-label="流水线拓扑"
        className="relative h-[480px] cursor-grab touch-none select-none overflow-hidden rounded-xl border border-border active:cursor-grabbing"
        style={{
          backgroundImage:
            "radial-gradient(circle, hsl(30 10% 15% / 0.10) 1px, transparent 1px)",
          backgroundSize: "16px 16px",
        }}
        onWheel={onWheel}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          drag.current = { startX: e.clientX, startY: e.clientY, baseX: offset.x, baseY: offset.y };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          setOffset({ x: d.baseX + (e.clientX - d.startX), y: d.baseY + (e.clientY - d.startY) });
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onClick={(e) => {
          /* 点击空白处取消选中 */
          if (e.target === e.currentTarget || (e.target as HTMLElement).tagName === "svg") {
            setSelected(null);
          }
        }}
      >
        <div
          className="absolute left-0 top-0 origin-top-left"
          style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`, width: WORLD_W, height: WORLD_H }}
        >
          <svg className="absolute inset-0 pointer-events-none" width={WORLD_W} height={WORLD_H} aria-hidden>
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
            <button
              key={n.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSelected(n.id);
              }}
              aria-pressed={selected === n.id}
              className={cn(
                "absolute flex items-center rounded-md border px-3 py-1.5 shadow-sm transition-colors",
                selected === n.id
                  ? "border-primary bg-accent ring-2 ring-primary/30"
                  : "border-border bg-background hover:bg-muted",
              )}
              style={{ left: n.x, top: n.y, width: NODE_W, height: NODE_H }}
            >
              <span className="truncate font-mono text-[11px] font-medium leading-tight">
                {n.label}
              </span>
            </button>
          ))}
        </div>

        {/* 左下角：放大 / 缩小 / 居中 */}
        <div className="absolute bottom-3 left-3 flex flex-col overflow-hidden rounded-lg border border-border bg-card shadow-sm">
          <button
            type="button"
            aria-label="放大"
            title="放大"
            onClick={(e) => {
              e.stopPropagation();
              zoomBy(1.2);
            }}
            className="flex h-8 w-8 items-center justify-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="缩小"
            title="缩小"
            onClick={(e) => {
              e.stopPropagation();
              zoomBy(1 / 1.2);
            }}
            className="flex h-8 w-8 items-center justify-center border-t border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Minus className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="居中"
            title="居中"
            onClick={(e) => {
              e.stopPropagation();
              fitCenter();
            }}
            className="flex h-8 w-8 items-center justify-center border-t border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Focus className="h-4 w-4" />
          </button>
        </div>

        {/* 右下角：小地图 */}
        <div
          aria-label="小地图"
          className="absolute bottom-3 right-3 hidden rounded-lg border border-border bg-card/90 p-1.5 shadow-sm sm:block"
        >
          <svg width={176} height={Math.round((WORLD_H / WORLD_W) * 176)} aria-hidden>
            <g transform={`scale(${176 / WORLD_W})`}>
              {EDGES.map(([from, to]) => {
                const a = byId.get(from);
                const b = byId.get(to);
                if (!a || !b) return null;
                return (
                  <line
                    key={`mm-${from}-${to}`}
                    x1={a.x + NODE_W / 2}
                    y1={a.y + NODE_H / 2}
                    x2={b.x + NODE_W / 2}
                    y2={b.y + NODE_H / 2}
                    stroke="hsl(30 10% 15% / 0.25)"
                    strokeWidth={2}
                  />
                );
              })}
              {NODES.map((n) => (
                <rect
                  key={`mm-${n.id}`}
                  x={n.x}
                  y={n.y}
                  width={NODE_W}
                  height={NODE_H}
                  rx={4}
                  fill={selected === n.id ? "var(--primary)" : "hsl(30 10% 15% / 0.30)"}
                />
              ))}
            </g>
          </svg>
        </div>

        {/* 右上角：选中节点详情 */}
        {selectedNode && (
          <div
            role="dialog"
            aria-label="进程详情"
            className="absolute right-3 top-3 w-64 rounded-xl border border-border bg-card p-3 shadow-lg"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="break-words font-mono text-sm font-semibold leading-snug">
                  {selectedNode.label}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">顶层进程</p>
              </div>
              <button
                type="button"
                aria-label="关闭"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelected(null);
                }}
                className="flex-shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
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
