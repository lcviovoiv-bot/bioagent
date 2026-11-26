"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import type { SwarmPlan } from "@/lib/agent/swarm/plan";
import type { SwarmMemberView } from "@/lib/agent/swarm/ui";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  approvalFailureKey,
  createAndApproveSwarm,
  decomposeFailureKey,
  hasLiveRun,
  newestTerminalRun,
  nextPollDelay,
  POLL_BASE_MS,
  swarmIsLive,
  swarmProgressKey,
  swarmUiGate,
  type SwarmRunOption,
} from "@/lib/agent/swarm/flow";

/**
 * S7 的一条链：目标 → `POST decompose` → 计划预览 → 用户批准（`POST plan` 再
 * `POST approve`）→ `POST pump` + `GET` 轮询 → `GET report`。
 *
 * 三个约束写在这里而不是散落在组件里：
 *
 * 1. **服务端是唯一状态源**：成员/轮次/报告都来自 `GET /swarm/[swarmId]`，本地只保存
 *    「这一次请求到哪一步了」，从不推演成员状态；
 * 2. **批准前零成员**：`decompose` 不写库（服务端保证），前端在预览阶段不调 pump、
 *    不调 approve，批准按钮是唯一出口；
 * 3. **steering 只转发**：输入框在 `SwarmAgentsPanel` 里，本 hook 只负责在写入后
 *    重新拉一次视图，不本地插入「已生效」的记录。
 */

export type SwarmFlowPhase =
  | "checking"
  | "unavailable"
  | "idle"
  | "decomposing"
  | "preview"
  | "approving"
  | "approved";

export type SwarmPlanMeta = {
  declaredNodes: number;
  effectiveAgents: number;
  repeatIf: string;
  repeatIfEvaluable: boolean;
  limits: { maxAgents: number; maxRounds: number };
  /** 每个成员的预算上界（分）；服务端未回传时为 null。 */
  budgetFen: number | null;
};

export type SwarmView = {
  id: string;
  status: string;
  round: number;
  plan: SwarmPlan | null;
  planRevision: number;
  maxAgents: number;
  maxRounds: number;
  repeatIf: string;
  errorCode: string;
  members: SwarmMemberView[];
  rounds: { index: number; status: string; note?: string }[];
};

export type SwarmReport = {
  reportText: string;
  summaryFileId: string | null;
  coverage: string;
};

export type SwarmFlowError = {
  stage: "decompose" | "plan" | "approve";
  status: number;
  code: string;
  messageKey: MessageKey;
};

type FlagsPayload = { flags?: { agent_swarm?: unknown } };
type PlanPayload = {
  plan?: unknown;
  repeatIfEvaluable?: unknown;
  repeatIf?: unknown;
  declaredNodes?: unknown;
  effectiveAgents?: unknown;
  limits?: unknown;
  budgetFen?: unknown;
};
type RunsPayload = { runs?: SwarmRunOption[] };
type SwarmPayload = { swarm?: SwarmView };

function asNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function useSwarmFlow(input: {
  conversationId: string;
  /** 用户偏好（cookie `bioagent.agent_swarm`），由调用方用 useSyncExternalStore 提供。 */
  prefOn: boolean;
  /** 预填目标：最近一条用户消息。 */
  initialGoal?: string;
  enabled?: boolean;
}) {
  const { conversationId, prefOn, enabled = true } = input;

  /** 旗标与套餐的远端值；null = 还没取到。 */
  const [remote, setRemote] = useState<{ flagOn: boolean; plan: "free" | "pro" } | null>(null);
  const [runsReady, setRunsReady] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [blockedKey, setBlockedKey] = useState<MessageKey | null>(null);
  /** 用户手工改过的目标；null = 用最近一条用户消息预填。 */
  const [goalOverride, setGoalOverride] = useState<string | null>(null);
  const [action, setAction] = useState<Exclude<SwarmFlowPhase, "checking" | "unavailable">>("idle");
  const [plan, setPlan] = useState<SwarmPlan | null>(null);
  const [planMeta, setPlanMeta] = useState<SwarmPlanMeta | null>(null);
  const [error, setError] = useState<SwarmFlowError | null>(null);
  const [swarm, setSwarm] = useState<SwarmView | null>(null);
  const [report, setReport] = useState<SwarmReport | null>(null);
  const [pumpError, setPumpError] = useState<string | null>(null);
  const alive = useRef(true);
  const runIdRef = useRef<string | null>(null);
  const swarmIdRef = useRef<string | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const goal = goalOverride ?? input.initialGoal ?? "";
  const setGoal = useCallback((value: string) => setGoalOverride(value), []);

  /* ---------------- 三层闸（派生，不写 state） ---------------- */
  const gate = useMemo(() => {
    if (!prefOn) return swarmUiGate({ flagOn: true, plan: "pro", prefOn: false });
    if (!remote) return { ok: true as const };
    return swarmUiGate({ flagOn: remote.flagOn, plan: remote.plan, prefOn });
  }, [prefOn, remote]);

  const phase: SwarmFlowPhase = !enabled
    ? "checking"
    : !prefOn || (remote !== null && !gate.ok)
      ? "unavailable"
      : !remote || !runsReady
        ? "checking"
        : action;

  /* ---------------- 旗标 + 套餐 ---------------- */
  useEffect(() => {
    if (!enabled || !prefOn) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const [flagsRes, proRes] = await Promise.all([
            fetch("/api/flags", { headers: authHeaders(), cache: "no-store" }).catch(() => null),
            fetch("/api/pro/subscription", { headers: authHeaders(), cache: "no-store" }).catch(() => null),
          ]);
          const flagsBody = (await flagsRes?.json().catch(() => null)) as FlagsPayload | null;
          const proBody = (await proRes?.json().catch(() => null)) as { plan?: unknown } | null;
          if (cancelled) return;
          setRemote({
            flagOn: flagsBody?.flags?.agent_swarm !== false,
            plan: proBody?.plan === "pro" ? "pro" : "free",
          });
        } catch {
          if (!cancelled) setRemote({ flagOn: false, plan: "free" });
        }
      })();
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [enabled, prefOn]);

  /* ---------------- 父 run：会话里最近一条终态 run ---------------- */
  useEffect(() => {
    if (!enabled || !prefOn || !remote || !gate.ok) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch(
            `/api/agent-runs?conversationId=${encodeURIComponent(conversationId)}&take=20`,
            { headers: authHeaders(), cache: "no-store" },
          );
          const body = (await res.json().catch(() => null)) as RunsPayload | null;
          const runs = Array.isArray(body?.runs) ? body.runs : [];
          if (cancelled || !alive.current) return;
          const terminal = newestTerminalRun(runs);
          if (terminal) {
            setRunId(terminal.id);
            runIdRef.current = terminal.id;
            setBlockedKey(null);
          } else {
            setRunId(null);
            runIdRef.current = null;
            // 有正在跑的 run 与「从没跑过」是两种解释。
            setBlockedKey(hasLiveRun(runs) ? "swarm.flow.liveRun" : "swarm.flow.noRun");
          }
          setRunsReady(true);
        } catch {
          if (cancelled || !alive.current) return;
          setBlockedKey("swarm.flow.noRun");
          setRunsReady(true);
        }
      })();
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [conversationId, enabled, gate.ok, prefOn, remote]);

  /* ---------------- 视图读取 ---------------- */
  const loadView = useCallback(async (id: string, swarmId: string): Promise<SwarmView | null> => {
    try {
      const res = await fetch(
        `/api/agent-runs/${encodeURIComponent(id)}/swarm/${encodeURIComponent(swarmId)}`,
        { headers: authHeaders(), cache: "no-store" },
      );
      const body = (await res.json().catch(() => null)) as SwarmPayload | null;
      if (!res.ok || !body?.swarm) return null;
      if (alive.current) {
        setSwarm(body.swarm);
        swarmIdRef.current = body.swarm.id;
      }
      return body.swarm;
    } catch {
      return null;
    }
  }, []);

  const loadReport = useCallback(async (id: string, swarmId: string) => {
    try {
      const res = await fetch(
        `/api/agent-runs/${encodeURIComponent(id)}/swarm/${encodeURIComponent(swarmId)}/report`,
        { headers: authHeaders(), cache: "no-store" },
      );
      if (res.status === 409) return; // report_pending：还没合成，保持空态
      const body = (await res.json().catch(() => null)) as SwarmReport | null;
      if (!res.ok || !body) return;
      if (alive.current) setReport(body);
    } catch {
      /* 报告是读路径，失败不影响执行状态 */
    }
  }, []);

  /* ---------------- 执行：pump + 轮询 ---------------- */
  // 当前状态放 ref：轮询 effect 不能依赖 `swarm`，否则每次 setSwarm 都会重建 interval
  // 并立刻 tick 一次，变成紧循环。状态只在每个 tick 内读取。
  const statusRef = useRef<string | null>(null);
  const reportLoadedRef = useRef(false);
  useEffect(() => {
    statusRef.current = swarm?.status ?? null;
  }, [swarm?.status]);

  useEffect(() => {
    if (action !== "approved") return;
    const id = runIdRef.current;
    const swarmId = swarmIdRef.current;
    if (!id || !swarmId) return;
    let cancelled = false;
    let timer = 0;
    /** 当前退避间隔；有推进回基线，没推进放大（见 flow.ts `nextPollDelay`）。 */
    let delay = POLL_BASE_MS;
    let lastKey = swarmProgressKey(null, 0);
    let first = true;
    const finish = async () => {
      window.clearTimeout(timer);
      if (!reportLoadedRef.current) {
        reportLoadedRef.current = true;
        await loadReport(id, swarmId);
      }
    };
    const schedule = () => {
      if (cancelled) return;
      timer = window.setTimeout(() => void tick(), delay);
    };
    const tick = async () => {
      if (cancelled) return;
      const status = statusRef.current;
      if (status && !swarmIsLive(status)) {
        await finish();
        return;
      }
      let pumpOk = true;
      // 只有 running 才推进；paused / awaiting_approval 推进没有意义（pump 会 409）。
      if (status === "running") {
        try {
          const res = await fetch(
            `/api/agent-runs/${encodeURIComponent(id)}/swarm/${encodeURIComponent(swarmId)}/pump`,
            {
              method: "POST",
              headers: { ...authHeaders(), "content-type": "application/json" },
              cache: "no-store",
              body: JSON.stringify({ maxSteps: 2 }),
            },
          );
          if (!res.ok) {
            pumpOk = false;
            const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
            if (alive.current) {
              setPumpError(typeof body?.error === "string" ? body.error : `http_${res.status}`);
            }
          } else if (alive.current) {
            setPumpError(null);
          }
        } catch {
          pumpOk = false;
          if (alive.current) setPumpError("network_error");
        }
      }
      if (cancelled) return;
      const next = await loadView(id, swarmId);
      if (cancelled) return;
      const key = swarmProgressKey(next, next?.members.length ?? 0);
      // 首帧不算「推进」（否则批准后立刻回基线，等于没有退避）。
      const progressed = !first && pumpOk && key !== lastKey;
      first = false;
      lastKey = key;
      if (next && !swarmIsLive(next.status)) {
        await finish();
        return;
      }
      delay = nextPollDelay({ current: delay, progressed });
      schedule();
    };
    // 批准后的第一屏立刻拉一次，别让用户盯着「成员为空」等两秒。
    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [action, loadReport, loadView]);

  /* ---------------- 动作 ---------------- */
  const decompose = useCallback(async () => {
    const id = runIdRef.current;
    const text = goal.trim();
    if (!id || !text || action === "decomposing" || action === "approving") return;
    setAction("decomposing");
    setError(null);
    setPlan(null);
    setPlanMeta(null);
    try {
      const res = await fetch(`/api/agent-runs/${encodeURIComponent(id)}/swarm/decompose`, {
        method: "POST",
        headers: { ...authHeaders(), "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ goal: text }),
      });
      const body = (await res.json().catch(() => null)) as PlanPayload | null;
      if (!res.ok) {
        const code = typeof (body as { error?: unknown } | null)?.error === "string"
          ? String((body as { error: unknown }).error)
          : `http_${res.status}`;
        setError({ stage: "decompose", status: res.status, code, messageKey: decomposeFailureKey({ status: res.status, code }) });
        setAction("idle");
        return;
      }
      if (!body?.plan || typeof body.plan !== "object") {
        setError({ stage: "decompose", status: res.status, code: "plan_missing", messageKey: "swarm.flow.decomposeFailed" });
        setAction("idle");
        return;
      }
      const limits = (body.limits ?? {}) as { maxAgents?: unknown; maxRounds?: unknown };
      const nextPlan = body.plan as SwarmPlan;
      setPlan(nextPlan);
      setPlanMeta({
        declaredNodes: asNumber(body.declaredNodes, nextPlan.tasks.length),
        effectiveAgents: asNumber(body.effectiveAgents, 1),
        repeatIf: typeof body.repeatIf === "string" ? body.repeatIf : "",
        repeatIfEvaluable: body.repeatIfEvaluable === true,
        limits: {
          maxAgents: asNumber(limits.maxAgents, 60),
          maxRounds: asNumber(limits.maxRounds, 5),
        },
        budgetFen: body.budgetFen === undefined ? null : asNumber(body.budgetFen, 0),
      });
      setAction("preview");
    } catch {
      setError({ stage: "decompose", status: 0, code: "network_error", messageKey: "swarm.flow.decomposeFailed" });
      setAction("idle");
    }
  }, [action, goal]);

  /**
   * 唯一一次确认：`plan` → `approve`。失败阶段如实报出，不自动重试。
   */
  const approve = useCallback(
    async (commit: { maxAgents: number; maxRounds: number }) => {
      const id = runIdRef.current;
      const currentPlan = plan;
      const text = goal.trim();
      if (!id || !currentPlan || !text || action === "approving") return;
      setAction("approving");
      setError(null);
      const result = await createAndApproveSwarm({
        runId: id,
        goal: text,
        plan: currentPlan,
        maxAgents: commit.maxAgents,
        maxRounds: commit.maxRounds,
        headers: authHeaders(),
      });
      if (!result.ok) {
        setError({
          stage: result.failure.stage,
          status: result.failure.status,
          code: result.failure.code,
          messageKey: approvalFailureKey(result.failure),
        });
        // 回到预览：用户可以改数字再试，不必重新生成计划。
        setAction("preview");
        return;
      }
      swarmIdRef.current = result.swarmId;
      reportLoadedRef.current = false;
      setAction("approved");
      // 视图交给轮询里的首次 GET：本地不根据 approve 响应拼一份「成员为空」的假快照。
      await loadView(id, result.swarmId);
    },
    [action, goal, loadView, plan],
  );

  const refresh = useCallback(async () => {
    const id = runIdRef.current;
    const swarmId = swarmIdRef.current;
    if (id && swarmId) await loadView(id, swarmId);
  }, [loadView]);

  const members = useMemo(() => swarm?.members ?? [], [swarm?.members]);
  const rounds = useMemo(() => swarm?.rounds ?? [], [swarm?.rounds]);

  return {
    phase,
    gate,
    blockedKey,
    runId,
    goal,
    setGoal,
    plan,
    planMeta,
    error,
    swarm,
    members,
    rounds,
    report,
    pumpError,
    decompose,
    approve,
    refresh,
  };
}

export type SwarmFlowApi = ReturnType<typeof useSwarmFlow>;
