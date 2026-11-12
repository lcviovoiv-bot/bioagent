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

export async function loadAttachmentImages(
  projectId: string,
  attachmentIds: string[] | undefined,
): Promise<AttachmentImagePart[]> {
  const ids = [...new Set((attachmentIds ?? []).filter((id) => typeof id === "string" && id.length > 0))];
  if (!ids.length) return [];
  const rows = await prisma.projectFile.findMany({
    where: { projectId, id: { in: ids } },
    select: { id: true, name: true, relPath: true, size: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const out: AttachmentImagePart[] = [];
  for (const id of ids) {
    if (out.length >= MAX_VISION_IMAGES_PER_TURN) break;
    const row = byId.get(id);
    if (!row || !isImageAttachmentName(row.name)) continue;
    const size = Number(row.size);
    if (!Number.isFinite(size) || size <= 0 || size > MAX_VISION_IMAGE_BYTES) continue;
    let bytes: Buffer;
    try {
      bytes = await readFile(blobPath(row.relPath.split("/")));
    } catch {
      continue;
    }
    if (bytes.length > MAX_VISION_IMAGE_BYTES) continue;
    const mime = mimeForName(row.name);
    out.push({
      id: row.id,
      name: row.name,
      mime,
      size: bytes.length,
      dataUrl: `data:${mime};base64,${bytes.toString("base64")}`,
    });
  }
  return out;
}

/** OpenAI-compatible content parts: text first, then image_url blocks. */
export function visionUserContent(text: string, images: AttachmentImagePart[]): string | LlmContentPart[] {
  if (!images.length) return text;
  const parts: LlmContentPart[] = [{ type: "text", text: text || "请查看附件中的图片。" }];
  for (const image of images) {
    parts.push({
      type: "image_url",
      image_url: { url: image.dataUrl, detail: "high" },
    });
  }
  return parts;
}

/** Anthropic content blocks: text + base64 source images. */
export function visionAnthropicBlocks(text: string, images: AttachmentImagePart[]): LlmContentPart[] {
  const parts: LlmContentPart[] = [{ type: "text", text: text || "请查看附件中的图片。" }];
  for (const image of images) {
    const raw = image.dataUrl.includes(",") ? image.dataUrl.split(",")[1] : image.dataUrl;
    parts.push({
      type: "image",
      source: { type: "base64", media_type: image.mime, data: raw },
    });
  }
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
