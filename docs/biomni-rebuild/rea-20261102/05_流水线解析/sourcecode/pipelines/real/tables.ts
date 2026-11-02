import { RunnerUserError } from "@/lib/pipelines/real/types";

export type Table = { header: string[]; rows: string[][] };

export function parseTable(text: string): Table {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !l.startsWith(">"));
  if (!lines.length) throw new RunnerUserError("表格是空的");
  const rows = lines.map((l) => l.split(/\t|,/).map((c) => c.trim().replace(/^"|"$/g, "")));
  const width = Math.max(...rows.map((r) => r.length));
  return {
    header: rows[0].map((h) => h.trim()),
    rows: rows.slice(1).filter((r) => r.some((c) => c !== "")).map((r) => {
      const copy = r.slice(0, width);
      while (copy.length < width) copy.push("");
      return copy;
    }),
  };
}

export function headerIndex(header: string[], names: string[]): number {
  const lower = header.map((h) => h.toLowerCase());
  for (const name of names) {
    const i = lower.findIndex((h) => h === name || h.includes(name));
    if (i >= 0) return i;
  }
  return -1;
}

export function readMatrix(text: string): { rowIds: string[]; colIds: string[]; values: number[][] } {
  const table = parseTable(text);
  if (table.header.length < 2 || table.rows.length < 2) {
    throw new RunnerUserError("矩阵至少需要 1 个标识列、2 个样本列和 2 行");
  }
  const colIds = table.header.slice(1);
  const rowIds: string[] = [];
  const values: number[][] = [];
  for (const row of table.rows) {
    if (!row[0]) continue;
    rowIds.push(row[0]);
    values.push(colIds.map((_, j) => {
      const n = Number(row[j + 1]);
      return Number.isFinite(n) ? n : 0;
    }));
  }
  if (rowIds.length < 2) throw new RunnerUserError("矩阵有效行不足");
  return { rowIds, colIds, values };
}

export function readFasta(text: string): { id: string; seq: string }[] {
  const records: { id: string; seq: string }[] = [];
  let id = "";
  let seq: string[] = [];
  const flush = () => {
    if (id && seq.length) records.push({ id, seq: seq.join("").replace(/\s+/g, "").toUpperCase() });
  };
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith(">")) {
      flush();
      id = trimmed.slice(1).split(/\s+/)[0] || "seq";
      seq = [];
    } else if (!trimmed.startsWith("#")) {
      if (!id) {
        id = "seq";
      }
      seq.push(trimmed);
    }
  }
  flush();
  if (!records.length) throw new RunnerUserError("没有读到 FASTA 序列。请上传以 > 开头的序列，或纯序列文本。");
  return records;
}

export function findInput(inputs: Map<string, string>, names: string[]): { name: string; text: string } | null {
  const entries = [...inputs.entries()];
  for (const wanted of names) {
    const hit = entries.find(([name]) => name.toLowerCase() === wanted.toLowerCase());
    if (hit) return { name: hit[0], text: hit[1] };
  }
  for (const wanted of names) {
    const hit = entries.find(([name]) => name.toLowerCase().includes(wanted.toLowerCase()));
    if (hit) return { name: hit[0], text: hit[1] };
  }
  return null;
}

export function requireInput(inputs: Map<string, string>, names: string[], hint: string): { name: string; text: string } {
  const found = findInput(inputs, names);
  if (!found) throw new RunnerUserError(hint);
  return found;
}

export function tsv(header: string[], rows: (string | number)[][]): string {
  const body = rows.map((r) => r.map((c) => String(c)).join("\t")).join("\n");
  return `${header.join("\t")}\n${body}\n`;
}

export function xml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
