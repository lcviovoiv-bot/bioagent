"use client";

import type { ReactNode } from "react";
import {
  catalogHonestyNote,
  pipelineMaturity,
  pipelinesByBiomniDomain,
  type BiomniDomain,
} from "@/lib/pipelines/catalog";
import { formalUseLabel, formalUseOfSku } from "@/lib/pipelines/formal-use";

export function PipelineCatalog({ onPick }: { onPick: (pipelineId: string) => void }) {
  const groups = pipelinesByBiomniDomain().filter((g) => g.items.length > 0);
  return (
    <div className="space-y-3">
      <div className="text-xs text-muted-foreground">
        按 Biomni 22 个学科领域选择分析流程（确认后才扣积分；空领域不展示）
      </div>
      {groups.map((g) => (
        <DomainGroup key={g.domain} domain={g.domain} label={g.label} count={g.items.length}>
          <ul className="space-y-1">
            {g.items.map((p) => {
              const maturity = pipelineMaturity(p.id);
              const formal = formalUseOfSku(p.id);
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => onPick(p.id)}
                    className="flex w-full items-start justify-between gap-2 rounded-lg border border-border bg-muted/40 px-2 py-1.5 text-left hover:border-sky-500"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs text-foreground">{p.name}</div>
                      <div className="mt-0.5 flex flex-wrap gap-1 text-[10px] text-muted-foreground">
                        <span className="rounded border border-border px-1">{maturity}</span>
                        <span className="rounded border border-border px-1">{formalUseLabel(formal)}</span>
                      </div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        {p.priceCopy} · {catalogHonestyNote(p.id)}
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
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
        <div className="text-[11px] tracking-wide text-muted-foreground">
          {label}
          <span className="ml-1 font-mono text-[10px] text-muted-foreground/80">{domain}</span>
        </div>
        <span className="text-[10px] text-muted-foreground">{count}</span>
      </div>
      {children}
    </div>
  );
}

