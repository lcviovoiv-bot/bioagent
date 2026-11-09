import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { prisma } from "@/lib/db";
import { blobPath } from "@/lib/files";
import type { A1Event } from "./a1-loop";

/**
 * Client for the flag-gated upstream A1 kernel SSE turn route.
 *
 * The route is implemented by services/biomni-worker/a1_kernel_server.py and
 * emits the existing browser A1StreamEvent shape:
 *   event: a1    {type:"thinking"|"execute"|"observation"|"solution"|"parse_error", round, ...}
 *   event: reply {reply}
 *   event: done  {conversationId, mode, turnId, rounds, reply}
 *   event: error {code, message, retryable}
 *
 * Nothing here is enabled by default. kernelA1Enabled() is true only when
 * BIOGENIUS_A1_KERNEL is explicitly upstream/1/true/biomni-a1-upstream.
 */

export type KernelA1TransportConfig = {
  baseUrl: string;
  token: string;
  timeoutMs: number;
};

export type KernelA1TurnInput = {
  query: string;
  conversationId: string;
  history: { role: "user" | "assistant"; content: string }[];
  /** Optional caller-owned id for DELETE/GET correlation (tests, live smoke). */
  turnId?: string;
  /**
   * A5-b: names of the input files staged for this turn. The kernel prunes the
   * conversation data lake to exactly this set before the turn, so a previous
   * turn's upload can never be seen by this one.
   */
  inputFiles?: string[];
  onEvent?: (event: A1Event) => void;
  signal?: AbortSignal;
  /** Client-side deadline; defaults to the transport config (15 minutes). */
  timeoutMs?: number;
  /** Test seams. Production uses global fetch and process.env. */
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  config?: KernelA1TransportConfig;
};

export type KernelA1TurnResult = {
  reply: string;
  events: A1Event[];
  rounds: number;
  turnId: string;
};

export class KernelA1Error extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly aborted: boolean;

  constructor(code: string, message: string, retryable = false, aborted = false) {
    super(message);
    this.name = "KernelA1Error";
    this.code = code;
    this.retryable = retryable;
    this.aborted = aborted;
  }
}

const KERNEL_VALUES = new Set(["upstream", "1", "true", "biomni-a1-upstream"]);

/** A5-b: chunk size kept well under the kernel's 1 MiB JSON body cap. */
export const KERNEL_INPUT_CHUNK_BYTES = 512 * 1024;
/** A5-b: server-side per-file cap; the kernel enforces the same ceiling. */
export const KERNEL_INPUT_MAX_BYTES = 64 * 1024 * 1024;

/** Default is off; only an explicit env value selects the kernel. */
export function kernelA1Enabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.BIOGENIUS_A1_KERNEL?.trim().toLowerCase();
  return value !== undefined && KERNEL_VALUES.has(value);
}

/**
 * Resolve the kernel route URL/token. The kernel-specific names win; the
 * existing strict-worker names are accepted so one worker deployment can serve
 * both transports during the rollout.
 */
export function kernelA1Config(env: NodeJS.ProcessEnv = process.env): KernelA1TransportConfig | undefined {
  const rawUrl = env.BIOGENIUS_A1_KERNEL_URL?.trim() || env.BIOGENIUS_A1_CHAT_URL?.trim();
  const token = env.BIOGENIUS_A1_KERNEL_TOKEN?.trim() || env.BIOGENIUS_A1_CHAT_TOKEN?.trim();
  if (!rawUrl || !token || token.length < 32) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
  const configured = Number(env.BIOGENIUS_A1_KERNEL_TIMEOUT_MS || env.BIOGENIUS_A1_CHAT_TIMEOUT_MS || 900_000);
  const timeoutMs = Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 900_000;
  return {
    baseUrl: parsed.toString().replace(/\/+$/, ""),
    token,
    timeoutMs,
  };
}

/**
 * Copy this turn's inputs into the upstream A1 kernel work_dir's
 * biomni_data/data_lake. The upstream A1 source then discovers them with its
 * normal data_lake prompt; no /inputs or artifact contract is used.
 *
 * A5-b: files are staged into the conversation's own subtree
 * (`conversations/<conversationId>/...`), so two conversations never share a
 * data lake; the turn request then names exactly these files and the kernel
 * prunes everything else before it builds the prompt.
 *
 * Staging used to take the project's four newest inputs, which meant a parallel
 * conversation's upload silently became this turn's data (and a stale demo file
 * could outrank the real upload). A file named in the user's message always wins;
 * the fallback is the newest uploads from the last few hours only.
 */
export async function stageKernelProjectFiles(
  projectId: string,
  options?: { query?: string; since?: Date; conversationId?: string; fetchImpl?: typeof fetch },
): Promise<string[]> {
  const config = kernelA1Config();
  if (!config) return [];
  const conversationId = options?.conversationId;
  if (!conversationId) throw new Error("a1_kernel_input_conversation_missing");
  const files = await prisma.projectFile.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    take: 40,
    select: { id: true, name: true, relPath: true, sha256: true, size: true, kind: true, createdAt: true },
  });
  const usable = files.filter(
    (file) => file.kind !== "output" && file.kind !== "plot" && file.size > 0 && file.size <= 1024 * 1024,
  );
  const query = (options?.query || "").toLowerCase();
  const mentioned = query
    ? usable.filter((file) => {
        const base = file.name.toLowerCase();
        return base.length > 2 && query.includes(base);
      })
    : [];
  const sinceMs = options?.since ? options.since.getTime() : 0;
  const recent = usable.filter((file) => file.createdAt.getTime() >= sinceMs);
  const pool = mentioned.length ? mentioned : (recent.length ? recent : usable);
  const selected = pool.slice(0, mentioned.length ? 3 : 2);

  const staged: string[] = [];
  for (const file of selected) {
    const name = file.name.replace(/[^A-Za-z0-9._-]/g, "_");
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name)) continue;
    let bytes: Buffer;
    try {
      bytes = await readFile(blobPath(file.relPath.split("/")));
    } catch {
      continue;
    }
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (digest !== file.sha256) throw new Error("a1_kernel_input_digest_mismatch");
    await uploadKernelInputBytes(config, conversationId, name, bytes, { fetchImpl: options?.fetchImpl });
    staged.push(name);
  }
  return staged;
}

/**
 * A5-b: upload one staged input in chunks (the kernel publishes the final file
 * only after the whole-file sha256 matches, so a turn never sees a partial
 * upload). Exported for a direct unit test; production goes through
 * `stageKernelProjectFiles`.
 */
export async function uploadKernelInputBytes(
  config: KernelA1TransportConfig,
  conversationId: string,
  name: string,
  bytes: Buffer,
  options?: { fetchImpl?: typeof fetch; chunkBytes?: number },
): Promise<void> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name)) throw new Error("a1_kernel_input_name_invalid");
  if (bytes.byteLength <= 0) throw new Error("a1_kernel_input_empty");
  if (bytes.byteLength > KERNEL_INPUT_MAX_BYTES) throw new Error("a1_kernel_input_too_large");
  const fetchImpl = options?.fetchImpl ?? fetch;
  const chunkBytes = Math.max(1, Math.floor(options?.chunkBytes ?? KERNEL_INPUT_CHUNK_BYTES));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  for (let offset = 0; offset < bytes.byteLength; offset += chunkBytes) {
    const end = Math.min(offset + chunkBytes, bytes.byteLength);
    const chunk = bytes.subarray(offset, end);
    const response = await fetchImpl(new URL("/v1/chat/a1/kernel/input", config.baseUrl), {
      method: "POST",
      headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json" },
      body: JSON.stringify({
        conversationId,
        name,
        sha256,
        data: chunk.toString("base64"),
        offset,
        complete: end === bytes.byteLength,
      }),
    });
    if (!response.ok) throw new Error("a1_kernel_input_failed");
  }
}

/** Delimiter that actually occurs most in the first line (never a guess). */
export function detectDelimiter(line: string): "," | "\t" | ";" | "|" | null {
  const candidates: Array<["," | "\t" | ";" | "|", string]> = [
    [",", ","],
    ["\t", "\t"],
    [";", ";"],
    ["|", "|"],
  ];
  let best: { delimiter: "," | "\t" | ";" | "|"; count: number } | null = null;
  for (const [delimiter, token] of candidates) {
    const count = line.split(token).length - 1;
    if (count > 0 && (!best || count > best.count)) best = { delimiter, count };
  }
  return best ? best.delimiter : null;
}

const DELIMITER_LABEL: Record<string, string> = { ",": "逗号分隔", "\t": "制表符分隔", ";": "分号分隔", "|": "竖线分隔" };

/**
 * Deterministic facts about the files just staged into the kernel.
 *
 * The model used to run `pd.read_csv(path)`, see one column, and then guess the
 * separator in its answer ("制表符分隔") even when the file was comma-separated.
 * The bytes are already on our side, so measure the real delimiter/header here
 * and hand the model a fact block instead of letting it infer one.
 */
export async function describeKernelInputs(projectId: string, names: string[]): Promise<string> {
  if (!names.length) return "";
  const rows = await prisma.projectFile.findMany({
    where: { projectId, name: { in: names } },
    orderBy: { createdAt: "desc" },
    select: { name: true, relPath: true, size: true },
  });
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const row of rows) {
    if (seen.has(row.name)) continue;
    seen.add(row.name);
    const size = Number(row.size);
    if (!/\.(csv|tsv|txt)$/i.test(row.name) || size <= 0 || size > 1024 * 1024) continue;
    let text: string;
    try {
      text = (await readFile(blobPath(row.relPath.split("/")))).toString("utf8");
    } catch {
      continue;
    }
    const all = text.split(/\r?\n/).filter((line) => line.length > 0);
    if (!all.length) continue;
    const delimiter = detectDelimiter(all[0]);
    if (!delimiter) continue;
    const columns = all[0].split(delimiter).map((cell) => cell.replace(/^"|"$/g, "").trim()).filter(Boolean);
    if (columns.length < 2) continue;
    const dataRows = Math.max(0, all.length - 1);
    lines.push(`- ${row.name}：${DELIMITER_LABEL[delimiter]}，列名 ${columns.join("、")}，数据 ${dataRows} 行`);
  }
  if (!lines.length) return "";
  return [
    "【服务器实测的输入文件事实（列名与行数以此为准，不要猜测）】",
    ...lines.map((line) => line.replace("：", "：平台存储副本为")),
    "说明文件格式时：列名、行数按上述事实；不要断言用户原始文件的分隔符（平台上传时会规范化存储副本）；不要输出服务器内部路径或目录名。",
  ].join("\n");
}

function turnIdFor(conversationId: string): string {
  const base = conversationId.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^[^A-Za-z0-9]+/, "").slice(0, 100) || "chat";
  return base + "-" + randomUUID().replace(/-/g, "").slice(0, 12);
}

function abortError(timedOut: boolean): Error {
  if (timedOut) {
    return new KernelA1Error("a1_kernel_timeout", "The upstream kernel turn timed out.", true, true);
  }
  return new DOMException("The upstream kernel turn was aborted.", "AbortError");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Runtime guard: never forward a malformed server frame into the UI. */
function asA1Event(value: unknown): A1Event | undefined {
  if (!isRecord(value)) return undefined;
  const type = value.type;
  const round = value.round;
  if (typeof round !== "number" || !Number.isInteger(round) || round < 0) return undefined;
  if (type === "thinking" || type === "observation" || type === "solution" || type === "parse_error") {
    return typeof value.text === "string" ? ({ type, round, text: value.text } as A1Event) : undefined;
  }
  if (type === "execute") {
    return typeof value.code === "string" ? { type, round, code: value.code } : undefined;
  }
  return undefined;
}

type SseFrame = { event: string; data: unknown };

/** Parse SSE without depending on the browser stream client module. */
async function* parseSse(response: Response): AsyncGenerator<SseFrame> {
  const body = response.body;
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let separator = buffer.indexOf("\n\n");
      while (separator !== -1) {
        const frame = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);
        const parsed = parseFrame(frame);
        if (parsed) yield parsed;
        separator = buffer.indexOf("\n\n");
      }
    }
    buffer += decoder.decode();
    const trailing = parseFrame(buffer);
    if (trailing) yield trailing;
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* The stream is already closed. */
    }
    reader.releaseLock();
  }
}

function parseFrame(frame: string): SseFrame | undefined {
  let event = "message";
  const dataLines: string[] = [];
  for (const line of frame.split(/\r?\n/)) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
  }
  if (dataLines.length === 0) return undefined;
  try {
    return { event, data: JSON.parse(dataLines.join("\n")) };
  } catch {
    return undefined;
  }
}

async function deleteTurn(
  config: KernelA1TransportConfig,
  turnId: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  try {
    await fetchImpl(config.baseUrl + "/v1/chat/a1/kernel/turn/" + encodeURIComponent(turnId), {
      method: "DELETE",
      headers: { Authorization: "Bearer " + config.token },
      signal: AbortSignal.timeout(1_000),
    });
  } catch {
    /* Cancellation is best-effort; the server deadline is the backstop. */
  }
}

/**
 * Run one turn against the kernel SSE route. The caller owns the feature flag
 * and must only call this when kernelA1Enabled() is true.
 */
export async function runKernelA1Turn(input: KernelA1TurnInput): Promise<KernelA1TurnResult> {
  const config = input.config ?? kernelA1Config(input.env);
  if (!config) {
    throw new KernelA1Error(
      "a1_kernel_configuration_unavailable",
      "The upstream A1 kernel URL/token is not configured.",
      false,
    );
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const turnId = input.turnId ?? turnIdFor(input.conversationId);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(turnId)) {
    throw new KernelA1Error("a1_kernel_turn_id_invalid", "The kernel turn id is invalid.", false);
  }
  const timeoutMs = Math.max(1, Math.floor(input.timeoutMs ?? config.timeoutMs));
  const timeoutSeconds = Math.max(1, Math.min(3600, Math.ceil(timeoutMs / 1_000)));

  const controller = new AbortController();
  let timedOut = false;
  let terminal = false;
  const onExternalAbort = () => controller.abort(input.signal?.reason);
  if (input.signal?.aborted) {
    controller.abort(input.signal.reason);
  } else {
    input.signal?.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error("a1_kernel_timeout"));
  }, timeoutMs);

  try {
    const response = await fetchImpl(config.baseUrl + "/v1/chat/a1/kernel/turn", {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + config.token,
      },
      body: JSON.stringify({
        conversationId: input.conversationId,
        query: input.query,
        history: input.history,
        turnId,
        timeoutSeconds,
        inputFiles: input.inputFiles ?? [],
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      terminal = true;
      let code = "a1_kernel_http_error";
      let message = "The upstream kernel route returned " + response.status + ".";
      let retryable = response.status >= 500;
      try {
        const payload = (await response.json()) as unknown;
        if (isRecord(payload)) {
          if (typeof payload.code === "string" && /^[a-z0-9_]{1,80}$/.test(payload.code)) code = payload.code;
          if (typeof payload.message === "string") message = payload.message;
          if (typeof payload.retryable === "boolean") retryable = payload.retryable;
        }
      } catch {
        /* Keep the status-derived fallback. */
      }
      throw new KernelA1Error(code, message, retryable);
    }

    const events: A1Event[] = [];
    let reply = "";
    let rounds = 0;
    let done = false;

    for await (const frame of parseSse(response)) {
      if (controller.signal.aborted) break;
      if (frame.event === "a1") {
        const event = asA1Event(frame.data);
        if (event) {
          events.push(event);
          rounds = Math.max(rounds, event.round + 1);
          input.onEvent?.(event);
        }
        continue;
      }
      if (frame.event === "reply") {
        if (isRecord(frame.data) && typeof frame.data.reply === "string") reply = frame.data.reply;
        continue;
      }
      if (frame.event === "done") {
        if (isRecord(frame.data)) {
          if (typeof frame.data.reply === "string") reply = frame.data.reply;
          if (typeof frame.data.rounds === "number" && Number.isInteger(frame.data.rounds)) rounds = frame.data.rounds;
        }
        done = true;
        terminal = true;
        break;
      }
      if (frame.event === "error") {
        terminal = true;
        const payload = isRecord(frame.data) ? frame.data : {};
        const code = typeof payload.code === "string" && payload.code ? payload.code : "a1_kernel_turn_failed";
        const message = typeof payload.message === "string" ? payload.message : "The upstream kernel turn failed.";
        const retryable = payload.retryable === true;
        throw new KernelA1Error(code, message, retryable, code === "turn_cancelled");
      }
    }

    if (controller.signal.aborted) throw abortError(timedOut);
    if (!done) {
      throw new KernelA1Error(
        "a1_kernel_stream_incomplete",
        "The upstream kernel stream ended before the done event.",
        true,
      );
    }
    return { reply, events, rounds, turnId };
  } catch (error) {
    if (error instanceof KernelA1Error) throw error;
    if (controller.signal.aborted) throw abortError(timedOut);
    const message = error instanceof Error && error.message ? error.message : "The upstream kernel request failed.";
    throw new KernelA1Error("a1_kernel_transport_failed", message, true);
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", onExternalAbort);
    if (!terminal) await deleteTurn(config, turnId, fetchImpl);
  }
}
