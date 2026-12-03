"use client";

/**
 * Swarm 侧栏 —— 右栏「集群」分区的全部内容。
 *
 * 位置沿革：早先它是 dock 之外的一条独立列（理由：四分区默认全开，swarm 是开跑之后
 * 才存在的支线，不该常驻）。实拍 Biomni Lab 后改成**第五块分区**：上游右栏本来就是
 * 「可开关的面板栈」，过程与结果用同一套布局语言；独立列会在右栏再挤一列，窄屏尤其
 * 难看。默认关闭的口径没变 —— `DEFAULT_PANEL_VISIBILITY.swarm = false`，只有真的开过
 * swarm、或用户点了「按此计划开跑」，才会把这块打开（老任务与回放的像素不变）。
 *
 * 两种外壳共用这一份数据（`GET /api/conversations/[id]/swarm`）：
 *   - `variant="panel"`（生产）：外壳由 `DockPanel` 提供（标题/折叠/关闭/拖高），
 *     这里只画一条状态条（状态徽标 + 刷新）；
 *   - `variant="column"`（保留给独立列场景）：自带标题栏与关闭按钮。
 *
 * 三种形态：
 *   - 待批准 → 只要计划与成本（成员在批准后 dispatch 才存在，提前画等于骗人）；
 *   - 在跑   → 成员树 + steering；
 *   - 终态   → 汇总与每个成员的答案。
 *
 * 面板内还有两个子视图（有 swarm 且不待批准时出现）：`过程` = 上面三种形态，
 * `互评` = 锦标赛账本（`swarm-tournament.tsx`）。同一个 swarm 的两面，不并排。
 *
 * **驱动方式（诚实边界）**：仓库里没有后台 worker，pump 只有路由、没有调用方。为了让
 * 「批准 → 真跑 → 出结果」在浏览器里走通，本组件在批准后与轮询时各踢一次 pump。代价
 * 写在明处：关掉页面就不再推进（下一 tick 由后台 worker 接手才算真正解耦）。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Layers, RefreshCw, X } from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { parseSwarmFence } from "@/lib/agent/swarm/ui";
import type { SwarmMemberView } from "@/lib/agent/swarm/ui";
import {
  nextPollDelay,
  pickSwarm,
  POLL_BASE_MS,
  planBodyFromFence,
  readSwarmList,
  readSwarmReport,
  shouldPollSwarm,
  swarmDockMode,
  swarmErrorKey,
  swarmProgressKey,
  type SwarmListResponse,
  type SwarmReport,
  type SwarmViewLike,
} from "@/lib/agent/swarm/client";
import { SwarmPlanApprovalCard } from "./swarm-plan-approval-card";
import { SwarmAgentsPanel } from "./swarm-agents-panel";
import { SwarmResults } from "./swarm-results";
import { SwarmTournament } from "./swarm-tournament";

/**
 * 轮询节奏由 `nextPollDelay` 决定（基线与上游 child-tree 的 30s 相比更短，因为我们是自己
 * 踢 pump、看得见变化）；这里只保留 ref 初值。
 */
const POLL_START_MS = POLL_BASE_MS;

export function SwarmDock({
  conversationId,
  planSource,
  goal,
  readOnly = false,
  variant = "column",
  onClose,
  className,
  style,
}: {
  conversationId: string;
  /** 消息里最后一条 ```swarm 围栏正文；为空则只能看已有的 swarm。 */
  planSource?: string | null;
  /** 建计划时的目标（计划本身没有 goal 字段，服务端也不从计划里猜）。 */
  goal?: string;
  /** 分享/回放：只读，任何写路径都不渲染。 */
  readOnly?: boolean;
  /**
   * `panel` = 嵌在右栏分区栈里（外壳由 `DockPanel` 提供，本组件不再自画标题栏）；
   * `column` = 独立的右侧列（自带标题栏与关闭按钮）。
   */
  variant?: "column" | "panel";
  onClose?: () => void;
  className?: string;
  style?: CSSProperties;
}) {
  const { t } = useI18n();
  const [data, setData] = useState<SwarmListResponse | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [busy, setBusy] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const mounted = useRef(true);
  /** 最近一次「读到的」推进指纹；tick 用它判断这一拍有没有变化。 */
  const progress = useRef("");
  /** 下一拍等多久；有推进回基线，没推进放大。跨 effect 重跑保留。 */
  const waitMs = useRef(POLL_START_MS);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/swarm`, {
        headers: authHeaders(),
        cache: "no-store",
      });
      const body = readSwarmList(await response.json().catch(() => null));
      if (!mounted.current) return;
      if (!response.ok || !body) {
        setState("error");
        return;
      }
      setData(body);
      setState("ready");
      // 指纹在这里更新：tick 需要「这一拍拿到的」指纹，而不是闭包里那份可能已过期的视图。
      progress.current = swarmProgressKey(pickSwarm(body.swarms));
    } catch {
      if (mounted.current) setState("error");
    }
  }, [conversationId]);

  useEffect(() => {
    setState("loading");
    void load();
  }, [load]);

  const swarm = useMemo(() => pickSwarm(data?.swarms ?? []), [data]);
  const mode = swarmDockMode(swarm);

  /** pump 推进（每次最多几步，由服务端 `MAX_PUMP_STEPS` 决定）。 */
  const pump = useCallback(
    async (target: SwarmViewLike | null) => {
      if (!target || readOnly) return;
      try {
        await fetch(
          `/api/agent-runs/${encodeURIComponent(target.parentRunId)}/swarm/${encodeURIComponent(target.id)}/pump`,
          { method: "POST", headers: { ...authHeaders(), "content-type": "application/json" }, cache: "no-store", body: "{}" },
        );
      } catch {
        // 推进失败不额外打扰：下一次轮询会重试，真实错误由状态与失败码呈现。
      }
    },
    [readOnly],
  );

  // 运行中才轮询；每一拍先踢一次 pump，再读状态。待批准与终态不轮询（前者等用户，
  // 后者不会变），否则会白烧请求。
  //
  // 用「跑完再排下一拍」的链而不是 `setInterval`：pump + load 在慢网或执行器排队时会
  // 超过间隔，`setInterval` 不看上一拍是否结束，会叠加出同一时刻两次 pump（服务端按次
  // 消耗名额与预算）。`inFlight` 兜住重入，停止条件仍只看 `shouldPollSwarm`。
  //
  // 节奏按「这一拍有没有推进」自适应：推进了就回基线，十几拍不动就放大到封顶。成员在跑
  // 模型时状态本来就不变，固定 3s 只会在那段时间白烧请求。
  const inFlight = useRef(false);
  useEffect(() => {
    if (!shouldPollSwarm(swarm)) {
      waitMs.current = POLL_BASE_MS;
      progress.current = "";
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      if (cancelled) return;
      if (!inFlight.current) {
        inFlight.current = true;
        const before = progress.current;
        try {
          await pump(swarm);
          await load();
        } finally {
          inFlight.current = false;
        }
        // pump 失败也算没推进：下一拍放慢，别在错误上打转。
        waitMs.current = nextPollDelay(
          waitMs.current,
          Boolean(progress.current) && progress.current !== before,
        );
      }
      if (cancelled) return;
      timer = setTimeout(() => void tick(), waitMs.current);
    };
    timer = setTimeout(() => void tick(), waitMs.current);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [swarm, pump, load]);

  const startPlan = async () => {
    if (readOnly || busy) return;
    const runId = data?.latestRun?.id;
    const built = planBodyFromFence({ goal: goal ?? "", fence: planSource ?? "" });
    if (!runId) {
      setErrorCode("run_not_terminal");
      return;
    }
    if (!built.ok || !built.body) {
      setErrorCode(built.code ?? "plan_missing");
      return;
    }
    setBusy(true);
    setErrorCode(null);
    try {
      const response = await fetch(`/api/agent-runs/${encodeURIComponent(runId)}/swarm/plan`, {
        method: "POST",
        headers: { ...authHeaders(), "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(built.body),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
        setErrorCode(typeof body?.error === "string" ? body.error : `http_${response.status}`);
        return;
      }
      await load();
    } catch {
      setErrorCode("network_error");
    } finally {
      setBusy(false);
    }
  };

  /**
   * 让 lead 先生成计划（S8 `POST .../swarm/decompose`），再把产出喂给建计划接口。
   *
   * 这条路不需要消息里已经有 ```swarm 围栏：目标是任务标题/最后一条用户消息，模型自己拆。
   * decompose **不写库**，所以重跑只花模型调用的钱，不会留下孤儿 SwarmRun。
   */
  const startWithDecompose = async () => {
    if (readOnly || busy) return;
    const runId = data?.latestRun?.id;
    const trimmedGoal = (goal ?? "").trim();
    if (!runId) {
      setErrorCode("run_not_terminal");
      return;
    }
    if (!trimmedGoal) {
      setErrorCode("goal_missing");
      return;
    }
    setBusy(true);
    setErrorCode(null);
    try {
      const planned = await fetch(
        `/api/agent-runs/${encodeURIComponent(runId)}/swarm/decompose`,
        {
          method: "POST",
          headers: { ...authHeaders(), "content-type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ goal: trimmedGoal, maxAgents: data?.caps.maxAgents, maxRounds: data?.caps.maxRounds }),
        },
      );
      const plannedBody = (await planned.json().catch(() => null)) as { error?: unknown; plan?: unknown } | null;
      if (!planned.ok || !plannedBody?.plan) {
        setErrorCode(typeof plannedBody?.error === "string" ? plannedBody.error : `http_${planned.status}`);
        return;
      }
      const created = await fetch(`/api/agent-runs/${encodeURIComponent(runId)}/swarm/plan`, {
        method: "POST",
        headers: { ...authHeaders(), "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ goal: trimmedGoal, plan: plannedBody.plan }),
      });
      if (!created.ok) {
        const body = (await created.json().catch(() => null)) as { error?: unknown } | null;
        setErrorCode(typeof body?.error === "string" ? body.error : `http_${created.status}`);
        return;
      }
      await load();
    } catch {
      setErrorCode("network_error");
    } finally {
      setBusy(false);
    }
  };

  const onApproved = async () => {
    // 批准后立刻踢一次：pump 是唯一推进器，没有它用户会盯着「已批准」不动。
    await load();
    const next = pickSwarm((await fetchListOnce(conversationId)) ?? []);
    await pump(next);
    await load();
  };

  /**
   * 终态后读报告。
   *
   * 报告是 S4 的产出（`GET .../swarm/[swarmId]/report`），但在此之前没有任何 UI
   * 调它 —— 结果区只有成员列表，用户拿不到那份「结论」。409 `report_pending`
   * 不是错误：它表示 synthesis 还没落盘，给一个「重试」而不是把人挡在空白里。
   * 失败态另外把 `swarm.errorCode` 显示出来，否则「没写完」和「跑挂了」长得一样。
   */
  const [reportRecord, setReportRecord] = useState<{
    swarmId: string;
    state: "pending" | "ready" | "failed";
    report: SwarmReport | null;
  } | null>(null);
  const [reportAttempt, setReportAttempt] = useState(0);
  const reportParentRunId = mode === "results" ? swarm?.parentRunId ?? null : null;
  const reportSwarmId = mode === "results" ? swarm?.id ?? null : null;

  // 记录带 swarmId：切到另一条运行时不显示上一条的报告，也不需要 effect 里清状态
  // （在 effect 体内同步 setState 会触发连锁渲染，lint 也拦）。
  const shownReport = reportRecord && reportRecord.swarmId === reportSwarmId ? reportRecord : null;
  const reportState: "idle" | "loading" | "pending" | "ready" | "failed" = !reportSwarmId
    ? "idle"
    : shownReport?.state ?? "loading";
  const report = shownReport?.report ?? null;

  useEffect(() => {
    if (!reportParentRunId || !reportSwarmId) return;
    let cancelled = false;
    const swarmKey = reportSwarmId;
    const settle = (state: "pending" | "ready" | "failed", body: SwarmReport | null = null) => {
      if (!cancelled) setReportRecord({ swarmId: swarmKey, state, report: body });
    };
    void (async () => {
      try {
        const response = await fetch(
          `/api/agent-runs/${encodeURIComponent(reportParentRunId)}/swarm/${encodeURIComponent(swarmKey)}/report`,
          { headers: authHeaders(), cache: "no-store" },
        );
        if (cancelled) return;
        // 409 是「还没写完」，不是错误：给重试，不把用户挡在空白里。
        if (response.status === 409) {
          settle("pending");
          return;
        }
        if (!response.ok) {
          settle("failed");
          return;
        }
        const parsed = readSwarmReport(await response.json().catch(() => null));
        settle(parsed ? "ready" : "failed", parsed);
      } catch {
        settle("failed");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reportParentRunId, reportSwarmId, reportAttempt]);

  const parsedPlan = useMemo(() => {
    if (!swarm?.plan) return null;
    const parsed = parseSwarmFence(JSON.stringify(swarm.plan));
    return parsed.ok ? parsed.plan : null;
  }, [swarm]);

  const members = (swarm?.members ?? []) as unknown as SwarmMemberView[];
  const inPanel = variant === "panel";
  /**
   * 面板内的两个子视图：`process`（成员与回合，原有内容）与 `tournament`（互评账本）。
   *
   * 为什么是页签而不是再开一块分区：这两面读的是**同一条 swarm**，一个是「谁在做什么」，
   * 一个是「他们互相怎么评的」；并排摆会让 320px 的栏各剩 150px。待批准时没有两者，
   * 所以那一屏不出页签。
   */
  const [view, setView] = useState<"process" | "tournament">("process");
  const showTabs = Boolean(swarm) && mode !== "approve";

  return (
    <div
      data-testid="swarm-dock"
      data-variant={variant}
      className={cn(
        "flex min-h-0 flex-col overflow-hidden",
        // 分区模式下边框/背景由 DockPanel 负责，这里多画一层会出双线。
        inPanel ? "flex-1" : "border-l border-border bg-background",
        className,
      )}
      style={style}
    >
      {inPanel ? (
        <div className="flex h-7 shrink-0 items-center gap-1.5 border-b border-border/60 px-2">
          <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
            {swarm ? t("swarm.dock.statusHint") : t("swarm.dock.title")}
          </span>
          {swarm ? (
            <span
              data-swarm-status={swarm.status}
              className="shrink-0 rounded border border-border/70 bg-muted/40 px-1 py-0.5 font-mono text-[10px] text-muted-foreground"
            >
              {swarm.status}
            </span>
          ) : null}
          <button
            type="button"
            aria-label={t("swarm.dock.refresh")}
            title={t("swarm.dock.refresh")}
            onClick={() => void load()}
            className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
        </div>
      ) : (
        <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-border px-2">
          <Layers className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-xs font-medium">{t("swarm.dock.title")}</span>
          {swarm ? (
            <span
              data-swarm-status={swarm.status}
              className="shrink-0 rounded border border-border/70 bg-muted/40 px-1 py-0.5 font-mono text-[10px] text-muted-foreground"
            >
              {swarm.status}
            </span>
          ) : null}
          <button
            type="button"
            aria-label={t("swarm.dock.refresh")}
            title={t("swarm.dock.refresh")}
            onClick={() => void load()}
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          {onClose ? (
            <button
              type="button"
              aria-label={t("swarm.dock.close")}
              title={t("swarm.dock.close")}
              onClick={onClose}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      )}

      {showTabs ? (
        <div
          role="tablist"
          aria-label={t("swarm.dock.title")}
          className="flex shrink-0 items-center gap-0.5 border-b border-border/60 px-1.5 py-1"
        >
          {(
            [
              ["process", "swarm.view.process"],
              ["tournament", "swarm.view.tournament"],
            ] as const
          ).map(([key, labelKey]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={view === key}
              data-swarm-view={key}
              onClick={() => setView(key)}
              className={cn(
                "rounded px-1.5 py-0.5 text-[11px] transition-colors",
                view === key
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-accent/60",
              )}
            >
              {t(labelKey)}
            </button>
          ))}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {state === "loading" ? (
          <p className="text-[11px] text-muted-foreground">{t("swarm.dock.loading")}</p>
        ) : state === "error" ? (
          <div className="space-y-1.5">
            <p className="text-[11px] text-destructive">{t("swarm.dock.failed")}</p>
            <button
              type="button"
              onClick={() => void load()}
              className="rounded border border-border px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent"
            >
              {t("swarm.dock.retry")}
            </button>
          </div>
        ) : view === "tournament" && swarm ? (
          // `key` 绑 swarmId：换一条运行就重挂，账本状态不会串到另一条上。
          <SwarmTournament
            key={swarm.id}
            parentRunId={swarm.parentRunId}
            swarmId={swarm.id}
            members={members}
            readOnly={readOnly}
            runnable={mode === "results"}
          />
        ) : mode === "empty" ? (
          <div className="space-y-2">
            {/* 没有已结束的执行时，两个入口都点不动（都要求 latestRun）。此时要解释
                「为什么」，而不是让用户对着灰按钮猜——这是聊天会话最常见的状态。 */}
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {data && !data.latestRun ? t("swarm.dock.noRun") : t("swarm.dock.emptyHint")}
            </p>
            {readOnly ? null : (
              <>
                {/* 有围栏就按围栏开跑（用户看见的那份计划）；没有就交给 lead 拆一份。 */}
                {planSource ? (
                  <button
                    type="button"
                    data-testid="swarm-start"
                    disabled={busy || !data?.enabled}
                    onClick={() => void startPlan()}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busy ? t("swarm.dock.starting") : t("swarm.plan.start")}
                  </button>
                ) : null}
                <button
                  type="button"
                  data-testid="swarm-decompose"
                  disabled={busy || !data?.enabled || !data?.latestRun}
                  onClick={() => void startWithDecompose()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy ? t("swarm.dock.decomposing") : t("swarm.dock.decompose")}
                </button>
              </>
            )}
            {errorCode ? (
              <p className="text-[11px] leading-relaxed text-destructive" data-swarm-dock-error={errorCode}>
                {t(swarmErrorKey(errorCode))}
              </p>
            ) : null}
          </div>
        ) : mode === "approve" && swarm && parsedPlan ? (
          <SwarmPlanApprovalCard
            plan={parsedPlan}
            planRevision={swarm.planRevision}
            parentRunId={swarm.parentRunId}
            swarmId={swarm.id}
            agentCap={data?.caps.maxAgents ?? swarm.maxAgents}
            roundCap={data?.caps.maxRounds ?? swarm.maxRounds}
            scope={swarm.scope}
            budgetFen={null}
            repeatIf={swarm.repeatIf}
            repeatIfEvaluable={swarm.repeatIfEvaluable}
            onApproved={() => void onApproved()}
            onRejected={() => void load()}
          />
        ) : mode === "approve" ? (
          // 计划存进库却解析不出来：不画半张卡，把失败说清楚（码留在属性上）。
          <p className="text-[11px] text-destructive" data-swarm-dock-error="plan_unparsable">
            {t("swarm.err.planUnparsable")}
          </p>
        ) : mode === "agents" && swarm ? (
          <SwarmAgentsPanel
            plan={parsedPlan}
            members={members}
            parentRunId={swarm.parentRunId}
            swarmId={swarm.id}
            onSteered={() => void load()}
            onRejected={() => void load()}
          />
        ) : swarm ? (
          <SwarmResults
            members={members}
            rounds={swarm.rounds}
            report={report}
            reportState={reportState}
            reportErrorCode={swarm.errorCode}
            onRetryReport={() => setReportAttempt((count) => count + 1)}
          />
        ) : null}
      </div>
    </div>
  );
}

/** 批准后需要「最新状态」再踢 pump：单独一次读，避免用闭包里刚 setState 的旧值。 */
async function fetchListOnce(conversationId: string): Promise<SwarmViewLike[] | null> {
  try {
    const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/swarm`, {
      headers: authHeaders(),
      cache: "no-store",
    });
    const body = readSwarmList(await response.json().catch(() => null));
    return body?.swarms ?? null;
  } catch {
    return null;
  }
}
