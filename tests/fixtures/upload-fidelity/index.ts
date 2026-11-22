/**
 * Byte-level fixtures for the upload-fidelity regression (P0-1).
 *
 * Stored as base64 constants, not as files on disk: `.gitattributes` normalises
 * line endings on checkout, which would silently turn sample B's CRLF into LF
 * and sample C's embedded CRLF into LF — the two things these fixtures exist to
 * prove. Decoding in code keeps the bytes identical on every platform.
 *
 * Anchors come from the dual-site archive (`双站功能实测`):
 *   A 89 B  sha256 f2f15fcdc8c26645f9b6e8c915a24dd19075e4bebfb8ed4e8ed5918f033506d1
 *   B 57 B  sha256 2ed2f3cac3148c749d5f31807ff47a6361211e70a99c53c56a7f17b43b25f5c8
 *   C 42 B  BOM + semicolons + a newline inside a quoted field (no archived hash)
 */

export type FidelityFixture = {
  name: string;
  sha256: string;
  bytes: Buffer;
  /** Values the decoder must produce; each assertion is a pass condition in the spec. */
  expect: {
    rows: number;
    cols: number;
    delimiter: "," | "\t" | ";";
    lineEnding: "\n" | "\r\n";
    bom: boolean;
    /** `[rowIndex, colIndex, value]` with 0-based data rows (header excluded). */
    cells?: Array<[number, number, string]>;
    headers: string[];
  };
};

const decode = (b64: string) => Buffer.from(b64, "base64");

export const SAMPLE_A: FidelityFixture = {
  name: "audit_missing_1120.csv",
  sha256: "f2f15fcdc8c26645f9b6e8c915a24dd19075e4bebfb8ed4e8ed5918f033506d1",
  bytes: decode(
    "c2FtcGxlLGdyb3VwLHZhbHVlCnMxLE5vcnRoLDEwCnMyLE5vcnRoLApzMyxOb3J0aCwxNApzNCxTb3V0aCwyMQpzNSxTb3V0aCwyNwpzNixTb3V0aCwzMAo=",
  ),
  expect: {
    rows: 6,
    cols: 3,
    delimiter: ",",
    lineEnding: "\n",
    bom: false,
    headers: ["sample", "group", "value"],
    cells: [
      [0, 0, "s1"],
      [1, 2, ""],
      [5, 2, "30"],
    ],
  },
};

export const SAMPLE_B: FidelityFixture = {
  name: "audit_quoted_1120.csv",
  sha256: "2ed2f3cac3148c749d5f31807ff47a6361211e70a99c53c56a7f17b43b25f5c8",
  bytes: decode(
    "aWQsbGFiZWwsdmFsdWUNCnExLCJhbHBoYSxiZXRhIiw3DQpxMiwidHdvICIicXVvdGVzIiIiLA0K",
  ),
  expect: {
    rows: 2,
    cols: 3,
    delimiter: ",",
    lineEnding: "\r\n",
    bom: false,
    headers: ["id", "label", "value"],
    cells: [
      [0, 1, "alpha,beta"],
      [1, 1, 'two "quotes"'],
      [1, 2, ""],
    ],
  },
};

export const SAMPLE_C: FidelityFixture = {
  name: "qa_semicolon_bom_v17.csv",
  sha256: "348facdf6e2e83204b81869501dd0bfd9ccaac3095a5679f680ab1a23efb03f9",
  bytes: decode("77u/aWQ7bm90ZTt2DQp1MTsibGluZTENCmxpbmUyIjsxDQp1Mjs7MA0K"),
  expect: {
    rows: 2,
    cols: 3,
    delimiter: ";",
    lineEnding: "\r\n",
    bom: true,
    headers: ["id", "note", "v"],
    cells: [
      [0, 1, "line1\r\nline2"],
      [1, 1, ""],
    ],
  },
};

export const FIDELITY_FIXTURES = [SAMPLE_A, SAMPLE_B, SAMPLE_C];
