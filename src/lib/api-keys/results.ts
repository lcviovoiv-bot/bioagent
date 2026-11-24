/**
 * Public API result-file views (WP7-b).
 *
 * Result files come from the assistant payload's `artifacts` array — the same
 * `/api/files/...` hrefs the workbench docks. The public contract (`ResultFile`)
 * wants a `result_id` per file, so we derive a stable one from the owning message
 * id plus the artifact index: `<messageId>:<index>`.
 *
 * `download_url` is the product's own `/api/files/...` href. It only works for a
 * caller that also has the web session; the public API does not mint signed
 * URLs yet, and the view says so instead of pretending otherwise.
 */

import type { PrismaClient } from "@prisma/client";
import { messageArtifacts } from "@/lib/agent/chat-message-view";
import { safeBlobSegments } from "@/lib/file-download";
import type { PublicAiDisclosure } from "./public-view";

export type PublicResultFile = {
  type: "result_file";
  result_id: string | null;
  name: string | null;
  size_bytes: number | null;
  mime_type: string | null;
  message_id: string | null;
  created_at: string | null;
  download_url: string | null;
  ai_disclosure: PublicAiDisclosure | null;
};

export type PublicResultList = {
  type: "list";
  data: PublicResultFile[];
  has_more: boolean;
  first_id: string | null;
  last_id: string | null;
};

const RESULT_ID = /^([A-Za-z0-9_-]{1,64}):(\d{1,3})$/;

/**
 * A result whose registered `ProjectFile` is known can be fetched with the same
 * bearer key through the public file-content route. Without it the product's
 * session-only `/api/files/...` href is the best this deployment can offer.
 */
export function publicContentHref(fileId: string): string {
  return `/api/v1/experimental/files/${encodeURIComponent(fileId)}/content`;
}

export function resultIdFor(messageId: string, index: number): string {
  return `${messageId}:${index}`;
}

export function parseResultId(value: string): { messageId: string; index: number } | null {
  const match = RESULT_ID.exec(value);
  if (!match) return null;
  const index = Number(match[2]);
  return Number.isSafeInteger(index) && index >= 0 ? { messageId: match[1], index } : null;
}

export function disclosureFor(message: {
  id: string;
  createdAt: Date;
  aiDisclosure?: string | null;
}): PublicAiDisclosure | null {
  const marker = typeof message.aiDisclosure === "string" ? message.aiDisclosure.trim() : "";
  if (!marker) return null;
  return {
    is_ai_generated: true,
    generator: "bioagent",
    model_ids: null,
    task_id: "",
    created_at: message.createdAt.toISOString(),
  };
}

export function resultFilesForMessage(message: {
  id: string;
  payload: string;
  createdAt: Date;
  aiDisclosure?: string | null;
}): PublicResultFile[] {
  const artifacts = messageArtifacts(message.payload) as Array<{ name: string; href: string }>;
  return artifacts.map((artifact, index) => ({
    type: "result_file",
    result_id: resultIdFor(message.id, index),
    name: artifact.name,
    size_bytes: null,
    mime_type: null,
    message_id: message.id,
    created_at: message.createdAt.toISOString(),
    download_url: artifact.href,
    ai_disclosure: disclosureFor(message),
  }));
}

/** Populate metadata only for the canonical registered output bound to this task. */
export async function enrichRegisteredResultFiles(
  db: Pick<PrismaClient, "projectFile">,
  task: { id: string; projectId: string | null; userId: string },
  messages: { id: string; payload: string }[],
  files: PublicResultFile[],
): Promise<PublicResultFile[]> {
  const { projectId, userId } = task;
  if (!projectId || !files.length) return files;
  const artifacts = new Map(messages.map(message => [message.id, messageArtifacts(message.payload)]));
  const ids = files.map(file => {
    const result = file.result_id && parseResultId(file.result_id);
    if (!result || result.messageId !== file.message_id) return null;
    const artifact = artifacts.get(result.messageId)?.[result.index] as { fileId?: unknown } | undefined;
    return typeof artifact?.fileId === "string" && artifact.fileId ? artifact.fileId : null;
  });
  const fileIds = ids.filter((id): id is string => id !== null);
  if (!fileIds.length) return files;
  const registered = await db.projectFile.findMany({
    where: { id: { in: fileIds }, projectId, project: { userId }, kind: { in: ["output", "plot"] } },
    select: { id: true, name: true, relPath: true, size: true, mime: true },
  });
  const byId = new Map(registered.map(file => [file.id, file]));
  return files.map((file, index) => {
    const record = byId.get(ids[index] ?? "");
    if (!record || record.name !== file.name) return file;
    const expected = [userId, projectId, "out", task.id, record.name];
    const segments = safeBlobSegments(record.relPath);
    if (segments?.length !== expected.length || segments.some((segment, i) => segment !== expected[i])) return file;
    if (record.relPath !== expected.join("/") && record.relPath !== expected.join("\\")) return file;
    if (file.download_url !== `/api/files/${segments.map(encodeURIComponent).join("/")}`) return file;
    const size = Number(record.size);
    return {
      ...file,
      size_bytes: Number.isSafeInteger(size) && size >= 0 ? size : null,
      mime_type: record.mime || null,
      // Bearer-key callers cannot use the session-only product href; the
      // public content route serves the same registered bytes.
      download_url: publicContentHref(record.id),
    };
  });
}

export function resultsList(rows: PublicResultFile[], hasMore: boolean): PublicResultList {
  return {
    type: "list",
    data: rows,
    has_more: hasMore,
    first_id: rows[0]?.result_id ?? null,
    last_id: rows[rows.length - 1]?.result_id ?? null,
  };
}
