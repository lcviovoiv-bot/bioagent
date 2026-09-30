import { readFile } from "fs/promises";
import { resolve, sep } from "path";
import { prisma } from "@/lib/db";
import { cleanTableText, detectTableKind } from "@/lib/data/profile";
import { latestFilesByName } from "@/lib/uploads/session";
import { isFastqFilename } from "@/lib/files";
import { extractPdfText, isPdfFilename } from "@/lib/literature/pdf";
import {
  DOC_MAX_CHARS_DEFAULT,
  DOC_MAX_CHARS_LIMIT,
  documentKindLabel,
  extractDocumentText,
  isDocumentFilename,
} from "@/lib/uploads/documents";

/**
 * Read-only data tools for 智生.
 *
 * Until now the model never saw a single byte of the user's data: the only code
 * that touched uploads was a regex-gated 「数据体检」 branch, and it fed a
 * pre-computed summary to a *separate* LLM call. So 智生 could not answer
 * 「我上传的数据是几个样本」「分组列叫什么」— it could only talk in the abstract.
 *
 * These tools give the model on-demand, read-only access to the project's
 * uploaded files. Two deliberate constraints:
 *
 *  - Only files already registered as `ProjectFile` rows of the caller's own
 *    project can be named. There is no free-form path argument, so a prompt
 *    cannot steer a read outside the user's blobs.
 *  - Reads are bounded (rows, bytes) and always return a string; a tool never
 *    throws, because a failed tool must degrade into a worse answer, not a
 *    broken turn.
 */

export const DATA_TOOL_NAMES = [
  "list_uploaded_files",
  "read_uploaded_table",
  "read_uploaded_pdf",
  "read_uploaded_document",
] as const;
export type DataToolName = (typeof DATA_TOOL_NAMES)[number];

/** Extensions whose bytes are text we can safely show the model. */
const READABLE = /\.(tsv|csv|txt|json|md|yaml|yml)$/i;
export const PREVIEW_DEFAULT_ROWS = 20;
export const PREVIEW_MAX_ROWS = 50;
/** Guard against a 10 GB counts matrix: previews only ever read a prefix. */
const READ_MAX_BYTES = 256 * 1024;

/** PDF reading guards: bounded pages/chars and a hard byte ceiling. */
const PDF_DEFAULT_PAGES = 60;
const PDF_MAX_PAGES = 120;
const PDF_DEFAULT_CHARS = 40_000;
const PDF_MAX_CHARS = 120_000;
const PDF_MAX_READ_BYTES = 64 * 1024 * 1024;

export type DataToolContext = { projectId: string };

export type UploadedFileRow = {
  name: string;
  kind: string;
  relPath: string;
  size: bigint;
  createdAt: Date;
};

type ToolSchema = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export function dataToolSchemas(): ToolSchema[] {
  return [
    {
      type: "function",
      function: {
        name: "list_uploaded_files",
        description:
          "列出当前项目中用户已上传的文件（名称、类型、大小、上传时间）。任何涉及用户数据的问题都应先调用它，不要凭猜测回答用户上传了什么。",
        parameters: { type: "object", properties: {}, additionalProperties: false },
      },
    },
    {
      type: "function",
      function: {
        name: "read_uploaded_table",
        description:
          "只读地查看某个已上传表格文件的前若干行（表头 + 数据），用于确认样本数、分组、基因名、列含义等。不会修改或删除文件。文件名必须来自 list_uploaded_files。",
        parameters: {
          type: "object",
          properties: {
            name: { type: "string", description: "文件名，必须来自 list_uploaded_files 的返回结果" },
            rows: {
              type: "integer",
              description: `返回的行数，默认 ${PREVIEW_DEFAULT_ROWS}，最大 ${PREVIEW_MAX_ROWS}`,
            },
          },
          required: ["name"],
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: "read_uploaded_pdf",
        description:
          "只读地抽取某个已上传 PDF 文献的正文文本（默认前 40k 字符，可指定页数上限）。用于阅读论文内容、方法学步骤、数据来源（GSE 编号等）。文件名必须来自 list_uploaded_files。图片型扫描 PDF 无法抽出文本时会如实说明。",
        parameters: {
          type: "object",
          properties: {
            name: { type: "string", description: "PDF 文件名，必须来自 list_uploaded_files 的返回结果" },
            pages: {
              type: "integer",
              description: "最多解析前 N 页，默认 60",
            },
            maxChars: {
              type: "integer",
              description: "最多返回前 N 个字符，默认 40000",
            },
          },
          required: ["name"],
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: "read_uploaded_document",
        description:
          "只读地抽取某个已上传 Office 文件的正文文本：Word（.docx）返回正文段落，Excel（.xlsx）返回各工作表的表头与数据行（TSV 形式），PowerPoint（.pptx）按页返回标题/正文与讲者备注。用于阅读方案、SOP、台账、样本登记表、汇报材料等文件。文件名必须来自 list_uploaded_files。旧版 .doc/.xls/.ppt 不支持，会如实说明。",
        parameters: {
          type: "object",
          properties: {
            name: { type: "string", description: "文件名，必须来自 list_uploaded_files 的返回结果" },
            maxChars: {
              type: "integer",
              description: "最多返回前 N 个字符，默认 40000",
            },
          },
          required: ["name"],
          additionalProperties: false,
        },
      },
    },
  ];
}

function blobsRoot(): string {
  return resolve(process.cwd(), "blobs");
}

/** Latest revision of each name — a re-upload supersedes the stale copy. */
export async function loadUploadedFiles(ctx: DataToolContext): Promise<UploadedFileRow[]> {
  const rows = await prisma.projectFile.findMany({
    where: { projectId: ctx.projectId },
    orderBy: { createdAt: "desc" },
    take: 60,
  });
  return latestFilesByName(rows);
}

export function formatBytes(size: bigint): string {
  const n = Number(size);
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

async function listUploadedFiles(ctx: DataToolContext): Promise<string> {
  const files = await loadUploadedFiles(ctx);
  if (!files.length) {
    return "项目里还没有任何已上传的文件。请告诉用户可以在中间栏上传 counts/metadata 等数据文件，或 PDF 文献。";
  }
  const lines = files.map((f, i) => {
    const readable = isFastqFilename(f.name)
      ? "可用于 FASTQ 全流程（原始读段，仅展示文件元数据）"
      : READABLE.test(f.name)
        ? "可预览"
        : isPdfFilename(f.name)
          ? "可读全文（PDF 文献，用 read_uploaded_pdf）"
          : isDocumentFilename(f.name)
            ? `可读全文（${documentKindLabel(f.name)}，用 read_uploaded_document）`
            : "不可预览（非文本表格）";
    return `${i + 1}. ${f.name} | kind=${f.kind} | ${formatBytes(f.size)} | ${readable} | 上传于 ${f.createdAt.toISOString().slice(0, 16).replace("T", " ")}`;
  });
  return `共 ${files.length} 个文件：\n${lines.join("\n")}`;
}

async function readUploadedTable(ctx: DataToolContext, args: Record<string, unknown>): Promise<string> {
  const wanted = String(args.name ?? "").trim();
  if (!wanted) return "错误：缺少 name 参数。请先调用 list_uploaded_files 获取准确文件名。";

  const files = await loadUploadedFiles(ctx);
  const file =
    files.find((f) => f.name === wanted) ||
    files.find((f) => f.name.toLowerCase() === wanted.toLowerCase());
  if (!file) {
    return `错误：项目里没有名为「${wanted}」的文件。现有文件：${files.map((f) => f.name).join("、") || "（无）"}`;
  }
  if (!READABLE.test(file.name)) {
    return `错误：「${file.name}」不是可预览的文本表格（支持 tsv/csv/txt/json/md/yaml）。`;
  }

  // Path safety: `relPath` comes from our own row, but re-check containment so a
  // malformed row can never escape the blobs root.
  const root = blobsRoot();
  const abs = resolve(root, file.relPath);
  if (abs !== root && !abs.startsWith(root + sep)) {
    return "错误：文件路径越界，已拒绝读取。";
  }

  let text: string;
  try {
    text = await readFile(abs, "utf8");
  } catch {
    return `错误：无法读取「${file.name}」（文件可能未完整落盘）。`;
  }
  if (text.length > READ_MAX_BYTES) text = text.slice(0, READ_MAX_BYTES);

  const cleaned = cleanTableText(text);
  const kind = detectTableKind(file.name, cleaned);
  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (!lines.length) return `文件「${file.name}」是空的（0 行）。`;

  const requested = Number(args.rows);
  const rows = Math.min(
    Math.max(Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : PREVIEW_DEFAULT_ROWS, 1),
    PREVIEW_MAX_ROWS,
  );
  const header = lines[0] ?? "";
  const cols = header.includes("\t") ? header.split("\t").length : header.split(",").length;

  return [
    `文件：${file.name}（kind=${file.kind}，识别为 ${kind}，共 ${lines.length} 行，约 ${cols} 列）`,
    `以下为前 ${Math.min(rows, lines.length)} 行：`,
    lines.slice(0, rows).join("\n"),
  ].join("\n");
}

async function readUploadedPdf(ctx: DataToolContext, args: Record<string, unknown>): Promise<string> {
  const wanted = String(args.name ?? "").trim();
  if (!wanted) return "错误：缺少 name 参数。请先调用 list_uploaded_files 获取准确文件名。";

  const files = await loadUploadedFiles(ctx);
  const file =
    files.find((f) => f.name === wanted) ||
    files.find((f) => f.name.toLowerCase() === wanted.toLowerCase());
  if (!file) {
    return `错误：项目里没有名为「${wanted}」的文件。现有文件：${files.map((f) => f.name).join("、") || "（无）"}`;
  }
  if (!isPdfFilename(file.name)) {
    return `错误：「${file.name}」不是 PDF。读取表格请用 read_uploaded_table。`;
  }

  // Path safety: same containment re-check as read_uploaded_table.
  const root = blobsRoot();
  const abs = resolve(root, file.relPath);
  if (abs !== root && !abs.startsWith(root + sep)) {
    return "错误：文件路径越界，已拒绝读取。";
  }

  let buf: Buffer;
  try {
    buf = await readFile(abs);
  } catch {
    return `错误：无法读取「${file.name}」（文件可能未完整落盘）。`;
  }
  if (buf.length > PDF_MAX_READ_BYTES) buf = buf.subarray(0, PDF_MAX_READ_BYTES);

  const pages = Math.min(Math.max(Number(args.pages) || PDF_DEFAULT_PAGES, 1), PDF_MAX_PAGES);
  const maxChars = Math.min(Math.max(Number(args.maxChars) || PDF_DEFAULT_CHARS, 1000), PDF_MAX_CHARS);
  const result = await extractPdfText(buf, { maxPages: pages, maxChars });
  if (!result.ok) return `错误：无法解析 PDF「${file.name}」：${result.error}`;
  if (!result.text.trim()) {
    return `PDF「${file.name}」共 ${result.pages} 页，但没有可抽取的文本（可能是扫描图片型 PDF，需要 OCR）。`;
  }

  const body = result.truncated ? `${result.text}\n\n[仅展示前 ${result.pages} 页 / ${result.text.length} 字符，被截断]` : result.text;
  return `PDF 文献「${file.name}」（解析 ${result.pages} 页，约 ${result.text.length} 字符${result.truncated ? "，已截断" : ""}）正文如下：\n\n${body}`;
}

/** Word / Excel: same containment and bounds rules as the PDF reader. */
async function readUploadedDocument(ctx: DataToolContext, args: Record<string, unknown>): Promise<string> {
  const wanted = String(args.name ?? "").trim();
  if (!wanted) return "错误：缺少 name 参数。请先调用 list_uploaded_files 获取准确文件名。";

  const files = await loadUploadedFiles(ctx);
  const file =
    files.find((f) => f.name === wanted) ||
    files.find((f) => f.name.toLowerCase() === wanted.toLowerCase());
  if (!file) {
    return `错误：项目里没有名为「${wanted}」的文件。现有文件：${files.map((f) => f.name).join("、") || "（无）"}`;
  }
  if (!isDocumentFilename(file.name)) {
    return `错误：「${file.name}」不是 Office 文档。PDF 用 read_uploaded_pdf，表格用 read_uploaded_table。`;
  }

  // Path safety: same containment re-check as read_uploaded_table.
  const root = blobsRoot();
  const abs = resolve(root, file.relPath);
  if (abs !== root && !abs.startsWith(root + sep)) {
    return "错误：文件路径越界，已拒绝读取。";
  }

  let buf: Buffer;
  try {
    buf = await readFile(abs);
  } catch {
    return `错误：无法读取「${file.name}」（文件可能未完整落盘）。`;
  }

  const maxChars = Math.min(
    Math.max(Number(args.maxChars) || DOC_MAX_CHARS_DEFAULT, 1000),
    DOC_MAX_CHARS_LIMIT,
  );
  const result = await extractDocumentText(buf, file.name, { maxChars });
  if (!result.ok) return `错误：无法解析「${file.name}」：${result.error}`;

  const label = documentKindLabel(file.name);
  const body = result.truncated
    ? `${result.text}\n\n[仅展示前 ${result.text.length} 字符，内容被截断；如需其余部分请指定 maxChars]`
    : result.text;
  return `${label}「${file.name}」（${result.detail}，约 ${result.text.length} 字符${result.truncated ? "，已截断" : ""}）正文如下：\n\n${body}`;
}

/**
 * Execute one tool call. Always resolves to a string — never throws — so a
 * rejected or failed read becomes a sentence the model can act on.
 */export async function runDataTool(
  name: string,
  argsJson: string,
  ctx: DataToolContext,
): Promise<string> {
  let args: Record<string, unknown> = {};
  if (argsJson) {
    try {
      args = JSON.parse(argsJson) as Record<string, unknown>;
    } catch {
      args = {};
    }
  }
  try {
    if (name === "list_uploaded_files") return await listUploadedFiles(ctx);
    if (name === "read_uploaded_table") return await readUploadedTable(ctx, args);
    if (name === "read_uploaded_pdf") return await readUploadedPdf(ctx, args);
    if (name === "read_uploaded_document") return await readUploadedDocument(ctx, args);
    return `错误：未知工具「${name}」。可用工具：${DATA_TOOL_NAMES.join("、")}。`;
  } catch (e) {
    return `工具执行出错：${e instanceof Error ? e.message : String(e)}`;
  }
}
