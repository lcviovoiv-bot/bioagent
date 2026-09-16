"use client";

import type { ReactNode } from "react";
import { pipelinesByBiomniDomain, type BiomniDomain } from "@/lib/pipelines/catalog";

export function PipelineCatalog({ onPick }: { onPick: (pipelineId: string) => void }) {
  const groups = pipelinesByBiomniDomain();
  return (
    <div className="space-y-3">
      <div className="text-xs text-slate-500">按生物医学学科选择分析流程（确认后才扣积分）</div>
      {groups.map((g) => (
        <DomainGroup key={g.domain} domain={g.domain} label={g.label} count={g.items.length}>
          {g.items.length === 0 ? (
            <p className="px-2 py-1 text-[11px] text-slate-600">暂无流程</p>
          ) : (
            <ul className="space-y-1">
              {g.items.map((p) => (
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
          )}
        </DomainGroup>
      ))}
    </div>
  );
}

function DomainGroup({
  domain,
  label,
  count,
  children,
}: {
  domain: BiomniDomain;
  label: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <div className="text-[11px] tracking-wide text-slate-500">
          {label}
          <span className="ml-1 font-mono text-[10px] text-slate-600">{domain}</span>
        </div>
        <span className="text-[10px] text-slate-600">{count}</span>
      </div>
      {children}
    </div>
  );
}

