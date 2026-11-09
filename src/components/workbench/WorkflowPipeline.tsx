"use client";

import { Button, Card, Chip, EmptyState, Input, ScrollShadow, Typography } from "./native-ui";
import {
  WORKFLOW_STAGES,
  WORKFLOW_STAGE_LABELS,
  type StepCheckRecord,
  type WorkflowStage,
} from "@/lib/workflow/stages";
import { T } from "@/lib/i18n";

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
  /** Per-step execute → debug → check records when orchestration is active. */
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
        className={`flex ${compact ? "flex-wrap gap-1" : "flex-col gap-1.5"}`}
        aria-label="分析进度"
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
              } ${passed ? "text-emerald-700 dark:text-emerald-400" : ""} ${locked ? "opacity-60" : ""}`}
            >
              <span aria-hidden>{passed ? "✓" : active ? "●" : "○"}</span>
              <Typography
                type="body-xs"
                color={locked && !active && !passed ? "muted" : undefined}
              >
                {WORKFLOW_STAGE_LABELS[stage]}
              </Typography>
              {locked && !compact && (
                <Typography type="body-xs" color="muted">
                  <T>{"（待开始）"}</T></Typography>
              )}
            </li>
          );
        })}
        {isRevise && (
          <li className="rounded-md bg-amber-100 px-2 py-1 dark:bg-amber-950">
            <Typography type="body-xs" className="text-amber-900 dark:text-amber-100">
              <T>{"校验未通过 — 请修订计划并重新确认预冻结"}</T></Typography>
          </li>
        )}
        {current === "completed" && (
          <li>
            <Typography type="body-xs" className="text-emerald-700 dark:text-emerald-400">
              ✓ {WORKFLOW_STAGE_LABELS.completed}
            </Typography>
          </li>
        )}
      </ol>

      {showSteps && (
        <div className="rounded-md border border-border bg-muted/20 p-2">
          <Typography type="body-xs" weight="medium" className="mb-1">
            <T>{"逐步进度"}</T></Typography>
          <ul className="space-y-1">
            {steps!.map((s) => (
              <li key={s.step} className="flex flex-wrap items-center gap-2">
                <Typography type="body-xs" weight="medium">
                  <T>{"步骤"}</T>{s.step}
                </Typography>
                <Typography type="body-xs" color="muted">
                  <T>{"执行"}</T>{phaseMark(s.execute)}
                </Typography>
                <Typography type="body-xs" color="muted">
                  <T>{"排查"}</T>{phaseMark(s.debug)}
                </Typography>
                <Typography
                  type="body-xs"
                  color="muted"
                  className={s.check === "failed" ? "text-rose-600" : undefined}
                >
                  <T>{"校验"}</T>{phaseMark(s.check)}
                </Typography>
                {s.checkAnalysis ? (
                  <Typography type="body-xs" className="truncate text-amber-800">
                    {s.checkAnalysis}
                  </Typography>
                ) : null}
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
          <T>{"修订并再确认"}</T></button>
      )}
    </div>
  );
}
