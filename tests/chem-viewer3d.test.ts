/**
 * 3D 视图的可用性契约（INV-01 E6：`viewer3d` + `unavailable3dReason`）。
 *
 * 上游的规则是「`unavailable3dReason === null` 才让 3D 档位出现」，所以这里的
 * 重点是**判定顺序**与**每条原因的可读性**，不是渲染库本身。本卡不引入 3D 库，
 * 没接入时给一句人话，UI 把档位置灰 —— 与上游缺坐标时的降级形态一致。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  molblockHas3dCoords,
  unavailable3dReason,
  viewer3dSourceFormatOf,
  type Structure3dViewer,
} from "../src/lib/chem/viewer3d";

const MOL_2D = [
  "ethanol",
  "  Mrv 2D",
  "",
  "  2  1  0  0  0  0            999 V2000",
  "   -0.7500    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    0.7500    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  1  0",
  "M  END",
].join("\n");

const MOL_3D = MOL_2D.replace("  Mrv 2D", "  Mrv 3D").replace(
  "    0.7500    0.0000    0.0000 O",
  "    0.7500    0.4200    1.3100 O",
);

const viewer: Structure3dViewer = {
  id: "fake",
  mount: () => ({ dispose() {} }),
};

describe("3D coordinate detection", () => {
  it("requires the 3D flag *and* a non-zero z column", () => {
    assert.equal(molblockHas3dCoords(MOL_3D), true);
    assert.equal(molblockHas3dCoords(MOL_2D), false);
    // 标了 3D 但 z 全是 0：仍然不是 3D，拒绝比画一张平的 3D 更诚实。
    assert.equal(molblockHas3dCoords(MOL_3D.replace(/1\.3100/, "0.0000")), false);
    assert.equal(molblockHas3dCoords(""), false);
  });
});

describe("viewer3dSourceFormatOf", () => {
  it("accepts the formats a 3D viewer can read", () => {
    for (const [name, format] of [
      ["a.mol", "mol"],
      ["a.sdf", "sdf"],
      ["a.pdb", "pdb"],
      ["a.cif", "cif"],
      ["a.mmcif", "mmcif"],
      ["a.mol2", "mol2"],
      ["a.pdbqt", "pdbqt"],
    ] as const) {
      assert.equal(viewer3dSourceFormatOf(name), format);
    }
  });

  it("rejects SMILES files (no coordinates) and non-molecular files", () => {
    assert.equal(viewer3dSourceFormatOf("molecule-1234.smi"), null);
    assert.equal(viewer3dSourceFormatOf("result.csv"), null);
  });
});

describe("unavailable3dReason", () => {
  it("returns null only when data, coordinates and a viewer all exist", () => {
    assert.equal(
      unavailable3dReason({ source: { format: "mol", data: MOL_3D }, viewer }),
      null,
    );
  });

  it("explains missing data first", () => {
    assert.match(unavailable3dReason({ viewer }) ?? "", /没有可用于 3D 视图的结构数据/);
    assert.match(
      unavailable3dReason({ source: { format: "pdb", data: "   " }, viewer }) ?? "",
      /没有可用于 3D 视图的结构数据/,
    );
  });

  it("refuses 2D-only molblocks before blaming the viewer", () => {
    assert.match(
      unavailable3dReason({ source: { format: "mol", data: MOL_2D }, viewer }) ?? "",
      /只有 2D 坐标/,
    );
  });

  it("reports the missing library when nothing is wired", () => {
    assert.match(
      unavailable3dReason({ source: { format: "mol", data: MOL_3D }, viewer: null }) ?? "",
      /3D 视图未接入/,
    );
  });

  it("reports an unsupported format when the viewer declares its formats", () => {
    const pdbOnly: Structure3dViewer = { ...viewer, id: "pdb-only", formats: ["pdb"] };
    assert.match(
      unavailable3dReason({ source: { format: "mol", data: MOL_3D }, viewer: pdbOnly }) ?? "",
      /不支持 MOL 格式/,
    );
    assert.equal(
      unavailable3dReason({ source: { format: "pdb", data: MOL_3D }, viewer: pdbOnly }),
      null,
    );
  });
});
