/**
 * 分子文件格式登记表（对齐上游 `module-63059` 的 `formatOf` / `labelOf`）。
 *
 * 上游证据（INV-01 §2.3b）：
 *
 *   formatOf(name): .pdbqt .pdb .mmcif .cif .sdf .mol .mmtf .mol2 → 8 种，其它 null
 *   load()        : mmtf 走 `res.arrayBuffer()`，其余走 `res.text()`
 *   labelOf()     : PDB / PDBQT / mmCIF / SDF / MOL / MMTF / MOL2 的人读名称
 *
 * 我方额外把 `.smi` / `.smiles` 纳入「可编辑分子文件」集合：上游把绘制结果落盘
 * 成 `.smi`（`molecule-<uuid8>.smi`，INV-01 §2.3c E8），所以这两个后缀必须能被
 * 编辑器识别，否则「画完的文件打不开」。
 *
 * 这里只做**文件名 → 格式**的判定，不读字节、不解析结构。
 */

/** 上游 8 种 + SMILES 两种。 */
export const MOLECULAR_FORMATS = [
  "pdbqt",
  "pdb",
  "mmcif",
  "cif",
  "sdf",
  "mol",
  "mmtf",
  "mol2",
  "smi",
  "smiles",
] as const;

export type MolecularFormat = (typeof MOLECULAR_FORMATS)[number];

/** 二进制（只能按 arrayBuffer 读）的格式；上游只有 mmtf。 */
const BINARY_FORMATS: ReadonlySet<MolecularFormat> = new Set(["mmtf"]);

/** 人读名称，逐字对齐上游 `labelOf()`。 */
const FORMAT_LABELS: Record<MolecularFormat, string> = {
  pdbqt: "PDBQT",
  pdb: "PDB",
  mmcif: "mmCIF",
  cif: "CIF",
  sdf: "SDF",
  mol: "MOL",
  mmtf: "MMTF",
  mol2: "MOL2",
  smi: "SMILES",
  smiles: "SMILES",
};

/** 末尾扩展名（小写、不含点）。没有扩展名返回空串。 */
export function fileExtension(name: string): string {
  const base = name.replace(/\\/g, "/").split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

/** 文件名是否是分子文件；是则返回格式，否则 null（对齐上游 `formatOf`）。 */
export function molecularFormatOf(name: string): MolecularFormat | null {
  const ext = fileExtension(name);
  return (MOLECULAR_FORMATS as readonly string[]).includes(ext) ? (ext as MolecularFormat) : null;
}

export function isMolecularFileName(name: string): boolean {
  return molecularFormatOf(name) !== null;
}

export function molecularFormatLabel(format: MolecularFormat): string {
  return FORMAT_LABELS[format];
}

/** `text` 走 `res.text()`，`arraybuffer` 走 `res.arrayBuffer()`。 */
export function molecularReadMode(format: MolecularFormat): "text" | "arraybuffer" {
  return BINARY_FORMATS.has(format) ? "arraybuffer" : "text";
}

/**
 * 编辑器可打开的扩展名（含点），用于 `<input accept>` 与上传校验。
 *
 * 与上游 `formatOf` 的唯一差异：多了 `.smi` / `.smiles`。
 */
export const MOLECULE_FILE_EXTENSIONS = MOLECULAR_FORMATS.map((format) => `.${format}`);

/** `<input type="file" accept>` 的值。 */
export const MOLECULE_UPLOAD_ACCEPT = MOLECULE_FILE_EXTENSIONS.join(",");

/**
 * 上传白名单判定（**只做文件名层**）。
 *
 * 全局上传白名单在 `src/lib/uploads/**`（归 A06），不在本 Agent 的写入边界内；
 * 那里目前只放行首期扩展名，`.mol` 会被 400 拒绝。本函数是给上传侧调用的
 * 现成判据 —— 接线只需一行：
 *
 *   if (!allowedByFirstWave(name) && !isMoleculeFileExtension(name)) reject();
 *
 * 该最小改动的具体位置见交付说明的「需 INT/A06 联调」一节。
 */
export function isMoleculeFileExtension(name: string): boolean {
  return isMolecularFileName(name);
}
