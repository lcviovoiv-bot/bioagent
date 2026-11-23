/**
 * Read-only table decoding.
 *
 * The uploader stores the user's bytes verbatim (P0-1). Everything that needs a
 * grid — profiling, the preview panel, the agent's read tool — decodes here
 * instead of rewriting the file. That is the whole point: a downloaded file must
 * be byte-identical to the upload, while a preview still shows the right columns.
 *
 * Rules that matter for the regression fixtures:
 *  - RFC 4180 quoting: `""` is a literal quote, delimiters/newlines inside quotes
 *    are field content (`q2,"two ""quotes""",` and `"line1\r\nline2"`).
 *  - The delimiter is sniffed from content, not from the extension, because a
 *    `.csv` may legitimately be semicolon-separated, and a `.tsv` uploaded before
 *    the fidelity switch may still contain commas.
 *  - Headers are returned verbatim. Renaming `id`→`sample` is what made the
 *    narrative disagree with the file the user holds.
 */

export type TableDelimiter = "," | "\t" | ";";

export const TABLE_DELIMITERS: TableDelimiter[] = [",", "\t", ";"];

export type DecodedTable = {
  delimiter: TableDelimiter;
  /** First row, verbatim (only a BOM is stripped). */
  headers: string[];
  /** Data rows; every row is always `headers.length` long. */
  rows: string[][];
  lineEnding: "\n" | "\r\n";
  bom: boolean;
  /** 1-based physical row numbers that were shorter/longer than the header. */
  rowWidthMismatch: number[];
  /** True when `maxRows` cut the file short (preview only). */
  truncated: boolean;
};

const BOM = "\uFEFF";

function detectLineEnding(text: string): "\n" | "\r\n" {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

/** Parse delimited text honouring RFC 4180 quotes. Newlines inside quotes stay in the cell. */
export function parseDelimited(text: string, delimiter: string, maxRows = Infinity): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let i = 0;
  const pushCell = () => {
    row.push(cell);
    cell = "";
  };
  const pushRow = () => {
    pushCell();
    rows.push(row);
    row = [];
  };

  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      cell += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === delimiter) {
      pushCell();
      i += 1;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      pushRow();
      i += 1;
      if (rows.length >= maxRows) return rows;
      continue;
    }
    cell += ch;
    i += 1;
  }
  if (cell.length > 0 || row.length > 0) pushRow();
  return rows;
}

/**
 * Score each candidate by "how rectangular does the first screenful look".
 * A semicolon file parsed as comma yields one wide column and a wildly unstable
 * width, so the rectangle test separates them without trusting extensions.
 */
export function sniffDelimiter(text: string): TableDelimiter {
  const probe = text.slice(0, 64 * 1024);
  let best: TableDelimiter = ",";
  let bestScore = -Infinity;
  for (const candidate of TABLE_DELIMITERS) {
    const rows = parseDelimited(probe, candidate, 20).filter((r) => r.some((c) => c.trim() !== ""));
    if (!rows.length) continue;
    const width = rows[0].length;
    if (width < 2) continue;
    const matching = rows.filter((r) => r.length === width).length;
    const score = (matching / rows.length) * 100 + Math.min(width, 40);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

export type DecodeOptions = {
  /** Stop after this many data rows (preview). */
  maxRows?: number;
  /** Force a delimiter instead of sniffing (tests, user override). */
  delimiter?: TableDelimiter;
};

export function decodeTable(input: Buffer | string, options: DecodeOptions = {}): DecodedTable {
  const text = typeof input === "string" ? input : input.toString("utf8");
  const bom = text.startsWith(BOM);
  const body = bom ? text.slice(BOM.length) : text;
  const delimiter = options.delimiter ?? sniffDelimiter(body);
  const maxRows = options.maxRows ?? Infinity;
  const parsed = parseDelimited(body, delimiter, maxRows + 1);
  const headerRow = parsed[0] ?? [];
  const width = headerRow.length;
  const rowWidthMismatch: number[] = [];
  const rows: string[][] = [];
  for (let r = 1; r < parsed.length; r += 1) {
    const raw = parsed[r];
    if (raw.length === 1 && raw[0] === "") continue;
    if (raw.length !== width) rowWidthMismatch.push(r + 1);
    const padded = raw.slice(0, width);
    while (padded.length < width) padded.push("");
    rows.push(padded);
  }
  return {
    delimiter,
    headers: headerRow,
    rows,
    lineEnding: detectLineEnding(body),
    bom,
    rowWidthMismatch,
    truncated: Number.isFinite(maxRows) && parsed.length > maxRows,
  };
}

/**
 * A field may legitimately contain a tab or a newline (it was quoted in the
 * source). Emitting it bare would shift every later column, so re-quote it.
 */
function tsvCell(value: string): string {
  if (!/[\t\n\r"]/.test(value)) return value;
  return `"${value.replace(/"/g, '""')}"`;
}

/**
 * Canonical TSV for pipeline staging only. Never written back over an upload:
 * a downstream script that hard-codes `metadata.tsv` gets a tab file, while the
 * user's own copy in the drive keeps its original bytes.
 */
export function toCanonicalTsv(table: DecodedTable): string {
  if (!table.headers.length) return "";
  const lines = [table.headers.map(tsvCell).join("\t"), ...table.rows.map((r) => r.map(tsvCell).join("\t"))];
  return `${lines.join("\n")}\n`;
}

/**
 * True when the decoded table is already canonical TSV, i.e. a staging copy
 * would be byte-identical to the upload and must be skipped.
 */
export function isCanonicalTsv(table: DecodedTable): boolean {
  return table.delimiter === "\t" && !table.bom && table.lineEnding === "\n" && table.rowWidthMismatch.length === 0;
}
