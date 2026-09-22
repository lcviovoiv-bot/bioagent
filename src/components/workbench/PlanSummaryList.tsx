"use client";

import { Typography } from "@heroui/react";
import type { PlanSummary } from "@/lib/plan/summary";

/** Steps, tools, and estimate the user re-reads before 批准. */
export function PlanSummaryList({ summary, title }: { summary: PlanSummary; title?: string }) {
  const heading = title || (summary.lockedAt ? "已锁定计划" : "计划摘要");
  return (
    <div className="mt-3 space-y-2 rounded-lg border border-border bg-muted/30 p-2">
      <Typography type="body-xs" weight="medium">
        {heading}
      </Typography>
      <ol className="list-inside list-decimal space-y-1">
        {summary.steps.map((step, i) => (
          <li key={`${step.label}-${i}`}>
            <Typography type="body-xs" color="muted">
              {step.label}
            </Typography>
            {step.tools ? (
              <Typography type="body-xs" color="muted" className="text-[10px] opacity-75">
                工具 {step.tools}
              </Typography>
            ) : null}
          </li>
        ))}
      </ol>
      {summary.tools.length > 0 ? (
        <Typography type="body-xs" color="muted">
          工具 {summary.tools.join("、")}
        </Typography>
      ) : null}
      <Typography type="body-sm" className="text-sky-700">
        预估冻结 {(summary.estimateFen / 100).toFixed(2)} 积分
      </Typography>
    </div>
  );
}
