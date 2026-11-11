import { normalizeTraceEvents, REPLAY_TRACE_TYPES } from "./chat-trace";
import type { SseSend } from "./sse-response";

/**
 * Frames for a stored turn that is replayed instead of re-run.
 *
 * A client that lost the stream after the server finished retries the same
 * turn; the route answers from the persisted message so the retry does not
 * draft a second plan or bill twice (`findReplayableTurn`). The replay must
 * match what the live stream would have sent, otherwise a reconnect renders a
 * different transcript than the original turn.
 */

export type ReplayableTurnFrames = {
  reply: string;
  cards: unknown[];
  thinking?: unknown[];
  a1Events?: unknown[];
  /** New normalized timeline; replayed as "trace" frames for the extra kinds. */
  traceEvents?: unknown[];
};

export type TurnFrame = { event: string; data: unknown };

export function replayTurnFrames(
  turn: ReplayableTurnFrames,
  done: Record<string, unknown>,
): TurnFrame[] {
  const frames: TurnFrame[] = [];
  const a1Events = turn.a1Events ?? [];
  if (a1Events.length) {
    // Strict A1 turns persist the structured event stream *and* a `thinking`
    // summary derived from the same text. Emitting both replays every reasoning
    // block twice; the live stream only ever sends `a1` for these turns.
    for (const event of a1Events) frames.push({ event: "a1", data: event });
  } else {
    // Older turns (and older clients that ignore unknown events) still replay
    // the flat thinking steps.
    for (const step of turn.thinking ?? []) frames.push({ event: "thinking", data: step });
  }
  // Native tool rounds (and plan/citation rows persisted into the trace) have
  // no a1/thinking equivalent, so replay them as "trace" frames. Rows that the
  // a1/thinking frames already replay are skipped to avoid double rendering.
  for (const event of normalizeTraceEvents(turn.traceEvents)) {
    if (REPLAY_TRACE_TYPES.has(event.type)) frames.push({ event: "trace", data: event });
  }
  frames.push({ event: "reply", data: { reply: turn.reply } });
  frames.push({ event: "cards", data: { cards: turn.cards } });
  frames.push({ event: "done", data: done });
  return frames;
}

/** Write replay frames in order; `send` drops anything after the terminal frame. */
export function sendTurnFrames(send: SseSend, frames: TurnFrame[]): void {
  for (const frame of frames) send(frame.event, frame.data);
}
