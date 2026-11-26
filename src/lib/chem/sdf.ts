/**
 * SDF reader for the file preview.
 *
 * SDF is a concatenation of molfile records separated by `$$$$`. Each record
 * starts with a title line, contains the molblock up to `M  END`, and may be
 * followed by data fields written as `> <FIELD>` (or `>  <FIELD>` / `> 1 <FIELD>`)
 * with the value on the lines after it.
 *
 * Upstream renders SDF as a table: the title becomes the `Name` column and each
 * data field becomes a column, capped at 100 columns with an
 * `omittedColumnCount` remainder. This module only does that parsing; rendering
 * stays in the preview component.
 */

export type SdfRecord = {
  /** Title line of the record (first line of the molblock). */
  name: string;
  /** Molblock body, `M  END` included, without the `$$$$` separator. */
  molblock: string;
  /** Data fields in file order; later duplicates win, as in most readers. */
  props: Map<string, string>;
};

export type SdfTable = {
  columns: string[];
  rows: string[][];
  omittedColumnCount: number;
};

const FIELD_HEADER = /^>\s*(?:\d+\s+)?<([^>]*)>/;
const MAX_COLUMNS = 100;

export function parseSdf(text: string): SdfRecord[] {
  const records: SdfRecord[] = [];
  const chunks = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split(/^\$\$\$\$\s*$/m);
  for (const chunk of chunks) {
    const trimmed = chunk.replace(/^\n+/, "");
    if (!trimmed.trim()) continue;
    const lines = trimmed.split("\n");
    const name = (lines[0] ?? "").trim();
    const end = lines.findIndex((line) => line.trimStart().startsWith("M  END"));
    const molblock = (end >= 0 ? lines.slice(0, end + 1) : lines).join("\n").trimEnd();
    const props = new Map<string, string>();
    for (let i = (end >= 0 ? end + 1 : 1); i < lines.length; i += 1) {
      const header = FIELD_HEADER.exec(lines[i] ?? "");
      if (!header) continue;
      const field = (header[1] ?? "").trim();
      if (!field) continue;
      const value: string[] = [];
      let j = i + 1;
      for (; j < lines.length; j += 1) {
        const line = lines[j] ?? "";
        if (line === "" && value.length === 0) break;
        if (FIELD_HEADER.test(line)) break;
        if (line === "" && j + 1 < lines.length && FIELD_HEADER.test(lines[j + 1] ?? "")) break;
        value.push(line);
      }
      props.set(field, value.join("\n").trim());
      i = j - 1;
    }
    records.push({ name, molblock, props });
  }
  return records;
}

/**
 * Flatten SDF records into the `Name` + fields table upstream produces.
 * Column count is capped at 100; the remainder is reported, never silently
 * dropped.
 */
export function sdfToTable(records: SdfRecord[], maxColumns = MAX_COLUMNS): SdfTable {
  const fields: string[] = [];
  for (const record of records) {
    for (const key of record.props.keys()) if (!fields.includes(key)) fields.push(key);
  }
  const kept = fields.slice(0, Math.max(0, maxColumns - 1));
  return {
    columns: ["Name", ...kept],
    rows: records.map((record) => [record.name, ...kept.map((field) => record.props.get(field) ?? "")]),
    omittedColumnCount: fields.length - kept.length,
  };
}
