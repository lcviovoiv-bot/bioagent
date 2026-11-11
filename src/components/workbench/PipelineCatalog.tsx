"use client";

import type { ReactNode } from "react";
import { Button, Card, Chip, EmptyState, Input, ScrollShadow, Typography } from "./native-ui";
import { pipelinesByBioAgentDomain } from "@/lib/pipelines/catalog";
import { T } from "@/lib/i18n";

export function PipelineCatalog({ onPick }: { onPick: (pipelineId: string) => void }) {
  const groups = pipelinesByBioAgentDomain().filter((g) => g.items.length > 0);
  return (
    <div className="space-y-3">
      <Typography type="body-xs" color="muted">
        <T>{"按学科领域选择分析流程（确认后才扣积分）"}</T></Typography>
      {groups.map((g) => (
        <DomainGroup key={g.domain} label={g.label} count={g.items.length}>
          <ul className="space-y-1">
            {g.items.map((p) => (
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
                    <Typography type="body-xs" color="muted" className="mt-0.5 truncate">
                      {p.priceCopy}
                    </Typography>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </DomainGroup>
      ))}
    </div>
  );
}

function DomainGroup({
  label,
  count,
  children,
}: {
  label: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <Typography type="body-xs" color="muted" className="tracking-wide">
          {label}
        </Typography>
        <Typography type="body-xs" color="muted">
          {count}
        </Typography>
      </div>
      {children}
    </div>
  );
}
