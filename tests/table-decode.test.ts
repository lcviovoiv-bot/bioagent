import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createHash } from "node:crypto";
import { decodeTable, isCanonicalTsv, sniffDelimiter, toCanonicalTsv } from "../src/lib/data/table-decode";
import { FIDELITY_FIXTURES, SAMPLE_A, SAMPLE_B, SAMPLE_C } from "./fixtures/upload-fidelity";

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

describe("table decoding (read-only)", () => {
  for (const fixture of FIDELITY_FIXTURES) {
    it(`decodes ${fixture.name} without touching its bytes`, () => {
      const table = decodeTable(fixture.bytes);

      // The fixture bytes must still hash to the archive anchor: decoding is a
      // pure read, so every assertion below can only be true if nothing rewrote.
      if (fixture.sha256) assert.equal(sha256(fixture.bytes), fixture.sha256);
      assert.equal(table.delimiter, fixture.expect.delimiter);
      assert.equal(table.lineEnding, fixture.expect.lineEnding);
      assert.equal(table.bom, fixture.expect.bom);
      assert.deepEqual(table.headers, fixture.expect.headers, "headers must be verbatim");
      assert.equal(table.rows.length, fixture.expect.rows);
      assert.equal(table.headers.length, fixture.expect.cols);
      for (const row of table.rows) assert.equal(row.length, fixture.expect.cols, "rows are padded to header width");
      for (const [r, c, value] of fixture.expect.cells ?? []) {
        assert.equal(table.rows[r][c], value, `cell ${r},${c}`);
      }
    });
  }

  it("keeps id as id (no header rewriting) and preserves the empty cell", () => {
    const table = decodeTable(SAMPLE_B.bytes);
    assert.equal(table.headers[0], "id");
    assert.notEqual(table.headers[0], "sample");
    assert.equal(table.rows[1][2], "");
  });

  it("splits a semicolon file whose field contains a CRLF", () => {
    const table = decodeTable(SAMPLE_C.bytes);
    assert.equal(table.delimiter, ";");
    assert.equal(table.rows.length, 2, "the embedded CRLF must not create a third row");
    assert.equal(table.rows[0][1], "line1\r\nline2");
    assert.equal(table.rows[1][1], "");
  });

  it("ignores the extension when sniffing: a .csv can be semicolon separated", () => {
    assert.equal(sniffDelimiter(SAMPLE_C.bytes.toString("utf8")), ";");
    assert.equal(sniffDelimiter("a,b\n1,2\n3,4\n"), ",");
    assert.equal(sniffDelimiter("a\tb\n1\t2\n"), "\t");
  });

  it("pads short rows and reports which ones were short", () => {
    const table = decodeTable("a,b,c\n1,2\n3,4,5\n");
    assert.deepEqual(table.rows[0], ["1", "2", ""]);
    assert.deepEqual(table.rowWidthMismatch, [2]);
  });

  it("canonical TSV keeps the original header names", () => {
    const tsv = toCanonicalTsv(decodeTable(SAMPLE_A.bytes));
    assert.ok(tsv.startsWith("sample\tgroup\tvalue\n"));
    assert.equal(tsv.split("\n").filter((l) => l.length > 0).length, 7);
  });

  it("canonical TSV re-quotes a cell that holds a tab, newline or quote", () => {
    // Staged copies are read by tab-splitting shell/R scripts. A bare tab inside
    // a field would silently shift every following column.
    const table = decodeTable('a,b\n"x\ty","he said ""hi""\nbye"\n');
    const tsv = toCanonicalTsv(table);
    assert.equal(tsv, 'a\tb\n"x\ty"\t"he said ""hi""\nbye"\n');
    assert.equal(decodeTable(tsv).rows[0][1], 'he said "hi"\nbye', "round-trips through the decoder");
  });

  it("isCanonicalTsv only accepts tab, no BOM, LF endings and uniform rows", () => {
    assert.equal(isCanonicalTsv(decodeTable("a\tb\n1\t2\n")), true);
    assert.equal(isCanonicalTsv(decodeTable("a,b\n1,2\n")), false, "comma");
    assert.equal(isCanonicalTsv(decodeTable("a\tb\r\n1\t2\r\n")), false, "CRLF");
    assert.equal(isCanonicalTsv(decodeTable("\uFEFFa\tb\n1\t2\n")), false, "BOM");
    assert.equal(isCanonicalTsv(decodeTable("a\tb\n1\n")), false, "ragged row");
  });
});
