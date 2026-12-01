"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useRuntimeFlags } from "@/components/workbench/biomni/runtime-flags";
import { detectStructureColumns } from "@/lib/chem/structure-columns";
import {
  getStructureRendererServerSnapshot,
  getStructureRendererSnapshot,
  resolveStructureCell,
  STRUCTURE_TILE_SIZE,
  subscribeStructureRenderer,
} from "@/lib/chem/render";
import { ensureStructureRenderer } from "@/lib/chem/rdkit-renderer";

/**
 * CSV/TSV 预览的表格与网格视图（对齐上游 `2D table` / `2D grid`）。
 *
 * 结构渲染走 `resolveStructureCell`：有渲染器出图；没有或画不出来时退化为
 * 原文文本 + 一行原因，不允许出现空白单元格。
 *
 * 尺寸对齐上游：单元格瓦片固定 **150×110**（INV-01 E5 `renderSvg(smiles,150,110)`）。
 * 网格视图放大到 240×180 只是本地可读性，不影响瓦片参数本身。
 *
 * 「编辑分子」入口：本组件不持有文件/行主键，所以编辑动作由调用方注入
 * （`onEditMolecule`）。没注入就不出按钮 —— 与上游「`moleculeEditing` 不存在
 * 时无 Edit」的形态一致。
 */

export type TabularView = "table" | "grid";

const CELL_WIDTH = STRUCTURE_TILE_SIZE.width;
const CELL_HEIGHT = STRUCTURE_TILE_SIZE.height;
const GRID_CELL_WIDTH = 240;
const GRID_CELL_HEIGHT = 180;

export type StructureEditRequest = {
  rowIndex: number;
  column: string;
  value: string;
};

function StructureCell({
  value,
  width,
  height,
  rowIndex,
  column,
  onEdit,
  editDisabledReason,
}: {
  value: string | number | null | undefined;
  width: number;
  height: number;
  rowIndex: number;
  column: string;
  onEdit?: (request: StructureEditRequest) => void;
  editDisabledReason?: string | null;
}) {
  const { t } = useI18n();
  const view = resolveStructureCell(value, { width, height });

  const editButton = onEdit ? (
    <button
      type="button"
      aria-label="Edit molecule"
      disabled={editDisabledReason != null}
      title={editDisabledReason ?? undefined}
      onClick={() =>
        onEdit({ rowIndex, column, value: value == null ? "" : String(value) })
      }
      className="mt-0.5 inline-flex h-5 items-center rounded border border-border px-1.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
    >
      Edit molecule
    </button>
  ) : null;

  if (view.kind === "svg") {
    const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(view.svg)}`;
    return (
      <span className="inline-flex flex-col items-start">
        <img
          data-testid="cell-structure"
          src={src}
          width={width}
          height={height}
          alt={String(value ?? "")}
          className="block max-w-full object-contain"
        />
        {editButton}
      </span>
    );
  }

  if (view.reason === "empty") return <>{"\u00a0"}</>;

  const reason =
    view.reason === "no_renderer"
      ? t("panel.structureNoRenderer")
      : view.reason === "unsupported"
        ? t("panel.structureUnsupported")
        : t("panel.structureInvalid");
  return (
    <span
      data-testid="cell-structure"
      title={reason}
      aria-label={reason}
      className="inline-flex flex-col gap-0.5 align-top"
    >
      <span className="break-all font-mono text-xs">{view.text}</span>
      <span className="text-[10px] leading-tight text-muted-foreground">{reason}</span>
      {editButton}
    </span>
  );
}

export function StructureTable({
  table,
  headerRow,
  onEditMolecule,
  editDisabledReason = null,
  enableKetcherPreviews,
}: {
  table: string[][];
  headerRow: boolean;
  /** 注入后每个结构单元格出现 `Edit molecule` 按钮（对齐上游行内 Edit）。 */
  onEditMolecule?: (request: StructureEditRequest) => void;
  /** 上游 `moleculeEditing.disabledReason`：非空则按钮置灰。 */
  editDisabledReason?: string | null;
  /**
   * Build feature #21 `enableKetcherPreviews` (gates `offerStructureView`).
   * Falls back to runtime flags once loaded; preserves backward-compatible
   * structure rendering in SSR / unit tests when omitted.
   */
  enableKetcherPreviews?: boolean;
}) {
  const { t } = useI18n();
  const runtimeFlags = useRuntimeFlags(
    enableKetcherPreviews !== undefined ? { enableKetcherPreviews } : undefined,
  );
  const offerStructureView =
    enableKetcherPreviews !== undefined
      ? enableKetcherPreviews
      : runtimeFlags.loaded
        ? runtimeFlags.enableKetcherPreviews
        : true;

  const width = useMemo(() => table.reduce((max, row) => Math.max(max, row.length), 0), [table]);

  const columns = useMemo(() => {
    if (width === 0) return [];
    const header = headerRow ? table[0] ?? [] : [];
    return Array.from({ length: width }, (_, index) => {
      const name = (header[index] ?? "").trim();
      return name || `Column ${index + 1}`;
    });
  }, [headerRow, table, width]);

  const rows = useMemo(() => (headerRow ? table.slice(1) : table), [headerRow, table]);

  const detection = useMemo(() => detectStructureColumns(columns, rows), [columns, rows]);

  // 只有真的检测到结构列且启用了结构预览时才懒加载渲染器：普通 CSV 不背 RDKit WASM。
  // 初始化是异步的；`useSyncExternalStore` 订阅注入信号，渲染器就绪后
  // 自动重渲一次，用户不必刷新页面才能从原文切成结构图。
  const rendererReady = useSyncExternalStore(
    subscribeStructureRenderer,
    getStructureRendererSnapshot,
    getStructureRendererServerSnapshot,
  );

  useEffect(() => {
    if (!offerStructureView || rendererReady || !detection.primary) return;
    void ensureStructureRenderer();
  }, [detection.primary, offerStructureView, rendererReady]);

  const [view, setView] = useState<TabularView>("table");
  // 首屏就用嗅探结果初始化，避免第一帧控件缺席、单元格先按文本渲染再闪成图。
  const [structureField, setStructureField] = useState<string | null>(() => detection.primary);
  const [structureExtras, setStructureExtras] = useState<string[]>(() => detection.extras);

  useEffect(() => {
    setStructureField(detection.primary);
    setStructureExtras(detection.extras);
  }, [detection]);

  const detectedColumns = useMemo(
    () => [detection.primary, ...detection.extras].filter((column): column is string => Boolean(column)),
    [detection],
  );

  const activeColumns = useMemo(() => {
    if (!offerStructureView || !structureField) return new Set<string>();
    return new Set([structureField, ...structureExtras]);
  }, [offerStructureView, structureField, structureExtras]);

  const extraChoices = detectedColumns.filter((column) => column !== structureField);

  function choosePrimary(column: string) {
    setStructureField(column);
    setStructureExtras((current) => current.filter((name) => name !== column));
  }

  function toggleExtra(column: string) {
    setStructureExtras((current) =>
      current.includes(column) ? current.filter((name) => name !== column) : [...current, column],
    );
  }

  const controlBtn =
    "inline-flex h-6 items-center rounded-md px-2 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground";
  const controlActive = "bg-primary/10 text-primary";
  const effectiveView: TabularView = offerStructureView ? view : "table";

  return (
    <div
      className="flex min-h-0 w-full flex-col gap-2"
      data-structure-view={offerStructureView ? "enabled" : "disabled"}
    >
      {offerStructureView ? (
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-0.5 rounded-md border border-border p-0.5">
            <button
              type="button"
              aria-pressed={view === "table"}
              onClick={() => setView("table")}
              className={cn(controlBtn, view === "table" && controlActive)}
            >
              {t("panel.view2dTable")}
            </button>
            <button
              type="button"
              aria-pressed={view === "grid"}
              onClick={() => setView("grid")}
              className={cn(controlBtn, view === "grid" && controlActive)}
            >
              {t("panel.view2dGrid")}
            </button>
          </div>

          {structureField ? (
            <div
              data-testid="structure-columns"
              className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground"
            >
              <label className="inline-flex items-center gap-1">
                <span>{t("panel.structurePrimary")}</span>
                <select
                  value={structureField}
                  onChange={(event) => choosePrimary(event.target.value)}
                  className="h-6 rounded-md border border-border bg-background px-1 text-[11px] text-foreground"
                >
                  {detectedColumns.map((column) => (
                    <option key={column} value={column}>
                      {column}
                    </option>
                  ))}
                </select>
              </label>

              {extraChoices.length > 0 ? (
                <fieldset className="inline-flex flex-wrap items-center gap-2 border-0 p-0">
                  <legend className="sr-only">{t("panel.structureExtras")}</legend>
                  <span>{t("panel.structureExtras")}</span>
                  {extraChoices.map((column) => (
                    <label key={column} className="inline-flex items-center gap-1 text-foreground">
                      <input
                        type="checkbox"
                        checked={structureExtras.includes(column)}
                        onChange={() => toggleExtra(column)}
                        className="h-3 w-3"
                      />
                      {column}
                    </label>
                  ))}
                </fieldset>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {effectiveView === "table" ? (
        <div className="w-full overflow-auto rounded-md border border-border bg-background">
          <table className="w-max min-w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 bg-muted/80">
              {headerRow ? (
                <tr>
                  {columns.map((column, columnIndex) => (
                    <th
                      key={"h" + columnIndex}
                      className="whitespace-nowrap border-b border-border px-2 py-1.5 font-medium"
                    >
                      {column || "\u00a0"}
                    </th>
                  ))}
                </tr>
              ) : null}
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={"r" + rowIndex} className="odd:bg-muted/20">
                  {columns.map((column, cellIndex) => (
                    <td
                      key={"c" + cellIndex}
                      className="whitespace-nowrap border-b border-border/50 px-2 py-1 align-top"
                    >
                      {activeColumns.has(column) ? (
                        <StructureCell
                          value={row[cellIndex]}
                          width={CELL_WIDTH}
                          height={CELL_HEIGHT}
                          rowIndex={rowIndex}
                          column={column}
                          onEdit={onEditMolecule}
                          editDisabledReason={editDisabledReason}
                        />
                      ) : (
                        row[cellIndex] || "\u00a0"
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          data-testid="structure-grid"
          className="grid w-full gap-3 overflow-auto rounded-md border border-border bg-muted/20 p-3 sm:grid-cols-2 xl:grid-cols-3"
        >
          {rows.map((row, rowIndex) => (
            <article key={"g" + rowIndex} className="rounded-md border border-border bg-background p-2">
              <div className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">
                {t("panel.structureRow", { n: rowIndex + 1 })}
              </div>
              <dl className="grid grid-cols-1 gap-1">
                {columns.map((column, cellIndex) => {
                  const cell = row[cellIndex];
                  if (cell == null || cell === "") return null;
                  return (
                    <div key={column} className="flex flex-col">
                      <dt className="text-[10px] text-muted-foreground">{column}</dt>
                      <dd className="break-words text-xs">
                        {activeColumns.has(column) ? (
                          <StructureCell
                            value={cell}
                            width={GRID_CELL_WIDTH}
                            height={GRID_CELL_HEIGHT}
                            rowIndex={rowIndex}
                            column={column}
                            onEdit={onEditMolecule}
                            editDisabledReason={editDisabledReason}
                          />
                        ) : (
                          cell
                        )}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
