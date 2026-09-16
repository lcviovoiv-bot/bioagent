"use client";

import { WORKFLOW_STAGES, WORKFLOW_STAGE_LABELS, type WorkflowStage } from "@/lib/workflow/stages";

const STAGE_ORDER = [...WORKFLOW_STAGES];

function stageRank(stage: WorkflowStage): number {
  if (stage === "revise_draft") return -1;
  if (stage === "completed") return STAGE_ORDER.length;
  const idx = STAGE_ORDER.indexOf(stage as (typeof STAGE_ORDER)[number]);
  return idx >= 0 ? idx : 0;
}

export function WorkflowPipeline({
  current,
  compact = false,
}: {
  current: WorkflowStage;
  compact?: boolean;
}) {
  const rank = stageRank(current);
  const isRevise = current === "revise_draft";

  return (
    <ol className={`flex ${compact ? "flex-wrap gap-1" : "flex-col gap-1.5"} text-xs`} aria-label="工作流门禁">
      {STAGE_ORDER.map((stage, i) => {
        const passed = !isRevise && rank > i;
        const active = !isRevise && rank === i;
        const locked = !passed && !active;
        return (
          <li
            key={stage}
            className={`flex items-center gap-2 rounded-md px-2 py-1 ${
              active ? "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-100" : ""
            } ${passed ? "text-emerald-700 dark:text-emerald-400" : ""} ${locked ? "text-muted-foreground opacity-60" : ""}`}
          >
            <span aria-hidden>{passed ? "✓" : active ? "●" : "○"}</span>
            <span>{WORKFLOW_STAGE_LABELS[stage]}</span>
            {locked && !compact && <span className="text-[10px]">（锁定）</span>}
          </li>
        );
      })}
      {isRevise && (
        <li className="rounded-md bg-amber-100 px-2 py-1 text-amber-900 dark:bg-amber-950 dark:text-amber-100">
          Check 未通过 — 需修订计划并重新确认预冻结
        </li>
      )}
      {current === "completed" && (
        <li className="text-emerald-700 dark:text-emerald-400">✓ {WORKFLOW_STAGE_LABELS.completed}</li>
      )}
    </ol>
  );
}
