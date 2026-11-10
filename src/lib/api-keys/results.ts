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

import { messageArtifacts } from "@/lib/agent/chat-message-view";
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

export function mirroredResultView(row: {
  publicResultId: string;
  name: string;
  mimeType: string | null;
  sizeBytes: bigint | null;
  messageId: string | null;
  downloadPath: string;
  createdAt: Date;
}): PublicResultFile {
  const size = row.sizeBytes === null ? null : Number(row.sizeBytes);
  return {
    type: "result_file",
    result_id: row.publicResultId,
    name: row.name,
    size_bytes: size !== null && Number.isFinite(size) ? size : null,
    mime_type: row.mimeType,
    message_id: row.messageId,
    created_at: row.createdAt.toISOString(),
    download_url: row.downloadPath || null,
    ai_disclosure: null,
  };
}

/** Keep legacy result ids, fill size and mime from the new table, append files the payload did not list. */
export function mergeResultFiles(legacy: PublicResultFile[], mirrored: PublicResultFile[]): PublicResultFile[] {
  const order: string[] = [];
  const byId = new Map<string, PublicResultFile>();
  for (const row of legacy) {
    const id = row.result_id || "";
    if (!id || byId.has(id)) continue;
    byId.set(id, row);
    order.push(id);
  }
  for (const row of mirrored) {
    const id = row.result_id || "";
    if (!id) continue;
    const previous = byId.get(id);
    if (!previous) {
      byId.set(id, row);
      order.push(id);
      continue;
    }
    byId.set(id, {
      ...previous,
      name: row.name || previous.name,
      size_bytes: row.size_bytes ?? previous.size_bytes,
      mime_type: row.mime_type || previous.mime_type,
      message_id: row.message_id || previous.message_id,
      download_url: row.download_url || previous.download_url,
      created_at: row.created_at || previous.created_at,
    });
  }
  return order.map((id) => byId.get(id)).filter((row): row is PublicResultFile => !!row);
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
