"use client";

import { useEffect, useState } from "react";
import { Card, Chip, EmptyState, ScrollShadow, Typography } from "@heroui/react";
import { toast } from "sonner";
import { authHeaders } from "@/lib/client-auth";
import { getPipeline } from "@/lib/pipelines/catalog";
import { WorkflowPipeline } from "@/components/workbench/WorkflowPipeline";
import {
  parseWorkflowMeta,
  usesStepOrchestration,
  type WorkflowStage,
} from "@/lib/workflow/stages";

type Job = {
  id: string;
  status: string;
  workflowStage?: string;
  workflowMetaJson?: string;
  pipelineId: string;
  planId?: string;
  logTail: string;
  cpus: number;
  bill?: { frozenFen: number; actualFen: number; status: string };
};

function jobStatusColor(status: string): "default" | "accent" | "success" | "warning" | "danger" {
  if (status === "completed" || status === "succeeded") return "success";
  if (status === "failed" || status === "error") return "danger";
  if (status === "running" || status === "queued" || status === "confirming") return "accent";
  if (status === "cancelled") return "warning";
  return "default";
}

function jobStatusLabel(status: string): string {
  switch (status) {
    case "queued":
      return "排队中";
    case "running":
      return "运行中";
    case "confirming":
      return "确认中";
    case "completed":
    case "succeeded":
      return "已完成";
    case "failed":
    case "error":
      return "失败";
    case "cancelled":
      return "已取消";
    default:
      return status;
  }
}

function billStatusLabel(status: string): string {
  switch (status) {
    case "frozen":
    case "running":
      return "已预冻结";
    case "settled":
      return "已结算";
    case "refunded":
      return "已退还";
    case "failed":
      return "计费异常";
    default:
      return status;
  }
}

function pipelineTitle(pipelineId: string): string {
  try {
    return getPipeline(pipelineId).name;
  } catch {
    return "分析任务";
  }
}

export function JobsPane({
  tick,
  onWallet,
  onRequestRevise,
}: {
  tick: number;
  onWallet: () => void;
  onRequestRevise?: () => void;
}) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [current, setCurrent] = useState<Job | null>(null);

  async function load() {
    const res = await fetch("/api/jobs", { headers: authHeaders() });
    const data = await res.json();
    setJobs(data.jobs || []);
    if (data.jobs?.[0]) {
      const one = await fetch(`/api/jobs/${data.jobs[0].id}`, { headers: authHeaders() }).then((r) => r.json());
      setCurrent(one.job);
      onWallet();
    }
  }

  useEffect(() => {
    load();
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [tick]);

  const meta = current ? parseWorkflowMeta(current.workflowMetaJson) : {};
  const orchestration =
    current && (usesStepOrchestration(current.pipelineId) || meta.orchestration || Boolean(meta.steps?.length));
  const needsRevise =
    current &&
    (current.workflowStage === "revise_draft" || meta.checkFailed || current.status === "failed");

  return (
    <section className="flex min-h-0 flex-col bg-background text-foreground">
      <div className="border-b border-border px-3 py-2">
        <Typography type="body-xs" color="muted" className="uppercase tracking-wider">
          任务 / 账单 / 结果
        </Typography>
      </div>
      <ScrollShadow className="min-h-0 flex-1 space-y-3 p-3">
        {jobs.length === 0 && !current ? (
          <EmptyState className="rounded-xl border border-border bg-card py-8 text-center">
            <Typography type="body-sm" color="muted">
              暂无任务。确认分析计划后会出现在这里。
            </Typography>
          </EmptyState>
        ) : null}
        {jobs.map((j) => (
          <Card
            key={j.id}
            role="button"
            tabIndex={0}
            className="w-full cursor-pointer border border-border bg-card px-3 py-2 text-left hover:border-sky-400 dark:hover:border-sky-700"
            onClick={async () => {
              const one = await fetch(`/api/jobs/${j.id}`, { headers: authHeaders() }).then((r) => r.json());
              setCurrent(one.job);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                void (async () => {
                  const one = await fetch(`/api/jobs/${j.id}`, { headers: authHeaders() }).then((r) => r.json());
                  setCurrent(one.job);
                })();
              }
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <Typography type="body-xs">{pipelineTitle(j.pipelineId)}</Typography>
              <Chip size="sm" color={jobStatusColor(j.status)} variant="soft">
                {jobStatusLabel(j.status)}
              </Chip>
            </div>
          </Card>
        ))}
        {current && (
          <Card className="border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <Typography type="body-xs" weight="medium">
                {pipelineTitle(current.pipelineId)}
              </Typography>
              <Chip size="sm" color={jobStatusColor(current.status)} variant="soft">
                {jobStatusLabel(current.status)}
              </Chip>
            </div>
            <div className="mt-2">
              <WorkflowPipeline
                current={(current.workflowStage || "execute") as WorkflowStage}
                compact={!orchestration}
                steps={orchestration ? meta.steps : undefined}
                onRevise={
                  needsRevise
                    ? () => {
                        onRequestRevise?.();
                        toast.message("修订并再确认", {
                          description: "智生将根据日志起草修订计划；确认后才会再次预冻结。",
                        });
                      }
                    : undefined
                }
              />
            </div>
            {current.bill && (
              <Typography type="body-xs" color="muted" className="mt-1">
                冻结 {(current.bill.frozenFen / 100).toFixed(2)} · 实结 {(current.bill.actualFen / 100).toFixed(2)} ·{" "}
                {billStatusLabel(current.bill.status)}
              </Typography>
            )}
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-muted-foreground">
              {current.logTail || "等待日志…"}
            </pre>
            {needsRevise && (
              <button
                type="button"
                className="mt-2 w-full rounded-md border border-amber-400 bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100"
                onClick={() => {
                  onRequestRevise?.();
                  toast.message("修订并再确认");
                }}
              >
                修订并再确认
              </button>
            )}
            {current.status === "failed" && !needsRevise && (
              <Typography type="body-xs" className="mt-2 text-amber-800 dark:text-amber-200/90">
                任务失败。可在左侧对智生说「根据日志修订计划」；修订后仍须确认才会再次预冻结积分。
              </Typography>
            )}
            {current.status === "completed" && (
              <a
                className="mt-2 inline-block text-xs text-sky-700 underline dark:text-sky-300"
                href={`/api/jobs/${current.id}/download`}
              >
                下载交付包
              </a>
            )}
          </Card>
        )}
      </ScrollShadow>
    </section>
  );
}
