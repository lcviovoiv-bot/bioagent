/**
 * 按体积自动选择上传通道。
 *
 * - ≤50MB：浏览器 FormData 直传 API（现有路径）
 * - 50MB–5GB：分片上传到本机/对象存储（可断点续传）
 * - >5GB（可达数十 GB）：对象存储多分片直传；本地沙箱仍走分片落盘，生产换 COS/S3/OSS
 *
 * 几十 GB 的测序数据绝不能整包进 Next.js 内存；一律按 partSize 切分。
 */

export const DIRECT_MAX_BYTES = 50 * 1024 * 1024;
export const CHUNKED_MAX_BYTES = 5 * 1024 * 1024 * 1024;
export const ABSOLUTE_MAX_BYTES = 50 * 1024 * 1024 * 1024;
export const PART_SIZE_CHUNKED = 8 * 1024 * 1024;
export const PART_SIZE_OBJECT = 64 * 1024 * 1024;

export const UPLOAD_METHODS = ["direct", "chunked", "object_store"] as const;
export type UploadMethod = (typeof UPLOAD_METHODS)[number];

export const METHOD_LABEL: Record<UploadMethod, string> = {
  direct: "直传",
  chunked: "分片上传",
  object_store: "对象存储直传",
};

export type UploadStrategy = {
  method: UploadMethod;
  partSize: number;
  partCount: number;
  reason: string;
  productionNote: string;
};

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "-";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"] as const;
  let v = n;
  let i = -1;
  do {
    v /= 1024;
    i += 1;
  } while (v >= 1024 && i < units.length - 1);
  return `${v >= 10 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function chooseUploadStrategy(sizeBytes: number): UploadStrategy {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) {
    throw new Error("无效的文件大小");
  }
  if (sizeBytes === 0) {
    throw new Error("空文件不能上传");
  }
  if (sizeBytes > ABSOLUTE_MAX_BYTES) {
    throw new Error(`单文件上限 ${formatBytes(ABSOLUTE_MAX_BYTES)}；更大请走专线/集群共享盘`);
  }

  if (sizeBytes <= DIRECT_MAX_BYTES) {
    return {
      method: "direct",
      partSize: sizeBytes,
      partCount: 1,
      reason: `体积 ${formatBytes(sizeBytes)} ≤ 50MB，走浏览器直传`,
      productionNote: "POST /api/files multipart",
    };
  }

  if (sizeBytes <= CHUNKED_MAX_BYTES) {
    const partSize = PART_SIZE_CHUNKED;
    const partCount = Math.ceil(sizeBytes / partSize);
    return {
      method: "chunked",
      partSize,
      partCount,
      reason: `体积 ${formatBytes(sizeBytes)}，自动分片（每片 ${formatBytes(partSize)}，共 ${partCount} 片）`,
      productionNote: "服务端分片落盘或对象存储 multipart",
    };
  }

  const partSize = PART_SIZE_OBJECT;
  const partCount = Math.ceil(sizeBytes / partSize);
  return {
    method: "object_store",
    partSize,
    partCount,
    reason: `体积 ${formatBytes(sizeBytes)} > 5GB，自动走对象存储多分片（每片 ${formatBytes(partSize)}）`,
    productionNote: "浏览器直传 COS/S3/OSS；本地沙箱用同款分片协议落盘",
  };
}

export const OK_UPLOAD_EXTS = new Set([
  ".smi",
  ".tsv",
  ".csv",
  ".txt",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".json",
  ".fastq",
  ".fq",
  ".gz",
  ".bam",
  ".bai",
  ".vcf",
  ".bed",
  ".fa",
  ".fasta",
  ".h5ad",
  // 文献 PDF：上传后服务端抽文本（read_uploaded_pdf / 文献复现）。
  // BioMNI 只有 URL 版 extract_pdf_content；BioMaster 走 pdftotext 附件。
  // 这里允许上传，能力入口见 src/lib/literature/。
  ".pdf",
  // Word / Excel / PowerPoint：中间对话栏可直接拖入，服务端抽正文
  // （read_uploaded_document）。只收 OOXML（.docx/.xlsx/.pptx）——旧版二进制
  // .doc/.xls/.ppt 无法抽取，宁可明确拒绝。
  ".docx",
  ".xlsx",
  ".pptx",
  // A03 化学结构与小分子文件白名单（见 deps-draft/A03.json 与 src/lib/chem/mol-format.ts）。
  ".mol",
  ".sdf",
  ".mol2",
  ".pdb",
  ".cif",
  ".mmcif",
  ".pdbqt",
  ".xyz",
  ".smiles",
  // 2026-12-01 巡检增量：Ketcher 原生化学结构/反应式格式（受 enableKetcherPreviews 门控预览）。
  ".ket",
  ".rxn",
  ".cdxml",
  ".cml",
]);
