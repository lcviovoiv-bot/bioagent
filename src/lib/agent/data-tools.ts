import { readFile } from "fs/promises";
import { resolve, sep } from "path";
import { decodeTable } from "@/lib/data/table-decode";
import { detectTableKind } from "@/lib/data/profile";
import { profileForProjectFile } from "@/lib/data/profile-cache";
import { formatFileIdentity } from "@/lib/uploads/file-identity";
import { findProjectFilesByName, loadProjectFilesForChat } from "@/lib/uploads/project-files";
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
  id: string;
  name: string;
  kind: string;
  relPath: string;
  size: bigint;
  createdAt: Date;
  /** Cache of the upload-time profile; see `profileForProjectFile`. */
  profileJson?: string | null;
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
          "列出当前项目中的文件（名称、作业号、路径、类型、大小、上传时间）。同名文件按作业号和路径分开，不会只看最近几十条。任何涉及用户数据的问题都应先调用它。要找特定文件（例如 deg.tsv 或 job_526d6fb53629）时传入 query，会搜索整个项目。",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description:
                "可选。按文件名、相对路径或作业号搜索整个项目，例如 deg.tsv、results/deg.tsv 或 job_526d6fb53629。不填则列出表格文件（含较旧的差异表）和最近的其他文件。",
            },
          },
          additionalProperties: false,
        },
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
            name: {
              type: "string",
              description: "文件名或 list_uploaded_files 返回的 path。同名文件请带上 path 或作业号。",
            },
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
            name: {
              type: "string",
              description: "PDF 文件名或 list_uploaded_files 返回的 path。同名文件请带上 path 或作业号。",
            },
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
            name: {
              type: "string",
              description: "文件名或 list_uploaded_files 返回的 path。同名文件请带上 path 或作业号。",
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
  ];
}

function blobsRoot(): string {
  return resolve(process.cwd(), "blobs");
}

/** Project files for the chat tool. Deduped by relPath, not by bare filename. */
export async function loadUploadedFiles(ctx: DataToolContext, opts?: { query?: string }): Promise<UploadedFileRow[]> {
  const { files } = await loadProjectFilesForChat(ctx.projectId, opts?.query);
  return files;
}

export function formatBytes(size: bigint): string {
  const n = Number(size);
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function fileLine(file: UploadedFileRow, index: number): string {
  const readable = isFastqFilename(file.name)
    ? "可用于 FASTQ 全流程（原始读段，仅展示文件元数据）"
    : READABLE.test(file.name)
      ? "可预览"
      : isPdfFilename(file.name)
        ? "可读全文（PDF 文献，用 read_uploaded_pdf）"
        : isDocumentFilename(file.name)
          ? `可读全文（${documentKindLabel(file.name)}，用 read_uploaded_document）`
          : "不可预览（非文本表格）";
  return `${index + 1}. ${formatFileIdentity(file)} | kind=${file.kind} | ${formatBytes(file.size)} | ${readable} | 上传于 ${file.createdAt.toISOString().slice(0, 16).replace("T", " ")}`;
}

async function listUploadedFiles(ctx: DataToolContext, args: Record<string, unknown>): Promise<string> {
  const query = String(args.query ?? args.name ?? args.path ?? "").trim();
  const { files, total } = await loadProjectFilesForChat(ctx.projectId, query);
  if (!total) {
    return "项目里还没有任何已上传的文件。请告诉用户可以在中间栏上传 counts/metadata 等数据文件，或 PDF 文献。";
  }
  if (!files.length) {
    return `没有找到与「${query}」匹配的文件。项目共 ${total} 个文件。可以换一个文件名、相对路径或作业号再搜。`;
  }
  const lines = files.map((file, index) => fileLine(file, index));
  const head = query
    ? `搜索「${query}」命中 ${files.length} 个文件（项目共 ${total} 个；同名文件按作业号和路径分开）：`
    : `项目共 ${total} 个文件，列出 ${files.length} 个（含差异分析表；同名文件按作业号和路径分开）。${
        total > files.length ? "更早的文件请用 query 搜索文件名或作业号，例如 deg.tsv 或 job_526d6fb53629。" : ""
      }`;
  return `${head}\n${lines.join("\n")}`;
}

async function resolveNamedFile(
  ctx: DataToolContext,
  wanted: string,
): Promise<{ file?: UploadedFileRow; message?: string }> {
  const hits = await findProjectFilesByName(ctx.projectId, wanted);
  if (hits.length === 1) return { file: hits[0] };
  if (hits.length > 1) {
    const lines = hits.slice(0, 20).map((file, index) => fileLine(file, index));
    return {
      message: `项目里有 ${hits.length} 个与「${wanted}」匹配的文件。请改用下面的 path 或作业号再读：\n${lines.join("\n")}`,
    };
  }
  const { files, total } = await loadProjectFilesForChat(ctx.projectId);
  const sample = files.slice(0, 15).map((file) => formatFileIdentity(file)).join("、");
  return {
    message: `错误：项目里没有名为「${wanted}」的文件。项目共 ${total} 个文件。现有文件：${sample || "（无）"}`,
  };
}

async function readUploadedTable(ctx: DataToolContext, args: Record<string, unknown>): Promise<string> {
  const wanted = String(args.name ?? "").trim();
  if (!wanted) return "错误：缺少 name 参数。请先调用 list_uploaded_files 获取准确文件名。";

  const resolved = await resolveNamedFile(ctx, wanted);
  if (!resolved.file) return resolved.message || `错误：项目里没有名为「${wanted}」的文件。`;
  const file = resolved.file;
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

  // Shape comes from the row's cached profile whenever there is one: the
  // upload card, the drive listing and this tool must quote the same counts.
  // Only a miss is computed, and only a miss is backfilled (see profile-cache).
  const profiled = await profileForProjectFile({
    id: file.id,
    name: file.name,
    relPath: file.relPath,
    profileJson: file.profileJson,
  });

  let text: string;
  try {
    text = await readFile(abs, "utf8");
  } catch {
    return `错误：无法读取「${file.name}」（文件可能未完整落盘）。`;
  }
  if (text.length > READ_MAX_BYTES) text = text.slice(0, READ_MAX_BYTES);

  // Decode in memory, never rewrite: the agent must see the same header names,
  // field boundaries and empty cells the user sees when they open the file.
  const table = decodeTable(text);
  const kind = detectTableKind(file.name, text);
  if (!table.headers.length) return `文件「${file.name}」是空的（0 行）。`;

  const requested = Number(args.rows);
  const rows = Math.min(
    Math.max(Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : PREVIEW_DEFAULT_ROWS, 1),
    PREVIEW_MAX_ROWS,
  );
  const header = table.headers.join("\t");
  // The preview above is a bounded prefix, so its own line count is *not* the
  // file's row count. Prefer the cached profile; fall back to the prefix only
  // when no profile can be had (non-tabular, unreadable blob, corrupt cache).
  const rowCount = profiled.profile?.rows ?? table.rows.length;
  const cols = profiled.profile?.cols ?? table.headers.length;

  return [
    // "行数据（不含表头）" is deliberate: the model quotes these counts back as
    // `n = …`, so counting the header here is what produced narratives that
    // disagreed with the result table (P0-4).
    `文件：${file.name}（kind=${file.kind}，识别为 ${kind}，共 ${rowCount} 行数据（不含表头），约 ${cols} 列，分隔符 ${JSON.stringify(table.delimiter)}${table.bom ? "，含 BOM" : ""}${table.rowWidthMismatch.length ? `，${table.rowWidthMismatch.length} 行列数不齐已补空` : ""}）`,
    `以下为前 ${Math.min(rows, table.rows.length)} 行（制表符分列，空字段保留为空）：`,
    [header, ...table.rows.slice(0, rows).map((r) => r.join("\t"))].join("\n"),
  ].join("\n");
}

async function readUploadedPdf(ctx: DataToolContext, args: Record<string, unknown>): Promise<string> {
  const wanted = String(args.name ?? "").trim();
  if (!wanted) return "错误：缺少 name 参数。请先调用 list_uploaded_files 获取准确文件名。";

  const resolved = await resolveNamedFile(ctx, wanted);
  if (!resolved.file) return resolved.message || `错误：项目里没有名为「${wanted}」的文件。`;
  const file = resolved.file;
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

  const resolved = await resolveNamedFile(ctx, wanted);
  if (!resolved.file) return resolved.message || `错误：项目里没有名为「${wanted}」的文件。`;
  const file = resolved.file;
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
    if (name === "list_uploaded_files") return await listUploadedFiles(ctx, args);
    if (name === "read_uploaded_table") return await readUploadedTable(ctx, args);
    if (name === "read_uploaded_pdf") return await readUploadedPdf(ctx, args);
    if (name === "read_uploaded_document") return await readUploadedDocument(ctx, args);
    return `错误：未知工具「${name}」。可用工具：${DATA_TOOL_NAMES.join("、")}。`;
  } catch (e) {
    return `工具执行出错：${e instanceof Error ? e.message : String(e)}`;
  }
}
