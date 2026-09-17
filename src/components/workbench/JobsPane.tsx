"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { authHeaders } from "@/lib/client-auth";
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
      <div className="border-b border-border px-3 py-2 text-xs uppercase tracking-wider text-muted-foreground">
        任务 / 账单 / 结果
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-sm">
        {jobs.map((j) => (
          <button
            key={j.id}
            type="button"
            onClick={async () => {
              const one = await fetch(`/api/jobs/${j.id}`, { headers: authHeaders() }).then((r) => r.json());
              setCurrent(one.job);
            }}
            className="block w-full rounded-lg border border-border bg-card px-3 py-2 text-left hover:border-sky-400 dark:hover:border-sky-700"
          >
            <div className="flex justify-between text-xs">
              <span className="text-foreground">{j.pipelineId}</span>
              <span className="text-sky-700 dark:text-sky-300">{j.status}</span>
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">{j.id}</div>
          </button>
        ))}
        {current && (
          <div className="rounded-xl border border-border bg-card p-3">
            <div className="text-foreground">{current.status}</div>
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
              <div className="mt-1 text-xs text-muted-foreground">
                冻结 {(current.bill.frozenFen / 100).toFixed(2)} · 实结 {(current.bill.actualFen / 100).toFixed(2)} ·{" "}
                {current.bill.status}
              </div>
            )}
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-[11px] text-muted-foreground">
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
              <p className="mt-2 text-xs text-amber-800 dark:text-amber-200/90">
                任务失败。可在左侧对智生说「根据日志修订计划」；修订后仍须确认才会再次预冻结积分。
              </p>
            )}
            {current.status === "completed" && (
              <a
                className="mt-2 inline-block text-xs text-sky-700 underline dark:text-sky-300"
                href={`/api/jobs/${current.id}/download`}
              >
                下载交付包
              </a>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
