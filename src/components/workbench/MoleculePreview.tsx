"use client";

/**
 * 分子预览三视图（`2D` / `3D structure` / 表格），对齐上游 `EmComponent`。
 *
 * 上游契约（INV-01 E6）：
 *   - 三档 `2D table` / `2D grid` / `3D structure`；
 *   - 3D 入口只在**传入 `viewer3d`** 且 **`unavailable3dReason === null`** 时出现，
 *     否则 `disabled` + tooltip；缺坐标时父层给原因，子层不猜；
 *   - 2D 瓦片 `renderSvg(smiles, 150, 110)`，三态 `pending / ready / invalid`。
 *
 * 我方差异（有意为之，见 INV-01 §8 决策）：含 `*` 的结构**不再拒绝出图**，
 * RDKit 把 `*` 画成 dummy atom；只有真的画不出来才退化为文本。
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  getStructureRendererServerSnapshot,
  getStructureRendererSnapshot,
  resolveStructureCell,
  STRUCTURE_TILE_SIZE,
  subscribeStructureRenderer,
} from "@/lib/chem/render";
import { ensureStructureRenderer } from "@/lib/chem/rdkit-renderer";
import {
  unavailable3dReason,
  type Structure3dSource,
  type Structure3dViewer,
} from "@/lib/chem/viewer3d";

export type MoleculePreviewView = "2d" | "3d" | "table";

export type MoleculePreviewProps = {
  /** 2D 瓦片的 SMILES。 */
  smiles?: string | null;
  /** 3D 源（molblock / pdb 文本）。没有就让 3D 档位禁用。 */
  source3d?: (Omit<Structure3dSource, "data"> & { data: string }) | null;
  /** 父层注入的 3D 渲染器；不传 = 本卡未接入 3D 库。 */
  viewer3d?: Structure3dViewer | null;
  /** 表格档位的数据；不传则没有该档位。 */
  table?: { columns: string[]; rows: string[][] } | null;
  /** 结构列名（上游 `tileColumn`）。 */
  tileColumn?: string | null;
  onEdit?: () => void;
  /** 上游 `moleculeEditing.disabledReason`：非空则编辑按钮置灰。 */
  editDisabledReason?: string | null;
};

/** 上游 `canRenderStructure`。`*` 不再是否决项（决策见 INV-01 §8）。 */
export function canRenderStructure(structure: string | null | undefined): boolean {
  if (structure == null) return false;
  return structure.trim().length > 0;
}

export function MoleculePreview({
  smiles = null,
  source3d = null,
  viewer3d = null,
  table = null,
  tileColumn = null,
  onEdit,
  editDisabledReason = null,
}: MoleculePreviewProps) {
  const rendererReady = useSyncExternalStore(
    subscribeStructureRenderer,
    getStructureRendererSnapshot,
    getStructureRendererServerSnapshot,
  );

  const reason3d = useMemo(
    () => unavailable3dReason({ source: source3d ?? null, viewer: viewer3d }),
    [source3d, viewer3d],
  );

  const [view, setView] = useState<MoleculePreviewView>("2d");
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (rendererReady || !canRenderStructure(smiles)) return;
    void ensureStructureRenderer();
  }, [rendererReady, smiles]);

  // 3D：把宿主节点交给 adapter，卸载时 dispose。渲染库由调用方注入，
  // 本组件不假设 3dmol / NGL / Mol* 任何一方。
  useEffect(() => {
    if (view !== "3d") return;
    const host = hostRef.current;
    if (!host || !viewer3d || !source3d || reason3d !== null) return;
    let handle: { dispose(): void } | null = null;
    try {
      handle = viewer3d.mount(host, source3d);
    } catch (error) {
      console.error("[viewer3d]", error);
    }
    return () => {
      try {
        handle?.dispose();
      } catch {
        /* 卸载失败不影响关闭 */
      }
    };
  }, [view, viewer3d, source3d, reason3d]);

  const cell = resolveStructureCell(smiles, STRUCTURE_TILE_SIZE);
  const editDisabled = editDisabledReason !== null || !onEdit;

  const tab = (active: boolean) =>
    `inline-flex h-6 items-center rounded-md px-2 text-[11px] transition-colors ${
      active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent"
    }`;
  const disabledTab = "inline-flex h-6 items-center rounded-md px-2 text-[11px] text-muted-foreground/50";

  return (
    <div className="flex min-h-0 w-full flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center gap-0.5 rounded-md border border-border p-0.5">
          <button type="button" aria-pressed={view === "2d"} onClick={() => setView("2d")} className={tab(view === "2d")}>
            2D
          </button>
          {reason3d === null ? (
            <button
              type="button"
              aria-pressed={view === "3d"}
              onClick={() => setView("3d")}
              className={tab(view === "3d")}
            >
              3D structure
            </button>
          ) : (
            <span data-testid="view3d-disabled" title={reason3d} aria-disabled="true" className={disabledTab}>
              3D structure
            </span>
          )}
          {table ? (
            <button
              type="button"
              aria-pressed={view === "table"}
              onClick={() => setView("table")}
              className={tab(view === "table")}
            >
              Table
            </button>
          ) : null}
        </div>

        {tileColumn ? (
          <span className="text-[11px] text-muted-foreground">Structure column: {tileColumn}</span>
        ) : null}

        <button
          type="button"
          aria-label="Edit molecule"
          disabled={editDisabled}
          title={editDisabledReason ?? undefined}
          onClick={onEdit}
          className="ml-auto inline-flex h-6 items-center rounded-md border border-border px-2 text-[11px] hover:bg-accent disabled:opacity-50"
        >
          Edit molecule
        </button>
      </div>

      {view === "2d" ? (
        <div className="flex items-center justify-center rounded-md border border-border bg-background p-2">
          {cell.kind === "svg" ? (
            <img
              data-testid="molecule-2d"
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(cell.svg)}`}
              width={STRUCTURE_TILE_SIZE.width}
              height={STRUCTURE_TILE_SIZE.height}
              alt={smiles ?? ""}
              className="block max-w-full object-contain"
            />
          ) : (
            <span
              data-testid="molecule-2d"
              className="break-all px-2 py-6 text-center font-mono text-xs text-muted-foreground"
              title={cell.kind === "text" ? cell.reason : undefined}
            >
              {cell.kind === "text" ? cell.text : ""}
            </span>
          )}
        </div>
      ) : null}

      {view === "3d" ? (
        <div className="rounded-md border border-border bg-background">
          {reason3d !== null ? (
            <p className="p-4 text-xs text-muted-foreground">{reason3d}</p>
          ) : (
            <div ref={hostRef} data-testid="molecule-3d" className="h-[360px] w-full" />
          )}
        </div>
      ) : null}

      {view === "table" && table ? (
        <div className="w-full overflow-auto rounded-md border border-border bg-background">
          <table className="w-max min-w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 bg-muted/80">
              <tr>
                {table.columns.map((column, index) => (
                  <th key={`h${index}`} className="whitespace-nowrap border-b border-border px-2 py-1.5 font-medium">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, rowIndex) => (
                <tr key={`r${rowIndex}`} className="odd:bg-muted/20">
                  {table.columns.map((column, cellIndex) => (
                    <td key={`c${cellIndex}`} className="whitespace-nowrap border-b border-border/50 px-2 py-1 align-top">
                      {column === tileColumn ? (
                        <img
                          data-testid="cell-structure"
                          src={renderCellDataUri(row[cellIndex])}
                          width={STRUCTURE_TILE_SIZE.width}
                          height={STRUCTURE_TILE_SIZE.height}
                          alt={row[cellIndex] ?? ""}
                          className="block max-w-full object-contain"
                        />
                      ) : (
                        (row[cellIndex] ?? "\u00a0")
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function renderCellDataUri(value: string | undefined): string {
  const view = resolveStructureCell(value, STRUCTURE_TILE_SIZE);
  if (view.kind === "svg") return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(view.svg)}`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(EMPTY_SVG);
}

const EMPTY_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="110"><text x="75" y="60" text-anchor="middle" font-size="10" fill="#888">—</text></svg>';

export default MoleculePreview;
