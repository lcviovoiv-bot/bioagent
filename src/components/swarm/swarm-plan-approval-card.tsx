"use client";

import { useMemo, useState } from "react";
import { Play } from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n/messages";
import { countPlanTasks, type SwarmPlan } from "@/lib/agent/swarm/plan";
import { canApprove } from "@/lib/agent/swarm/ui";
import { SwarmPlanGraph } from "./swarm-plan-graph";

/**
 * 计划批准卡（消息流内）。
 *
 * 合同 R1：swarm 路径只有**一次**确认，确认的是成本承诺（范围 + agent 数 + 轮数 + 预算上界）。
 * 因此这里只画计划与数字，**不画任何成员行**——成员要等批准后 dispatch 才存在；
 * 提前画出来等于在批准前暗示「已经开跑了」。
 *
 * 超上限时 `canApprove` 直接拦下按钮：必然 409 的请求不该发出去，也不该等后端来告诉用户
 * 「你按了一个不可能成功的按钮」。后端 409 的三种 code 仍原样展示，供状态过期时定位。
 */
export function SwarmPlanApprovalCard({
  plan,
  planRevision,
  parentRunId,
  swarmId,
  agentCap,
  roundCap,
  scope,
  budgetFen,
  onApprove,
  onApproved,
  approveLabelKey,
  className,
}: {
  plan: SwarmPlan;
  /** 已落库计划的版本号；由调用方 `onApprove` 代办时可省略。 */
  planRevision?: number;
  parentRunId?: string;
  swarmId?: string;
  /** 部署上限（`swarmCaps().maxAgents`），不是计划里的数字。 */
  agentCap: number;
  /** 部署轮数上限。 */
  roundCap: number;
  scope?: Record<string, unknown> | null;
  /** 预算上界（分）；未知则不显示数字，只显示标题。 */
  budgetFen?: number | null;
  /**
   * 由调用方代办批准时用这个回调替代内置 POST。
   *
   * 对话流里的流程是「先 `POST plan` 再 `POST approve`」同一个手势（见 `flow.ts`
   * `createAndApproveSwarm`），此刻还没有 swarmId，本组件无法自己发 approve。把
   * 提交动作交出去，批准卡就同时服务两种场景：已落库的 swarm（内置 POST）与
   * 尚未落库的预览（调用方代办），而不是为了接线再复制一张卡。
   */
  onApprove?: (commit: { maxAgents: number; maxRounds: number }) => Promise<void> | void;
  onApproved?: (body: unknown) => void;
  /** 按钮文案；默认「开始」，流程里用「批准并执行」。 */
  approveLabelKey?: MessageKey;
  className?: string;
}) {
  const { t } = useI18n();
  const effectiveAgents = useMemo(() => Math.max(1, countPlanTasks(plan)), [plan]);
  const [maxAgents, setMaxAgents] = useState(() => Math.min(effectiveAgents, agentCap));
  // 轮数默认 1：批准的是「先跑一轮看结果」；要多轮由用户显式加，不沿用计划的 repeat_if
  // 直接承诺多轮花费（repeat_if 只是重复条件，不是预算）。
  const [maxRounds, setMaxRounds] = useState(() => Math.min(1, roundCap));
  const [pending, setPending] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const approvable =
    canApprove({ maxAgents, cap: agentCap }) &&
    maxRounds >= 1 &&
    maxRounds <= roundCap &&
    // 既没有代办也没有落库身份时，按钮必然 404：别让它看起来能按。
    Boolean(onApprove || (parentRunId && swarmId && Number.isInteger(planRevision)));

  const approve = async () => {
    // 本地预检先过一遍；disabled 只是视觉，不能让回车/程序调用绕过。
    if (pending || !approvable) return;
    setPending(true);
    setErrorCode(null);
    try {
      if (onApprove) {
        // 代办路径：失败由调用方报（它才知道是 plan 还是 approve 挂了）。
        await onApprove({ maxAgents, maxRounds });
        return;
      }
      const response = await fetch(
        `/api/agent-runs/${encodeURIComponent(parentRunId ?? "")}/swarm/${encodeURIComponent(swarmId ?? "")}/approve`,
        {
          method: "POST",
          headers: { ...authHeaders(), "content-type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ planRevision, maxAgents, maxRounds }),
        },
      );
      const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
      if (!response.ok) {
        setErrorCode(typeof body?.error === "string" ? body.error : `http_${response.status}`);
        return;
      }
      onApproved?.(body);
    } catch {
      setErrorCode("network_error");
    } finally {
      setPending(false);
    }
  };

  const scopeEntries = useMemo(
    () =>
      Object.entries(scope ?? {}).filter(
        ([, value]) => typeof value === "string" || typeof value === "number" || typeof value === "boolean",
      ),
    [scope],
  );

  return (
    <div
      data-testid="swarm-plan-approval-card"
      className={cn("my-3 rounded-lg border border-border bg-card p-3 text-foreground", className)}
    >
      <div className="flex items-center gap-1.5 text-sm font-medium">
        <span className="truncate">{t("swarm.plan.title")}</span>
        {typeof planRevision === "number" ? (
          <span className="shrink-0 rounded border border-border/70 bg-muted/40 px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
            v{planRevision}
          </span>
        ) : null}
      </div>

      {scopeEntries.length ? (
        <div className="mt-2" data-swarm-scope="true">
          <p className="text-[11px] font-medium text-muted-foreground">{t("swarm.scope.title")}</p>
          <dl className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]">
            {scopeEntries.map(([key, value]) => (
              <div key={key} className="inline-flex min-w-0 items-baseline gap-1">
                <dt className="shrink-0 text-muted-foreground">{key}</dt>
                <dd className="min-w-0 truncate text-foreground">{String(value)}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}

      <div className="mt-2">
        <SwarmPlanGraph plan={plan} />
      </div>

      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="flex items-center justify-between gap-2 rounded-md border border-border px-2 py-1.5">
          <span className="shrink-0 text-[11px] text-muted-foreground">{t("swarm.plan.agents")}</span>
          <input
            type="number"
            min={1}
            max={agentCap}
            value={maxAgents}
            aria-label={t("swarm.plan.agents")}
            onChange={(event) => setMaxAgents(Math.floor(Number(event.target.value) || 0))}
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
            onChange={(event) => setMaxRounds(Math.floor(Number(event.target.value) || 0))}
            className="w-16 shrink-0 rounded border border-input bg-background px-1 py-0.5 text-right font-mono text-xs text-foreground outline-none focus:border-foreground"
          />
        </label>
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span className="min-w-0 truncate">{t("swarm.plan.budget")}</span>
        <span className="shrink-0 font-mono text-foreground/80" data-swarm-budget="true">
          {typeof budgetFen === "number" && Number.isFinite(budgetFen) ? `¥${(budgetFen / 100).toFixed(2)}` : "—"}
        </span>
      </div>

      {errorCode ? (
        <p className="mt-2 font-mono text-[11px] text-destructive" data-swarm-approve-error={errorCode}>
          {errorCode}
        </p>
      ) : null}

      <button
        type="button"
        data-testid="swarm-plan-approve"
        disabled={pending || !approvable}
        onClick={() => void approve()}
        className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Play className="h-3.5 w-3.5" aria-hidden="true" />
        {t(approveLabelKey ?? "swarm.plan.approve")}
      </button>
    </div>
  );
}
