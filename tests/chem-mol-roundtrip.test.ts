/**
 * `.mol` 往返闭环的状态机（INV-01 D-5）。
 *
 * 覆盖上游 `ErComponent` / `ElComponent` 的每一步：
 * 打开（keep 默认空）→ 画布变化 → 勾选 Keep values → 提交（replace / add）
 * → 写回行。另含 molblock 版本 / 维度 / 2D 坐标判定与文件名形状。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MOLECULE_EDIT_COPY,
  applyMoleculeCommit,
  createMoleculeDraft,
  firstMolrecord,
  keepAllFields,
  keepNoFields,
  molblockDimensionality,
  molblockHas2dCoords,
  molblockVersion,
  moleculeFileNameFor,
  setDraftMolblock,
  submitMoleculeEdit,
  toggleKeepField,
  type MoleculeSnapshot,
  type MoleculeStructure,
} from "../src/lib/chem/mol-roundtrip";
import {
  MOLECULE_UPLOAD_ACCEPT,
  fileExtension,
  isMoleculeFileExtension,
  molecularFormatLabel,
  molecularFormatOf,
  molecularReadMode,
} from "../src/lib/chem/mol-format";

/** 一个真实形状的 V2000 molblock（乙醇，2D 坐标）。 */
const ETHANOL_V2000 = [
  "ethanol",
  "  Mrv 2D",
  "",
  "  3  2  0  0  0  0            999 V2000",
  "   -1.2990    0.7500    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    1.2990    0.7500    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  1  0",
  "  2  3  1  0",
  "M  END",
].join("\n");

const ETHANOL_3D = ETHANOL_V2000.replace(
  "    1.2990    0.7500    0.0000 O",
  "    1.2990    0.7500    0.9400 O",
).replace("  Mrv 2D", "  Mrv 3D");

const SNAPSHOT: MoleculeSnapshot = {
  rowIndex: 2,
  column: "SMILES",
  fieldName: "SMILES",
  molblock: ETHANOL_V2000,
  record: [
    { index: 0, name: "id", value: "cmp-7" },
    { index: 1, name: "name", value: "ethanol" },
    { index: 3, name: "assay", value: "0.82" },
  ],
};

/** 归一化替身：只认 molblock 里的 V2000 标记，产出固定的 smiles。 */
function normalize(smiles = "CCO") {
  return (molblock: string): MoleculeStructure | null =>
    molblock.includes("V2000") ? { smiles, molblock: ETHANOL_V2000 } : null;
}

describe("molblock inspection", () => {
  it("reads the version from the counts line", () => {
    assert.equal(molblockVersion(ETHANOL_V2000), "v2000");
    assert.equal(molblockVersion("a\nb\nc\n  0  0  0  0  0  0  0  0  0  0999 V3000"), "v3000");
    assert.equal(molblockVersion("nope"), null);
  });

  it("reads 2D / 3D from the program line", () => {
    assert.equal(molblockDimensionality(ETHANOL_V2000), "2D");
    assert.equal(molblockDimensionality(ETHANOL_3D), "3D");
    assert.equal(molblockDimensionality(""), null);
  });

  it("detects whether 2D coordinates are present", () => {
    assert.equal(molblockHas2dCoords(ETHANOL_V2000), true);
    const flat = ETHANOL_V2000.split("\n")
      .map((line, index) =>
        index >= 4 && index <= 6 ? `${" ".repeat(10)}${" ".repeat(10)}    0.0000 ${line.slice(30)}` : line,
      )
      .join("\n");
    assert.equal(molblockHas2dCoords(flat), false, "all-zero coordinates are not usable 2D layout");
    assert.equal(molblockHas2dCoords("V2000\n"), false);
  });
});

describe("draft state machine", () => {
  it("opens with an empty keep set (upstream default: nothing ticked)", () => {
    const draft = createMoleculeDraft(SNAPSHOT);
    assert.equal(draft.molblock, ETHANOL_V2000);
    assert.deepEqual(draft.keep, []);
    assert.equal(draft.error, null);
    assert.equal(draft.smiles, null);
  });

  it("keeps the caller-provided smiles on open", () => {
    const draft = createMoleculeDraft(SNAPSHOT, { smiles: "CCO", keep: [3, 0] });
    assert.equal(draft.smiles, "CCO");
    assert.deepEqual(draft.keep, [0, 3], "keep is normalised to ascending order");
  });

  it("toggles a field without duplicating it", () => {
    let draft = createMoleculeDraft(SNAPSHOT);
    draft = toggleKeepField(draft, 3);
    assert.deepEqual(draft.keep, [3]);
    draft = toggleKeepField(draft, 0);
    assert.deepEqual(draft.keep, [0, 3]);
    draft = toggleKeepField(draft, 3);
    assert.deepEqual(draft.keep, [0]);
  });

  it("supports Keep all / untick all", () => {
    let draft = keepAllFields(createMoleculeDraft(SNAPSHOT));
    assert.deepEqual(draft.keep, [0, 1, 3]);
    draft = keepNoFields(draft);
    assert.deepEqual(draft.keep, []);
  });

  it("updates the canvas molblock and clears the previous error", () => {
    const failed = { ...createMoleculeDraft(SNAPSHOT), error: "invalid_structure" as const };
    const next = setDraftMolblock(failed, ETHANOL_V2000);
    assert.equal(next.error, null);
    assert.equal(next.molblock, ETHANOL_V2000);
  });
});

describe("submit", () => {
  it("rejects an empty canvas", () => {
    const draft = setDraftMolblock(createMoleculeDraft(SNAPSHOT), "   ");
    assert.deepEqual(submitMoleculeEdit(draft, "replace", normalize()), {
      ok: false,
      error: "empty_structure",
    });
  });

  it("rejects a structure RDKit cannot parse", () => {
    const draft = setDraftMolblock(createMoleculeDraft(SNAPSHOT), "not a molblock");
    assert.deepEqual(submitMoleculeEdit(draft, "replace", normalize()), {
      ok: false,
      error: "invalid_structure",
    });
    assert.deepEqual(
      submitMoleculeEdit(draft, "add", () => {
        throw new Error("wasm boom");
      }),
      { ok: false, error: "invalid_structure" },
    );
  });

  it("commits replace with the ticked fields only, ascending by row index", () => {
    const draft = keepAllFields(setDraftMolblock(createMoleculeDraft(SNAPSHOT), ETHANOL_V2000, "CCO"));
    const result = submitMoleculeEdit(draft, "replace", normalize("CCN"));
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.commit.action, "replace");
    assert.equal(result.commit.rowIndex, 2);
    assert.equal(result.commit.column, "SMILES");
    assert.equal(result.commit.structure.smiles, "CCN");
    assert.equal(result.commit.structure.molblock.includes("V2000"), true, "saved as V2000, not .smi");
    assert.deepEqual(result.commit.kept.map((field) => field.index), [0, 1, 3]);
  });

  it("exposes the upstream copy verbatim", () => {
    assert.equal(MOLECULE_EDIT_COPY.submitReplace, "Save changes");
    assert.equal(MOLECULE_EDIT_COPY.submitAdd, "Add as new molecule");
    assert.equal(MOLECULE_EDIT_COPY.keepAll, "Keep all");
    assert.match(MOLECULE_EDIT_COPY.keepHint, /Unticked values are left out of the saved molecule/);
  });
});

describe("write-back", () => {
  const rows = [
    ["id", "name", "SMILES", "assay"],
    ["cmp-7", "ethanol", "CCO", "0.82"],
    ["cmp-8", "benzene", "c1ccccc1", "0.11"],
  ];

  it("replace updates the structure cell and leaves unticked fields untouched", () => {
    // `rows` 含表头，所以「第 2 行」在数组里是下标 2；这里用下标 1 的 cmp-7 行，
    // 与 SNAPSHOT.record 里的字段值保持一致。
    const draft = createMoleculeDraft({ ...SNAPSHOT, rowIndex: 1 }, { keep: [0] });
    const result = submitMoleculeEdit(setDraftMolblock(draft, ETHANOL_V2000), "replace", normalize("CCN"));
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const next = applyMoleculeCommit(rows, result.commit, 2);
    assert.deepEqual(next[1], ["cmp-7", "ethanol", "CCN", "0.82"]);
    assert.deepEqual(next[2], rows[2], "untouched rows keep their identity");
    assert.notEqual(next, rows, "returns a new array for React state");
    assert.notEqual(next[1], rows[1]);
  });

  it("add appends a row holding only the structure plus ticked fields", () => {
    const draft = createMoleculeDraft(SNAPSHOT, { keep: [1] });
    const result = submitMoleculeEdit(setDraftMolblock(draft, ETHANOL_V2000), "add", normalize("CCC"));
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const next = applyMoleculeCommit(rows, result.commit, 2);
    assert.equal(next.length, 4);
    assert.deepEqual(next[3], ["", "ethanol", "CCC", ""], "unticked values are left out");
  });

  it("add pads short rows to the widest row", () => {
    const result = submitMoleculeEdit(
      setDraftMolblock(createMoleculeDraft(SNAPSHOT), ETHANOL_V2000),
      "add",
      normalize("CCC"),
    );
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const next = applyMoleculeCommit([["a", "b", "c", "d"], ["e"]], result.commit, 2);
    assert.deepEqual(next[2], ["", "", "CCC", ""]);
  });
});

describe("file naming and record slicing", () => {
  it("names the saved file molecule-<uuid8>.<ext>", () => {
    assert.equal(moleculeFileNameFor("mol", "9f2c1a4e-1111-2222"), "molecule-9f2c1a4e.mol");
    assert.equal(moleculeFileNameFor("smi", "abc"), "molecule-abc.smi");
    assert.equal(moleculeFileNameFor("mol", "!!!"), "molecule-00000000.mol");
  });

  it("slices the first record out of a multi-record SDF", () => {
    const sdf = `${ETHANOL_V2000}\n$$$$\n${ETHANOL_V2000}\n$$$$\n`;
    const first = firstMolrecord(sdf);
    assert.equal(first.includes("$$$$"), false);
    assert.equal(first, ETHANOL_V2000);
    assert.equal(firstMolrecord("no-delimiter\r\n"), "no-delimiter");
  });
});

describe("molecular file formats (upload / parse whitelist)", () => {
  it("recognises every format the commercial build accepts", () => {
    for (const name of ["a.pdbqt", "a.pdb", "a.mmcif", "a.cif", "a.sdf", "a.mol", "a.mmtf", "a.mol2"]) {
      assert.equal(isMoleculeFileExtension(name), true, name);
    }
  });

  it("also accepts the SMILES files the editor itself produces", () => {
    assert.equal(molecularFormatOf("molecule-1234abcd.smi"), "smi");
    assert.equal(molecularFormatOf("molecule-1234abcd.smiles"), "smiles");
    assert.match(MOLECULE_UPLOAD_ACCEPT, /\.smi/);
    assert.match(MOLECULE_UPLOAD_ACCEPT, /\.mol2/);
  });

  it("rejects non-molecular names and extension lookalikes", () => {
    assert.equal(molecularFormatOf("result.csv"), null);
    assert.equal(molecularFormatOf("mol"), null, "no dot means no extension");
    assert.equal(molecularFormatOf(".mol"), null, "a bare dot is not an extension");
    assert.equal(molecularFormatOf("a.mol.txt"), null);
    assert.equal(fileExtension("dir.v2/file.MOL"), "mol");
  });

  it("labels formats exactly like upstream labelOf()", () => {
    assert.equal(molecularFormatLabel("pdbqt"), "PDBQT");
    assert.equal(molecularFormatLabel("mmcif"), "mmCIF");
    assert.equal(molecularFormatLabel("mol2"), "MOL2");
    assert.equal(molecularFormatLabel("smi"), "SMILES");
  });

  it("reads mmtf as bytes and everything else as text", () => {
    assert.equal(molecularReadMode("mmtf"), "arraybuffer");
    assert.equal(molecularReadMode("mol"), "text");
    assert.equal(molecularReadMode("pdb"), "text");
  });
});
