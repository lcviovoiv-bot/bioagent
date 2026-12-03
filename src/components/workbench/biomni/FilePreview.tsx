"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileText, Maximize2, Minimize2, Pencil, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n, T } from "@/lib/i18n";
import { apiFilesHref } from "@/lib/workbench/run-results";
import {
  SvgFigureEditor,
  type SvgFigureEditorHandle,
} from "@/components/workbench/biomni/SvgFigureEditor";
import { StructureTable } from "@/components/workbench/biomni/StructureTable";
import { useClientRuntimeFlags } from "@/components/workbench/biomni/runtime-flags";
import { MoleculePreview } from "@/components/workbench/MoleculePreview";
import type { MoleculeEditProps } from "@/components/workbench/MoleculeDialog";
import { artifactPreviewKind, resolveChemicalPreviewMode } from "@/lib/chem/ketcher-preview";
import {
  isKetcherStructureFormat,
  isMolecularFileName,
  molecularFormatLabel,
  molecularFormatOf,
} from "@/lib/chem/mol-format";
import { firstMolrecord, type MoleculeCommit, type MoleculeSnapshot } from "@/lib/chem/mol-roundtrip";
import { ensureRdkit, normalizeStructure } from "@/lib/chem/rdkit-renderer";
import { viewer3dSourceFormatOf } from "@/lib/chem/viewer3d";
import {
  exportFileName,
  isSvgFileName,
  svgMarkupToBlob,
  svgMarkupToPngBlob,
  triggerBlobDownload,
} from "@/lib/biomni/svg-figure-edit";

/** Lazy-loaded Ketcher modal so SSR / Node tests never import ketcher-react CSS or browser workers. */
const LazyMoleculeDialog = dynamic<MoleculeEditProps>(
  () => import("@/components/workbench/MoleculeDialog").then((mod) => mod.MoleculeDialog),
  { ssr: false },
);

/** 结果区可预览的文件形状（与 ResultsColumns / ResultsList 一致） */
export type PreviewFile = { id: string; name: string; relPath: string; time?: string; href?: string };

const IMAGE_EXT = [".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".avif"];
const TEXT_EXT = [".txt", ".md", ".json", ".log", ".yaml", ".yml", ".tsv", ".csv", ".tab", ".html", ".xml"];
const MOLECULE_EXT = [".mol", ".sdf", ".smi", ".smiles", ".pdb", ".cif", ".mmcif", ".mol2", ".pdbqt", ".xyz", ".ket", ".rxn", ".cdxml", ".cml"];
const EDITABLE_MOLECULE_EXT = [".mol", ".sdf", ".smi", ".smiles", ".ket", ".rxn", ".cdxml", ".cml"];

export function isMoleculePreviewFileName(name: string): boolean {
  return isMolecularFileName(name) || MOLECULE_EXT.includes(extOf(name));
}

export function extractSmilesFromText(raw: string): string | null {
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const token = trimmed.split(/[\s,\t]+/)[0]?.trim();
    if (token) return token;
  }
  return null;
}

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
  enableKetcherPreviews,
  viewOnly = false,
  initialText,
}: {
  file: PreviewFile;
  userId: string;
  onClose: () => void;
  /** Build feature #21 `enableKetcherPreviews`; falls back to `/api/flags` when omitted. */
  enableKetcherPreviews?: boolean;
  /** Shared replays and read-only views suppress Ketcher structure editing. */
  viewOnly?: boolean;
  /** Optional preloaded text payload (used by tests or inline preview callers). */
  initialText?: string | null;
}) {
  const { t, locale } = useI18n();
  const runtimeFlags = useClientRuntimeFlags(
    enableKetcherPreviews !== undefined ? { enableKetcherPreviews } : undefined,
  );
  const ketcherPreviewsEnabled =
    enableKetcherPreviews !== undefined
      ? enableKetcherPreviews
      : runtimeFlags.enableKetcherPreviews;
  const [annotating, setAnnotating] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [headerRow, setHeaderRow] = useState(true);
  const [text, setText] = useState<string | null>(() => (initialText !== undefined ? initialText : null));
  const [svgMarkup, setSvgMarkup] = useState<string | null>(null);
  const [svgDirty, setSvgDirty] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [molSmiles, setMolSmiles] = useState<string | null>(null);
  const [molDialogOpen, setMolDialogOpen] = useState(false);
  const svgEditorRef = useRef<SvgFigureEditorHandle>(null);

  const path = file.relPath || file.name;
  const ext = extOf(file.name);
  const previewKind = useMemo(() => artifactPreviewKind(file.name), [file.name]);
  const isSvg = isSvgFileName(file.name);
  const isImage = IMAGE_EXT.includes(ext);
  const isKetcherNative = previewKind === "ketcher" || isKetcherStructureFormat(file.name);
  const isMolecule = isMoleculePreviewFileName(file.name) || isKetcherNative;
  const isEditableMolecule = EDITABLE_MOLECULE_EXT.includes(ext);
  const isText = !isImage && !isMolecule && TEXT_EXT.includes(ext);
  const isTabular = isText && (ext === ".csv" || ext === ".tsv" || ext === ".tab");
  const chemicalMode = useMemo(
    () =>
      resolveChemicalPreviewMode(file.name, {
        enableKetcherPreviews: ketcherPreviewsEnabled,
        hasContent: text !== null,
        hasError: failed,
        viewOnly,
      }),
    [failed, file.name, ketcherPreviewsEnabled, text, viewOnly],
  );
  const table = useMemo(
    () => (isTabular && text ? parseTable(text, ext === ".tsv" || ext === ".tab" ? "\t" : ",") : []),
    [ext, isTabular, text],
  );
  const molFormat = useMemo(() => molecularFormatOf(file.name), [file.name]);
  const mol3dFormat = useMemo(() => viewer3dSourceFormatOf(file.name), [file.name]);
  const molSource3d = useMemo(() => {
    if (!isMolecule || !mol3dFormat || !text) return null;
    return { format: mol3dFormat, data: text, filename: file.name };
  }, [file.name, isMolecule, mol3dFormat, text]);
  const molSnapshot = useMemo<MoleculeSnapshot>(() => {
    const raw = text ?? "";
    const molblock =
      molFormat === "mol" || molFormat === "sdf"
        ? firstMolrecord(raw) || raw
        : isKetcherNative
          ? raw
          : "";
    return {
      rowIndex: 0,
      column: "structure",
      fieldName: file.name,
      molblock,
      record: [],
    };
  }, [file.name, isKetcherNative, molFormat, text]);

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
    setText(initialText !== undefined ? initialText : null);
    setMolSmiles(null);
    setMolDialogOpen(false);
    setFailed(false);
  }, [file.id, file.name, fileUrl, initialText]);

  useEffect(() => {
    if (initialText !== undefined) return;
    if ((!isText && !isSvg && !isMolecule) || !fileUrl) return;
    let alive = true;
    setFailed(false);
    void (async () => {
      try {
        const res = await fetch(fileUrl);
        if (!res.ok) throw new Error("load failed");
        const body = await res.text();
        if (!alive) return;
        if (isSvg) setSvgMarkup(body.slice(0, 2_000_000));
        else setText(body.slice(0, isMolecule ? 2_000_000 : 200_000));
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [fileUrl, initialText, isMolecule, isText, isSvg]);

  useEffect(() => {
    if (!isMolecule || !text) {
      setMolSmiles(null);
      return;
    }
    if (ext === ".smi" || ext === ".smiles") {
      setMolSmiles(extractSmilesFromText(text));
      return;
    }
    if (ext === ".mol" || ext === ".sdf") {
      let alive = true;
      const record = firstMolrecord(text) || text;
      void (async () => {
        try {
          const rdkit = await ensureRdkit();
          const normalized = normalizeStructure(rdkit, record);
          if (alive) setMolSmiles(normalized?.smiles ?? null);
        } catch {
          if (alive) setMolSmiles(null);
        }
      })();
      return () => {
        alive = false;
      };
    }
    setMolSmiles(null);
  }, [ext, isMolecule, text]);

  function handleMoleculeCommit(commit: MoleculeCommit) {
    setMolSmiles(commit.structure.smiles);
    if (ext === ".smi" || ext === ".smiles") {
      setText(commit.structure.smiles);
    } else if (commit.structure.molblock) {
      setText(commit.structure.molblock);
    }
    setMolDialogOpen(false);
  }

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
          ) : isMolecule ? (
            failed ? (
              <p className="mt-16 text-sm text-muted-foreground">{t("panel.previewFailed")}</p>
            ) : text == null ? (
              <p className="mt-16 text-sm text-muted-foreground">…</p>
            ) : chemicalMode?.kind === "text-fallback" ? (
              <div
                className="w-full space-y-2"
                data-testid="file-preview-ketcher-text-fallback"
                data-preview-mode="text-fallback"
                data-ketcher-previews="false"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                    {molFormat ? molecularFormatLabel(molFormat) : ext.slice(1).toUpperCase()}
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                      {locale === "en" ? "Text fallback" : "文本回退预览"}
                    </span>
                  </span>
                </div>
                <pre className="w-full whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3 text-xs leading-relaxed text-foreground">
                  {text}
                </pre>
              </div>
            ) : chemicalMode?.kind === "ketcher-with-text-fallback" ? (
              <div
                className="w-full space-y-3"
                data-testid="file-preview-ketcher"
                data-preview-mode="ketcher-with-text-fallback"
                data-ketcher-previews="true"
              >
                <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-medium text-foreground">
                      {molFormat ? molecularFormatLabel(molFormat) : ext.slice(1).toUpperCase()}
                    </span>
                    <span className="text-muted-foreground">
                      {locale === "en" ? "Ketcher structure preview enabled" : "已启用 Ketcher 结构预览"}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="open-in-ketcher"
                    disabled={!chemicalMode.editable}
                    onClick={() => setMolDialogOpen(true)}
                    className="inline-flex h-7 items-center rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {locale === "en" ? "Open in Ketcher" : "在 Ketcher 中打开"}
                  </button>
                </div>
                <pre className="w-full whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3 text-xs leading-relaxed text-foreground">
                  {text}
                </pre>
                {molDialogOpen && chemicalMode.editable ? (
                  <LazyMoleculeDialog
                    open={molDialogOpen}
                    snapshot={molSnapshot}
                    initialSmiles={molSmiles}
                    onClose={() => setMolDialogOpen(false)}
                    onSubmit={handleMoleculeCommit}
                    english={locale === "en"}
                  />
                ) : null}
              </div>
            ) : (
              (() => {
                const canOpenKetcher =
                  chemicalMode?.kind === "ketcher-with-3d-fallback"
                    ? chemicalMode.editable
                    : chemicalMode?.kind === "sdf-library"
                      ? !viewOnly
                      : chemicalMode?.kind === "tabular"
                        ? !viewOnly && isEditableMolecule
                        : false;
                const editDisabledReason =
                  canOpenKetcher
                    ? null
                    : ext === ".mol" && !ketcherPreviewsEnabled
                      ? locale === "en"
                        ? "Ketcher preview is disabled"
                        : "未启用 Ketcher 结构预览"
                      : viewOnly
                        ? locale === "en"
                          ? "Shared preview is view-only"
                          : "只读预览模式不支持编辑"
                        : locale === "en"
                          ? "3D protein/crystal structures are view-only"
                          : "3D 蛋白/晶体结构暂仅支持只读预览";
                return (
                  <div
                    className="w-full space-y-3"
                    data-testid="file-preview-molecule"
                    data-preview-mode={chemicalMode?.kind ?? "molecule"}
                    data-ketcher-previews={String(ketcherPreviewsEnabled)}
                  >
                    {chemicalMode?.kind === "ketcher-with-3d-fallback" && chemicalMode.editable ? (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          data-testid="open-in-ketcher"
                          onClick={() => setMolDialogOpen(true)}
                          className="inline-flex h-7 items-center rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                        >
                          {locale === "en" ? "Open in Ketcher" : "在 Ketcher 中打开"}
                        </button>
                      </div>
                    ) : null}
                    <MoleculePreview
                      smiles={molSmiles}
                      source3d={molSource3d}
                      onEdit={canOpenKetcher ? () => setMolDialogOpen(true) : undefined}
                      editDisabledReason={editDisabledReason}
                    />
                    {molDialogOpen && canOpenKetcher ? (
                      <LazyMoleculeDialog
                        open={molDialogOpen}
                        snapshot={molSnapshot}
                        initialSmiles={molSmiles}
                        onClose={() => setMolDialogOpen(false)}
                        onSubmit={handleMoleculeCommit}
                        english={locale === "en"}
                      />
                    ) : null}
                  </div>
                );
              })()
            )
          ) : isText ? (
            failed ? (
              <p className="mt-16 text-sm text-muted-foreground">{t("panel.previewFailed")}</p>
            ) : isTabular && table.length > 0 ? (
              <StructureTable
                table={table}
                headerRow={headerRow}
                enableKetcherPreviews={
                  chemicalMode?.kind === "tabular"
                    ? chemicalMode.offerStructureView
                    : ketcherPreviewsEnabled
                }
              />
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
