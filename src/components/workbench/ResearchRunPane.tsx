"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import { createRuntimeFrameParser, type RuntimeFrame } from "@/lib/agent/runtime-client";

type Budget = { cpuSeconds: number; memoryMb: number; maxToolCalls: number; maxCostFen: number };
type Run = { id: string; status: string; planId: string | null; errorCode?: string | null };
type Revision = { revision: number; status: string; inputHash: string; budgetJson: string; planJson: string };
type Detail = { run: Run; revisions: Revision[]; lastEventSeq: number; artifacts: { id: string; name: string; sha256: string; sizeBytes: string }[] };
type Plan = { id: string; pipelineId: string; status: string };

const LABELS: Record<string, string> = {
  waiting_for_approval: "等待审核", queued: "已排队", running: "运行中", cancelling: "正在取消",
  completed: "已完成", failed: "运行失败", cancelled: "已取消", waiting_for_resource: "等待资源",
  approving: "正在冻结预算", execution_unknown: "执行状态待核查", funding_unknown: "预算冻结待核查",
};
const TERMINAL = new Set(["completed", "failed", "cancelled"]);

async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...options, credentials: "same-origin", headers: { "Content-Type": "application/json", ...authHeaders(), ...options.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data as T;
}

export function ResearchRunPane() {
  const [projectId, setProjectId] = useState("");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [planId, setPlanId] = useState("");
  const [runs, setRuns] = useState<Run[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [events, setEvents] = useState<RuntimeFrame[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const cursor = useRef(0);
  const pendingCreate = useRef<{ planId: string; key: string } | null>(null);
  const runId = detail?.run.id;

  const refresh = useCallback(async (id: string) => {
    const value = await api<Detail>(`/api/agent-runs/${encodeURIComponent(id)}`);
    if (value.run.id !== runId) { cursor.current = 0; setEvents([]); }
    setDetail(value);
  }, [runId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const data = await api<{ project: { id: string }; plans: Plan[] }>("/api/projects");
        const history = await api<{ runs: Run[] }>(`/api/agent-runs?projectId=${encodeURIComponent(data.project.id)}&take=30`);
        if (!active) return;
        setProjectId(data.project.id);
        setPlans(data.plans);
        setPlanId(data.plans.find((p) => p.status === "locked")?.id ?? "");
        setRuns(history.runs);
      } catch (cause) { if (active) setError(cause instanceof Error ? cause.message : "加载失败"); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!runId) return;
    const controller = new AbortController();
    const parse = createRuntimeFrameParser((frame) => {
      if (frame.id <= cursor.current) return;
      cursor.current = frame.id;
      setEvents((previous) => [...previous.slice(-199), frame]);
    });
    void (async () => {
      while (!controller.signal.aborted) {
        try {
          const response = await fetch(`/api/agent-runs/${encodeURIComponent(runId)}/events?after=${cursor.current}`, {
            credentials: "same-origin", headers: authHeaders(), signal: controller.signal,
          });
          if (!response.ok || !response.body) throw new Error(`事件连接失败（HTTP ${response.status}）`);
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          for (;;) {
            const chunk = await reader.read();
            if (chunk.done) { parse(decoder.decode()); break; }
            parse(decoder.decode(chunk.value, { stream: true }));
          }
          if (controller.signal.aborted) break;
          const current = await api<Detail>(`/api/agent-runs/${encodeURIComponent(runId)}`);
          if (controller.signal.aborted) break;
          setDetail(current);
          if (TERMINAL.has(current.run.status)) break;
        } catch (cause) {
          if (controller.signal.aborted) break;
          setError(cause instanceof Error ? cause.message : "事件连接中断");
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(done, 2_000);
          function done() { clearTimeout(timer); controller.signal.removeEventListener("abort", done); resolve(); }
          controller.signal.addEventListener("abort", done, { once: true });
        });
      }
    })();
    return () => controller.abort();
  }, [runId]);

  async function action(fn: () => Promise<void>) {
    setError(""); setBusy(true);
    try { await fn(); } catch (cause) { setError(cause instanceof Error ? cause.message : "操作失败"); }
    finally { setBusy(false); }
  }

  const revision = detail?.revisions.find((r) => r.status === "awaiting_approval");
  const button = "rounded-md border border-border px-3 py-2 text-sm transition-colors hover:bg-sidebar-accent disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring";
  return <main className="mx-auto flex min-h-screen max-w-7xl flex-col gap-6 bg-background p-4 text-foreground sm:p-8">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
      <div><p className="text-sm text-muted-foreground">BioAgent Research</p><h1 className="text-2xl font-semibold">科研执行工作台</h1><p className="mt-1 text-sm text-muted-foreground">审核方法与资源预算，查看实际工具观测和成果。</p></div>
      <Link href="/workbench" className={button}>返回对话与数据</Link>
    </header>
    {error && <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">{error}</p>}
    {loading ? <p role="status">正在读取项目与运行记录…</p> : <div className="grid min-w-0 gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="space-y-5">
        <section className="space-y-3 rounded-lg border border-border bg-card p-4">
          <h2 className="font-medium">从已锁定计划开始</h2>
          <select aria-label="分析计划" value={planId} onChange={(e) => { setPlanId(e.target.value); pendingCreate.current = null; }} className="w-full rounded-md border border-input bg-background p-2 text-sm">
            <option value="">选择计划</option>{plans.filter((p) => p.status === "locked").map((p) => <option key={p.id} value={p.id}>{p.pipelineId} · {p.id.slice(-8)}</option>)}
          </select>
          {!plans.some((p) => p.status === "locked") && <p className="text-sm text-muted-foreground">先在对话工作台检查输入并锁定一份分析计划。</p>}
          <button type="button" disabled={busy || !planId} className={`${button} w-full bg-primary text-primary-foreground`} onClick={() => void action(async () => {
            if (pendingCreate.current?.planId !== planId) pendingCreate.current = { planId, key: crypto.randomUUID() };
            const created = await api<{ run: Run }>("/api/agent-runs", { method: "POST", body: JSON.stringify({ projectId, planId, idempotencyKey: pendingCreate.current.key }) });
            await refresh(created.run.id);
            setRuns((previous) => [created.run, ...previous.filter((r) => r.id !== created.run.id)]);
          })}>建立待审核运行</button>
        </section>
        <section><h2 className="mb-2 font-medium">运行记录</h2><ul className="space-y-1">{runs.map((run) => <li key={run.id}><button type="button" className={`${button} w-full text-left ${run.id === runId ? "bg-sidebar-accent" : ""}`} disabled={busy} onClick={() => void action(() => refresh(run.id))}><span className="block truncate">{run.id.slice(-12)}</span><span className="text-xs text-muted-foreground">{run.id === runId ? LABELS[detail?.run.status ?? run.status] ?? detail?.run.status ?? run.status : LABELS[run.status] ?? run.status}</span></button></li>)}</ul></section>
      </aside>
      {detail ? <div className="min-w-0 space-y-5">
        <section className="rounded-lg border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">{LABELS[detail.run.status] ?? detail.run.status}</h2>{!TERMINAL.has(detail.run.status) && <button type="button" disabled={busy} className={button} onClick={() => void action(async () => { await api(`/api/agent-runs/${detail.run.id}/cancel`, { method: "POST" }); await refresh(detail.run.id); })}>取消运行</button>}</div>
          {detail.run.errorCode && <p className="mt-3 text-sm text-destructive">{detail.run.errorCode}</p>}
          {revision && <div className="mt-4 space-y-3 border-t border-border pt-4">
            <h3 className="font-medium">方法与预算审核 · 版本 {revision.revision}</h3>
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">{JSON.stringify(JSON.parse(revision.planJson), null, 2)}</pre>
            <p className="break-all font-mono text-xs text-muted-foreground">输入指纹：{revision.inputHash}</p>
            <pre className="text-xs">{JSON.stringify(JSON.parse(revision.budgetJson) as Budget, null, 2)}</pre>
            <button type="button" disabled={busy} className={`${button} bg-primary text-primary-foreground`} onClick={() => void action(async () => { await api(`/api/agent-runs/${detail.run.id}/plans/${revision.revision}/approve`, { method: "POST", body: JSON.stringify({ inputHash: revision.inputHash, budget: JSON.parse(revision.budgetJson) }) }); await refresh(detail.run.id); })}>批准此版本与预算</button>
          </div>}
        </section>
        <section><h2 className="mb-3 font-medium">执行事件</h2><ol aria-live="polite" className="space-y-2">{events.map((event) => <li key={event.id} className="rounded-md border border-border p-3 text-sm"><span className="mr-2 font-mono text-xs text-muted-foreground">{event.id}</span><span className="font-medium">{event.type}</span><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words text-xs text-muted-foreground">{JSON.stringify(event.payload, null, 2)}</pre></li>)}</ol></section>
        {!!detail.artifacts.length && <section><h2 className="mb-3 font-medium">成果清单</h2><ul className="space-y-2">{detail.artifacts.map((artifact) => <li key={artifact.id} className="rounded-md border border-border p-3"><p>{artifact.name} · {artifact.sizeBytes} bytes</p><p className="break-all font-mono text-xs text-muted-foreground">SHA-256 {artifact.sha256}</p></li>)}</ul></section>}
      </div> : <section className="rounded-lg border border-border p-6"><h2 className="font-medium">选择或建立科研运行</h2><p className="mt-2 text-sm text-muted-foreground">已锁定计划仍需审核本次运行的具体版本与资源预算，批准后才交给执行服务。</p></section>}
    </div>}
  </main>;
}

