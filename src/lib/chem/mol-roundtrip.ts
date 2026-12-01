/**
 * `.mol` 往返编辑的状态机与写回语义（对齐上游 `ErComponent` / `ElComponent`）。
 *
 * 上游证据（INV-01 §2.3c）：
 *   - 弹窗 `initialMolfile = snapshot.molblock`；提交取 `ketcher.getMolfile("v2000")`；
 *   - 两个动作必须分列：`Save changes` → `replaceMolecule(snapshot, molfile, keepSet)`；
 *     `Add as new molecule` → `addMoleculeFrom(snapshot, molfile, keepSet)`；
 *   - `Keep values` 侧栏列出**除结构列以外**的所有字段，**默认全部不勾**，
 *     文案 "Unticked values are left out of the saved molecule, because they may
 *     not describe the new structure."，另有 `Keep all`；`keep` 是 `Set<fieldIndex>`。
 *
 * 这里是纯函数层：不碰 React、不碰 Ketcher、不碰 HTTP，方便单测锁死
 * 「打开 → 改 → 保存/另存 → 保留哪些字段」的每一步。
 */

import type { MolecularFormat } from "./mol-format";

/** 打开编辑器时钉住的现场（对应上游 `snapshot{record, molblock}`）。 */
export type MoleculeSnapshot = {
  /** 该结构在表格里的行号（0 基）。 */
  rowIndex: number;
  /** 结构列名。 */
  column: string;
  /** 用于标题 `Edit molecule <n> in '<structureFieldName>'`。 */
  fieldName: string;
  /** 初值：V2000 molblock；没有坐标时由打开路径先 `set_new_coords()` 生成。 */
  molblock: string;
  /** 结构列以外的字段，供 `Keep values` 勾选。 */
  record: MoleculeRecordField[];
};

export type MoleculeRecordField = {
  /** 在整行里的列下标（写回时按它落位）。 */
  index: number;
  name: string;
  value: string;
};

export type MoleculeEditAction = "replace" | "add";

/** 归一化后的结构（RDKit `{smiles, molblock}`）。 */
export type MoleculeStructure = {
  smiles: string;
  molblock: string;
};

export type MoleculeEditDraft = {
  snapshot: MoleculeSnapshot;
  /** 画布当前导出的 molblock。 */
  molblock: string;
  /** 画布当前对应的 SMILES（展示用，可空：还没归一化）。 */
  smiles: string | null;
  /** 要保留的 `record` 下标集合；默认空（上游口径）。 */
  keep: number[];
  error: MoleculeEditError | null;
};

export type MoleculeEditError = "empty_structure" | "invalid_structure";

export type MoleculeCommit = {
  action: MoleculeEditAction;
  rowIndex: number;
  column: string;
  structure: MoleculeStructure;
  /** 实际保留的字段（按原行下标升序）。 */
  kept: MoleculeRecordField[];
};

export type SubmitResult =
  | { ok: true; commit: MoleculeCommit }
  | { ok: false; error: MoleculeEditError };

/** 上游文案，供 UI 直接展示，避免各端各写一套。 */
export const MOLECULE_EDIT_COPY = {
  emptyStructure: "Draw a valid structure first.",
  invalidStructure: "Draw a valid structure first.",
  keepHint:
    "Unticked values are left out of the saved molecule, because they may not describe the new structure.",
  submitReplace: "Save changes",
  submitAdd: "Add as new molecule",
  keepAll: "Keep all",
} as const;

/** V2000 / V3000 判定。Ketcher 导出固定 V2000，V3000 只作兼容放行。 */
export function molblockVersion(molblock: string): "v2000" | "v3000" | null {
  const counts = molblock.split(/\r?\n/)[3] ?? "";
  if (counts.includes("V3000")) return "v3000";
  if (counts.includes("V2000")) return "v2000";
  return null;
}

/**
 * 维度标记：molfile 第二行（0 基第 1 行）末尾是 `2D` / `3D`。
 * 3D 视图的可用性就靠这一位 + 原子坐标，不靠文件名。
 */
export function molblockDimensionality(molblock: string): "2D" | "3D" | null {
  const header = molblock.split(/\r?\n/)[1] ?? "";
  if (header.includes("3D")) return "3D";
  if (header.includes("2D")) return "2D";
  return null;
}

/** molblock 是否带 2D 坐标（有坐标才能直接给 Ketcher 回填，不必重算）。 */
export function molblockHas2dCoords(molblock: string): boolean {
  const lines = molblock.split(/\r?\n/);
  const counts = lines[3] ?? "";
  if (!counts.includes("V2000")) return false;
  const atomCount = Number.parseInt(counts.slice(0, 3).trim(), 10);
  if (!Number.isFinite(atomCount) || atomCount <= 0) return false;
  for (let i = 4; i < 4 + atomCount; i += 1) {
    const line = lines[i] ?? "";
    const x = Number.parseFloat(line.slice(0, 10));
    const y = Number.parseFloat(line.slice(10, 20));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (x !== 0 || y !== 0) return true;
  }
  return false;
}

/** 打开：默认 `keep` 为空（上游「默认全部不勾」）。 */
export function createMoleculeDraft(
  snapshot: MoleculeSnapshot,
  options: { smiles?: string | null; keep?: number[] } = {},
): MoleculeEditDraft {
  return {
    snapshot,
    molblock: snapshot.molblock,
    smiles: options.smiles ?? null,
    keep: [...(options.keep ?? [])].sort((a, b) => a - b),
    error: null,
  };
}

/** 画布变化：同步 molblock / smiles，清掉上一次的错误。 */
export function setDraftMolblock(
  draft: MoleculeEditDraft,
  molblock: string,
  smiles: string | null = null,
): MoleculeEditDraft {
  return { ...draft, molblock, smiles, error: null };
}

export function toggleKeepField(draft: MoleculeEditDraft, index: number): MoleculeEditDraft {
  const exists = draft.keep.includes(index);
  const keep = exists ? draft.keep.filter((value) => value !== index) : [...draft.keep, index];
  keep.sort((a, b) => a - b);
  return { ...draft, keep };
}

/** `Keep all`：勾满所有可保留字段。 */
export function keepAllFields(draft: MoleculeEditDraft): MoleculeEditDraft {
  return { ...draft, keep: draft.snapshot.record.map((field) => field.index).sort((a, b) => a - b) };
}

/** `Untick all`（上游默认态的反向入口）。 */
export function keepNoFields(draft: MoleculeEditDraft): MoleculeEditDraft {
  return { ...draft, keep: [] };
}

/**
 * 提交：先归一化（RDKit），再产出 `replace` / `add` 的提交对象。
 *
 * `normalize` 由调用方注入（浏览器里是 `normalizeStructure(rdkit, molblock)`），
 * 这样这一层完全可测。空结构 → `empty_structure`；解析失败 → `invalid_structure`。
 */
export function submitMoleculeEdit(
  draft: MoleculeEditDraft,
  action: MoleculeEditAction,
  normalize: (molblock: string) => MoleculeStructure | null,
): SubmitResult {
  const source = draft.molblock.trim();
  if (!source) return { ok: false, error: "empty_structure" };

  let structure: MoleculeStructure | null = null;
  try {
    structure = normalize(source);
  } catch {
    structure = null;
  }
  if (!structure || !structure.smiles.trim()) return { ok: false, error: "invalid_structure" };

  const kept = draft.snapshot.record
    .filter((field) => draft.keep.includes(field.index))
    .sort((a, b) => a.index - b.index);

  return {
    ok: true,
    commit: {
      action,
      rowIndex: draft.snapshot.rowIndex,
      column: draft.snapshot.column,
      structure,
      kept,
    },
  };
}

/**
 * 写回表格行。
 *
 * - `replace`：原地替换该行结构列，`kept` 里的字段按原下标覆盖，未勾的字段**保持原值**
 *   （原地改结构不该顺手清掉用户数据；上游的「不保留」语义作用于**新增**行）；
 * - `add`：追加一行，只有结构列与 `kept` 字段有值，其余留空 —— 这正是
 *   "Unticked values are left out of the saved molecule" 的落点。
 *
 * 返回新数组，不修改入参（React 侧可以直接 setState）。
 */
export function applyMoleculeCommit(
  rows: readonly (readonly string[])[],
  commit: MoleculeCommit,
  columnIndex: number,
): string[][] {
  const next = rows.map((row) => [...row]);
  if (commit.action === "replace") {
    const row = next[commit.rowIndex];
    if (!row) return next;
    row[columnIndex] = commit.structure.smiles;
    for (const field of commit.kept) row[field.index] = field.value;
    return next;
  }

  const width = next.reduce((max, row) => Math.max(max, row.length), 0);
  const appended = new Array<string>(Math.max(width, columnIndex + 1)).fill("");
  appended[columnIndex] = commit.structure.smiles;
  for (const field of commit.kept) if (field.index < appended.length) appended[field.index] = field.value;
  next.push(appended);
  return next;
}

/**
 * 保存文件名：`molecule-<uuid8>.mol`。
 *
 * 上游绘制结果是 `.smi`（`crypto.randomUUID().slice(0,8)` + `.smi`，INV-01 E8）；
 * 本卡按需求改为落 `.mol`（带 2D 坐标的标准 molfile），SMILES 另存展示字段。
 * 扩展名换了，命名形状保持一致。
 */
export function moleculeFileNameFor(format: MolecularFormat, token: string): string {
  const suffix = token.replace(/[^A-Za-z0-9]/g, "").slice(0, 8) || "00000000";
  return `molecule-${suffix}.${format}`;
}

/** 从 `.mol` / `.sdf` 文本里切出第一条记录（Ketcher 只吃单分子 molblock）。 */
export function firstMolrecord(text: string): string {
  const normalized = text.replace(/\r\n/g, "\n");
  const end = normalized.indexOf("$$$$");
  const record = end >= 0 ? normalized.slice(0, end) : normalized;
  return record.trimEnd();
}
