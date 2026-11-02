"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Focus, Minus, Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";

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

export function PipelineTopology() {
  const { locale } = useI18n();
  const en = locale === "en";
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
        aria-label={en ? "Workflow topology" : "流水线拓扑"}
        className="relative h-[480px] cursor-grab touch-none select-none overflow-hidden rounded-xl border border-border active:cursor-grabbing"
        style={{
          backgroundImage:
            "radial-gradient(circle, color-mix(in srgb, var(--foreground) 10%, transparent) 1px, transparent 1px)",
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
                  stroke="color-mix(in srgb, var(--foreground) 28%, transparent)"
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
            aria-label={en ? "Zoom in" : "放大"}
            title={en ? "Zoom in" : "放大"}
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
            aria-label={en ? "Zoom out" : "缩小"}
            title={en ? "Zoom out" : "缩小"}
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
            aria-label={en ? "Fit to view" : "居中"}
            title={en ? "Fit to view" : "居中"}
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
          aria-label={en ? "Minimap" : "小地图"}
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
                    stroke="color-mix(in srgb, var(--foreground) 25%, transparent)"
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
                  fill={selected === n.id ? "var(--primary)" : "color-mix(in srgb, var(--foreground) 30%, transparent)"}
                />
              ))}
            </g>
          </svg>
        </div>

        {/* 右上角：选中节点详情 */}
        {selectedNode && (
          <div
            role="dialog"
            aria-label={en ? "Process details" : "进程详情"}
            className="absolute right-3 top-3 w-64 rounded-xl border border-border bg-card p-3 shadow-lg"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="break-words font-mono text-sm font-semibold leading-snug">
                  {selectedNode.label}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">{en ? "Top-level process" : "顶层进程"}</p>
              </div>
              <button
                type="button"
                aria-label={en ? "Close" : "关闭"}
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
