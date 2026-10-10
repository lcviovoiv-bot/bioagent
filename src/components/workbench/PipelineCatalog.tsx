"use client";

import { useId, useState, type ReactNode } from "react";
import { Typography } from "@heroui/react";
import { ChevronDown } from "lucide-react";
import { pipelinesByBiomniDomain } from "@/lib/pipelines/catalog";

export function PipelineCatalog({ onPick }: { onPick: (pipelineId: string) => void }) {
  const groups = pipelinesByBiomniDomain().filter((g) => g.items.length > 0);
  return (
    <div className="space-y-3">
      <Typography type="body-xs" color="muted">
        按学科领域选择分析流程（点击分类展开，确认后才扣积分）
      </Typography>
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
  const [open, setOpen] = useState(false);
  const listId = useId();
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={listId}
        className="mb-1 flex w-full items-center justify-between gap-2 rounded-lg px-1 py-0.5 text-left transition-colors hover:bg-muted/60"
      >
        <Typography type="body-xs" color="muted" className="tracking-wide">
          {label}
        </Typography>
        <span className="flex shrink-0 items-center gap-1">
          <Typography type="body-xs" color="muted">
            {count}
          </Typography>
          <ChevronDown
            aria-hidden
            className={`h-3.5 w-3.5 text-muted transition-transform ${open ? "rotate-180" : ""}`}
          />
        </span>
      </button>
      {open ? <div id={listId}>{children}</div> : null}
    </div>
  );
}
