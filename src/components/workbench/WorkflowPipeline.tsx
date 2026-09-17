"use client";

import {
  WORKFLOW_STAGES,
  WORKFLOW_STAGE_LABELS,
  type StepCheckRecord,
  type WorkflowStage,
} from "@/lib/workflow/stages";

const STAGE_ORDER = [...WORKFLOW_STAGES];

function stageRank(stage: WorkflowStage): number {
  if (stage === "revise_draft") return -1;
  if (stage === "completed") return STAGE_ORDER.length;
  const idx = STAGE_ORDER.indexOf(stage as (typeof STAGE_ORDER)[number]);
  return idx >= 0 ? idx : 0;
}

function phaseMark(v?: string) {
  if (v === "passed") return "✓";
  if (v === "failed") return "✗";
  if (v === "pending") return "…";
  return "○";
}

export function WorkflowPipeline({
  current,
  compact = false,
  steps,
  onRevise,
}: {
  current: WorkflowStage;
  compact?: boolean;
  /** Per-step Exec→Debug→Check records when orchestration is active. */
  steps?: StepCheckRecord[];
  /** Check fail / revise_draft CTA */
  onRevise?: () => void;
}) {
  const rank = stageRank(current);
  const isRevise = current === "revise_draft";
  const showSteps = !compact && steps && steps.length > 0;

  return (
    <div className="space-y-2">
      <ol
        className={`flex ${compact ? "flex-wrap gap-1" : "flex-col gap-1.5"} text-xs`}
        aria-label="工作流门禁"
      >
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

      {showSteps && (
        <div className="rounded-md border border-border bg-muted/20 p-2">
          <div className="mb-1 text-[11px] font-medium text-foreground">逐步 Exec → Debug → Check</div>
          <ul className="space-y-1 text-[11px] text-muted-foreground">
            {steps!.map((s) => (
              <li key={s.step} className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-foreground">步骤 {s.step}</span>
                <span>Exec {phaseMark(s.execute)}</span>
                <span>Debug {phaseMark(s.debug)}</span>
                <span className={s.check === "failed" ? "text-rose-600" : ""}>Check {phaseMark(s.check)}</span>
                {s.checkAnalysis ? <span className="truncate text-amber-800">{s.checkAnalysis}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {isRevise && onRevise && (
        <button
          type="button"
          onClick={onRevise}
          className="w-full rounded-md border border-amber-400 bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-100"
        >
          修订并再确认
        </button>
      )}
    </div>
  );
}
