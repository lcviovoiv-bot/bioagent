"use client";

import type { ReactNode } from "react";
import { Chip, Typography } from "@heroui/react";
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
      <Typography type="body-xs" color="muted">
        按 Biomni 22 个学科领域选择分析流程（确认后才扣积分；空领域不展示）
      </Typography>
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
                      <Typography type="body-xs" className="truncate">
                        {p.name}
                      </Typography>
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        <Chip size="sm" variant="tertiary">
                          {maturity}
                        </Chip>
                        <Chip size="sm" variant="tertiary">
                          {formalUseLabel(formal)}
                        </Chip>
                      </div>
                      <Typography type="body-xs" color="muted" className="mt-0.5 truncate">
                        {p.priceCopy} · {catalogHonestyNote(p.id)}
                      </Typography>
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
        <Typography type="body-xs" color="muted" className="tracking-wide">
          {label} <Typography.Code className="ml-1 opacity-80">{domain}</Typography.Code>
        </Typography>
        <Typography type="body-xs" color="muted">
          {count}
        </Typography>
      </div>
      {children}
    </div>
  );
}
