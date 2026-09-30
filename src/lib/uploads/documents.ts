/**
 * Word / Excel / PowerPoint 正文抽取（服务端）。
 *
 * 中间对话栏可以直接拖入 .docx / .xlsx / .pptx，但这些字节不是文本：模型读不懂
 * zip 容器。抽取层负责把正文变成纯文本，供 `read_uploaded_document` 工具返回。
 *
 * 与 PDF 抽取（lib/literature/pdf.ts）同款契约：
 *  - 有上限（页数 / 工作表数 / 行数 / 字符数），防止几百页的台账拖垮一轮对话；
 *  - 绝不抛出：失败返回 ok=false + 可读错误，由调用方降级成一句话；
 *  - 被截断时必须如实置 truncated=true，调用方要告知「仅前 N 页 / 前 N 张表」。
 *
 * 只支持 OOXML（.docx / .xlsx / .pptx）。旧版二进制 .doc / .xls / .ppt 是另一种
 * 格式，mammoth 与 exceljs 都读不了，扩展名白名单因此不含它们——宁可明确拒绝，
 * 也不要抽出一段乱码冒充正文。
 */

import ExcelJS from "exceljs";
import JSZip from "jszip";
import mammoth from "mammoth";

/** 与 PDF 抽取的默认截断保持一致（40k），便于工具在提示里用同一种说法。 */
export const DOC_MAX_CHARS_DEFAULT = 40_000;
export const DOC_MAX_CHARS_LIMIT = 120_000;
/** 台账类 Excel 可能有几十张表；只读前几张，避免把一轮对话塞满。 */
export const XLSX_MAX_SHEETS = 10;
export const XLSX_MAX_ROWS_PER_SHEET = 500;
/** 单表最多展示的列数：宽表（几百列）只取前若干列。 */
export const XLSX_MAX_COLS = 60;
/** 幻灯片：只读前 N 页，并限制讲者备注的长度。 */
export const PPTX_MAX_SLIDES = 60;

export type DocumentExtractResult = {
  ok: boolean;
  text: string;
  /** 因上限被截断时为 true，调用方必须如实告知用户。 */
  truncated: boolean;
  /** 人类可读的规模描述，例如「3 个工作表」「正文约 12,345 字」。 */
  detail: string;
  error?: string;
};

export function isDocxFilename(name: string): boolean {
  return /\.docx$/i.test(name.trim());
}

export function isXlsxFilename(name: string): boolean {
  return /\.xlsx$/i.test(name.trim());
}

export function isPptxFilename(name: string): boolean {
  return /\.pptx$/i.test(name.trim());
}

export function isDocumentFilename(name: string): boolean {
  return isDocxFilename(name) || isXlsxFilename(name) || isPptxFilename(name);
}

/** 人类可读的文档类型名，用于工具回执与列表标注。 */
export function documentKindLabel(name: string): string {
  if (isDocxFilename(name)) return "Word 文档";
  if (isXlsxFilename(name)) return "Excel 工作簿";
  if (isPptxFilename(name)) return "PowerPoint 演示文稿";
  return "文档";
}

/** 抽取 Word / Excel / PowerPoint 正文。绝不抛出：失败返回 ok=false + 可读错误。 */
export async function extractDocumentText(
  buf: Buffer,
  name: string,
  opts: { maxChars?: number } = {},
): Promise<DocumentExtractResult> {
  const maxChars = Math.min(Math.max(opts.maxChars ?? DOC_MAX_CHARS_DEFAULT, 1000), DOC_MAX_CHARS_LIMIT);
  if (isDocxFilename(name)) return extractDocx(buf, maxChars);
  if (isXlsxFilename(name)) return extractXlsx(buf, maxChars);
  if (isPptxFilename(name)) return extractPptx(buf, maxChars);
  return {
    ok: false,
    text: "",
    truncated: false,
    detail: "",
    error: "只支持 .docx / .xlsx / .pptx（旧版 .doc / .xls / .ppt 请先另存为新格式）",
  };
}

/** OOXML files are zip containers; a missing `PK` header means the extension lies. */
function looksLikeZip(buf: Buffer): boolean {
  return buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b;
}

/** Word：mammoth 只取正文纯文本，忽略样式与内嵌图片。 */
async function extractDocx(buf: Buffer, maxChars: number): Promise<DocumentExtractResult> {
  if (!looksLikeZip(buf)) {
    // .docx 是 zip 容器，缺少 PK 头说明扩展名与内容不符。
    return {
      ok: false,
      text: "",
      truncated: false,
      detail: "",
      error: "不是有效的 .docx 文件（缺少 zip 头，可能是改了扩展名的 .doc 或 PDF）",
    };
  }
  try {
    const result = await mammoth.extractRawText({ buffer: buf });
    const full = (result.value ?? "").replace(/\n{3,}/g, "\n\n").trim();
    if (!full) {
      return {
        ok: false,
        text: "",
        truncated: false,
        detail: "",
        error: "文档没有可抽取的正文（可能是空文档或仅含图片）",
      };
    }
    const truncated = full.length > maxChars;
    const text = truncated ? full.slice(0, maxChars) : full;
    return { ok: true, text, truncated, detail: `正文约 ${full.length.toLocaleString("en-US")} 字` };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      text: "",
      truncated: false,
      detail: "",
      error: /password|encrypt/i.test(msg) ? "文档已加密，暂不支持带密码的 Word" : `Word 解析失败：${msg}`,
    };
  }
}

/** Excel：按工作表展开为 TSV，便于模型直接看表头与样本行。 */
async function extractXlsx(buf: Buffer, maxChars: number): Promise<DocumentExtractResult> {
  if (!looksLikeZip(buf)) {
    return {
      ok: false,
      text: "",
      truncated: false,
      detail: "",
      error: "不是有效的 .xlsx 文件（缺少 zip 头，可能是改了扩展名的 .xls 或 CSV）",
    };
  }

  const workbook = new ExcelJS.Workbook();
  try {
    // exceljs ships its own `Buffer` interface (a different @types/node
    // generation), so the two Buffer types never unify. The value is a plain
    // Node Buffer at runtime; narrow the cast to the exact parameter type.
    await workbook.xlsx.load(buf as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      text: "",
      truncated: false,
      detail: "",
      error: /password|encrypt/i.test(msg) ? "工作簿已加密，暂不支持带密码的 Excel" : `Excel 解析失败：${msg}`,
    };
  }

  const sheets = workbook.worksheets.filter((s) => s.rowCount > 0);
  if (!sheets.length) {
    return { ok: false, text: "", truncated: false, detail: "", error: "工作簿里没有非空工作表" };
  }

  const blocks: string[] = [];
  let used = 0;
  let truncated = false;
  const shown = sheets.slice(0, XLSX_MAX_SHEETS);

  for (const sheet of shown) {
    const rowCount = Math.min(sheet.rowCount, XLSX_MAX_ROWS_PER_SHEET);
    if (sheet.rowCount > XLSX_MAX_ROWS_PER_SHEET) truncated = true;
    const colCount = Math.min(Math.max(sheet.columnCount, 1), XLSX_MAX_COLS);
    const lines: string[] = [`### 工作表：${sheet.name}（${sheet.rowCount} 行 × ${sheet.columnCount} 列）`];
    for (let r = 1; r <= rowCount; r++) {
      const row = sheet.getRow(r);
      const cells: string[] = [];
      for (let c = 1; c <= colCount; c++) cells.push(row.getCell(c).text ?? "");
      // 去掉行尾的空单元格，否则宽表每行都拖着一串制表符。
      while (cells.length && !cells[cells.length - 1]) cells.pop();
      lines.push(cells.join("\t"));
    }
    const block = lines.join("\n");
    if (used + block.length > maxChars) {
      const room = Math.max(maxChars - used, 0);
      if (room > 0) blocks.push(block.slice(0, room));
      truncated = true;
      break;
    }
    blocks.push(block);
    used += block.length;
  }
  if (sheets.length > XLSX_MAX_SHEETS) truncated = true;

  const text = blocks.join("\n\n").trim();
  if (!text) {
    return { ok: false, text: "", truncated: false, detail: "", error: "工作表内容为空" };
  }
  return {
    ok: true,
    text,
    truncated,
    detail: `${sheets.length} 个工作表（已展开 ${shown.length} 个）`,
  };
}

/** 从一段 DrawingML 里按段落抽出 `<a:t>` 文本运行。 */
function drawingMlParagraphs(xml: string): string[] {
  const paragraphs: string[] = [];
  // 段落是文本的自然换行边界：一个 <a:p> 对应 PPT 里的一行/一个项目符号。
  for (const para of xml.split(/<a:p[\s>]/).slice(1)) {
    const runs = [...para.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)].map((m) => m[1]);
    const text = decodeXmlEntities(runs.join("")).replace(/\s+/g, " ").trim();
    if (text) paragraphs.push(text);
  }
  return paragraphs;
}

/** OOXML 文本节点里的实体；`&amp;` 必须最后解码，否则 `&amp;lt;` 会错解成 `<`。 */
function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");
}

/** PowerPoint：按页展开标题/正文，附带讲者备注（方案讲解常写在备注里）。 */
async function extractPptx(buf: Buffer, maxChars: number): Promise<DocumentExtractResult> {
  if (!looksLikeZip(buf)) {
    return {
      ok: false,
      text: "",
      truncated: false,
      detail: "",
      error: "不是有效的 .pptx 文件（缺少 zip 头，可能是改了扩展名的 .ppt）",
    };
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buf);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      text: "",
      truncated: false,
      detail: "",
      error: /password|encrypt/i.test(msg) ? "演示文稿已加密，暂不支持带密码的 PPT" : `PPT 解析失败：${msg}`,
    };
  }

  // 只认幻灯片本体，排除 notesSlide/母版/版式等同名目录。
  const slidePaths = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p))
    .sort((a, b) => slideNumber(a) - slideNumber(b));
  if (!slidePaths.length) {
    return {
      ok: false,
      text: "",
      truncated: false,
      detail: "",
      error: "演示文稿里没有可读的幻灯片（可能是空文件或已损坏）",
    };
  }

  const shown = slidePaths.slice(0, PPTX_MAX_SLIDES);
  const blocks: string[] = [];
  let used = 0;
  let truncated = slidePaths.length > PPTX_MAX_SLIDES;

  for (const path of shown) {
    const xml = await zip.file(path)!.async("string");
    const lines = drawingMlParagraphs(xml);

    const notesPath = `ppt/notesSlides/notesSlide${slideNumber(path)}.xml`;
    const notesFile = zip.file(notesPath);
    if (notesFile) {
      const notesXml = await notesFile.async("string");
      // 备注页里第 2 个占位符是「幻灯片图片」，其文本就是页码；页码不是内容。
      const notes = drawingMlParagraphs(notesXml).filter((p) => !/^\d+$/.test(p));
      if (notes.length) lines.push(`（备注）${notes.join(" ")}`);
    }

    const block = [`### 第 ${slideNumber(path)} 页`, ...(lines.length ? lines : ["（本页无文本，可能只有图片）"])].join("\n");
    if (used + block.length > maxChars) {
      const room = Math.max(maxChars - used, 0);
      if (room > 0) blocks.push(block.slice(0, room));
      truncated = true;
      break;
    }
    blocks.push(block);
    used += block.length;
  }

  const text = blocks.join("\n\n").trim();
  if (!text) {
    return { ok: false, text: "", truncated: false, detail: "", error: "幻灯片内容为空" };
  }
  return {
    ok: true,
    text,
    truncated,
    detail: `${slidePaths.length} 页幻灯片（已展开 ${shown.length} 页）`,
  };
}

function slideNumber(path: string): number {
  return Number(/slide(\d+)\.xml$/.exec(path)?.[1] ?? 0);
}
