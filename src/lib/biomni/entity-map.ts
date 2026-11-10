/**
 * Pure mapping from the existing rows onto the Phylo API entities.
 *
 * The field lists follow
 * docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json
 * (Project, Task, Message, File, ResultFile). Nothing here reads the database.
 */

import { createHash } from "node:crypto";

export const TASK_STATUSES = ["idle", "running", "completed", "cancelled", "failed"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const MESSAGE_STATUSES = ["pending", "running", "completed", "cancelling", "cancelled", "failed"] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const PLATFORMS = ["api", "mcp", "web", "desktop", "mobile"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const MODEL_TIERS = ["standard", "fast", "max"] as const;
export type ModelTier = (typeof MODEL_TIERS)[number];

export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; content: string };

export type ToolCallDraft = {
  id: string;
  callId: string;
  name: string;
  kind: "tool_use" | "tool_result";
  status: string;
  inputJson: string;
  outputText: string;
  ordinal: number;
};

export type ReviewDraft = {
  type: "scientific_review";
  status: "done";
  created_at: string;
  message_id: string;
  error_message: null;
};

const TASK_STATUS_SET = new Set<string>(TASK_STATUSES);
const MESSAGE_STATUS_SET = new Set<string>(MESSAGE_STATUSES);
const PLATFORM_SET = new Set<string>(PLATFORMS);
const MODEL_SET = new Set<string>(MODEL_TIERS);

export function asTaskStatus(value: string | null | undefined, fallback: TaskStatus = "idle"): TaskStatus {
  return value && TASK_STATUS_SET.has(value) ? (value as TaskStatus) : fallback;
}

export function asMessageStatus(value: string | null | undefined, fallback: MessageStatus = "completed"): MessageStatus {
  return value && MESSAGE_STATUS_SET.has(value) ? (value as MessageStatus) : fallback;
}

export function asPlatform(value: string | null | undefined, fallback: Platform = "web"): Platform {
  return value && PLATFORM_SET.has(value) ? (value as Platform) : fallback;
}

export function asModelTier(value: string | null | undefined): ModelTier | null {
  return value && MODEL_SET.has(value) ? (value as ModelTier) : null;
}

export function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function parseJson(text: string | null | undefined): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** The only status Conversation.context can prove. Anything else stays idle. */
export function taskStatusFromContext(context: string | null | undefined): "cancelled" | "idle" {
  const parsed = record(parseJson(context));
  return parsed?.cancelled === true ? "cancelled" : "idle";
}

export function stableId(parts: string[]): string {
  return createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 32);
}

export function fileDownloadPath(relPath: string): string {
  const encoded = relPath.split("/").filter(Boolean).map(encodeURIComponent).join("/");
  return encoded ? `/api/files/${encoded}` : "";
}

/** Kernel outputs are stored under `.../out/<conversationId>/...` or marked uploadMethod=kernel. */
export function isOutputFile(file: { uploadMethod?: string | null; relPath?: string | null }): boolean {
  if (file.uploadMethod === "kernel") return true;
  return (file.relPath || "").split("/").includes("out");
}

/** `<user>/<project>/out/<conversationId>/<name>` → conversation id. */
export function conversationIdFromOutputPath(relPath: string | null | undefined): string | null {
  const parts = (relPath || "").split("/").filter(Boolean);
  const index = parts.indexOf("out");
  const id = index >= 0 ? parts[index + 1] : "";
  return id ? id : null;
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

function jsonOf(value: unknown): string {
  if (value === undefined) return "{}";
  try {
    return JSON.stringify(value);
  } catch {
    return "{}";
  }
}

/**
 * Tool rows from a legacy message payload.
 *
 * Evidenced shapes:
 * - public content blocks `tool_use` / `tool_result` (OpenAPI Message.content)
 * - captured `tool_call` / `tool_result` events (a1Events and traceEvents)
 * - A1 loop `execute` / `observation` (upstream a1 protocol, stored on the payload)
 */
export function extractToolCalls(messageId: string, payload: string | null | undefined): ToolCallDraft[] {
  const parsed = record(parseJson(payload));
  if (!parsed) return [];
  const events = Array.isArray(parsed.a1Events)
    ? parsed.a1Events
    : Array.isArray(parsed.traceEvents)
      ? parsed.traceEvents
      : [];
  const drafts: ToolCallDraft[] = [];
  let lastExecuteId = "";
  for (const event of events) {
    const row = record(event);
    if (!row || typeof row.type !== "string") continue;
    const ordinal = drafts.length;
    if (row.type === "tool_call" || row.type === "tool_use") {
      const callId = stringField(row.id) || stringField(row.tool_use_id) || `tool:${ordinal}`;
      drafts.push({
        id: stableId([messageId, "tool_use", callId, String(ordinal)]),
        callId,
        name: stringField(row.name) || "tool",
        kind: "tool_use",
        status: stringField(row.status),
        inputJson: jsonOf(row.args ?? row.input ?? {}),
        outputText: "",
        ordinal,
      });
      continue;
    }
    if (row.type === "tool_result") {
      const callId = stringField(row.id) || stringField(row.tool_use_id) || lastCallId(drafts) || `tool:${ordinal}`;
      drafts.push({
        id: stableId([messageId, "tool_result", callId, String(ordinal)]),
        callId,
        name: stringField(row.name) || "tool",
        kind: "tool_result",
        status: stringField(row.status),
        inputJson: "{}",
        outputText: textOf(row.text ?? row.content ?? ""),
        ordinal,
      });
      continue;
    }
    if (row.type === "execute") {
      const callId = `execute:${stringField(row.round) || "0"}:${ordinal}`;
      lastExecuteId = callId;
      drafts.push({
        id: stableId([messageId, "tool_use", callId, String(ordinal)]),
        callId,
        name: "execute",
        kind: "tool_use",
        status: "done",
        inputJson: jsonOf({ code: textOf(row.code) }),
        outputText: "",
        ordinal,
      });
      continue;
    }
    if (row.type === "observation") {
      const callId = lastExecuteId || `execute:${stringField(row.round) || "0"}:${ordinal}`;
      drafts.push({
        id: stableId([messageId, "tool_result", callId, String(ordinal)]),
        callId,
        name: "execute",
        kind: "tool_result",
        status: "done",
        inputJson: "{}",
        outputText: textOf(row.text),
        ordinal,
      });
    }
  }
  return drafts;
}

function stringField(value: unknown): string {
  return typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

function lastCallId(drafts: ToolCallDraft[]): string {
  for (let i = drafts.length - 1; i >= 0; i -= 1) {
    if (drafts[i].kind === "tool_use") return drafts[i].callId;
  }
  return "";
}

export function contentBlocks(content: string, tools: ToolCallDraft[]): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  if (content) blocks.push({ type: "text", text: content });
  for (const tool of tools) {
    if (tool.kind === "tool_use") {
      blocks.push({
        type: "tool_use",
        id: tool.callId,
        name: tool.name,
        input: parseJson(tool.inputJson) ?? {},
      });
    } else {
      blocks.push({ type: "tool_result", tool_use_id: tool.callId, content: tool.outputText });
    }
  }
  return blocks;
}

export type PayloadArtifact = {
  fileId: string;
  name: string;
  href: string;
  relPath: string;
  mime: string;
  size: number | null;
};

/** Result files already attached to a message payload by the kernel collector. */
export function payloadArtifacts(payload: string | null | undefined): PayloadArtifact[] {
  const parsed = record(parseJson(payload));
  const artifacts = parsed && Array.isArray(parsed.artifacts) ? parsed.artifacts : [];
  const rows: PayloadArtifact[] = [];
  for (const entry of artifacts) {
    const row = record(entry);
    if (!row) continue;
    const name = stringField(row.name);
    const href = stringField(row.href);
    if (!name || !href.startsWith("/api/files/")) continue;
    const size = typeof row.size === "number" && Number.isFinite(row.size) && row.size >= 0 ? Math.trunc(row.size) : null;
    rows.push({
      fileId: stringField(row.fileId),
      name,
      href,
      relPath: stringField(row.relPath),
      mime: stringField(row.mime),
      size,
    });
  }
  return rows;
}

/** file_ids the legacy payload actually carries. Missing means an empty list, not a guess. */
export function fileIdsFromPayload(payload: string | null | undefined): string[] {
  const parsed = record(parseJson(payload));
  if (!parsed) return [];
  const direct = Array.isArray(parsed.file_ids) ? parsed.file_ids : null;
  const nested = record(parsed.input);
  const fromInput = nested && Array.isArray(nested.file_ids) ? nested.file_ids : null;
  const source = direct || fromInput || [];
  return source.filter((item): item is string => typeof item === "string" && item.length > 0);
}

export function messageInputJson(payload: string | null | undefined, userMessageId = ""): string {
  const fileIds = fileIdsFromPayload(payload);
  const body: Record<string, unknown> = { file_ids: fileIds };
  if (userMessageId) body.user_message_id = userMessageId;
  return JSON.stringify(body);
}

/** A stored scienceReview becomes one OpenAPI TaskScientificReview status row. */
export function reviewFromPayload(messageId: string, createdAt: Date, payload: string | null | undefined): ReviewDraft | null {
  const parsed = record(parseJson(payload));
  if (!parsed || !record(parsed.scienceReview)) return null;
  return {
    type: "scientific_review",
    status: "done",
    created_at: createdAt.toISOString(),
    message_id: messageId,
    error_message: null,
  };
}

export function parseReviews(json: string | null | undefined): ReviewDraft[] {
  const parsed = parseJson(json);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((item): item is ReviewDraft => {
    const row = record(item);
    return !!row && row.type === "scientific_review" && typeof row.message_id === "string";
  });
}

export function parseTaskError(json: string | null | undefined): { type: string; code: string; message: string } | null {
  const row = record(parseJson(json));
  if (!row || typeof row.type !== "string" || typeof row.code !== "string" || typeof row.message !== "string") return null;
  return { type: row.type, code: row.code, message: row.message };
}

export function parseBlocks(json: string | null | undefined, fallbackText: string): ContentBlock[] {
  const parsed = parseJson(json);
  if (!Array.isArray(parsed)) return fallbackText ? [{ type: "text", text: fallbackText }] : [];
  const blocks: ContentBlock[] = [];
  for (const item of parsed) {
    const row = record(item);
    if (!row || typeof row.type !== "string") continue;
    if (row.type === "text" && typeof row.text === "string") blocks.push({ type: "text", text: row.text });
    else if (row.type === "tool_use" && typeof row.id === "string" && typeof row.name === "string") {
      blocks.push({ type: "tool_use", id: row.id, name: row.name, input: row.input ?? {} });
    } else if (row.type === "tool_result" && typeof row.tool_use_id === "string") {
      blocks.push({ type: "tool_result", tool_use_id: row.tool_use_id, content: textOf(row.content) });
    }
  }
  if (!blocks.length && fallbackText) blocks.push({ type: "text", text: fallbackText });
  return blocks;
}
