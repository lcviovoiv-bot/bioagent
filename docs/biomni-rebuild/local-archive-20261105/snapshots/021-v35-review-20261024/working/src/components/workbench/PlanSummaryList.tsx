"use client";

import { Button, Card, Chip, EmptyState, Input, ScrollShadow, Typography } from "./native-ui";
import type { PlanStepSummary, PlanSummary } from "@/lib/plan/summary";
import { overviewEntries, planStepDetail, type PlanDetailLine } from "@/lib/plan/present";

/** One analysis step: title, then 输入 / 参数/方法 / 产出 as its own numbered lines. */
function PlanStepBlock({ step, index }: { step: PlanStepSummary; index: number }) {
  const detail = planStepDetail(step);
  return (
    <div className="border-l-2 border-sky-400/80 pl-2">
      <Typography type="body-xs" weight="medium">
        步骤 {index + 1}｜{step.label}
      </Typography>
      {detail ? (
        <ol className="mt-1 list-decimal space-y-0.5 pl-4">
          {detail.map((line) => (
            <DetailLine key={line.n} line={line} />
          ))}
        </ol>
      ) : null}
    </div>
  );
}

function DetailLine({ line }: { line: PlanDetailLine }) {
  if (line.bullets.length > 1) {
    return (
      <li>
        <Typography type="body-xs" color="muted">
          {line.label}：
        </Typography>
        <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
          {line.bullets.map((bullet, i) => (
            <li key={`${line.n}-${i}`}>
              <Typography type="body-xs" color="muted">
                {bullet}
              </Typography>
            </li>
          ))}
        </ul>
      </li>
    );
  }
  return (
    <li>
      <Typography type="body-xs" color="muted">
        {line.label}：{line.text}
      </Typography>
    </li>
  );
}

/**
 * Steps, tools, and estimate the user re-reads before 批准.
 * Each step is its own block; the pipeline config is one numbered line per stage.
 */
export function PlanSummaryList({
  summary,
  title,
  showEstimate = true,
  framed = true,
}: {
  summary: PlanSummary;
  title?: string;
  showEstimate?: boolean;
  framed?: boolean;
}) {
  const heading = title || (summary.lockedAt ? "已锁定计划" : "计划摘要");
  const overview = summary.steps.length > 1 || summary.overview?.length ? overviewEntries(summary) : [];
  return (
    <div
      className={
        framed
          ? "mt-3 space-y-3 rounded-lg border border-border bg-muted/30 p-2"
          : "mt-2 space-y-3"
      }
    >
      <Typography type="body-xs" weight="medium">
        {heading}
      </Typography>
      {summary.boundInputs && summary.boundInputs.length > 0 ? (
        <Typography type="body-xs" weight="medium">
          输入文件：{summary.boundInputs.join("、")}
        </Typography>
      ) : null}
      <div className="space-y-2">
        {summary.steps.map((step, i) => (
          <PlanStepBlock key={`${step.label}-${i}`} step={step} index={i} />
        ))}
      </div>
      {overview.length > 0 ? (
        <div>
          <Typography type="body-xs" weight="medium">
            全流程定稿配置一览
          </Typography>
          <ol className="mt-1 list-none space-y-0.5 pl-0">
            {overview.map((line, i) => (
              <li key={`${i}-${line}`}>
                <Typography type="body-xs" color="muted">
                  {line}
                </Typography>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {summary.tools.length > 0 ? (
        <Typography type="body-xs" color="muted">
          工具 {summary.tools.join("、")}
        </Typography>
      ) : null}
      {showEstimate ? (
        <Typography type="body-sm" className="text-sky-700">
          预估冻结 {(summary.estimateFen / 100).toFixed(2)} 积分
        </Typography>
      ) : null}
    </div>
  );
}
