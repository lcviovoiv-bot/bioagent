import * as XLSX from "xlsx";

export const EXCEL_ROWS_PER_DOC = 400;
export const EXCEL_ROW_WARN = 500;
export const MAX_EXCEL_DATA_ROWS = 20_000;

function cellText(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return String(value).replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

function looksAladdin(name: string): boolean {
  return /阿拉丁|aladdin/i.test(name);
}

function ensureAladdinBrand(header: string[], data: string[][]): { header: string[]; data: string[][] } {
  const idx = header.findIndex((h) => h === "品牌" || h.toLowerCase() === "brand");
  if (idx < 0) {
    return { header: ["品牌", ...header], data: data.map((r) => ["阿拉丁", ...r]) };
  }
  return {
    header,
    data: data.map((r) => {
      const copy = [...r];
      copy[idx] = copy[idx] || "阿拉丁";
      return copy;
    }),
  };
}

function padRow(row: unknown[], width: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < width; i++) out.push(cellText(row[i]));
  return out;
}

function markdownTable(header: string[], rows: string[][]): string {
  const head = `| ${header.join(" | ")} |`;
  const sep = `| ${header.map(() => "---").join(" | ")} |`;
  const body = rows.map((r) => `| ${r.join(" | ")} |`).join("\n");
  return `${head}\n${sep}\n${body}`;
}

export function excelBufferToKnowledgeDocs(
  buffer: Buffer,
  filename: string,
  opts?: { forceAladdin?: boolean; catalogTitle?: string },
): { title: string; body: string; warning?: string }[] {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
  } catch {
    throw new Error(`${filename} Excel 解析失败，请确认文件未损坏`);
  }

  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error(`${filename} 没有工作表`);
  }

  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<(string | number | Date | null)[]>(sheet, {
    header: 1,
    defval: "",
    raw: false,
  });

  const nonempty = matrix.filter((row) => row.some((c) => cellText(c) !== ""));
  if (!nonempty.length) {
    throw new Error(`${filename} 首个工作表为空`);
  }

  let header = padRow(nonempty[0], Math.max(1, nonempty[0].length));
  let data = nonempty.slice(1).map((row) => padRow(row, header.length));
  const total = data.length;
  if (!total) {
    throw new Error(`${filename} 只有表头、没有数据行`);
  }

  let warning: string | undefined;
  if (total > MAX_EXCEL_DATA_ROWS) {
    data = data.slice(0, MAX_EXCEL_DATA_ROWS);
    warning = `共 ${total} 行，已截断为前 ${MAX_EXCEL_DATA_ROWS} 行`;
  } else if (total > EXCEL_ROW_WARN) {
    warning = `共 ${total} 行，已按每篇 ${EXCEL_ROWS_PER_DOC} 条拆分，避免单篇过大`;
  }

  const stem = filename.replace(/\.[^.]+$/, "") || "产品表";
  const aladdin =
    Boolean(opts?.forceAladdin) ||
    looksAladdin(filename) ||
    looksAladdin(sheetName) ||
    looksAladdin(opts?.catalogTitle || "") ||
    header.some((h) => looksAladdin(h));
  if (aladdin) {
    const branded = ensureAladdinBrand(header, data);
    header = branded.header;
    data = branded.data;
  }
  const baseTitle = opts?.catalogTitle || (aladdin ? `阿拉丁产品目录（${stem}）` : `${stem}（${sheetName}）`);
  const chunks: { title: string; body: string; warning?: string }[] = [];
  const parts = Math.max(1, Math.ceil(data.length / EXCEL_ROWS_PER_DOC));

  for (let i = 0; i < parts; i++) {
    const slice = data.slice(i * EXCEL_ROWS_PER_DOC, (i + 1) * EXCEL_ROWS_PER_DOC);
    const from = i * EXCEL_ROWS_PER_DOC + 1;
    const to = i * EXCEL_ROWS_PER_DOC + slice.length;
    const title = parts > 1 ? `${baseTitle} 第 ${i + 1}/${parts} 篇` : baseTitle;
    const meta = [
      aladdin ? "- 品牌：阿拉丁" : null,
      `- 来源文件：${filename}`,
      `- 工作表：${sheetName}`,
      `- 本篇数据行：${from}–${to} / 共 ${data.length} 行`,
      "- 用途：知识库检索。报价、库存仍以商品目录为准，禁止用本表编造价格。",
      warning ? `- 注意：${warning}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    chunks.push({
      title,
      body: `# ${title}\n\n${meta}\n\n${markdownTable(header, slice)}\n`,
      warning,
    });
  }

  return chunks;
}
