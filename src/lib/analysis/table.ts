export type Table = { header: string[]; rows: string[][] };

export function parseTable(text: string): Table {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  if (!lines.length) throw new Error("表格为空");
  const delim = lines[0].includes("\t") ? "\t" : ",";
  const parsed = lines.map((line) => line.split(delim).map((cell) => cell.trim()));
  const header = parsed[0].map((h) => h.replace(/^"|"$/g, ""));
  const rows = parsed.slice(1).filter((row) => row.some((cell) => cell !== ""));
  return { header, rows };
}

export function colIndex(header: string[], names: string[]): number {
  const lowered = header.map((h) => h.toLowerCase());
  for (const name of names) {
    const i = lowered.indexOf(name.toLowerCase());
    if (i >= 0) return i;
  }
  return -1;
}

export function numericMatrix(table: Table, idCol = 0): { ids: string[]; columns: string[]; values: number[][] } {
  const columns = table.header.slice(idCol + 1);
  if (columns.length < 1) throw new Error("矩阵至少需要一列数值");
  const ids: string[] = [];
  const values: number[][] = [];
  for (const row of table.rows) {
    if (!row[idCol]) continue;
    ids.push(row[idCol]);
    values.push(columns.map((_, j) => {
      const raw = row[idCol + 1 + j];
      const n = Number(raw);
      return Number.isFinite(n) ? n : 0;
    }));
  }
  if (ids.length < 2) throw new Error("矩阵至少需要 2 行");
  return { ids, columns, values };
}

export function toTsv(header: string[], rows: (string | number)[][]): string {
  const body = rows.map((row) => row.map((cell) => String(cell)).join("\t")).join("\n");
  return `${header.join("\t")}\n${body}\n`;
}

export type FastaRecord = { id: string; seq: string };

export function parseFasta(text: string): FastaRecord[] {
  const records: FastaRecord[] = [];
  let id = "";
  let seq: string[] = [];
  const flush = () => {
    if (id) records.push({ id, seq: seq.join("").replace(/\s+/g, "").toUpperCase() });
  };
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith(">")) {
      flush();
      id = trimmed.slice(1).split(/\s+/)[0];
      seq = [];
    } else seq.push(trimmed);
  }
  flush();
  if (!records.length) throw new Error("FASTA 为空");
  return records;
}

export function fmt(n: number, digits = 4): string {
  if (!Number.isFinite(n)) return "NA";
  if (n !== 0 && (Math.abs(n) < 1e-3 || Math.abs(n) >= 1e4)) return n.toExponential(3);
  return n.toFixed(digits);
}
