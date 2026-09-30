"use client";

import { useEffect, useRef, useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import {
  chooseUploadStrategy,
  formatBytes,
  METHOD_LABEL,
  OK_UPLOAD_EXTS,
  type UploadMethod,
} from "@/lib/uploads/strategy";

export type ListedFile = {
  id: string;
  name: string;
  kind: string;
  relPath?: string;
  size?: number;
  uploadMethod?: string;
  createdAt?: string;
};

const CONCURRENCY = 3;
/** Per-part retry budget — transient resets should never cost a full re-upload. */
const PART_MAX_RETRIES = 4;
const PART_RETRY_BASE_MS = 400;
/** How many 「查缺失 → 补传 → 再合并」 rounds to attempt before giving up. */
const COMPLETE_MAX_ROUNDS = 3;
const ACCEPT = [...OK_UPLOAD_EXTS].join(",");

/** Short local timestamp (MM-DD HH:mm) for the managed file list. */
function formatWhen(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * ProjectFile kinds written by a finished run (see the output indexing in
 * lib/hpc/jobs.ts). They are delivery artifacts, not uploads, so the upload
 * panel must not list them — they are reached through the job's result package.
 */
const JOB_ARTIFACT_KINDS = new Set(["output", "plot"]);

function methodStatus(method: UploadMethod, size: number): string {
  if (method === "direct") return `已判定：直传 POST /api/files（${formatBytes(size)}）`;
  if (method === "chunked") return `已判定：分片上传，每片 8MB（${formatBytes(size)}）`;
  return `已判定：对象存储多分片，每片 64MB（${formatBytes(size)}）`;
}

export function FileUploader({
  files,
  onChanged,
}: {
  files: ListedFile[];
  onChanged: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [qaText, setQaText] = useState("");
  const [progress, setProgress] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  // Managed file list: collapsed by default so the upload box stays clean;
  // expanding reveals per-file delete. Two-step confirm avoids accidental deletes.
  const [manageOpen, setManageOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const uploaded = files.filter((f) => !JOB_ARTIFACT_KINDS.has(f.kind));

  async function deleteFile(id: string) {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    setDeleteBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/files/${id}`, { method: "DELETE", headers: authHeaders() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "删除失败");
        return;
      }
      setConfirmDeleteId("");
      await onChanged();
    } finally {
      setDeleteBusy(false);
    }
  }

  useEffect(() => {
    const el = folderInputRef.current;
    if (!el) return;
    el.setAttribute("webkitdirectory", "");
    el.setAttribute("directory", "");
  }, []);

  async function uploadDirect(file: File) {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/files", { method: "POST", headers: authHeaders(), body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "直传失败");
    return data as { profile?: { summary?: string } };
  }

  async function uploadMultipart(file: File, method: UploadMethod, onPart: (done: number, total: number) => void) {
    const initRes = await fetch("/api/uploads/init", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ name: file.name, sizeBytes: file.size, mime: file.type }),
    });
    const init = await initRes.json().catch(() => ({}));
    if (!initRes.ok) throw new Error(init.error || "初始化上传失败");

    const { uploadId, partSize, partCount } = init as {
      uploadId: string;
      partSize: number;
      partCount: number;
    };
    setInfo(`${METHOD_LABEL[method]}：${partCount} 片 × ${formatBytes(partSize)}`);

    let done = 0;
    const queue = Array.from({ length: partCount }, (_, i) => i);

    /**
     * One part, retried with exponential backoff. A momentary RST used to fail
     * the whole upload; network hiccups are normal on a 100 MB transfer and
     * must not cost the user a restart.
     */
    async function putPart(partNumber: number): Promise<void> {
      const start = partNumber * partSize;
      const end = Math.min(file.size, start + partSize);
      const blob = file.slice(start, end);
      let lastError = "";
      for (let attempt = 0; attempt <= PART_MAX_RETRIES; attempt++) {
        if (attempt > 0) {
          await new Promise((r) => setTimeout(r, PART_RETRY_BASE_MS * 2 ** (attempt - 1)));
        }
        try {
          const buf = new Uint8Array(await blob.arrayBuffer());
          const res = await fetch(`/api/uploads/${uploadId}/parts/${partNumber}`, {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream", ...authHeaders() },
            body: buf,
          });
          if (res.ok) return;
          const data = await res.json().catch(() => ({}));
          lastError = data.error || `HTTP ${res.status}`;
        } catch (e) {
          lastError = e instanceof Error ? e.message : "网络中断";
        }
      }
      throw new Error(`分片 ${partNumber} 上传失败（已重试 ${PART_MAX_RETRIES} 次）：${lastError}`);
    }

    async function worker() {
      while (queue.length) {
        const partNumber = queue.shift();
        if (partNumber === undefined) return;
        await putPart(partNumber);
        done += 1;
        onPart(done, partCount);
      }
    }

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, partCount) }, () => worker()));

    /** Ask the server which parts landed, instead of guessing from one error. */
    async function missingParts(): Promise<number[]> {
      const res = await fetch(`/api/uploads/${uploadId}`, { headers: authHeaders() });
      if (!res.ok) return [];
      const data = (await res.json().catch(() => ({}))) as { missing?: number[] };
      return Array.isArray(data.missing) ? data.missing : [];
    }

    async function complete(): Promise<{ ok: boolean; error: string }> {
      const fin = await fetch(`/api/uploads/${uploadId}/complete`, {
        method: "POST",
        headers: authHeaders(),
      });
      const finData = await fin.json().catch(() => ({}));
      return { ok: fin.ok, error: finData.error || "合并分片失败" };
    }

    let result = await complete();
    // Resume rather than restart: re-send only what the server is missing.
    for (let round = 0; !result.ok && round < COMPLETE_MAX_ROUNDS; round++) {
      const missing = await missingParts();
      if (!missing.length) break;
      setInfo(`检测到 ${missing.length} 个分片缺失，正在断点续传…`);
      done = Math.max(0, done - missing.length);
      for (const partNumber of missing) {
        await putPart(partNumber);
        done += 1;
        onPart(Math.min(done, partCount), partCount);
      }
      result = await complete();
    }
    if (!result.ok) throw new Error(result.error);
  }

  async function runInspect() {
    const res = await fetch("/api/files/inspect", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ llm: true }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "数据体检失败");
      return;
    }
    setQaText(data.assistant || data.report?.headline || "体检完成");
    const errors = (data.report?.profiles || []).flatMap(
      (p: { issues?: { level: string; message: string }[] }) =>
        (p.issues || []).filter((i) => i.level === "error" || i.level === "warn").map((i) => i.message),
    );
    const cross = (data.report?.crossIssues || [])
      .filter((i: { level: string }) => i.level !== "info")
      .map((i: { message: string }) => i.message);
    const msgs = [...errors, ...cross];
    if (msgs.length) setError(msgs.slice(0, 4).join("；"));
  }

  async function uploadMany(list: FileList | File[]) {
    const filesToUpload = Array.from(list).filter((f) => f.size > 0 && !f.name.startsWith("."));
    if (!filesToUpload.length) {
      setError("未选中可上传文件");
      return;
    }
    setBusy(true);
    setError("");
    setQaText("");
    const failed: string[] = [];
    const summaries: string[] = [];
    let ok = 0;
    let lastStrategy: UploadMethod | null = null;
    try {
      for (const f of filesToUpload) {
        try {
          const strategy = chooseUploadStrategy(f.size);
          lastStrategy = strategy.method;
          setInfo(methodStatus(strategy.method, f.size));
          setProgress(0);
          if (strategy.method === "direct") {
            setProgress(0.2);
            const data = await uploadDirect(f);
            setProgress(1);
            if (data.profile?.summary) summaries.push(data.profile.summary);
          } else {
            await uploadMultipart(f, strategy.method, (done, total) => setProgress(done / total));
          }
          ok += 1;
        } catch (e) {
          failed.push(e instanceof Error ? e.message : f.name);
        }
      }
      if (ok) {
        setInfo(
          `已上传 ${ok} 个文件${lastStrategy ? ` · ${METHOD_LABEL[lastStrategy]}` : ""}${failed.length ? `（${failed.length} 个失败）` : ""}`,
        );
      }
      if (failed.length) setError(failed.slice(0, 3).join("；"));
      await onChanged();
      if (ok) await runInspect();
      else if (summaries.length) setQaText(summaries.join("\n"));
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (folderInputRef.current) folderInputRef.current.value = "";
    }
  }

  return (
    <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ACCEPT}
        disabled={busy}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void uploadMany(e.target.files);
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        disabled={busy}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void uploadMany(e.target.files);
        }}
      />
      <div
        className={`rounded-lg border border-dashed px-3 py-4 transition-colors ${
          dragOver ? "border-sky-500 bg-sky-50" : "border-border bg-muted/50"
        }`}
        onDragEnter={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setDragOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files?.length) void uploadMany(e.dataTransfer.files);
        }}
      >
        <p className="text-center text-xs text-muted-foreground">
          {busy ? "处理中…" : "拖拽文件到此处，或选择文件 / 打开文件夹"}
        </p>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            选择文件
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => folderInputRef.current?.click()}
            className="rounded-lg border border-input bg-background px-3 py-1.5 text-xs text-foreground hover:border-sky-500 disabled:opacity-50"
          >
            打开文件夹
          </button>
        </div>
        <p className="mt-2 text-center text-[10px] text-muted-foreground">
          选完后按体积自动分流：≤50MB 直传 · 50MB–5GB 分片 8MB · &gt;5GB 对象存储 64MB（上限 50GB）
        </p>
      </div>

      {info && <p className="mt-2 text-xs text-sky-700">{info}</p>}

      {busy && (
        <div className="mt-2">
          <div className="mb-1 flex justify-between text-[11px] text-muted-foreground">
            <span>上传中…</span>
            <span>{Math.round(progress * 100)}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-sky-600 transition-[width]"
              style={{ width: `${Math.max(4, Math.round(progress * 100))}%` }}
            />
          </div>
        </div>
      )}

      {error && <p className="mt-2 text-xs text-rose-600">{error}</p>}

      <div className="mt-3 border-t border-border pt-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-foreground">已上传文件（{uploaded.length}）</span>
          <button
            type="button"
            onClick={() => {
              setManageOpen((v) => !v);
              setConfirmDeleteId("");
            }}
            className="text-xs text-sky-600 hover:underline"
          >
            {manageOpen ? "收起" : "管理"}
          </button>
        </div>
        {uploaded.length === 0 ? (
          <p className="mt-1 text-xs text-muted-foreground">尚未上传文件；仅跑演示时可跳过。</p>
        ) : manageOpen ? (
          <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto pr-1">
            {uploaded.map((f) => {
              const when = formatWhen(f.createdAt);
              const method =
                f.uploadMethod && f.uploadMethod !== "direct"
                  ? ` · ${METHOD_LABEL[f.uploadMethod as UploadMethod] || f.uploadMethod}`
                  : "";
              return (
                <li
                  key={f.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-2 py-1.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs text-foreground" title={f.name}>
                      <span className="mr-1.5 rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                        {f.kind}
                      </span>
                      {f.name}
                    </div>
                    <div className="mt-0.5 text-[10px] text-muted-foreground">
                      {typeof f.size === "number" ? formatBytes(f.size) : ""}
                      {when ? ` · ${when}` : ""}
                      {method}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={deleteBusy}
                    onClick={() => void deleteFile(f.id)}
                    className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] disabled:opacity-50 ${
                      confirmDeleteId === f.id
                        ? "border-rose-300 bg-rose-50 text-rose-600 hover:bg-rose-100"
                        : "border-input text-muted-foreground hover:border-rose-300 hover:text-rose-600"
                    }`}
                  >
                    {confirmDeleteId === f.id ? "确认删除" : "删除"}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>

      {qaText ? (
        <div className="mt-2 whitespace-pre-wrap rounded-lg border border-amber-200 bg-amber-50 px-2 py-2 text-[11px] leading-relaxed text-amber-900">
          {qaText}
        </div>
      ) : null}
    </div>
  );
}
