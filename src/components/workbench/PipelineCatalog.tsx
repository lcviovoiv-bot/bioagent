"use client";

import { PHASE_LABEL, PIPELINES, tianheBadgeLabel, type PipelineDef, type PipelinePhase } from "@/lib/pipelines/catalog";

const PHASES: PipelinePhase[] = ["P0", "P1", "P2", "P3"];

function TianheBadge({ value }: { value: PipelineDef["requiresTianhe"] }) {
  const label = tianheBadgeLabel(value);
  const cls =
    value === "tianhe"
      ? "border-amber-700/60 bg-amber-500/10 text-amber-200"
      : value === "hybrid"
        ? "border-sky-700/60 bg-sky-500/10 text-sky-200"
        : "border-emerald-700/60 bg-emerald-500/10 text-emerald-200";
  return <span className={`rounded-full border px-1.5 py-0.5 text-[10px] ${cls}`}>{label}</span>;
}

export function PipelineCatalog({ onPick }: { onPick: (pipelineId: string) => void }) {
  return (
    <div className="space-y-3">
      <div className="text-xs text-slate-500">选择分析流程（确认后才扣费；天河流程本期占位交付）</div>
      {PHASES.map((phase) => {
        const items = PIPELINES.filter((p) => p.phase === phase);
        if (items.length === 0) return null;
        return (
          <div key={phase}>
            <div className="mb-1 text-[11px] uppercase tracking-wide text-slate-500">{PHASE_LABEL[phase]}</div>
            <ul className="space-y-1">
              {items.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => onPick(p.id)}
                    className="flex w-full items-start justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-2 py-1.5 text-left hover:border-sky-700"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs text-slate-100">{p.name}</div>
                      <div className="truncate text-[11px] text-slate-500">{p.priceCopy}</div>
                    </div>
                    <TianheBadge value={p.requiresTianhe} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
