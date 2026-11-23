"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import { RunTimeline } from "@/components/workbench/RunTimeline";
import { useRunEvents } from "@/lib/agent/use-run-events";
import { RUN_EVENT_TERMINAL } from "@/lib/agent/run-event-client";
import { T } from "@/lib/i18n";

type Run = { id: string; status: string; planId: string | null; errorCode?: string | null };
type Revision = { revision: number; status: string; inputHash: string; budgetJson: string; planJson: string };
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

/** Human copy for the archive/report API's leak-free error bodies (#244). */
const ARCHIVE_ERROR_COPY: Record<string, string> = {
  bad_request: "打包请求不合法（未选择产物）",
  archive_too_many_items: "选择的产物数量超过打包上限",
  archive_too_large: "产物总体积超过打包上限（413）",
  artifact_not_found: "产物不存在或无权访问（404）",
  artifact_integrity_check_failed: "产物完整性校验失败（409），请重试",
  artifact_storage_unavailable: "存储暂不可用，请稍后重试（503）",
  archive_busy: "打包服务繁忙，请稍后重试（503）",
  client_disconnect: "下载被中断，请重试",
};

/**
 * Human copy for the run lifecycle APIs (submit / cancel / detail). Every code
 * the server can emit leak-free surfaces as readable text; an unknown code still
 * shows as its raw code (visible, never a fake success). A1-not-released (503)
 * and funding-outcome-unknown (503) are explicit blocked states.
 */
const RUN_ERROR_COPY: Record<string, string> = {
  project_not_found: "项目不存在或无权访问（404）",
  conversation_not_found: "会话不存在或无权访问（404）",
  idempotency_key_conflict: "该幂等键已绑定另一次提交，请重新发起（409）",
  plan_invalid: "运行参数不合法，无法建立运行（409）",
  scientific_review_required: "科学设计审核存在未确认警告，拒绝执行（409）",
  nextflow_approved_bundle_changed: "提交内容在冻结后发生变化，拒绝执行（409）",
  reviewed_tool_not_allowed: "只允许运行已审阅的工具（400）",
  sku_track_removed: "该提交方式已退役（410）",
  invalid_a1_resource_limits: "资源上限超出允许范围（400）",
  runtime_funding_failed: "运行预算冻结失败，未启动（409）",
  a1_adapter_unconfigured: "官方 A1 执行环境尚未放行，运行已阻止（503）",
  a1_adapter_requires_https: "官方 A1 执行地址必须为 HTTPS，运行已阻止（503）",
  funding_outcome_unknown: "预算冻结结果待核查，运行未确认启动（503）",
  cancel_race_retry: "取消操作发生并发竞争，请重试（409）",
  run_not_found: "运行不存在或不属于当前用户（404）",
};
async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...options, credentials: "same-origin", headers: { "Content-Type": "application/json", ...authHeaders(), ...options.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error((typeof data.error === "string" && data.error ? RUN_ERROR_COPY[data.error] ?? data.error : undefined) || `HTTP ${response.status}`);
  return data as T;
}

export function ResearchRunPane() {
  const [projectId, setProjectId] = useState("");
  const [runs, setRuns] = useState<Run[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sequenceFile, setSequenceFile] = useState<File | null>(null);
  const [enzymes, setEnzymes] = useState("EcoRI, BamHI");
  const [selectedArtifacts, setSelectedArtifacts] = useState<string[]>([]);
  const [downloading, setDownloading] = useState("");
  // A terminal event may refresh an older run while the user selects another.
  // Only the latest request for the currently selected run may update detail.
  const selectedRunRef = useRef<string | null>(null);
  const refreshGeneration = useRef(0);
  const activeRunRef = useRef<string | null>(null);
  const runId = detail?.run.id;

  const refresh = useCallback(async (id: string) => {
    if (selectedRunRef.current !== id) return;
    const generation = ++refreshGeneration.current;
    const value = await api<Detail>(`/api/agent-runs/${encodeURIComponent(id)}`);
    if (selectedRunRef.current !== id || refreshGeneration.current !== generation) return;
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
      } catch (cause) { if (active) setError(cause instanceof Error ? cause.message : "加载失败"); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, []);

  async function action(fn: () => Promise<void>) {
    setError(""); setBusy(true);
    try { await fn(); } catch (cause) { setError(cause instanceof Error ? cause.message : "操作失败"); }
    finally { setBusy(false); }
  }

  /** Shared bounded-download lifecycle: abort + stale-discard + URL release.
   * Downloads never set the pane-wide `busy` — a long ZIP build must not lock
   * the run list (switching runs mid-download is supported and aborts it). */
  async function downloadBlob(target: "archive" | "report"): Promise<void> {
    if (!runId) return;
    const forRun = runId;
    const controller = new AbortController();
    downloadControllers.current.add(controller);
    setDownloading(target);
    setError("");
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
        let message = `HTTP ${response.status}`;
        try {
          const body = (await response.json()) as { error?: string };
          if (body.error) message = ARCHIVE_ERROR_COPY[body.error] ?? body.error;
        } catch { /* binary or empty error body */ }
        throw new Error(message);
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
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "下载失败");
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
        let message = `成果下载失败（HTTP ${response.status}）`;
        try { message = ((await response.json()) as { error?: string }).error || message; } catch { /* binary or empty error response */ }
        throw new Error(message);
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

  const button = "rounded-md border border-border px-3 py-2 text-sm transition-colors hover:bg-sidebar-accent disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring";
  return <main className="mx-auto flex min-h-screen max-w-7xl flex-col gap-6 bg-background p-4 text-foreground sm:p-8">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
      <div><p className="text-sm text-muted-foreground">BioAgent Research</p><h1 className="text-2xl font-semibold"><T>{"科研执行工作台"}</T></h1><p className="mt-1 text-sm text-muted-foreground"><T>{"提交后立即执行；这里查看真实工具观测与成果。"}</T></p></div>
      <Link href="/new" className={button}><T>{"返回对话与数据"}</T></Link>
    </header>
    {error && <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">{error}</p>}
    {loading ? <p role="status"><T>{"正在读取项目与运行记录…"}</T></p> : <div className="grid min-w-0 gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="space-y-5">
        <section className="space-y-3 rounded-lg border border-border bg-card p-4">
          <h2 className="font-medium"><T>{"限制酶位点分析"}</T></h2>
          <p className="text-sm text-muted-foreground"><T>{"使用 BioAgent 工具分析单条 DNA 序列。上传 FASTA 即提交执行，不再有预算审核步骤。"}</T></p>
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
            // One call: the spec is resolved, priced, sealed and dispatched. There
            // is no draft, no review screen and no second click — the run comes
            // back queued.
            const created = await api<{ run: Run }>("/api/agent-runs", { method: "POST", body: JSON.stringify({ pipelineId: "biomni-v1", cpus: 1, sampleCount: 1, idempotencyKey: crypto.randomUUID(), params: { execution: "reviewed-upstream-tool", reviewedTool: "find_restriction_sites", inputFileIds: [uploaded.file.id], biomniArgs: { enzymes: names, is_circular: false } } }) });
            const previousRunId = selectedRunRef.current;
            selectedRunRef.current = created.run.id;
            try { await refresh(created.run.id); }
            catch (error) { if (selectedRunRef.current === created.run.id) { selectedRunRef.current = previousRunId; if (previousRunId) await refresh(previousRunId).catch(() => undefined); } throw error; }
            setRuns((previous) => [created.run, ...previous.filter((run) => run.id !== created.run.id)]);
          })}><T>{"提交并执行"}</T></button>
        </section>
        <section><h2 className="mb-2 font-medium"><T>{"运行记录"}</T></h2><ul className="space-y-1">{runs.map((run) => <li key={run.id}><button type="button" className={`${button} w-full text-left ${run.id === runId ? "bg-sidebar-accent" : ""}`} disabled={busy} onClick={() => void action(async () => { const previousRunId = selectedRunRef.current; selectedRunRef.current = run.id; try { await refresh(run.id); } catch (error) { if (selectedRunRef.current === run.id) { selectedRunRef.current = previousRunId; if (previousRunId) await refresh(previousRunId).catch(() => undefined); } throw error; } })}><span className="block truncate">{run.id.slice(-12)}</span><span className="text-xs text-muted-foreground">{run.id === runId ? LABELS[detail?.run.status ?? run.status] ?? detail?.run.status ?? run.status : LABELS[run.status] ?? run.status}</span></button></li>)}</ul></section>
      </aside>
      {detail ? <div className="min-w-0 space-y-5">
        <section className="rounded-lg border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold">{LABELS[detail.run.status] ?? detail.run.status}</h2>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy || downloading !== ""} className={button} onClick={() => void downloadBlob("report")}>
                {downloading === "report" ? "生成报告中…" : "查看报告"}
              </button>
              {!TERMINAL.has(detail.run.status) && <button type="button" disabled={busy} className={button} onClick={() => void action(async () => { await api(`/api/agent-runs/${detail.run.id}/cancel`, { method: "POST" }); await refresh(detail.run.id); })}><T>{"取消运行"}</T></button>}
            </div>
          </div>
          {detail.run.errorCode && <p className="mt-3 text-sm text-destructive">{detail.run.errorCode}</p>}
        </section>
        <section aria-label="执行事件"><h2 className="mb-3 font-medium"><T>{"执行事件"}</T></h2><RunTimeline runId={runId!} source={runEvents} /></section>
        {!!detail.artifacts.length && <section>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium"><T>{"成果清单"}</T></h2>
            <button type="button" disabled={busy || downloading !== "" || selectedArtifacts.length === 0} className={button} onClick={() => void downloadBlob("archive")}>
              {downloading === "archive" ? "打包中…" : `打包下载所选 ZIP（${selectedArtifacts.length}）`}
            </button>
          </div>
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
        </section>}
      </div> : <section className="rounded-lg border border-border p-6"><h2 className="font-medium"><T>{"选择或建立科研运行"}</T></h2><p className="mt-2 text-sm text-muted-foreground"><T>{"选择一次运行查看执行事件与成果；新提交会立即进入队列。"}</T></p></section>}
    </div>}
  </main>;
}

