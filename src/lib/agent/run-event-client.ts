/**
 * WB5A — bounded SSE client for a run's durable event stream (#245 protocol).
 *
 * Server contract (src/app/api/agent-runs/[id]/events/route.ts):
 * - frame `id` = persistent AgentRunEvent.seq; resume via `Last-Event-ID` or
 *   `?after=`; only seq > cursor is ever emitted;
 * - `retry:` and `: keepalive` comment frames are transport, never business
 *   events;
 * - the stream CLOSES after fully draining a terminal run (event type is the
 *   terminal status word) and also closes on the connection deadline for
 *   still-running runs — a close without a terminal event means "reconnect",
 *   never "done" or "failed";
 * - 404 = run missing or not owned; 401/403 = not authenticated/authorized.
 *
 * Client hard bounds (a runaway stream may never grow the tab without bound):
 * - per-frame byte ceiling → stable error, cursor NOT advanced past the frame;
 * - total accepted-event budget → stable error, never a silent skip;
 * - bounded reconnects with capped exponential backoff, all timers cleared on
 *   stop();
 * - duplicate frames (seq ≤ cursor) are dropped; a GAP (seq > cursor + 1) is a
 *   stable error — the client never jumps a cursor and hides lost events.
 *
 * Framework-free and dependency-injected (fetch/now) so both plain node tests
 * and real React lifecycle tests drive the exact same code path.
 */

export type RunTimelineEvent = {
  seq: number;
  type: string;
  payload: unknown;
};

export type RunEventClientState = "connecting" | "streaming" | "reconnecting" | "closed" | "error";

export type RunEventClientErrorCode =
  | "forbidden"
  | "run_not_found"
  | "frame_too_large"
  | "bad_frame"
  | "cursor_gap"
  | "event_budget_exhausted"
  | "max_retries"
  | "aborted";

export type RunEventClientError = { code: RunEventClientErrorCode; message: string };

/** Terminal event types — the same status words the server treats as terminal. */
export const RUN_EVENT_TERMINAL = new Set(["completed", "failed", "cancelled"]);

export type RunEventClientOptions = {
  runId: string;
  /** Absolute base; empty means same origin (browser default). */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  maxEvents?: number;
  maxFrameBytes?: number;
  maxRetries?: number;
  backoffInitialMs?: number;
  backoffMaxMs?: number;
  /** Append-only batch delivery. */
  onEvents: (batch: RunTimelineEvent[]) => void;
  /** Ownership lost (401/403): everything received so far must be dropped. */
  onReset?: () => void;
  onState?: (state: RunEventClientState, error: RunEventClientError | null) => void;
};

const DEFAULTS = {
  maxEvents: 1000,
  maxFrameBytes: 256 * 1024,
  maxRetries: 10,
  backoffInitialMs: 500,
  backoffMaxMs: 8000,
};
const LF_BYTE = Uint8Array.of(0x0a);

export class RunEventClient {
  private readonly opts: RunEventClientOptions & typeof DEFAULTS;
  private readonly fetchImpl: typeof fetch;
  private readonly doFetch: typeof fetch;
  private readonly now: () => number;
  private cursor = 0;
  private accepted = 0;
  private retries = 0;
  private stopped = false;
  private terminal = false;
  private controller: AbortController | null = null;
  private backoffTimer: ReturnType<typeof setTimeout> | null = null;
  private lastError: RunEventClientError | null = null;

  constructor(options: RunEventClientOptions) {
    this.opts = { ...DEFAULTS, ...options };
    this.fetchImpl = options.fetchImpl ?? (globalThis.fetch.bind(globalThis) as typeof fetch);
    this.doFetch = this.fetchImpl;
    this.now = options.now ?? Date.now;
  }

  get state(): RunEventClientState {
    if (this.stopped) return this.terminal ? "closed" : "closed";
    if (this.lastError) return "error";
    if (this.backoffTimer) return "reconnecting";
    if (this.controller) return this.accepted > 0 ? "streaming" : "connecting";
    return "connecting";
  }

  get currentCursor(): number {
    return this.cursor;
  }

  async start(): Promise<void> {
    if (this.stopped) return;
    this.emit("connecting", null);
    await this.loop();
  }

  /** Stop the client: abort in-flight fetch, clear every timer. Idempotent. */
  stop(): void {
    this.stopped = true;
    this.clearBackoffTimer();
    this.controller?.abort();
    this.controller = null;
  }

  private emit(state: RunEventClientState, error: RunEventClientError | null): void {
    if (error) this.lastError = error;
    this.opts.onState?.(state, error);
  }

  private fail(error: RunEventClientError): void {
    this.stop();
    this.emit("error", error);
  }

  private clearBackoffTimer(): void {
    if (this.backoffTimer !== null) {
      clearTimeout(this.backoffTimer);
      this.backoffTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.terminal) return;
    if (this.retries >= this.opts.maxRetries) {
      this.fail({ code: "max_retries", message: `连接中断超过 ${this.opts.maxRetries} 次仍未看到终态事件` });
      return;
    }
    this.retries += 1;
    const delay = Math.min(this.opts.backoffMaxMs, this.opts.backoffInitialMs * 2 ** (this.retries - 1));
    this.emit("reconnecting", null);
    this.backoffTimer = setTimeout(() => {
      this.backoffTimer = null;
      void this.loop();
    }, delay);
  }

  private async loop(): Promise<void> {
    while (!this.stopped && !this.terminal) {
      this.controller = new AbortController();
      const url =
        `${this.opts.baseUrl ?? ""}/api/agent-runs/${encodeURIComponent(this.opts.runId)}/events` +
        (this.cursor > 0 ? `?after=${this.cursor}` : "");
      let response: Response;
      try {
        response = await this.doFetch(url, { signal: this.controller.signal, headers: { accept: "text/event-stream" } });
      } catch (err) {
        if (this.stopped || this.controller.signal.aborted) return; // stopped mid-flight
        if (err instanceof Error && err.name === "AbortError") return;
        this.controller = null;
        this.scheduleReconnect();
        return;
      }
      if (this.stopped) return;

      if (response.status === 401 || response.status === 403) {
        this.opts.onReset?.();
        this.fail({ code: "forbidden", message: "无权查看该运行的事件（登录或归属变化），已清空本地事件" });
        return;
      }
      if (response.status === 404) {
        this.fail({ code: "run_not_found", message: "运行不存在或不属于当前用户" });
        return;
      }
      if (!response.ok || !response.body) {
        // Dropping the controller alone leaves a streamed error body alive
        // while the next request reconnects. Cancel before losing ownership.
        this.controller.abort();
        void response.body?.cancel().catch(() => undefined);
        this.controller = null;
        this.scheduleReconnect();
        return;
      }

      const outcome = await this.consume(response.body, this.controller.signal);
      this.controller = null;
      if (this.stopped) return;
      if (outcome === "terminal") {
        this.terminal = true;
        this.emit("closed", null);
        return;
      }
      if (outcome === "error") return; // fail() already emitted a stable error
      // Clean close without a terminal event: the server deadline expired for a
      // still-running run — resume from the cursor.
      this.scheduleReconnect();
      return;
    }
  }

  private async consume(body: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<"terminal" | "closed" | "error"> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let frameParts: Uint8Array[] = [];
    let frameBytes = 0;
    let pendingLf = false;
    const appendFramePart = (part: Uint8Array): boolean => {
      if (part.byteLength === 0) return true;
      frameBytes += part.byteLength;
      if (frameBytes > this.opts.maxFrameBytes) {
        this.fail({ code: "frame_too_large", message: `帧超过 ${this.opts.maxFrameBytes} 字节上限，停止订阅（不跳过游标）` });
        return false;
      }
      frameParts.push(part);
      return true;
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          if (pendingLf && frameBytes + 1 > this.opts.maxFrameBytes) {
            this.fail({ code: "frame_too_large", message: `不完整帧超过 ${this.opts.maxFrameBytes} 字节上限，停止订阅` });
            return "error";
          }
          break;
        }
        if (this.stopped || signal.aborted) return "closed";
        let start = 0;
        let index = 0;
        while (index < value.byteLength) {
          if (pendingLf) {
            if (value[index] === 0x0a) {
              // The held LF plus this LF end a frame; neither belongs to it.
              if (index > start && !appendFramePart(value.subarray(start, index - 1))) return "error";
              const frameBytesBuffer = new Uint8Array(frameBytes);
              let offset = 0;
              for (const part of frameParts) {
                frameBytesBuffer.set(part, offset);
                offset += part.byteLength;
              }
              const frame = decoder.decode(frameBytesBuffer);
              frameParts = [];
              frameBytes = 0;
              pendingLf = false;
              index += 1;
              start = index;
              const verdict = this.dispatch(frame);
              if (verdict === "terminal") return "terminal";
              if (verdict === "error") return "error";
              continue;
            }
            // The held LF was an ordinary line separator, not the blank line.
            if (!appendFramePart(LF_BYTE)) return "error";
            pendingLf = false;
          }
          if (value[index] === 0x0a) {
            if (index > start && !appendFramePart(value.subarray(start, index))) return "error";
            pendingLf = true;
            index += 1;
            start = index;
          } else {
            index += 1;
          }
        }
        if (start < value.byteLength && !appendFramePart(value.subarray(start))) return "error";
      }
      return "closed";
    } catch {
      if (this.stopped || signal.aborted) return "closed";
      return "closed"; // network hiccup mid-stream → reconnect via cursor
    } finally {
      try {
        reader.releaseLock();
      } catch {
        /* already released */
      }
    }
  }

  /** Parse one frame. Comments (keepalive) and `retry:` are transport noise. */
  private dispatch(frame: string): "continue" | "terminal" | "error" {
    let id = "";
    let type = "";
    const dataLines: string[] = [];
    for (const rawLine of frame.split("\n")) {
      const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("retry:")) continue;
      if (line.startsWith("id:")) id = line.slice(3).trim();
      else if (line.startsWith("event:")) type = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    const data = dataLines.join("\n");
    if (!id && !type && !data) return "continue";

    const seq = Number(id);
    if (!Number.isSafeInteger(seq) || seq < 1) {
      this.fail({ code: "bad_frame", message: `帧 id 非法（${id || "缺失"}），停止订阅` });
      return "error";
    }
    if (seq <= this.cursor) return "continue"; // duplicate after reconnect — drop
    if (seq !== this.cursor + 1) {
      this.fail({
        code: "cursor_gap",
        message: `事件序号从 ${this.cursor + 1} 跳到 ${seq}（疑似丢失），停止订阅而非跳过`,
      });
      return "error";
    }
    let payload: unknown = null;
    if (data) {
      try {
        payload = JSON.parse(data);
      } catch {
        this.fail({ code: "bad_frame", message: `事件 ${seq} 的 data 不是合法 JSON，停止订阅` });
        return "error";
      }
    }
    this.cursor = seq;
    this.accepted += 1;
    this.opts.onEvents([{ seq, type, payload }]);
    if (RUN_EVENT_TERMINAL.has(type)) return "terminal";
    if (this.accepted >= this.opts.maxEvents) {
      this.fail({
        code: "event_budget_exhausted",
        message: `已接收 ${this.accepted} 个事件，达到客户端有界上限，停止订阅`,
      });
      return "error";
    }
    return "continue";
  }
}
