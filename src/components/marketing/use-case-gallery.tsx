"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";

export type UseCaseItem = {
  sku: string;
  area: string;
  title: string;
  body: string;
  viz: "volcano" | "umap" | "spatial" | "heatmap" | "peaks" | "manhattan" | "bars" | "trajectory";
};

function MiniScientificPlot({ viz }: { viz: UseCaseItem["viz"] }) {
  switch (viz) {
    case "volcano":
      return (
        <svg viewBox="0 0 220 110" className="h-full w-full" aria-hidden="true">
          <line x1="20" y1="92" x2="205" y2="92" stroke="#D4DAE6" strokeWidth="1" />
          <line x1="112" y1="12" x2="112" y2="92" stroke="#D4DAE6" strokeDasharray="3 3" strokeWidth="1" />
          <line x1="20" y1="62" x2="205" y2="62" stroke="#D4DAE6" strokeDasharray="3 3" strokeWidth="1" />
          {[
            [42, 24, "#4176E6"], [54, 32, "#4176E6"], [62, 42, "#4176E6"], [70, 50, "#4176E6"], [48, 48, "#4176E6"],
            [176, 18, "#E05263"], [165, 29, "#E05263"], [184, 34, "#E05263"], [158, 46, "#E05263"], [171, 52, "#E05263"],
            [92, 74, "#9AA3B2"], [104, 78, "#9AA3B2"], [115, 81, "#9AA3B2"], [126, 75, "#9AA3B2"], [98, 68, "#9AA3B2"],
            [132, 83, "#9AA3B2"], [86, 82, "#9AA3B2"], [120, 70, "#9AA3B2"],
          ].map(([cx, cy, fill], i) => (
            <circle key={i} cx={cx as number} cy={cy as number} r="3.2" fill={fill as string} opacity="0.85" />
          ))}
        </svg>
      );
    case "umap":
      return (
        <svg viewBox="0 0 220 110" className="h-full w-full" aria-hidden="true">
          {[
            [56, 36, "#4176E6"], [64, 30, "#4176E6"], [50, 44, "#4176E6"], [68, 42, "#4176E6"], [58, 49, "#4176E6"],
            [148, 32, "#2F4C8F"], [156, 38, "#2F4C8F"], [140, 40, "#2F4C8F"], [162, 30, "#2F4C8F"], [150, 46, "#2F4C8F"],
            [106, 74, "#7AAAFF"], [115, 68, "#7AAAFF"], [98, 80, "#7AAAFF"], [122, 78, "#7AAAFF"], [110, 84, "#7AAAFF"],
            [168, 76, "#5686FE"], [176, 72, "#5686FE"], [162, 84, "#5686FE"],
          ].map(([cx, cy, fill], i) => (
            <circle key={i} cx={cx as number} cy={cy as number} r="4.2" fill={fill as string} opacity="0.82" />
          ))}
        </svg>
      );
    case "spatial":
      return (
        <svg viewBox="0 0 220 110" className="h-full w-full" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5].map((r) =>
            [0, 1, 2, 3, 4, 5, 6, 7, 8].map((c) => {
              const dist = Math.hypot(c - 4, r - 2.5);
              const fill = dist < 1.8 ? "#2F4C8F" : dist < 3.1 ? "#4176E6" : dist < 4.4 ? "#88B1FF" : "#DBE7FE";
              return (
                <circle
                  key={`${r}-${c}`}
                  cx={42 + c * 17 + (r % 2) * 8}
                  cy={18 + r * 14}
                  r="4.5"
                  fill={fill}
                />
              );
            }),
          )}
        </svg>
      );
    case "heatmap":
      return (
        <svg viewBox="0 0 220 110" className="h-full w-full" aria-hidden="true">
          {[0, 1, 2, 3, 4].map((r) =>
            [0, 1, 2, 3, 4, 5, 6, 7].map((c) => {
              const v = ((r * 3 + c * 5) % 7) / 6;
              return (
                <rect
                  key={`${r}-${c}`}
                  x={28 + c * 20}
                  y={16 + r * 16}
                  width="18"
                  height="14"
                  rx="2"
                  fill={`rgba(65, 118, 230, ${0.15 + v * 0.78})`}
                />
              );
            }),
          )}
        </svg>
      );
    case "peaks":
      return (
        <svg viewBox="0 0 220 110" className="h-full w-full" aria-hidden="true">
          <path
            d="M18 86 L38 86 L46 34 L54 86 L82 86 L92 22 L102 86 L128 86 L136 46 L146 86 L166 86 L176 28 L186 86 L204 86"
            fill="rgba(65, 118, 230, 0.2)"
            stroke="#4176E6"
            strokeWidth="2"
          />
          <line x1="18" y1="86" x2="204" y2="86" stroke="#CBD5E1" strokeWidth="1" />
        </svg>
      );
    case "manhattan":
      return (
        <svg viewBox="0 0 220 110" className="h-full w-full" aria-hidden="true">
          <line x1="16" y1="32" x2="204" y2="32" stroke="#E05263" strokeDasharray="3 3" strokeWidth="1" />
          <line x1="16" y1="90" x2="204" y2="90" stroke="#CBD5E1" strokeWidth="1" />
          {[
            [26, 82, 0], [34, 78, 0], [42, 84, 0], [56, 22, 1], [59, 36, 1], [62, 54, 1],
            [78, 80, 0], [92, 76, 0], [108, 44, 1], [112, 26, 1], [116, 62, 1],
            [134, 82, 0], [148, 79, 0], [164, 18, 1], [168, 40, 1], [186, 84, 0], [196, 80, 0],
          ].map(([x, y, hi], i) => (
            <circle key={i} cx={x} cy={y} r={hi ? "3.2" : "2.4"} fill={hi ? "#4176E6" : "#94A3B8"} />
          ))}
        </svg>
      );
    case "trajectory":
      return (
        <svg viewBox="0 0 220 110" className="h-full w-full" aria-hidden="true">
          <path d="M28 84 Q 88 76, 118 48 T 192 24" fill="none" stroke="#2F4C8F" strokeWidth="2.5" />
          <path d="M118 48 Q 148 56, 188 78" fill="none" stroke="#4176E6" strokeWidth="2" strokeDasharray="4 3" />
          {[
            [36, 82], [58, 78], [84, 68], [106, 56], [134, 38], [164, 28], [186, 25], [148, 60], [174, 72],
          ].map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r="3.8" fill="#7AAAFF" stroke="#2F4C8F" strokeWidth="1" />
          ))}
        </svg>
      );
    case "bars":
    default:
      return (
        <svg viewBox="0 0 220 110" className="h-full w-full" aria-hidden="true">
          {[
            { y: 18, w: 148, op: 0.92 },
            { y: 34, w: 122, op: 0.78 },
            { y: 50, w: 98, op: 0.64 },
            { y: 66, w: 76, op: 0.5 },
            { y: 82, w: 54, op: 0.36 },
          ].map((b, i) => (
            <rect key={i} x="26" y={b.y} width={b.w} height="10" rx="3" fill={`rgba(65, 118, 230, ${b.op})`} />
          ))}
        </svg>
      );
  }
}

export function UseCaseGallery({
  cases,
  en,
}: {
  cases: UseCaseItem[];
  en: boolean;
}) {
  const areas = Array.from(new Set(cases.map((c) => c.area)));
  const [selected, setSelected] = useState<string>("ALL");
  const visible = selected === "ALL" ? cases : cases.filter((c) => c.area === selected);

  return (
    <div className="mt-10">
      {/* Domain filter pills */}
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={() => setSelected("ALL")}
          className={cn(
            "rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors",
            selected === "ALL"
              ? "border-[#4176E6] bg-[#EDF3FE] text-[#2F4C8F]"
              : "border-border bg-background text-muted-foreground hover:text-foreground",
          )}
        >
          {en ? `All (${cases.length})` : `全部 (${cases.length})`}
        </button>
        {areas.map((area) => (
          <button
            key={area}
            type="button"
            onClick={() => setSelected(area)}
            className={cn(
              "rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors",
              selected === area
                ? "border-[#4176E6] bg-[#EDF3FE] text-[#2F4C8F]"
                : "border-border bg-background text-muted-foreground hover:text-foreground",
            )}
          >
            {area}
          </button>
        ))}
      </div>

      {/* 1:1 Biomni 2-column visual gallery cards with mini-workbench preview */}
      <ul className="mt-8 grid gap-6 md:grid-cols-2">
        {visible.map((item) => (
          <li key={item.sku}>
            <div className="group flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card p-5 shadow-sm transition-all hover:border-[#4176E6]/45 hover:shadow-md">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-primary">
                    {item.area}
                  </span>
                  <h2 className="mt-1 font-display text-xl font-semibold tracking-tight text-foreground">
                    {item.title}
                  </h2>
                </div>
                <Link
                  href={`/capabilities/${item.sku}`}
                  className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#4868B2] hover:text-[#0F1115]"
                >
                  {en ? "Open capability" : "查看能力说明"}
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{item.body}</p>

              {/* Mini-workbench visual preview frame (matching Biomni /use-cases cards) */}
              <Link
                href={`/capabilities/${item.sku}`}
                className="mt-4 block overflow-hidden rounded-xl border border-border bg-background transition-transform group-hover:scale-[1.005]"
              >
                <div className="flex items-center justify-between border-b border-border/70 bg-[#F9FAFB] px-3 py-1.5 text-[10px] text-muted-foreground">
                  <span className="font-medium text-foreground">BioAgent Workspace</span>
                  <span className="font-mono">{item.sku}</span>
                </div>
                <div className="grid grid-cols-[64px_1fr_76px] divide-x divide-border/60">
                  {/* Left mini task sidebar */}
                  <div className="space-y-1.5 bg-[#F9FAFB]/70 p-2">
                    <div className="h-1.5 w-10 rounded bg-border" />
                    <div className="h-1.5 w-12 rounded bg-[#4176E6]/35" />
                    <div className="h-1.5 w-9 rounded bg-border/80" />
                    <div className="h-1.5 w-11 rounded bg-border/80" />
                  </div>
                  {/* Center scientific figure */}
                  <div className="h-28 bg-white p-2">
                    <MiniScientificPlot viz={item.viz} />
                  </div>
                  {/* Right mini results dock */}
                  <div className="space-y-1.5 bg-[#F9FAFB]/70 p-2 font-mono text-[8px] text-muted-foreground">
                    <div className="truncate rounded bg-white px-1 py-0.5 border border-border/60">report.pdf</div>
                    <div className="truncate rounded bg-white px-1 py-0.5 border border-border/60">figure.svg</div>
                    <div className="truncate rounded bg-white px-1 py-0.5 border border-border/60">stats.csv</div>
                  </div>
                </div>
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
