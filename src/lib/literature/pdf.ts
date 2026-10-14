/**
 * PDF 文献文本抽取（服务端）。
 *
 * 对标 BioMaster 的 `POST /bioskills/ingest`（pdftotext/poppler 抽文本、
 * maxChars 截断）与 BioMNI 的 `extract_pdf_content`（PyPDF2 抽文本）。
 * 本实现用 pdf-parse（pdf.js）在 Node 内完成，不依赖 poppler 系统二进制，
 * 且有三重护栏：最大页数、最大字符数、错误降级为可读文本而不是异常。
 *
 * pdf-parse / pdfjs-dist must not be imported at module top-level: on Vercel
 * Node the bundle evaluates DOMMatrix and crashes every route that imports
 * the agent engine (chat). Load it only inside extractPdfText.
 */

/** 与 BioMaster ingest 的默认截断一致（40k），抽全文供复现时放宽。 */
export const PDF_MAX_CHARS_DEFAULT = 40_000;
/** 大论文护栏：最多解析前 60 页，防止几百页的书/手册拖垮一轮对话。 */
export const PDF_MAX_PAGES_DEFAULT = 60;

export type PdfExtractResult = {
  ok: boolean;
  text: string;
  pages: number;
  /** 文本因护栏被截断时为 true，调用方必须如实告知「仅前 N 页」。 */
  truncated: boolean;
  error?: string;
};

/**
 * pdf.js optional-deps on canvas APIs. Serverless Node has none; stubs stop
 * module init from throwing ReferenceError before text extraction runs.
 * Assigned via `any` so stubs need not match full DOM lib typings.
 */
function ensurePdfDomPolyfills() {
  const g = globalThis as typeof globalThis & Record<string, unknown>;
  if (typeof g.DOMMatrix === "undefined") {
    g.DOMMatrix = class {
      a = 1;
      b = 0;
      c = 0;
      d = 1;
      e = 0;
      f = 0;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      constructor(_init?: unknown) {}
    };
  }
  if (typeof g.ImageData === "undefined") {
    g.ImageData = class {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(dataOrWidth: Uint8ClampedArray | number, widthOrHeight?: number, height?: number) {
        if (typeof dataOrWidth === "number") {
          this.width = dataOrWidth;
          this.height = widthOrHeight ?? 0;
          this.data = new Uint8ClampedArray(this.width * this.height * 4);
        } else {
          this.data = dataOrWidth;
          this.width = widthOrHeight ?? 0;
          this.height = height ?? 0;
        }
      }
    };
  }
  if (typeof g.Path2D === "undefined") {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    g.Path2D = class {
      constructor(_path?: unknown) {}
    };
  }
}

/** 是否为 PDF 文件名（上传路由与数据工具共用同一个判定）。 */
export function isPdfFilename(name: string) {
  return /\.pdf$/i.test(name.trim());
}

/**
 * 抽取 PDF 文本。绝不抛出：失败返回 ok=false + 可读错误，调用方（工具/
 * 上传路由）把它降级成一句话而不是打断回合。
 */
export async function extractPdfText(
  buf: Buffer,
  opts: { maxPages?: number; maxChars?: number } = {},
): Promise<PdfExtractResult> {
  const maxPages = Math.max(1, opts.maxPages ?? PDF_MAX_PAGES_DEFAULT);
  const maxChars = Math.max(1, opts.maxChars ?? PDF_MAX_CHARS_DEFAULT);

  if (buf.length < 5 || buf.subarray(0, 5).toString("latin1") !== "%PDF-") {
    return { ok: false, text: "", pages: 0, truncated: false, error: "不是有效的 PDF 文件（缺少 %PDF 头）" };
  }

  ensurePdfDomPolyfills();

  let parser: { getText: (o: { first: number }) => Promise<{ text?: string; total: number; pages?: unknown[] }>; destroy: () => Promise<void> } | undefined;
  try {
    const { PDFParse } = await import("pdf-parse");
    // Copy into a Uint8Array: pdf.js (and thus pdf-parse) may transfer the
    // buffer to its worker thread, which detaches the caller's ArrayBuffer.
    const data = new Uint8Array(buf);
    parser = new PDFParse({ data });
    const result = await parser.getText({ first: maxPages });
    let text = result.text ?? "";
    const truncated = text.length > maxChars || result.total > maxPages;
    if (text.length > maxChars) text = text.slice(0, maxChars);
    const pages = Math.min(result.pages?.length ?? 0, maxPages);
    return { ok: true, text, pages, truncated };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      text: "",
      pages: 0,
      truncated: false,
      error: /password/i.test(msg) ? "PDF 已加密，暂不支持带密码的文献" : `PDF 解析失败：${msg}`,
    };
  } finally {
    // pdf.js pins a worker; always release it or the process leaks handles.
    await parser?.destroy().catch(() => undefined);
  }
}
