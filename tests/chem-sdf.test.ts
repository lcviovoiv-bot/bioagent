import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseSdf, sdfToTable } from "../src/lib/chem/sdf";

const SAMPLE = `Aspirin
  Mrv  1119 2D

  3  2  0  0  0  0            999 V2000
    0.0000    0.0000    0.0000 C   0  0
    1.2990    0.7500    0.0000 O   0  0
    2.5981    0.0000    0.0000 C   0  0
  1  2  1  0
  2  3  1  0
M  END
> <ID>
CHEMBL25
> <SMILES>
CC(=O)Oc1ccccc1C(=O)O
> <MW>
180.16

$$$$
Caffeine
  Mrv  1119 2D

  1  0  0  0  0  0            999 V2000
    0.0000    0.0000    0.0000 C   0  0
M  END
> <ID>
CHEMBL113
> <MW>
194.19

$$$$
`;

describe("SDF parsing", () => {
  it("splits records on the $$$$ separator and keeps the molblock", () => {
    const records = parseSdf(SAMPLE);
    assert.equal(records.length, 2);
    assert.equal(records[0]?.name, "Aspirin");
    assert.equal(records[1]?.name, "Caffeine");
    assert.ok(records[0]?.molblock.includes("M  END"));
    assert.ok(!records[0]?.molblock.includes("$$$$"));
  });

  it("reads > <FIELD> data fields, including multi-line handling", () => {
    const records = parseSdf(SAMPLE);
    assert.equal(records[0]?.props.get("ID"), "CHEMBL25");
    assert.equal(records[0]?.props.get("SMILES"), "CC(=O)Oc1ccccc1C(=O)O");
    assert.equal(records[0]?.props.get("MW"), "180.16");
    assert.equal(records[1]?.props.get("MW"), "194.19");
  });

  it("builds the Name plus fields table upstream shows", () => {
    const table = sdfToTable(parseSdf(SAMPLE));
    assert.deepEqual(table.columns, ["Name", "ID", "SMILES", "MW"]);
    assert.equal(table.omittedColumnCount, 0);
    assert.deepEqual(table.rows[0], ["Aspirin", "CHEMBL25", "CC(=O)Oc1ccccc1C(=O)O", "180.16"]);
    assert.deepEqual(table.rows[1], ["Caffeine", "CHEMBL113", "", "194.19"]);
  });

  it("caps the column count at 100 and reports the remainder", () => {
    const fields = Array.from({ length: 130 }, (_, i) => `> <F${i}>\nv${i}`).join("\n");
    const text = `Big\n\n\n  1  0  0  0  0  0            999 V2000\n    0.0000    0.0000    0.0000 C   0  0\nM  END\n${fields}\n\n$$$$\n`;
    const table = sdfToTable(parseSdf(text));
    assert.equal(table.columns.length, 100);
    // 100 columns include `Name`, so 99 fields are kept out of 130.
    assert.equal(table.omittedColumnCount, 31);
    assert.equal(table.columns[0], "Name");
    assert.equal(table.columns[1], "F0");
  });

  it("returns an empty list for blank input", () => {
    assert.deepEqual(parseSdf(""), []);
    assert.deepEqual(sdfToTable([]), { columns: ["Name"], rows: [], omittedColumnCount: 0 });
  });
});
