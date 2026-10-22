"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import { createRuntimeFrameParser, type RuntimeFrame } from "@/lib/agent/runtime-client";

type Budget = { cpuSeconds: number; memoryMb: number; maxToolCalls: number; maxCostFen: number };
type Run = { id: string; status: string; planId: string | null; errorCode?: string | null };
type Revision = { revision: number; status: string; inputHash: string; budgetJson: string; planJson: string };
type ScientificCheck = { name: string; status: "pass" | "warn" | "fail"; detail: string };
type ScientificReview = { checks: ScientificCheck[]; warnings: string[]; acknowledgedWarnings: string[]; submittable: boolean };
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
  const [acknowledgedWarnings, setAcknowledgedWarnings] = useState<string[]>([]);
  const [sequenceFile, setSequenceFile] = useState<File | null>(null);
  const [enzymes, setEnzymes] = useState("EcoRI, BamHI");
  const [reviewedDraft, setReviewedDraft] = useState<Plan | null>(null);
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
        if (!active) return;
        setProjectId(data.project.id);
        setPlans(data.plans);
        setPlanId(data.plans.find((p) => p.status === "locked")?.id ?? "");
        const history = await api<{ runs: Run[] }>(`/api/agent-runs?projectId=${encodeURIComponent(data.project.id)}&take=30`);
        if (!active) return;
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
  let scientificReview: ScientificReview | undefined;
  if (revision) {
    try {
      const parsed = JSON.parse(revision.planJson) as { scientificReview?: ScientificReview };
      scientificReview = parsed.scientificReview;
    } catch { scientificReview = undefined; }
  }
  const warnings = scientificReview?.warnings ?? [];
  const hasScientificFailure = scientificReview?.checks.some((check) => check.status === "fail") ?? false;
  const canApproveScientificReview = scientificReview === undefined || (!hasScientificFailure && warnings.every((warning) => acknowledgedWarnings.includes(warning)));

  useEffect(() => { setAcknowledgedWarnings([]); }, [detail?.run.id, revision?.revision]);

  async function downloadArtifact(artifact: Detail["artifacts"][number]) {
    const response = await fetch(`/api/agent-runs/${encodeURIComponent(detail!.run.id)}/artifacts/${encodeURIComponent(artifact.id)}`, {
      credentials: "same-origin",
      headers: authHeaders(),
    });
    if (!response.ok) {
      let message = `成果下载失败（HTTP ${response.status}）`;
      try { message = ((await response.json()) as { error?: string }).error || message; } catch { /* binary or empty error response */ }
      throw new Error(message);
    }
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = artifact.name;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
  }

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
          <h2 className="font-medium">限制酶位点分析</h2>
          <p className="text-sm text-muted-foreground">使用 Biomni 原始工具分析单条 DNA 序列。上传 FASTA，生成草稿后检查并锁定，再审核执行预算。</p>
          <input aria-label="DNA 序列文件" type="file" accept=".fa,.fasta,.txt" disabled={busy} onChange={(event) => { setSequenceFile(event.target.files?.[0] ?? null); setReviewedDraft(null); }} className="w-full text-sm" />
          <label className="block text-sm">限制酶（英文逗号分隔）<input value={enzymes} onChange={(event) => { setEnzymes(event.target.value); setReviewedDraft(null); }} disabled={busy} className="mt-1 w-full rounded-md border border-input bg-background p-2" /></label>
          <button type="button" className={button} disabled={busy || !sequenceFile} onClick={() => void action(async () => {
            const names = enzymes.split(",").map((name) => name.trim()).filter(Boolean);
            if (!names.length || names.length > 16 || names.some((name) => !/^[A-Z][A-Za-z0-9]{0,31}$/.test(name)) || new Set(names).size !== names.length) throw new Error("请输入 1–16 个不同的限制酶名称");
            if (sequenceFile!.size > 1_100_000) throw new Error("序列文件不能超过 1.1 MB");
            const form = new FormData(); form.append("file", sequenceFile!);
            const response = await fetch("/api/files", { method: "POST", credentials: "same-origin", headers: authHeaders(), body: form });
            const uploaded = await response.json() as { file?: { id: string }; error?: string };
            if (!response.ok || !uploaded.file) throw new Error(uploaded.error || "上传失败");
            const draft = await api<{ plan: Plan }>("/api/plans", { method: "POST", body: JSON.stringify({ pipelineId: "biogenius-v1", cpus: 1, sampleCount: 1, params: { execution: "reviewed-upstream-tool", reviewedTool: "find_restriction_sites", inputFileIds: [uploaded.file.id], biomniArgs: { enzymes: names, is_circular: false } } }) });
            setReviewedDraft(draft.plan);
          })}>生成分析草稿</button>
          {reviewedDraft && <div className="space-y-2 text-sm"><p>草稿 {reviewedDraft.id.slice(-8)} · {sequenceFile?.name} · 线性 DNA · {enzymes}</p><button type="button" className={button} disabled={busy} onClick={() => void action(async () => {
            const locked = await api<{ plan: Plan }>(`/api/plans/${encodeURIComponent(reviewedDraft.id)}/lock`, { method: "POST" });
            setPlans((previous) => [locked.plan, ...previous.filter((plan) => plan.id !== locked.plan.id)]);
            setPlanId(locked.plan.id); pendingCreate.current = null; setReviewedDraft(null);
          })}>检查后锁定此计划</button></div>}
        </section>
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
            {scientificReview && <div className="space-y-2 rounded-md border border-border p-3">
              <h4 className="text-sm font-medium">科学设计审核</h4>
              {scientificReview.checks.map((check) => <p key={check.name} className={`text-sm ${check.status === "fail" ? "text-destructive" : check.status === "warn" ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`}>
                {check.status === "fail" ? "阻断" : check.status === "warn" ? "需确认" : "通过"} · {check.name}：{check.detail}
              </p>)}
              {warnings.map((warning) => <label key={warning} className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={acknowledgedWarnings.includes(warning)} onChange={(event) => setAcknowledgedWarnings((previous) => event.target.checked ? [...new Set([...previous, warning])] : previous.filter((name) => name !== warning))} />
                <span>我已阅读并接受此警告：{warning}</span>
              </label>)}
              {hasScientificFailure
                ? <p className="text-sm text-destructive">存在未通过的科学设计检查，必须先修正计划。</p>
                : warnings.some((warning) => !acknowledgedWarnings.includes(warning)) && <p className="text-sm text-amber-700 dark:text-amber-300">确认全部科学设计警告后才能批准运行。</p>}
            </div>}
            <button type="button" disabled={busy || !canApproveScientificReview} className={`${button} bg-primary text-primary-foreground`} onClick={() => void action(async () => { await api(`/api/agent-runs/${detail.run.id}/plans/${revision.revision}/approve`, { method: "POST", body: JSON.stringify({ inputHash: revision.inputHash, budget: JSON.parse(revision.budgetJson), acknowledgedWarnings }) }); await refresh(detail.run.id); })}>批准此版本与预算</button>
          </div>}
        </section>
        <section><h2 className="mb-3 font-medium">执行事件</h2><ol aria-live="polite" className="space-y-2">{events.map((event) => <li key={event.id} className="rounded-md border border-border p-3 text-sm"><span className="mr-2 font-mono text-xs text-muted-foreground">{event.id}</span><span className="font-medium">{event.type}</span><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words text-xs text-muted-foreground">{JSON.stringify(event.payload, null, 2)}</pre></li>)}</ol></section>
        {!!detail.artifacts.length && <section><h2 className="mb-3 font-medium">成果清单</h2><ul className="space-y-2">{detail.artifacts.map((artifact) => <li key={artifact.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3"><div><p>{artifact.name} · {artifact.sizeBytes} bytes</p><p className="break-all font-mono text-xs text-muted-foreground">SHA-256 {artifact.sha256}</p></div><button type="button" disabled={busy} className={button} onClick={() => void action(() => downloadArtifact(artifact))}>下载成果</button></li>)}</ul></section>}
      </div> : <section className="rounded-lg border border-border p-6"><h2 className="font-medium">选择或建立科研运行</h2><p className="mt-2 text-sm text-muted-foreground">已锁定计划仍需审核本次运行的具体版本与资源预算，批准后才交给执行服务。</p></section>}
    </div>}
  </main>;
}

