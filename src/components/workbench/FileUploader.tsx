"use client";

import { useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import {
  chooseUploadStrategy,
  formatBytes,
  METHOD_LABEL,
  type UploadMethod,
} from "@/lib/uploads/strategy";

type ListedFile = { id: string; name: string; kind: string; size?: number; uploadMethod?: string };

const CONCURRENCY = 3;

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
  const [progress, setProgress] = useState(0);
  const [picked, setPicked] = useState<{
    name: string;
    size: number;
    method: UploadMethod;
    reason: string;
  } | null>(null);

  async function uploadDirect(file: File) {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/files", { method: "POST", headers: authHeaders(), body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "直传失败");
  }

  async function uploadMultipart(file: File, method: UploadMethod) {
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
        setProgress(done / partCount);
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

  async function onPick(file: File | undefined) {
    if (!file) return;
    setError("");
    setInfo("");
    setProgress(0);
    try {
      const strategy = chooseUploadStrategy(file.size);
      setPicked({
        name: file.name,
        size: file.size,
        method: strategy.method,
        reason: strategy.reason,
      });
      setBusy(true);
      if (strategy.method === "direct") {
        setInfo(`已判定：直传（${formatBytes(file.size)}）`);
        setProgress(0.2);
        await uploadDirect(file);
        setProgress(1);
      } else {
        await uploadMultipart(file, strategy.method);
      }
      setInfo(`上传完成 · ${METHOD_LABEL[strategy.method]} · ${formatBytes(file.size)}`);
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "上传失败");
      setProgress(0);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="mb-2 text-xs text-muted-foreground">
        选择文件后自动检测体积并选择上传方式：≤50MB 直传 · 50MB–5GB 分片 · &gt;5GB 对象存储多分片（可达数十 GB）
      </div>
      <label className="flex cursor-pointer flex-col gap-2 rounded-lg border border-dashed border-border bg-background px-3 py-3 hover:border-sky-400 dark:hover:border-sky-500">
        <span className="text-sm font-medium text-foreground">选择文件</span>
        <span className="text-xs text-muted-foreground">
          counts / metadata / fastq.gz / bam 等；大文件勿整包进内存
        </span>
        <input
          type="file"
          disabled={busy}
          className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-secondary-foreground"
          onChange={(e) => {
            const f = e.target.files?.[0];
            void onPick(f);
            e.target.value = "";
          }}
        />
      </label>

      {picked && (
        <div className="mt-3 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
          <div className="font-medium text-foreground">
            {picked.name} · {formatBytes(picked.size)}
          </div>
          <div className="mt-1">
            自动方式：
            <span className="ml-1 rounded bg-sky-50 px-1.5 py-0.5 text-sky-800 dark:bg-sky-500/10 dark:text-sky-300">
              {METHOD_LABEL[picked.method]}
            </span>
          </div>
          <div className="mt-1">{picked.reason}</div>
        </div>
      )}

      {(busy || progress > 0) && (
        <div className="mt-3">
          <div className="mb-1 flex justify-between text-[11px] text-muted-foreground">
            <span>{busy ? "上传中…" : "进度"}</span>
            <span>{Math.round(progress * 100)}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-sky-600 transition-[width]"
              style={{ width: `${Math.max(4, Math.round(progress * 100))}%` }}
            />
          </div>
        </div>
      )}

      {info && <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-300">{info}</p>}
      {error && <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{error}</p>}

      <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
        {files.map((f) => (
          <li key={f.id}>
            {f.kind} · {f.name}
            {typeof f.size === "number" ? ` · ${formatBytes(f.size)}` : ""}
            {f.uploadMethod ? ` · ${METHOD_LABEL[f.uploadMethod as UploadMethod] || f.uploadMethod}` : ""}
          </li>
        ))}
        {files.length === 0 && <li>尚未上传，确认任务时将使用演示小鼠 counts。</li>}
      </ul>
    </div>
  );
}
