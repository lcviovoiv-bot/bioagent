/**
 * Load user-attached project images as multimodal LLM parts (Biomni vision parity).
 *
 * Kernel turns already stage the bytes for code/vision on the kernel host.
 * Native tool-calling dialogue needs the same images inlined as content parts
 * so the model can read plots/screenshots the researcher pasted.
 */

import { readFile } from "fs/promises";
import { prisma } from "@/lib/db";
import { blobPath } from "@/lib/files";
import { isImageAttachmentName } from "@/lib/uploads/paste-image";
import type { LlmContentPart } from "@/lib/agent/llm-client";

export const MAX_VISION_IMAGES_PER_TURN = 6;
/** Soft ceiling per image so a multi-MB screenshot cannot blow the request. */
export const MAX_VISION_IMAGE_BYTES = 4 * 1024 * 1024;

export type AttachmentImagePart = {
  id: string;
  name: string;
  mime: string;
  size: number;
  dataUrl: string;
};

function mimeForName(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".bmp")) return "image/bmp";
  if (lower.endsWith(".avif")) return "image/avif";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return "image/png";
}

/** 一张本该送进模型却没送进去的图，附带给用户看的理由。 */
export type SkippedAttachmentImage = {
  id: string;
  name: string;
  /** 用户可读的原因分句，不带结尾句号。 */
  reason: string;
};

export type AttachmentImageLoad = {
  images: AttachmentImagePart[];
  /** 曾经被静默 `continue` 掉的图。空数组表示这一轮没有丢弃。 */
  skipped: SkippedAttachmentImage[];
};

function asMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

/**
 * SVG 是矢量描述而不是对观测的位图取样，OpenAI/Anthropic 的图片 part 都不收；
 * 混在一批图里会让整个请求 400，连正常图片一起丢掉。
 */
function unsupportedAsVisionPart(name: string): boolean {
  return name.toLowerCase().endsWith(".svg");
}

/**
 * 加载本轮附图，并把「为什么某张没进来」一并返回。
 *
 * 旧实现把不存在、非图片、超限、读盘失败四种情况全用 `continue` 跳过，用户
 * 看到的仍是「已附图」的界面，模型却从来没收到那张图——这正是本轮要堵的洞。
 * `skipped` 不是日志，必须由调用方拼进用户可见的回答里。
 */
export async function loadAttachmentImagesDetailed(
  projectId: string,
  attachmentIds: string[] | undefined,
): Promise<AttachmentImageLoad> {
  const ids = [...new Set((attachmentIds ?? []).filter((id) => typeof id === "string" && id.length > 0))];
  if (!ids.length) return { images: [], skipped: [] };
  const rows = await prisma.projectFile.findMany({
    where: { projectId, id: { in: ids } },
    select: { id: true, name: true, relPath: true, size: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const images: AttachmentImagePart[] = [];
  const skipped: SkippedAttachmentImage[] = [];
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    if (images.length >= MAX_VISION_IMAGES_PER_TURN) {
      for (const restId of ids.slice(i)) {
        skipped.push({
          id: restId,
          name: byId.get(restId)?.name ?? "",
          reason: `一轮最多送入 ${MAX_VISION_IMAGES_PER_TURN} 张图，多出的未送入模型`,
        });
      }
      break;
    }
    const row = byId.get(id);
    if (!row) {
      skipped.push({ id, name: "", reason: "附件不存在或不属于当前项目" });
      continue;
    }
    // 非图片附件（表格、PDF 等）走的是另一条通道，不该在这里报「没看到图」。
    if (!isImageAttachmentName(row.name)) continue;
    if (unsupportedAsVisionPart(row.name)) {
      skipped.push({ id, name: row.name, reason: "SVG 是矢量描述，不能作为图片送入模型" });
      continue;
    }
    const size = Number(row.size);
    if (!Number.isFinite(size) || size <= 0) {
      skipped.push({ id, name: row.name, reason: "文件大小异常，无法读取" });
      continue;
    }
    if (size > MAX_VISION_IMAGE_BYTES) {
      skipped.push({
        id,
        name: row.name,
        reason: `单张上限 ${asMb(MAX_VISION_IMAGE_BYTES)}（当前 ${asMb(size)}），请压缩后重新上传`,
      });
      continue;
    }
    let bytes: Buffer;
    try {
      bytes = await readFile(blobPath(row.relPath.split("/")));
    } catch {
      skipped.push({ id, name: row.name, reason: "读取附件字节失败，请重新上传" });
      continue;
    }
    if (bytes.length > MAX_VISION_IMAGE_BYTES) {
      skipped.push({
        id,
        name: row.name,
        reason: `单张上限 ${asMb(MAX_VISION_IMAGE_BYTES)}（当前 ${asMb(bytes.length)}），请压缩后重新上传`,
      });
      continue;
    }
    const mime = mimeForName(row.name);
    images.push({
      id: row.id,
      name: row.name,
      mime,
      size: bytes.length,
      dataUrl: `data:${mime};base64,${bytes.toString("base64")}`,
    });
  }
  return { images, skipped };
}

/** 只要图片、不关心丢弃明细的调用方用这个。 */
export async function loadAttachmentImages(
  projectId: string,
  attachmentIds: string[] | undefined,
): Promise<AttachmentImagePart[]> {
  return (await loadAttachmentImagesDetailed(projectId, attachmentIds)).images;
}

/**
 * 附图未送达的可见提示。
 *
 * 与 `formatSkippedKernelInputNotice` 同一立场：这是平台事实，由平台在落库前
 * 拼进 `reply`，不能指望模型自觉转述。放回答末尾而不是开头，是为了不打断
 * 「结论先行」。
 */
export function formatVisionSkipNotice(skipped: SkippedAttachmentImage[]): string {
  if (!skipped.length) return "";
  return [
    "【附图提示】",
    ...skipped.map((item) => `- ${item.name || "附件"}：${item.reason}，本轮回答没有看到它。`),
  ].join("\n");
}

/**
 * 附图顺序说明。
 *
 * 顺序即 parts 顺序；用户说的「第二张图」指的就是这个位置。不写这句时，
 * 模型只能按到达顺序猜，一旦猜错，整段结论会错位而用户看不出来（图上没有
 * 编号可供对照）。同时把「只描述确实看到的」钉在这一句里，避免模型补出
 * 图中不存在的分群编号、坐标刻度或图例文字。
 */
export function imageOrderNote(images: AttachmentImagePart[]): string {
  const names = images.map((image, i) => `第${i + 1}张=${image.name}`).join("；");
  return `（本轮附图 ${images.length} 张，顺序即附件顺序：${names}。用户说「第一张/中间那张/最后一张」按此对应；只描述确实可观察到的内容，不得编造图中不存在的编号、刻度或图例文字。）`;
}

/**
 * OpenAI-compatible content parts: text first, then image_url blocks, then the
 * ordering note.
 *
 * The note goes *after* the images on purpose: `tests/paste-image-parity.test.ts`
 * pins `content[0]` to the user's text verbatim, so folding the note into the
 * first part would silently break a reviewed test. A trailing text block is
 * still a valid interleaved message for every provider we target.
 */
export function visionUserContent(text: string, images: AttachmentImagePart[]): string | LlmContentPart[] {
  if (!images.length) return text;
  const parts: LlmContentPart[] = [{ type: "text", text: text || "请查看附件中的图片。" }];
  for (const image of images) {
    parts.push({
      type: "image_url",
      image_url: { url: image.dataUrl, detail: "high" },
    });
  }
  parts.push({ type: "text", text: imageOrderNote(images) });
  return parts;
}

/** Anthropic content blocks: text, source images, then the ordering note. */
export function visionAnthropicBlocks(text: string, images: AttachmentImagePart[]): LlmContentPart[] {
  if (!images.length) return [{ type: "text", text }];
  const parts: LlmContentPart[] = [{ type: "text", text: text || "请查看附件中的图片。" }];
  for (const image of images) {
    const raw = image.dataUrl.includes(",") ? image.dataUrl.split(",")[1] : image.dataUrl;
    parts.push({
      type: "image",
      source: { type: "base64", media_type: image.mime, data: raw },
    });
  }
  parts.push({ type: "text", text: imageOrderNote(images) });
  return parts;
}

export type AttachmentMeta = {
  id: string;
  name: string;
  sizeBytes: number;
  relPath: string;
};

/** Resolve attachment IDs to durable message metadata (names + paths for preview). */
export async function resolveAttachmentMeta(
  projectId: string,
  attachmentIds: string[] | undefined,
): Promise<AttachmentMeta[]> {
  const ids = [...new Set((attachmentIds ?? []).filter((id) => typeof id === "string" && id.length > 0))];
  if (!ids.length) return [];
  const rows = await prisma.projectFile.findMany({
    where: { projectId, id: { in: ids } },
    select: { id: true, name: true, relPath: true, size: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const out: AttachmentMeta[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) continue;
    out.push({
      id: row.id,
      name: row.name,
      sizeBytes: Number(row.size) || 0,
      relPath: row.relPath,
    });
  }
  return out;
}
