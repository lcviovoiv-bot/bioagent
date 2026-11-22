"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import { RunTimeline } from "@/components/workbench/RunTimeline";
import { useRunEvents } from "@/lib/agent/use-run-events";
import { RUN_EVENT_TERMINAL } from "@/lib/agent/run-event-client";
import { describeError, UNKNOWN_ERROR_COPY } from "@/lib/agent/error-registry";
import {
  EngineVersionBadge,
  RunFailureNotice,
  VersionSensitiveNote,
  parseManifestEngine,
} from "@/components/workbench/biomni/task/RunFailureNotice";
import { QuotaBanner } from "@/components/workbench/biomni/task/QuotaBanner";
import { TraceExportButton } from "@/components/workbench/biomni/task/TaskTrace";
import { reportQuotaBlock, useQuotaGate } from "@/lib/hooks/use-quota-gate";
import { T, useI18n } from "@/lib/i18n";

type Budget = { cpuSeconds: number; memoryMb: number; maxToolCalls: number; maxCostFen: number };
type Run = {
  id: string;
  status: string;
  planId: string | null;
  errorCode?: string | null;
  /** Persisted at failure time by the runtime; unknown/missing → no stage line. */
  failureStage?: string | null;
  /** RunManifestV1 JSON — engine{name,version} feeds the version badge (W4). */
  manifestJson?: string | null;
  startedAt?: string | null;
};
type Revision = { revision: number; status: string; inputHash: string; budgetJson: string; planJson: string };
type ScientificCheck = { name: string; status: "pass" | "warn" | "fail"; detail: string };
type ScientificReview = { checks: ScientificCheck[]; warnings: string[]; acknowledgedWarnings: string[]; submittable: boolean };
type Detail = { run: Run; revisions: Revision[]; lastEventSeq: number; artifacts: { id: string; name: string; sha256: string; sizeBytes: string }[] };

/**
 * WB4A: the run's durable event stream is subscribed EXACTLY ONCE, via the
 * WB5A bounded client (useRunEvents / RunTimeline). The page's old manual
 * SSE loop (its own fetch/parse/reconnect machinery, deleted in this change)
 * is gone — two subscriptions could double-render and double-bill the stream.
 */
const LABELS: Record<string, string> = {
  waiting_for_approval: "等待审核", queued: "已排队", running: "运行中", cancelling: "正在取消",
  completed: "已完成", failed: "运行失败", cancelled: "已取消", waiting_for_resource: "等待资源",
  approving: "正在冻结预算", execution_unknown: "执行状态待核查", funding_unknown: "预算冻结待核查",
};
const TERMINAL = new Set(["completed", "failed", "cancelled"]);

/**
 * Every failure reaches the screen through `describeError` (W3). This pane used
 * to carry two hand-maintained tables (run lifecycle + archive/report) that had
 * already drifted from each other; both are gone. What survives here is the
 * *code*, because `RunFailureNotice` needs it to pick copy, stage and the
 * retry advice — the copy itself lives in one place only.
 */
class ApiFailure extends Error {
  readonly code: string | null;
  constructor(message: string, code: string | null) {
    super(message);
    this.name = "ApiFailure";
    this.code = code;
  }
}

function failureMessage(code: string | null, status?: number): string {
  const described = describeError(code);
  if (described.known) return described.copyZh;
  if (described.code) return UNKNOWN_ERROR_COPY;
  return status ? `HTTP ${status}` : UNKNOWN_ERROR_COPY;
}

function asFailure(cause: unknown, fallback = "加载失败"): ApiFailure {
  if (cause instanceof ApiFailure) return cause;
  if (cause instanceof Error) return new ApiFailure(cause.message || fallback, null);
  return new ApiFailure(fallback, null);
}

async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...options, credentials: "same-origin", headers: { "Content-Type": "application/json", ...authHeaders(), ...options.headers } });
  const data = await response.json();
  if (!response.ok) {
    const code = typeof data.error === "string" && data.error ? data.error : null;
    throw new ApiFailure(failureMessage(code, response.status), code);
  }
  return data as T;
}

export function ResearchRunPane() {
  const { locale } = useI18n();
  const quota = useQuotaGate();
  const [projectId, setProjectId] = useState("");
  const [runs, setRuns] = useState<Run[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  /** Pane-level failure: the message shown is derived from `code`, never typed twice. */
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [acknowledgedWarnings, setAcknowledgedWarnings] = useState<string[]>([]);
  const [sequenceFile, setSequenceFile] = useState<File | null>(null);
  const [enzymes, setEnzymes] = useState("EcoRI, BamHI");
  const [selectedArtifacts, setSelectedArtifacts] = useState<string[]>([]);
  const [downloading, setDownloading] = useState("");
  const [republishing, setRepublishing] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  // A terminal event may refresh an older run while the user selects another.
  // Only the latest request for the currently selected run may update detail.
  const selectedRunRef = useRef<string | null>(null);
  const refreshGeneration = useRef(0);
  const acknowledgementScopeRef = useRef<string | null>(null);
  const activeRunRef = useRef<string | null>(null);
  const runId = detail?.run.id;

  /** One funnel for every failure: keep the code, let the notice explain it. */
  const fail = useCallback((cause: unknown, fallback = "加载失败") => {
    const next = asFailure(cause, fallback);
    if (next.code) {
      // A 402 anywhere closes the send gate for every surface that reads it.
      reportQuotaBlock({ code: next.code });
    }
    setFailure(next);
  }, []);

  const refresh = useCallback(async (id: string) => {
    if (selectedRunRef.current !== id) return;
    const generation = ++refreshGeneration.current;
    const value = await api<Detail>(`/api/agent-runs/${encodeURIComponent(id)}`);
    if (selectedRunRef.current !== id || refreshGeneration.current !== generation) return;
    const revision = value.revisions.find((item) => item.status === "awaiting_approval");
    const acknowledgementScope = JSON.stringify([id, revision?.revision ?? null]);
    if (acknowledgementScopeRef.current !== acknowledgementScope) {
      acknowledgementScopeRef.current = acknowledgementScope;
      setAcknowledgedWarnings([]);
    }
    activeRunRef.current = id;
    setDetail(value);
    setSelectedArtifacts([]);
  }, []);

  // The single event subscription lives in the WB5A hook; the pane only reacts
  // to it. When the server-owned terminal event arrives, refresh the run
  // detail once so status/artifacts/report reflect the finished run.
  const runEvents = useRunEvents(runId ?? null);
  const sawTerminal = runEvents.events.some((event) => RUN_EVENT_TERMINAL.has(event.type));
  useEffect(() => {
    if (!runId || !sawTerminal) return;
    void refresh(runId);
  }, [runId, sawTerminal, refresh]);

  // Every objectURL created for downloads is tracked here and released when
  // the run switches or the pane unmounts — a leaked blob URL would pin the
  // whole ZIP in memory. Stale download responses (run switched / unmounted
  // before the fetch resolved) are discarded without creating a URL.
  const objectUrls = useRef<Set<string>>(new Set());
  const downloadControllers = useRef<Set<AbortController>>(new Set());
  useEffect(() => {
    const urls = objectUrls.current;
    const controllers = downloadControllers.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
      for (const controller of controllers) controller.abort();
      controllers.clear();
    };
  }, [runId]);
  useEffect(() => () => { activeRunRef.current = null; }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const data = await api<{ project: { id: string } }>("/api/projects");
        if (!active) return;
        setProjectId(data.project.id);
        const history = await api<{ runs: Run[] }>(`/api/agent-runs?projectId=${encodeURIComponent(data.project.id)}&take=30`);
        if (!active) return;
        setRuns(history.runs);
      } catch (cause) { if (active) fail(cause, "加载失败"); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [fail]);

  async function action(fn: () => Promise<void>) {
    setFailure(null); setBusy(true);
    try { await fn(); } catch (cause) { fail(cause, "操作失败"); }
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

  /** Shared bounded-download lifecycle: abort + stale-discard + URL release.
   * Downloads never set the pane-wide `busy` — a long ZIP build must not lock
   * the run list (switching runs mid-download is supported and aborts it). */
  async function downloadBlob(target: "archive" | "report"): Promise<void> {
    if (!runId) return;
    const forRun = runId;
    const controller = new AbortController();
    downloadControllers.current.add(controller);
    setDownloading(target);
    setFailure(null);
    try {
      const path =
        target === "archive"
          ? `/api/agent-runs/${encodeURIComponent(forRun)}/artifacts/archive?ids=${encodeURIComponent(selectedArtifacts.join(","))}`
          : `/api/agent-runs/${encodeURIComponent(forRun)}/report?format=html`;
      let response: Response;
      try {
        response = await fetch(path, { credentials: "same-origin", headers: authHeaders(), signal: controller.signal });
      } catch (cause) {
        // A switch/unmount abort is a controlled discard, not a user-facing error.
        if (controller.signal.aborted) return;
        throw cause;
      }
      if (!response.ok) {
        let code: string | null = null;
        try {
          const body = (await response.json()) as { error?: string };
          if (typeof body.error === "string" && body.error) code = body.error;
        } catch { /* binary or empty error body */ }
        throw new ApiFailure(failureMessage(code, response.status), code);
      }
      const blob = await response.blob();
      // The run switched or the pane went away while the bytes were in
      // flight: drop the response entirely instead of surfacing it. The ref
      // (not the render closure) decides staleness.
      if (forRun !== activeRunRef.current || controller.signal.aborted) return;
      const objectUrl = URL.createObjectURL(blob);
      objectUrls.current.add(objectUrl);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      if (target === "archive") {
        anchor.download = `artifacts-${forRun.slice(-8)}.zip`;
      } else {
        anchor.target = "_blank";
        anchor.rel = "noopener";
      }
      anchor.click();
      window.setTimeout(() => {
        URL.revokeObjectURL(objectUrl);
        objectUrls.current.delete(objectUrl);
      }, 60_000);
    } catch (cause) {
      // A switch/unmount abort is a controlled discard, not a user-facing error.
      if (!controller.signal.aborted) fail(cause, "下载失败");
    } finally {
      downloadControllers.current.delete(controller);
      setDownloading("");
    }
  }

  async function downloadArtifact(artifact: Detail["artifacts"][number]) {
    if (!runId) return;
    const forRun = runId;
    const controller = new AbortController();
    downloadControllers.current.add(controller);
    try {
      let response: Response;
      try {
        response = await fetch(`/api/agent-runs/${encodeURIComponent(forRun)}/artifacts/${encodeURIComponent(artifact.id)}`, {
          credentials: "same-origin",
          headers: authHeaders(),
          signal: controller.signal,
        });
      } catch (cause) {
        if (controller.signal.aborted) return;
        throw cause;
      }
      if (!response.ok) {
        let code: string | null = null;
        try {
          const body = (await response.json()) as { error?: string };
          if (typeof body.error === "string" && body.error) code = body.error;
        } catch { /* binary or empty error response */ }
        throw new ApiFailure(failureMessage(code, response.status), code);
      }
      const blob = await response.blob();
      if (forRun !== activeRunRef.current || controller.signal.aborted) return;
      const objectUrl = URL.createObjectURL(blob);
      objectUrls.current.add(objectUrl);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = artifact.name;
      anchor.click();
      window.setTimeout(() => {
        URL.revokeObjectURL(objectUrl);
        objectUrls.current.delete(objectUrl);
      }, 60_000);
    } finally {
      downloadControllers.current.delete(controller);
    }
  }

  /**
   * "Computed but not published" repair (W2). Re-publishing is additive and
   * idempotent server-side, so a failed publish never means re-running the
   * science — the artifacts are already there, only their registration is not.
   */
  async function republish() {
    if (!runId || republishing) return;
    setRepublishing(true);
    setFailure(null);
    try {
      const response = await fetch(`/api/agent-runs/${encodeURIComponent(runId)}/republish`, {
        method: "POST",
        credentials: "same-origin",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
      });
      const body = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      const code = typeof body.error === "string" && body.error ? body.error : null;
      if (!response.ok || body.ok === false) throw new ApiFailure(failureMessage(code, response.status), code);
      await refresh(runId);
    } catch (cause) {
      fail(cause, "重新发布失败");
    } finally {
      setRepublishing(false);
    }
  }

  const button = "rounded-md border border-border px-3 py-2 text-sm transition-colors hover:bg-sidebar-accent disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring";
  const engineBadge = parseManifestEngine(detail?.run.manifestJson ?? null);
  return <main className="mx-auto flex min-h-screen max-w-7xl flex-col gap-6 bg-background p-4 text-foreground sm:p-8">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
      <div><p className="text-sm text-muted-foreground">BioAgent Research</p><h1 className="text-2xl font-semibold"><T>{"科研执行工作台"}</T></h1><p className="mt-1 text-sm text-muted-foreground"><T>{"审核方法与资源预算，查看实际工具观测和成果。"}</T></p></div>
      <Link href="/new" className={button}><T>{"返回对话与数据"}</T></Link>
    </header>
    {quota.blocked ? <QuotaBanner locale={locale} /> : null}
    {failure ? (
      failure.code ? (
        <RunFailureNotice code={failure.code} locale={locale} onRetry={() => void action(async () => { if (runId) await refresh(runId); })} />
      ) : (
        <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">{failure.message}</p>
      )
    ) : null}
    {loading ? <p role="status"><T>{"正在读取项目与运行记录…"}</T></p> : <div className="grid min-w-0 gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="space-y-5">
        <section className="space-y-3 rounded-lg border border-border bg-card p-4">
          <h2 className="font-medium"><T>{"限制酶位点分析"}</T></h2>
          <p className="text-sm text-muted-foreground"><T>{"使用 BioAgent 工具分析单条 DNA 序列。上传 FASTA，直接建立待审核运行，确认预算后执行。"}</T></p>
          <input aria-label="DNA 序列文件" type="file" accept=".fa,.fasta,.txt" disabled={busy} onChange={(event) => { setSequenceFile(event.target.files?.[0] ?? null); }} className="w-full text-sm" />
          <label className="block text-sm"><T>{"限制酶（英文逗号分隔）"}</T><input value={enzymes} onChange={(event) => { setEnzymes(event.target.value); }} disabled={busy} className="mt-1 w-full rounded-md border border-input bg-background p-2" /></label>
          <button type="button" className={button} disabled={busy || !sequenceFile} onClick={() => void action(async () => {
            const names = enzymes.split(",").map((name) => name.trim()).filter(Boolean);
            if (!names.length || names.length > 16 || names.some((name) => !/^[A-Z][A-Za-z0-9]{0,31}$/.test(name)) || new Set(names).size !== names.length) throw new Error("请输入 1–16 个不同的限制酶名称");
            if (sequenceFile!.size > 1_100_000) throw new Error("序列文件不能超过 1.1 MB");
            const form = new FormData(); form.append("file", sequenceFile!);
            const response = await fetch("/api/files", { method: "POST", credentials: "same-origin", headers: authHeaders(), body: form });
            const uploaded = await response.json() as { file?: { id: string }; error?: string };
            if (!response.ok || !uploaded.file) throw new Error(uploaded.error || "上传失败");
            // One call: the spec is resolved, priced and sealed into revision 1.
            // There is no draft plan and no lock step — the run is the object
            // the reviewer sees, and approval is the only remaining gate.
            const created = await api<{ run: Run }>("/api/runs", { method: "POST", body: JSON.stringify({ pipelineId: "biomni-v1", cpus: 1, sampleCount: 1, idempotencyKey: crypto.randomUUID(), params: { execution: "reviewed-upstream-tool", reviewedTool: "find_restriction_sites", inputFileIds: [uploaded.file.id], biomniArgs: { enzymes: names, is_circular: false } } }) });
            const previousRunId = selectedRunRef.current;
            selectedRunRef.current = created.run.id;
            try { await refresh(created.run.id); }
            catch (error) { if (selectedRunRef.current === created.run.id) { selectedRunRef.current = previousRunId; if (previousRunId) await refresh(previousRunId).catch(() => undefined); } throw error; }
            setRuns((previous) => [created.run, ...previous.filter((run) => run.id !== created.run.id)]);
          })}><T>{"建立待审核运行"}</T></button>
        </section>
        <section><h2 className="mb-2 font-medium"><T>{"运行记录"}</T></h2><ul className="space-y-1">{runs.map((run) => <li key={run.id}><button type="button" className={`${button} w-full text-left ${run.id === runId ? "bg-sidebar-accent" : ""}`} disabled={busy} onClick={() => void action(async () => { const previousRunId = selectedRunRef.current; selectedRunRef.current = run.id; try { await refresh(run.id); } catch (error) { if (selectedRunRef.current === run.id) { selectedRunRef.current = previousRunId; if (previousRunId) await refresh(previousRunId).catch(() => undefined); } throw error; } })}><span className="block truncate">{run.id.slice(-12)}</span><span className="text-xs text-muted-foreground">{run.id === runId ? LABELS[detail?.run.status ?? run.status] ?? detail?.run.status ?? run.status : LABELS[run.status] ?? run.status}</span></button></li>)}</ul></section>
      </aside>
      {detail ? <div className="min-w-0 space-y-5">
        <section className="rounded-lg border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="font-semibold">{LABELS[detail.run.status] ?? detail.run.status}</h2>
              {/* W4: what computed this run, straight from the manifest. */}
              <EngineVersionBadge manifestJson={detail.run.manifestJson} locale={locale} />
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy || downloading !== ""} className={button} onClick={() => void downloadBlob("report")}>
                {downloading === "report" ? "生成报告中…" : "查看报告"}
              </button>
              {!TERMINAL.has(detail.run.status) && <button type="button" disabled={busy || quota.blocked} className={button} onClick={() => void action(async () => { await api(`/api/agent-runs/${detail.run.id}/cancel`, { method: "POST" }); await refresh(detail.run.id); })}><T>{"取消运行"}</T></button>}
            </div>
          </div>
          {/* W3: every persisted failure states its stage and its human cause. */}
          {detail.run.errorCode && (
            <RunFailureNotice
              code={detail.run.errorCode}
              stage={detail.run.failureStage}
              locale={locale}
              className="mt-3"
            />
          )}
          {revision && <div className="mt-4 space-y-3 border-t border-border pt-4">
            <h3 className="font-medium"><T>{"方法与预算审核 · 版本"}</T>{revision.revision}</h3>
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">{JSON.stringify(JSON.parse(revision.planJson), null, 2)}</pre>
            <p className="break-all font-mono text-xs text-muted-foreground"><T>{"输入指纹："}</T>{revision.inputHash}</p>
            <pre className="text-xs">{JSON.stringify(JSON.parse(revision.budgetJson) as Budget, null, 2)}</pre>
            {scientificReview && <div className="space-y-2 rounded-md border border-border p-3">
              <h4 className="text-sm font-medium"><T>{"科学设计审核"}</T></h4>
              {scientificReview.checks.map((check) => <p key={check.name} className={`text-sm ${check.status === "fail" ? "text-destructive" : check.status === "warn" ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`}>
                {check.status === "fail" ? "阻断" : check.status === "warn" ? "需确认" : "通过"} · {check.name}：{check.detail}
              </p>)}
              {warnings.map((warning) => <label key={warning} className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={acknowledgedWarnings.includes(warning)} onChange={(event) => setAcknowledgedWarnings((previous) => event.target.checked ? [...new Set([...previous, warning])] : previous.filter((name) => name !== warning))} />
                <span><T>{"我已阅读并接受此警告："}</T>{warning}</span>
              </label>)}
              {hasScientificFailure
                ? <p className="text-sm text-destructive"><T>{"存在未通过的科学设计检查，必须先修正计划。"}</T></p>
                : warnings.some((warning) => !acknowledgedWarnings.includes(warning)) && <p className="text-sm text-amber-700 dark:text-amber-300"><T>{"确认全部科学设计警告后才能批准运行。"}</T></p>}
            </div>}
            <button type="button" disabled={busy || quota.blocked || !canApproveScientificReview} className={`${button} bg-primary text-primary-foreground`} onClick={() => void action(async () => { await api(`/api/agent-runs/${detail.run.id}/plans/${revision.revision}/approve`, { method: "POST", body: JSON.stringify({ inputHash: revision.inputHash, budget: JSON.parse(revision.budgetJson), acknowledgedWarnings }) }); await refresh(detail.run.id); })}><T>{"批准此版本与预算"}</T></button>
          </div>}
        </section>
        <section aria-label="执行事件">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium"><T>{"执行事件"}</T></h2>
            <div className="flex flex-wrap items-center gap-2">
              {/* P1: the entry into the generation steps, and their JSON export. */}
              <button type="button" aria-expanded={traceOpen} className={button} onClick={() => setTraceOpen((value) => !value)}>
                {traceOpen ? "收起生成步骤" : "查看生成步骤"}
              </button>
              <TraceExportButton
                runId={detail.run.id}
                locale={locale}
                engine={engineBadge}
                startedAt={detail.run.startedAt ?? null}
                events={runEvents.events}
              />
            </div>
          </div>
          {traceOpen ? <RunTimeline runId={runId!} source={runEvents} /> : null}
        </section>
        {detail.artifacts.length ? <section>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium"><T>{"成果清单"}</T></h2>
            <button type="button" disabled={busy || downloading !== "" || selectedArtifacts.length === 0} className={button} onClick={() => void downloadBlob("archive")}>
              {downloading === "archive" ? "打包中…" : `打包下载所选 ZIP（${selectedArtifacts.length}）`}
            </button>
          </div>
          {engineBadge?.versionSensitive ? <VersionSensitiveNote locale={locale} className="mb-2" /> : null}
          <ul className="space-y-2">{detail.artifacts.map((artifact) => {
            const checked = selectedArtifacts.includes(artifact.id);
            return <li key={artifact.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3">
              <div className="flex min-w-0 items-start gap-2">
                <input
                  type="checkbox"
                  aria-label={`选择 ${artifact.name}`}
                  checked={checked}
                  disabled={busy || downloading !== ""}
                  onChange={(event) => setSelectedArtifacts((previous) => event.target.checked ? [...new Set([...previous, artifact.id])] : previous.filter((id) => id !== artifact.id))}
                  className="mt-1"
                />
                <div className="min-w-0"><p>{artifact.name} · {artifact.sizeBytes} bytes</p><p className="break-all font-mono text-xs text-muted-foreground">SHA-256 {artifact.sha256}</p></div>
              </div>
              <button type="button" disabled={busy} className={button} onClick={() => void action(() => downloadArtifact(artifact))}><T>{"下载成果"}</T></button>
            </li>;
          })}</ul>
        </section> : TERMINAL.has(detail.run.status) ? (
          // The run ended but nothing is published: usually artifact_publish failed
          // after the science finished. Offer the additive repair instead of a
          // silent empty list.
          <section className="rounded-lg border border-border bg-card p-5" data-republish-hint="true">
            <h2 className="font-medium"><T>{"没有已发布的产物"}</T></h2>
            <p className="mt-1 text-sm text-muted-foreground">
              <T>{"如果结果已经算出却没出现在这里，通常是产物发布失败，重新发布即可，不必重跑。"}</T>
            </p>
            <button type="button" disabled={busy || republishing || quota.blocked} className={`${button} mt-3`} onClick={() => void republish()}>
              {republishing ? "重新发布中…" : "产物未发布？重新发布"}
            </button>
          </section>
        ) : null}
      </div> : <section className="rounded-lg border border-border p-6"><h2 className="font-medium"><T>{"选择或建立科研运行"}</T></h2><p className="mt-2 text-sm text-muted-foreground"><T>{"已锁定计划仍需审核本次运行的具体版本与资源预算，批准后才交给执行服务。"}</T></p></section>}
    </div>}
  </main>;
}

