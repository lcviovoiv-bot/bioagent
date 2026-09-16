"use client";

import { PHASE_LABEL, PIPELINES, type PipelinePhase } from "@/lib/pipelines/catalog";

const PHASES: PipelinePhase[] = ["P0", "P1", "P2", "P3"];

export function PipelineCatalog({ onPick }: { onPick: (pipelineId: string) => void }) {
  return (
    <div className="space-y-3">
      <div className="text-xs text-slate-500">选择分析流程（确认后才扣积分）</div>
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
