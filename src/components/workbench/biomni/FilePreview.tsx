"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileText, Maximize2, Minimize2, Pencil, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n, T } from "@/lib/i18n";
import { apiFilesHref } from "@/lib/workbench/run-results";
import {
  SvgFigureEditor,
  type SvgFigureEditorHandle,
} from "@/components/workbench/biomni/SvgFigureEditor";
import {
  exportFileName,
  isSvgFileName,
  svgMarkupToBlob,
  svgMarkupToPngBlob,
  triggerBlobDownload,
} from "@/lib/biomni/svg-figure-edit";

/** 结果区可预览的文件形状（与 ResultsColumns / ResultsList 一致） */
export type PreviewFile = { id: string; name: string; relPath: string; time?: string; href?: string };

const IMAGE_EXT = [".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".avif"];
const TEXT_EXT = [".txt", ".md", ".json", ".log", ".yaml", ".yml", ".tsv", ".csv", ".html", ".xml"];

function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i).toLowerCase() : "";
}

/** Split one CSV/TSV line, honouring double-quoted cells. */
function splitRow(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === delimiter && !quoted) {
      cells.push(cell);
      cell = "";
    } else {
      cell += char;
    }
  }
  cells.push(cell);
  return cells;
}

function parseTable(text: string, delimiter: string): string[][] {
  return text
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .slice(0, 500)
    .map((line) => splitRow(line, delimiter).slice(0, 50));
}

/**
 * 结果文件预览 —— 复刻平台的文件预览面板：
 * 顶部标签条（文件名 + 关闭）、工具条（路径 / 下载 / 铅笔 / 关闭），
 * SVG 点铅笔进入 Biomni 式图注编辑，并可 Download SVG / PNG。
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
  const [headerRow, setHeaderRow] = useState(true);
  const [text, setText] = useState<string | null>(null);
  const [svgMarkup, setSvgMarkup] = useState<string | null>(null);
  const [svgDirty, setSvgDirty] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const svgEditorRef = useRef<SvgFigureEditorHandle>(null);

  const path = file.relPath || file.name;
  const ext = extOf(file.name);
  const isSvg = isSvgFileName(file.name);
  const isImage = IMAGE_EXT.includes(ext);
  const isText = !isImage && TEXT_EXT.includes(ext);
  const isTabular = isText && (ext === ".csv" || ext === ".tsv");
  const table = useMemo(
    () => (isTabular && text ? parseTable(text, ext === ".tsv" ? "\t" : ",") : []),
    [ext, isTabular, text],
  );

  // href is already canonical for result rows; the fallback builds the same
  // canonical relPath URL instead of prepending a second userId.
  const fileUrl = useMemo(
    () => file.href || apiFilesHref(userId, path) || "",
    [file.href, userId, path],
  );

  useEffect(() => {
    setAnnotating(false);
    setSvgDirty(false);
    setDownloadOpen(false);
    setSvgMarkup(null);
    setText(null);
    setFailed(false);
  }, [file.id, file.name, fileUrl]);

  useEffect(() => {
    if ((!isText && !isSvg) || !fileUrl) return;
    let alive = true;
    setFailed(false);
    void (async () => {
      try {
        const res = await fetch(fileUrl);
        if (!res.ok) throw new Error("load failed");
        const body = await res.text();
        if (!alive) return;
        if (isSvg) setSvgMarkup(body.slice(0, 2_000_000));
        else setText(body.slice(0, 200_000));
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [fileUrl, isText, isSvg]);

  // Esc 关闭（标注态先退出标注）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (downloadOpen) {
        setDownloadOpen(false);
        return;
      }
      if (annotating) setAnnotating(false);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [annotating, downloadOpen, onClose]);

  const btn =
    "inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground";

  async function downloadSvgFormat(format: "svg" | "png") {
    const live = svgEditorRef.current?.currentMarkup() ?? svgMarkup;
    if (!live) return;
    setDownloadOpen(false);
    const filename = exportFileName(file.name, format);
    if (format === "svg") {
      triggerBlobDownload(svgMarkupToBlob(live), filename);
      return;
    }
    try {
      const png = await svgMarkupToPngBlob(live);
      triggerBlobDownload(png, filename);
    } catch {
      // Fall back to SVG if canvas rasterization fails (e.g. tainted canvas).
      triggerBlobDownload(svgMarkupToBlob(live), exportFileName(file.name, "svg"));
    }
  }

  return (
    <div className={cn("z-20 flex flex-col bg-background", fullscreen ? "fixed inset-0 z-50" : "absolute inset-0")}>
      {/* 标签条 */}
      <div className="flex h-9 flex-shrink-0 items-center gap-1 border-b border-border bg-muted/40 px-2">
        <div className="flex h-7 max-w-[280px] items-center gap-1.5 rounded-md bg-background px-2 text-xs text-foreground shadow-sm">
          <FileText className="h-3 w-3 flex-shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate">{file.name}</span>
          {svgDirty ? (
            <span className="ml-1 truncate text-[10px] text-muted-foreground">{t("panel.svgUnsaved")}</span>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tab"
            title="Close tab"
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
        {isTabular ? (
          <button
            type="button"
            onClick={() => setHeaderRow((v) => !v)}
            aria-pressed={headerRow}
            className={cn(btn, headerRow && "bg-primary/10 text-primary")}
          >
            <T>{"首行作表头"}</T>
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setFullscreen((v) => !v)}
          aria-pressed={fullscreen}
          className={btn}
        >
          {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          {fullscreen ? "Exit full screen" : "Full Screen"}
        </button>
        {isSvg ? (
          <div className="relative">
            <button
              type="button"
              aria-expanded={downloadOpen}
              aria-haspopup="menu"
              onClick={() => setDownloadOpen((v) => !v)}
              className={cn(btn, !svgMarkup && "pointer-events-none opacity-40")}
            >
              <Download className="h-3.5 w-3.5" />
              {t("common.download")}
            </button>
            {downloadOpen ? (
              <div
                role="menu"
                className="absolute right-0 top-full z-30 mt-1 min-w-[140px] rounded-md border border-border bg-background py-1 shadow-md"
              >
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full px-3 py-1.5 text-left text-xs hover:bg-accent"
                  onClick={() => void downloadSvgFormat("svg")}
                >
                  {t("panel.downloadSvg")}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full px-3 py-1.5 text-left text-xs hover:bg-accent"
                  onClick={() => void downloadSvgFormat("png")}
                >
                  {t("panel.downloadPng")}
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <a
            href={fileUrl || undefined}
            download={file.name}
            className={cn(btn, !fileUrl && "pointer-events-none opacity-40")}
          >
            <Download className="h-3.5 w-3.5" />
            {t("common.download")}
          </a>
        )}
        <button
          type="button"
          aria-pressed={annotating}
          aria-label={t("panel.annotate")}
          title={t("panel.annotate")}
          onClick={() => {
            if (annotating && isSvg) {
              svgEditorRef.current?.save();
            }
            setAnnotating((v) => !v);
          }}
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
        {/* Non-SVG annotate stub (parity placeholder for raster images). */}
        {annotating && !isSvg && (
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
              <p className="text-xs leading-relaxed text-muted-foreground">{t("panel.annotateHint")}</p>
            </div>
          </div>
        )}

        {/* 预览主体 */}
        <div className="flex min-h-0 min-w-0 flex-1 items-start justify-center overflow-auto bg-muted/30 p-4">
          {isSvg ? (
            failed || svgMarkup == null ? (
              <p className="mt-16 text-sm text-muted-foreground">
                {failed ? t("panel.previewFailed") : "…"}
              </p>
            ) : (
              <SvgFigureEditor
                ref={svgEditorRef}
                markup={svgMarkup}
                editing={annotating}
                className="h-full min-h-[240px] w-full"
                onMarkupChange={(next) => {
                  setSvgMarkup(next);
                  setSvgDirty(false);
                }}
                onDirtyChange={setSvgDirty}
              />
            )
          ) : isImage ? (
            <img
              src={fileUrl ? `${fileUrl}?inline=1` : ""}
              alt={file.name}
              onError={() => setFailed(true)}
              className="max-h-full max-w-full rounded-md border border-border bg-background object-contain shadow-sm"
            />
          ) : isText ? (
            failed ? (
              <p className="mt-16 text-sm text-muted-foreground">{t("panel.previewFailed")}</p>
            ) : isTabular && table.length > 0 ? (
              <div className="w-full overflow-auto rounded-md border border-border bg-background">
                <table className="w-max min-w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 bg-muted/80">
                    {headerRow ? (
                      <tr>
                        {table[0].map((cell, index) => (
                          <th key={"h" + index} className="whitespace-nowrap border-b border-border px-2 py-1.5 font-medium">
                            {cell || "\u00a0"}
                          </th>
                        ))}
                      </tr>
                    ) : null}
                  </thead>
                  <tbody>
                    {(headerRow ? table.slice(1) : table).map((row, rowIndex) => (
                      <tr key={"r" + rowIndex} className="odd:bg-muted/20">
                        {row.map((cell, cellIndex) => (
                          <td key={"c" + cellIndex} className="whitespace-nowrap border-b border-border/50 px-2 py-1">
                            {cell || "\u00a0"}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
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
