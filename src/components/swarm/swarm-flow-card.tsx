"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Network, Play, RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import type { SwarmPlan } from "@/lib/agent/swarm/plan";
import { countPlanTasks } from "@/lib/agent/swarm/plan";
import type { SwarmFlowApi } from "@/lib/hooks/use-swarm-flow";
import { SwarmPlanGraph } from "./swarm-plan-graph";

/**
 * 对话流里的集群卡：目标输入 → 计划预览 → **一次**批准。
 *
 * 这里刻意不引入第二个「确认」：合同 R1 规定 swarm 路径只有一次确认，确认的是
 * 成本承诺（人数 / 轮数 / 预算）。所以预览阶段就把数字与计划图摆出来，按下的
 * 「批准并执行」同一个动作里完成 `POST plan` → `POST approve`（见 `flow.ts`）。
 *
 * 批准之前**没有任何写请求**：本组件没有在 render/effect 里发请求，两个动作都只在
 * 用户点击/回车时触发。`tests/swarm-s7-mount.test.ts` 用源码断言锁住这一点。
 */
export function SwarmFlowCard({ api, className }: { api: SwarmFlowApi; className?: string }) {
  const { t } = useI18n();
  const plan = api.plan;
  const meta = api.planMeta;
  const busy = api.phase === "decomposing" || api.phase === "approving";

  const effectiveAgents = useMemo(() => (plan ? Math.max(1, countPlanTasks(plan)) : 1), [plan]);
  const agentCap = meta?.limits.maxAgents ?? 60;
  const roundCap = meta?.limits.maxRounds ?? 5;
  // 初始承诺值直接由计划派生：新计划需要的人数变了，这里跟着变，不需要在 effect 里
  // 重置 state（effect 里同步 setState 会触发级联渲染，仓库的 lint 明确禁止）。
  const [agentsInput, setAgentsInput] = useState<number | null>(null);
  const [roundsInput, setRoundsInput] = useState<number | null>(null);
  const maxAgents = agentsInput ?? Math.min(effectiveAgents, agentCap);
  const maxRounds = roundsInput ?? Math.min(1, roundCap);

  const budgetFen =
    meta && typeof meta.budgetFen === "number" && Number.isFinite(meta.budgetFen)
      ? meta.budgetFen * Math.max(1, maxAgents)
      : null;

  return (
    <div
      data-testid="swarm-flow-card"
      data-swarm-phase={api.phase}
      className={cn("my-3 w-full rounded-lg border border-border bg-card p-3 text-foreground", className)}
    >
      <div className="flex items-center gap-1.5 text-sm font-medium">
        <Network className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
        <span className="truncate">{t("swarm.plan.title")}</span>
      </div>

      {api.phase === "checking" ? (
        <p className="mt-2 text-[11px] text-muted-foreground">{t("swarm.flow.checking")}</p>
      ) : null}

      {!api.gate.ok ? (
        <p
          className="mt-2 rounded-md border border-border/70 bg-muted/40 px-2 py-1.5 text-[11px] text-muted-foreground"
          data-swarm-gate={api.gate.reason}
        >
          {t(api.gate.messageKey)}
        </p>
      ) : null}

      {api.gate.ok && api.blockedKey ? (
        <p
          className="mt-2 rounded-md border border-border/70 bg-muted/40 px-2 py-1.5 text-[11px] text-muted-foreground"
          data-swarm-blocked="true"
        >
          {t(api.blockedKey)}
        </p>
      ) : null}

      {plan && meta ? (
        <div className="mt-2" data-swarm-preview="true">
          <SwarmPlanGraph plan={plan} />

          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1.5">
              <span className="shrink-0 text-[11px] text-muted-foreground">{t("swarm.plan.agents")}</span>
              <input
                type="number"
                min={1}
                max={agentCap}
                value={maxAgents}
                aria-label={t("swarm.plan.agents")}
                onChange={(event) => setAgentsInput(Math.floor(Number(event.target.value) || 0))}
                className="w-16 shrink-0 rounded border border-input bg-background px-1 py-0.5 text-right font-mono text-xs text-foreground outline-none focus:border-foreground"
              />
            </label>
            <label className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1.5">
              <span className="shrink-0 text-[11px] text-muted-foreground">{t("swarm.plan.rounds")}</span>
              <input
                type="number"
                min={1}
                max={roundCap}
                value={maxRounds}
                aria-label={t("swarm.plan.rounds")}
                onChange={(event) => setRoundsInput(Math.floor(Number(event.target.value) || 0))}
                className="w-16 shrink-0 rounded border border-input bg-background px-1 py-0.5 text-right font-mono text-xs text-foreground outline-none focus:border-foreground"
              />
            </label>
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span className="min-w-0 truncate">{t("swarm.plan.budget")}</span>
            <span className="shrink-0 font-mono text-foreground/80" data-swarm-budget="true">
              {budgetFen === null ? "—" : `¥${(budgetFen / 100).toFixed(2)}`}
            </span>
          </div>

          {/* 上游口径：repeat_if 是散文时执行层只跑一轮，必须在批准前说清。 */}
          {meta.repeatIfEvaluable ? (
            meta.repeatIf ? (
              <p className="mt-2 text-[11px] text-muted-foreground" data-swarm-repeat-evaluable="true">
                {t("swarm.flow.repeatEvaluable", { condition: meta.repeatIf })}
              </p>
            ) : null
          ) : (
            <p
              className="mt-2 inline-flex items-center gap-1 rounded border border-border/70 px-1.5 py-0.5 text-[11px] text-muted-foreground"
              data-swarm-single-round="true"
            >
              <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
              {t("swarm.flow.singleRound")}
            </p>
          )}
        </div>
      ) : null}

      {api.error ? (
        <div className="mt-2 flex items-start gap-2" data-swarm-error={api.error.code}>
          <p className="min-w-0 flex-1 text-[11px] text-destructive">
            {t(api.error.messageKey, { code: api.error.code })}
          </p>
          {api.error.stage === "decompose" ? (
            <button
              type="button"
              data-testid="swarm-decompose-retry"
              disabled={busy}
              onClick={() => void api.decompose()}
              className="inline-flex shrink-0 items-center gap-1 rounded border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
            >
              <RotateCw className="h-3 w-3" aria-hidden="true" />
              {t("swarm.flow.retry")}
            </button>
          ) : null}
        </div>
      ) : null}

      {api.phase === "approved" ? (
        <p className="mt-2 text-[11px] text-muted-foreground" data-swarm-approved="true">
          {t("swarm.flow.approved")}
          {api.swarm ? ` · ${t("swarm.panel.status", { status: api.swarm.status })}` : ""}
        </p>
      ) : null}

      {api.gate.ok && !api.blockedKey && api.phase !== "approved" && !plan ? (
        <div className="mt-2">
          <label className="mb-1 block text-[11px] font-medium text-muted-foreground" htmlFor={`swarm-goal-${api.runId ?? "none"}`}>
            {t("swarm.flow.goal")}
          </label>
          <textarea
            id={`swarm-goal-${api.runId ?? "none"}`}
            data-testid="swarm-goal-input"
            value={api.goal}
            placeholder={t("swarm.flow.goalHint")}
            maxLength={4000}
            rows={2}
            disabled={busy}
            onChange={(event) => api.setGoal(event.target.value)}
            className="w-full resize-none rounded-md border border-input bg-background px-2 py-1.5 text-xs text-foreground outline-none focus:border-foreground"
          />
          <button
            type="button"
            data-testid="swarm-decompose"
            disabled={busy || !api.goal.trim()}
            onClick={() => void api.decompose()}
            className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Network className="h-3.5 w-3.5" aria-hidden="true" />
            {api.phase === "decomposing" ? t("swarm.flow.decomposing") : t("swarm.flow.decompose")}
          </button>
        </div>
      ) : null}

      {api.gate.ok && !api.blockedKey && plan && api.phase !== "approved" ? (
        <button
          type="button"
          data-testid="swarm-approve"
          disabled={busy || maxAgents < 1 || maxAgents > agentCap || maxRounds < 1 || maxRounds > roundCap}
          onClick={() => void api.approve({ maxAgents, maxRounds })}
          className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
          {api.phase === "approving" ? t("swarm.flow.planning") : t("swarm.flow.approve")}
        </button>
      ) : null}
    </div>
  );
}

/** 只有进入预览/已批准才算「这条会话里有一份 swarm」；面板据此决定是否出现。 */
export function swarmHasRun(api: Pick<SwarmFlowApi, "phase" | "swarm" | "plan">): boolean {
  return Boolean(api.swarm) || api.phase === "approved" || api.phase === "preview";
}

export type { SwarmPlan };
