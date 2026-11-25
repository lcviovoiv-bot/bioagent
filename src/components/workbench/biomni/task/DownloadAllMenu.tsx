"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, Download, FileText } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { authHeaders } from "@/lib/client-auth";
import { archivePathOf, type ResultFile } from "@/lib/workbench/run-results";

/**
 * 结果区「下载全部」菜单：打包 ZIP + 复制文件清单 + 会话级执行轨迹。
 * 逐个文件下载在文件多时会被浏览器拦截，这里改为服务端打包。
 *
 * `Execution Trace` 的门控与上游一致：只读（分享/回放）时不渲染该项；
 * 会话还没有 `execution_trace*.ipynb` 时置灰并给出说明，而不是让用户点下去吃 404。
 * 轨迹笔记本被 `hidden-artifacts.ts` 从结果列表里滤掉，`traceAvailable` 由
 * `/api/projects` 在过滤前的原始行上算好带下来。
 *
 * 单独成文件是为了让门控（readOnly / traceAvailable / 404 兜底）能脱离
 * TaskDock 的整棵依赖树做组件测试。
 */
export function DownloadAllMenu({
  files,
  conversationId,
  traceAvailable,
  readOnly = false,
}: {
  files: ResultFile[];
  conversationId: string;
  traceAvailable: boolean;
  readOnly?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  async function downloadZip() {
    if (files.length === 0) {
      setError(t("panel.zipEmpty"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/files/archive", {
        method: "POST",
        headers: { ...authHeaders(), "content-type": "application/json" },
        // 结果面板的 relPath 是剥过前缀的展示路径，服务端按 ProjectFile.relPath
        // 精确匹配必然 404；这里必须是 store 里的完整存储路径。
        body: JSON.stringify({ paths: files.map((file) => archivePathOf(file)) }),
      });
      if (!response.ok) throw new Error(`archive_${response.status}`);
      const skipped = Number(response.headers.get("x-archive-skipped-count") ?? "0");
      const packed = Number(response.headers.get("x-archive-file-count") ?? "0");
      const blob = await response.blob();
      saveBlob(blob, "results.zip");
      setOpen(false);
      // The archive is built server-side from the file list, so a stale row is
      // dropped instead of failing everything — say so rather than quietly
      // handing back fewer files than the menu promised.
      if (Number.isFinite(skipped) && skipped > 0) {
        setError(t("panel.zipPartial", { count: Number.isFinite(packed) ? packed : 0, skipped }));
      }
    } catch {
      setError(t("panel.zipFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function copyList() {
    try {
      // 清单是给人看的：这里必须是展示路径，别把 <userId>/<projectId>/<conversationId>
      // 写进用户剪贴板。只有 downloadZip 需要 store 里的真实存储路径。
      await navigator.clipboard.writeText(files.map((file) => file.relPath || file.name).join("\n"));
      setOpen(false);
    } catch {
      setError(t("panel.zipFailed"));
    }
  }

  function saveBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  /**
   * B4b 会话级执行笔记本：上游 `trace/download`，单本 `.ipynb`、多机 `.zip`，
   * 还没跑过代码时 404 —— 与上游同义地提示「首次代码执行完成后可用」。
   */
  async function downloadTrace() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `/api/files/sessions/${encodeURIComponent(conversationId)}/trace/download`,
        { headers: authHeaders() },
      );
      if (response.status === 404) {
        setError(t("panel.traceNotAvailable"));
        return;
      }
      if (!response.ok) throw new Error(`trace_${response.status}`);
      const blob = await response.blob();
      saveBlob(blob, traceFilename(response.headers.get("content-disposition"), conversationId));
      setOpen(false);
    } catch {
      setError(t("panel.traceFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("panel.downloadZip")}
        aria-label={t("panel.downloadZip")}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Download className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-30 mt-1 w-64 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        >
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => void downloadZip()}
            className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5" />
            {busy ? t("panel.zipPreparing") : t("panel.downloadZipAll", { count: files.length })}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => void copyList()}
            className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
          >
            <Copy className="h-3.5 w-3.5" />
            {t("panel.copyFileList")}
          </button>
          {!readOnly && (
            <button
              type="button"
              role="menuitem"
              disabled={busy || !traceAvailable}
              title={traceAvailable ? undefined : t("panel.traceNotAvailable")}
              onClick={() => void downloadTrace()}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent disabled:opacity-60"
            >
              <FileText className="h-3.5 w-3.5" />
              {t("panel.executionTrace")}
            </button>
          )}
          {error && (
            <p role="alert" className="px-2 py-1 text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Pick the download name out of `Content-Disposition`, RFC 5987 first. */
function traceFilename(disposition: string | null, conversationId: string): string {
  if (disposition) {
    const starred = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
    if (starred) {
      try {
        return decodeURIComponent(starred[1]);
      } catch {
        /* fall through to the ASCII form */
      }
    }
    const plain = /filename="([^"]+)"/i.exec(disposition);
    if (plain) return plain[1];
  }
  return `execution_trace_${conversationId}.ipynb`;
}
