import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { decodeTable } from "../../src/lib/data/table-decode";
import { assertManifestConsistent, buildManifest, type RunManifestV1 } from "../../src/lib/runs/manifest";
import { FIDELITY_FIXTURES } from "../fixtures/upload-fidelity";

/**
 * Anchor A6 — two chains must agree on the shape of the same bytes.
 *
 * Chain 1: bytes → `decodeTable` → rows/cols (what the reader and the drive see).
 * Chain 2: `projectFile.profileJson` → `manifest.inputs[{ rows, cols }]`.
 *
 * The W4 failure this prevents is a report built from one table while the
 * manifest (or the drive) describes another. Fixtures come from
 * `tests/fixtures/upload-fidelity` so the bytes are the archived ones, not a
 * paraphrasal.
 */

const SHA = "b".repeat(64);

function manifestFor(fixture: (typeof FIDELITY_FIXTURES)[number], override?: { rows: number; cols: number }): RunManifestV1 {
  const table = decodeTable(fixture.bytes);
  return buildManifest({
    engine: { name: "table-reader", version: "1" },
    inputs: [
      {
        name: fixture.name,
        sha256: SHA,
        rows: override?.rows ?? table.rows.length,
        cols: override?.cols ?? table.headers.length,
        profile: { rows: table.rows.length, cols: table.headers.length },
      },
    ],
  });
}

describe("anchor A6: decoded rows/cols feed manifest.inputs", () => {
  for (const fixture of FIDELITY_FIXTURES) {
    it(`${fixture.name}: the two chains agree (${fixture.expect.rows}×${fixture.expect.cols})`, () => {
      assert.deepEqual(assertManifestConsistent(manifestFor(fixture)), []);
    });
  }

  it("a manifest that says one row more than the decoder is refused", () => {
    const problems = assertManifestConsistent(
      manifestFor(FIDELITY_FIXTURES[0], { rows: FIDELITY_FIXTURES[0].expect.rows + 1, cols: 3 }),
    ).join("\n");
    assert.match(problems, /rows=7 与 profile\.rows=6 不一致/);
  });

  it("a manifest built from quoted/CRLF bytes still agrees (no row inflation)", () => {
    const quoted = FIDELITY_FIXTURES[1];
    const table = decodeTable(quoted.bytes);
    assert.equal(table.rows.length, 2, "the quoted comma and the trailing empty cell are not rows");
    assert.deepEqual(assertManifestConsistent(manifestFor(quoted)), []);
  });
});
