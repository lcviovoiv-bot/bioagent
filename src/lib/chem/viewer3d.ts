/**
 * 3D 结构视图的适配层（对齐上游 `viewer3d` / `unavailable3dReason` 契约）。
 *
 * 上游证据（INV-01 E6，`chunks/9114`）：
 *   - 视图三档 `2D table` / `2D grid` / `3D structure`；
 *   - 3D 入口只在**父层传入 `viewer3d`** 且 **`unavailable3dReason === null`** 时
 *     出现，否则 `disabled` + tooltip；
 *   - `viewer3d` 的实现不在已抓 chunk 里（父组件传入的 prop），所以**不能照抄**。
 *
 * 我方的做法：先钉接口，不钉实现。
 *   - `Structure3DViewer` 是最小 adapter（`mount(container, source) → handle`），
 *     任何渲染库（3dmol / NGL / Mol*）都能包一层接进来；
 *   - 没接入时 `unavailable3dReason()` 给出可读原因，UI 把 3D 档位禁用 + 挂 tooltip，
 *     与上游的降级形态一致；
 *   - 新增 3D 依赖必须走 `deps-draft/A03.json` 交 INT 合并，不在本卡直接改
 *     `package.json`（见交付说明）。
 *
 * 因此本卡**不引入任何 3D 库**：没有坐标就没有 3D，有坐标但没有 viewer 就禁用入口。
 * 这比「接一个库但画不出来」更接近上游行为（上游缺坐标时也只是禁用）。
 */

import { molblockDimensionality } from "./mol-roundtrip";
import { molecularFormatOf, type MolecularFormat } from "./mol-format";

/** 3D 视图能吃的输入。molblock 是 `.mol` / `.sdf` 的第一条记录。 */
export type Structure3dSource = {
  format: Extract<MolecularFormat, "mol" | "sdf" | "pdb" | "mmcif" | "cif" | "mol2" | "pdbqt">;
  data: string;
};

export type Structure3dHandle = { dispose(): void };

/** 3D 渲染器适配接口；实现方自行决定用哪个库。 */
export interface Structure3dViewer {
  /** 稳定标识，便于诊断与 A/B。 */
  readonly id: string;
  /** 支持哪些格式；不填表示都支持。 */
  readonly formats?: readonly Structure3dSource["format"][];
  mount(container: HTMLElement, source: Structure3dSource): Structure3dHandle;
}

/** molblock 里是否有真正的 3D 坐标（z 列不全为 0）。 */
export function molblockHas3dCoords(molblock: string): boolean {
  if (molblockDimensionality(molblock) !== "3D") return false;
  const lines = molblock.split(/\r?\n/);
  const counts = lines[3] ?? "";
  const atomCount = Number.parseInt(counts.slice(0, 3).trim(), 10);
  if (!Number.isFinite(atomCount) || atomCount <= 0) return false;
  for (let i = 4; i < 4 + atomCount; i += 1) {
    const line = lines[i] ?? "";
    const z = Number.parseFloat(line.slice(20, 30));
    if (Number.isFinite(z) && z !== 0) return true;
  }
  return false;
}

/** 文件名 → 3D 源格式；不是 3D 形态的分子文件返回 null。 */
export function viewer3dSourceFormatOf(name: string): Structure3dSource["format"] | null {
  const format = molecularFormatOf(name);
  switch (format) {
    case "mol":
    case "sdf":
    case "pdb":
    case "mmcif":
    case "cif":
    case "mol2":
    case "pdbqt":
      return format;
    default:
      return null;
  }
}

/**
 * 3D 档位为什么不可用；可用时返回 `null`（上游语义：`null` 才让入口出现）。
 *
 * 判定顺序：没数据 → 没 viewer → viewer 不支持该格式。三者都过了才返回 null。
 */
export function unavailable3dReason(input: {
  source?: Structure3dSource | null;
  viewer?: Structure3dViewer | null;
}): string | null {
  const { source, viewer } = input;
  if (!source || !source.data || source.data.trim().length === 0) {
    return "该文件没有可用于 3D 视图的结构数据";
  }
  if (source.format === "mol" || source.format === "sdf") {
    if (!molblockHas3dCoords(source.data)) return "该结构只有 2D 坐标，无法显示 3D";
  }
  if (!viewer) return "3D 视图未接入（缺少 3D 渲染库）";
  if (viewer.formats && !viewer.formats.includes(source.format)) {
    return `3D 视图不支持 ${source.format.toUpperCase()} 格式`;
  }
  return null;
}
