/**
 * 表格里的分子结构列嗅探（CH-1 前半截）。
 *
 * 上游（chunks/9114）在 `Structures` 控件里给了「主列 + 附加列」两档选择，
 * 未选择时按列名与内容嗅探。这里只复刻「列是哪一列」这一层判断：
 * 不做化学解析、不校验价键、不判断结构合法 —— 那些事留给后续接入的渲染器。
 *
 * 判据优先级（与 SPEC-20261125-chemistry-ui.md 一致）：
 *   1. 列名：smiles / canonical_smiles / isomeric_smiles / molblock /
 *      structure / scaffold / R 基团列（`r1`、`r2` …）。
 *   2. 值形态：采样前 20 个非空值，命中率 ≥ 60% 才算。
 * 列名命中时不再看值；否则按值形态判定。
 */

/** 单个结构值的最大长度；超过这个长度按普通文本处理。 */
export const STRUCTURE_VALUE_MAX_LENGTH = 256;

/** 值形态判定需要采样的非空行数。 */
export const STRUCTURE_VALUE_SAMPLE_SIZE = 20;

/** 值形态命中率下限（0–1）。 */
export const STRUCTURE_VALUE_MIN_HIT_RATE = 0.6;

const STRUCTURE_COLUMN_NAME = /^(?:smiles|canonical_smiles|isomeric_smiles|molblock|structure|scaffold|r\d+)$/;

/**
 * SMILES 允许出现的字符集（含括号、环闭合数字、键符号、电荷、手性标记，
 * 以及 `*` —— Markush / R 基 / 聚合物的连接点）。
 *
 * `*` 必须放行：上游的结构列嗅探只看列名后缀、不看值（INV-01 E7），含 `*`
 * 的结构在商业版照常进渲染器。这里的字符集若不含 `*`，按值嗅探会先把整列
 * 判成普通文本，根本走不到渲染器。
 */
const STRUCTURE_VALUE_CHARS = /^[A-Za-z0-9@+\-\[\]()=#$:\/\\.%*]+$/;

/** 原子字母：有机子集常见元素，大小写都认（芳香族小写）。 */
const ATOM_LETTER = /[BCNOPSFIbcnops]/g;

export type StructureColumnReason = "by_name" | "by_value" | "none";

export type StructureColumnDetection = {
  /** 主结构列；没有命中时为 null。 */
  primary: string | null;
  /** 其余命中列，保持原列顺序；不含 primary。 */
  extras: string[];
  reason: StructureColumnReason;
};

/** 列名归一化：大小写、空格、连字符都不参与比较（`Canonical SMILES` → `canonical_smiles`）。 */
export function normalizeStructureColumnName(name: string): string {
  return name.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

/** 列名是否直接声明自己是结构列。 */
export function isStructureColumnName(name: string): boolean {
  return STRUCTURE_COLUMN_NAME.test(normalizeStructureColumnName(name));
}

/**
 * 单个值是否「长得像」结构字符串。
 *
 * 刻意宽松：用于决定要不要尝试渲染，而不是判定化学合法性。渲染器仍会
 * 对非法结构返回 null，单元格随后退化为文本。
 */
export function looksLikeStructureValue(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  const value = raw.trim();
  if (!value || value.length > STRUCTURE_VALUE_MAX_LENGTH) return false;
  if (!STRUCTURE_VALUE_CHARS.test(value)) return false;

  const atomLetters = value.match(ATOM_LETTER)?.length ?? 0;
  if (atomLetters < 2) return false;

  const digitCount = value.match(/\d/g)?.length ?? 0;
  const hasRingClosure = digitCount >= 2;
  const hasMultipleBond = value.includes("=") || value.includes("#");
  return hasRingClosure || hasMultipleBond || value.length >= 8;
}

type Cell = string | number | null | undefined;

function asText(cell: Cell): string {
  return cell == null ? "" : String(cell).trim();
}

function columnLooksLikeStructure(rows: Cell[][], columnIndex: number): boolean {
  let sampled = 0;
  let hits = 0;
  for (const row of rows) {
    if (sampled >= STRUCTURE_VALUE_SAMPLE_SIZE) break;
    const text = asText(row?.[columnIndex]);
    if (!text) continue;
    sampled += 1;
    if (looksLikeStructureValue(text)) hits += 1;
  }
  if (sampled === 0) return false;
  return hits / sampled >= STRUCTURE_VALUE_MIN_HIT_RATE;
}

/**
 * 从一组列名与数据行里找出结构化列。
 *
 * `rows` 是数据行（不含表头）；列与行按下标对齐。
 */
export function detectStructureColumns(columns: string[], rows: Cell[][]): StructureColumnDetection {
  if (columns.length === 0) {
    return { primary: null, extras: [], reason: "none" };
  }

  const byName = columns
    .map((column, index) => (isStructureColumnName(column) ? index : -1))
    .filter((index) => index >= 0);

  if (byName.length > 0) {
    return {
      primary: columns[byName[0]],
      extras: byName.slice(1).map((index) => columns[index]),
      reason: "by_name",
    };
  }

  const byValue: number[] = [];
  for (let index = 0; index < columns.length; index += 1) {
    if (columnLooksLikeStructure(rows, index)) byValue.push(index);
  }

  if (byValue.length === 0) {
    return { primary: null, extras: [], reason: "none" };
  }

  return {
    primary: columns[byValue[0]],
    extras: byValue.slice(1).map((index) => columns[index]),
    reason: "by_value",
  };
}
