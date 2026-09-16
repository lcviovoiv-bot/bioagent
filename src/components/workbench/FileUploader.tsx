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

export type ListedFile = { id: string; name: string; kind: string; size?: number; uploadMethod?: string };

export type ListedDataset = {
  id: string;
  name: string;
  source: string;
  status: string;
  objects?: { id: string; name: string; uri: string; kind: string; status: string; sizeBytes: string }[];
};

const CONCURRENCY = 3;
const ACCEPT = [...OK_UPLOAD_EXTS].join(",");

function methodStatus(method: UploadMethod, size: number): string {
  if (method === "direct") return `已判定：直传 POST /api/files（${formatBytes(size)}）`;
  if (method === "chunked") return `已判定：分片上传，每片 8MB（${formatBytes(size)}）`;
  return `已判定：对象存储多分片，每片 64MB（${formatBytes(size)}）`;
}

export function FileUploader({
  files,
  datasets,
  onChanged,
}: {
  files: ListedFile[];
  datasets: ListedDataset[];
  onChanged: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [qaText, setQaText] = useState("");
  const [progress, setProgress] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [pathInput, setPathInput] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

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

    async function worker() {
      while (queue.length) {
        const partNumber = queue.shift();
        if (partNumber === undefined) return;
        const start = partNumber * partSize;
        const end = Math.min(file.size, start + partSize);
        const blob = file.slice(start, end);
        const buf = new Uint8Array(await blob.arrayBuffer());
        const res = await fetch(`/api/uploads/${uploadId}/parts/${partNumber}`, {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream", ...authHeaders() },
          body: buf,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `分片 ${partNumber} 失败`);
        done += 1;
        onPart(done, partCount);
      }
    }

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, partCount) }, () => worker()));

    const fin = await fetch(`/api/uploads/${uploadId}/complete`, {
      method: "POST",
      headers: authHeaders(),
    });
    const finData = await fin.json().catch(() => ({}));
    if (!fin.ok) throw new Error(finData.error || "合并分片失败");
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

  async function registerPath() {
    const path = pathInput.trim();
    if (!path) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/datasets", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ action: "register-path", path }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "登记失败");
        return;
      }
      setInfo(`已登记路径 ${data.object?.uri || path}（不上传字节）`);
      setPathInput("");
      await onChanged();
    } finally {
      setBusy(false);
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

      <form
        className="mt-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void registerPath();
        }}
      >
        <input
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          placeholder="可选：hpc:// 或绝对路径（不搬字节）"
          disabled={busy}
          className="h-8 flex-1 rounded-lg border border-input bg-background px-2 text-xs text-foreground outline-none focus:border-sky-500"
        />
        <button
          type="submit"
          disabled={busy || !pathInput.trim()}
          className="h-8 shrink-0 rounded-lg border border-input bg-background px-2 text-xs text-foreground hover:border-sky-500 disabled:opacity-50"
        >
          登记路径
        </button>
      </form>

      {info && <p className="mt-2 text-xs text-sky-700">{info}</p>}

      {(busy || progress > 0) && (
        <div className="mt-2">
          <div className="mb-1 flex justify-between text-[11px] text-muted-foreground">
            <span>{busy ? "上传中…" : "进度"}</span>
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

      <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
        {files.map((f) => (
          <li key={f.id}>
            {f.kind} · {f.name}
            {typeof f.size === "number" ? ` · ${formatBytes(f.size)}` : ""}
            {f.uploadMethod ? ` · ${METHOD_LABEL[f.uploadMethod as UploadMethod] || f.uploadMethod}` : ""}
          </li>
        ))}
        {datasets.map((d) => (
          <li key={d.id} className="rounded-md border border-border bg-muted/40 px-2 py-1">
            <div className="flex justify-between gap-2 text-foreground">
              <span>{d.name}</span>
              <span className="text-muted-foreground">
                {d.source} · {d.status}
              </span>
            </div>
            {(d.objects || []).slice(0, 4).map((o) => (
              <div key={o.id} className="truncate">
                {o.kind} · {o.uri}
              </div>
            ))}
          </li>
        ))}
        {files.length === 0 && datasets.length === 0 && (
          <li>尚未上传或登记文件；仅跑演示时可跳过。</li>
        )}
      </ul>

      <div className="mt-2 flex gap-2">
        <button
          type="button"
          disabled={busy || files.length === 0}
          onClick={() => void runInspect()}
          className="rounded-lg border border-input px-2 py-1 text-[11px] text-foreground hover:border-sky-500 disabled:opacity-50"
        >
          重新体检
        </button>
      </div>
      {qaText ? (
        <div className="mt-2 whitespace-pre-wrap rounded-lg border border-amber-200 bg-amber-50 px-2 py-2 text-[11px] leading-relaxed text-amber-900">
          {qaText}
        </div>
      ) : null}
    </div>
  );
}
