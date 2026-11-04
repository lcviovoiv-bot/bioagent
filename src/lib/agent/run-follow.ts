/**
 * Follow a running A1 job from the chat stream.
 *
 * Biomni streams every `thinking` / `tool` / `observation` step into the same
 * conversation (`go_stream` in `a1.py`). We used to return only a run id and
 * send the reader to another panel, so the chat looked finished while the run
 * was still working. This helper closes that gap: it polls the persisted run
 * events and yields each new one until the run reaches a terminal state.
 *
 * The poller is injected so the behaviour is testable without a database.
 */

export const TERMINAL_RUN_EVENTS = new Set(["completed", "failed", "cancelled"]);

export type FollowedRunEvent = { seq: number; type: string; payload: unknown };

export type FollowRunOptions = {
  runId: string;
  fetchEvents: (sinceSeq: number) => Promise<FollowedRunEvent[]>;
  onEvent: (event: FollowedRunEvent) => void | Promise<void>;
  signal?: AbortSignal;
  /** Poll interval; 1s keeps the server cheap while feeling live. */
  pollMs?: number;
  /** Hard stop so a stuck run cannot hold the SSE connection forever. */
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Returns the sequence number of the last delivered event. */
export async function followRunEvents(options: FollowRunOptions): Promise<number> {
  const pollMs = options.pollMs ?? 1_000;
  const timeoutMs = options.timeoutMs ?? 180_000;
  const sleep = options.sleep ?? defaultSleep;
  const startedAt = Date.now();
  let cursor = 0;

  while (!options.signal?.aborted) {
    const events = await options.fetchEvents(cursor);
    for (const event of events) {
      if (event.seq <= cursor) continue;
      cursor = event.seq;
      await options.onEvent(event);
      if (TERMINAL_RUN_EVENTS.has(event.type)) return cursor;
    }
    if (Date.now() - startedAt >= timeoutMs) return cursor;
    await sleep(pollMs);
  }
  return cursor;
}

/** One-line, user-facing summary of a run event (the chat renders `stage` frames). */
export function runEventLabel(event: FollowedRunEvent): string {
  switch (event.type) {
    case "queued":
      return "已入队，等待执行";
    case "worker_started":
      return "执行中";
    case "worker_observation":
      return "模型观测到新结果，继续推理";
    case "scientific_remote_dispatch":
      return "已派发到科研执行环境";
    case "artifact":
      return "产出文件已生成";
    case "completed":
      return "执行完成";
    case "failed":
      return "执行失败";
    case "cancelled":
      return "已取消";
    default:
      return event.type;
  }
}
