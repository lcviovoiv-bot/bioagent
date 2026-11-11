"use client";

import type { ReactNode } from "react";
import { Typography } from "./native-ui";
import { pipelinesByBioAgentDomain } from "@/lib/pipelines/catalog";
import { T } from "@/lib/i18n";

export function PipelineCatalog() {
  const groups = pipelinesByBioAgentDomain().filter((g) => g.items.length > 0);
  return (
    <div className="space-y-3">
      <Typography type="body-xs" color="muted">
        <T>{"在对话里描述要做的分析"}</T></Typography>
      {groups.map((g) => (
        <DomainGroup key={g.domain} label={g.label} count={g.items.length}>
          <ul className="space-y-1">
            {g.items.map((p) => (
              <li key={p.id}>
                <div
                  className="flex w-full items-start justify-between gap-2 rounded-lg border border-border bg-muted/40 px-2 py-1.5 text-left"
                >
                  <div className="min-w-0">
                    <Typography type="body-xs" className="truncate">
                      {p.name}
                    </Typography>
                    <Typography type="body-xs" color="muted" className="mt-0.5 truncate">
                      {p.description}
                    </Typography>
                  </div>
                </div>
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
