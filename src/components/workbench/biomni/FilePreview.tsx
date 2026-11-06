"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, FileText, Maximize2, Minimize2, Pencil, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";

/** 结果区可预览的文件形状（与 ResultsColumns / ResultsList 一致） */
export type PreviewFile = { id: string; name: string; relPath: string; time?: string };

const IMAGE_EXT = [".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".avif"];
const TEXT_EXT = [".txt", ".md", ".json", ".log", ".yaml", ".yml", ".tsv", ".csv", ".html", ".xml"];

function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i).toLowerCase() : "";
}

/**
 * 结果文件预览 —— 复刻平台的文件预览面板：
 * 顶部标签条（文件名 + 关闭）、工具条（路径 / 下载 / 铅笔 / 关闭），
 * 点铅笔在左侧打开标注栏（含「完成」与操作提示）。
 */
export function FilePreview({
  file,
  userId,
  onClose,
}: {
  file: PreviewFile;
  userId: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [annotating, setAnnotating] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const path = file.relPath || file.name;
  const ext = extOf(file.name);
  const isImage = IMAGE_EXT.includes(ext);
  const isText = !isImage && TEXT_EXT.includes(ext);

  const fileUrl = useMemo(
    () =>
      userId
        ? `/api/files/${encodeURIComponent(userId)}/${path.split("/").map(encodeURIComponent).join("/")}`
        : "",
    [userId, path],
  );

  useEffect(() => {
    if (!isText || !fileUrl) return;
    let alive = true;
    setFailed(false);
    void (async () => {
      try {
        const res = await fetch(fileUrl);
        if (!res.ok) throw new Error("load failed");
        const body = await res.text();
        if (alive) setText(body.slice(0, 200_000));
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [fileUrl, isText]);

  // Esc 关闭（标注态先退出标注）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (annotating) setAnnotating(false);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [annotating, onClose]);

  const btn =
    "inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground";

  return (
    <div className={cn("z-20 flex flex-col bg-background", fullscreen ? "fixed inset-0 z-50" : "absolute inset-0")}>
      {/* 标签条 */}
      <div className="flex h-9 flex-shrink-0 items-center gap-1 border-b border-border bg-muted/40 px-2">
        <div className="flex h-7 max-w-[280px] items-center gap-1.5 rounded-md bg-background px-2 text-xs text-foreground shadow-sm">
          <FileText className="h-3 w-3 flex-shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate">{file.name}</span>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("panel.closePreview")}
            className="ml-1 inline-flex h-4 w-4 flex-shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* 工具条 */}
      <div className="flex h-10 flex-shrink-0 items-center gap-2 border-b border-border px-3">
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={path}>
          {path}
        </span>
        <button
          type="button"
          onClick={() => setFullscreen((v) => !v)}
          aria-pressed={fullscreen}
          className={btn}
        >
          {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          {fullscreen ? "Exit full screen" : "Full Screen"}
        </button>
        <a
          href={fileUrl ? `${fileUrl}?inline=1` : undefined}
          download={file.name}
          className={cn(btn, !fileUrl && "pointer-events-none opacity-40")}
        >
          <Download className="h-3.5 w-3.5" />
          {t("common.download")}
        </a>
        <button
          type="button"
          aria-pressed={annotating}
          aria-label={t("panel.annotate")}
          title={t("panel.annotate")}
          onClick={() => setAnnotating((v) => !v)}
          className={cn(
            "inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors",
            annotating
              ? "bg-primary/15 text-primary"
              : "text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label={t("panel.closePreview")}
          title={t("panel.closePreview")}
          onClick={onClose}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* 标注栏：点铅笔打开 */}
        {annotating && (
          <div className="flex w-[240px] flex-shrink-0 flex-col border-r border-border bg-sidebar">
            <div className="flex h-11 flex-shrink-0 items-center justify-between border-b border-border px-2">
              <button
                type="button"
                onClick={() => setAnnotating(false)}
                className="inline-flex h-7 items-center rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                {t("panel.annotateDone")}
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t("panel.annotateHint")}
              </p>
            </div>
          </div>
        )}

        {/* 预览主体 */}
        <div className="flex min-w-0 flex-1 items-start justify-center overflow-auto bg-muted/30 p-4">
          {isImage ? (
            <img
              src={fileUrl ? `${fileUrl}?inline=1` : ""}
              alt={file.name}
              onError={() => setFailed(true)}
              className="max-h-full max-w-full rounded-md border border-border bg-background object-contain shadow-sm"
            />
          ) : isText ? (
            failed ? (
              <p className="mt-16 text-sm text-muted-foreground">{t("panel.previewFailed")}</p>
            ) : (
              <pre className="w-full whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3 text-xs leading-relaxed text-foreground">
                {text ?? "…"}
              </pre>
            )
          ) : (
            <p className="mt-16 text-sm text-muted-foreground">{t("panel.previewUnsupported")}</p>
          )}
        </div>
      </div>
    </div>
  );
}
