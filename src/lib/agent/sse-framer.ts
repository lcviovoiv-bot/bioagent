/**
 * Incremental Server-Sent Events framing shared by the browser transport
 * (`stream-client`) and the model streaming client (`llm-client`).
 *
 * The previous implementations decoded each chunk and split the accumulated
 * buffer on `\n\n`. That is fine on a healthy local socket, but it breaks on a
 * real network in three ways:
 *
 *   1. Proxies (nginx, some CDNs, HTTP/1.1 -> HTTP/2 bridges) rewrite line
 *      endings to CRLF. `\r\n\r\n` does not contain `\n\n`, so no frame is
 *      ever recognised and the whole turn arrives as one unparsable blob.
 *   2. A UTF-8 character or an event boundary can be split across chunks.
 *   3. `buffer.slice()` per frame is O(n^2); a long thinking stream (thousands
 *      of one-token frames) makes that quadratic copy dominate.
 *
 * This parser follows the SSE line-terminator rules (CRLF, LF, CR), keeps a
 * cursor instead of copying the tail per frame, and only emits complete frames
 * (terminated by a blank line) unless `end()` is called.
 */

export type SseFrame = { event: string; data: string };

export type SseFramer = {
  /** Feed one raw chunk (arbitrary byte boundaries). */
  push(chunk: Uint8Array): void;
  /** Flush the final frame, even without its terminating blank line. */
  end(): void;
};

const LF = 10;
const CR = 13;
const COLON = 58;
const SPACE = 32;
const DEFAULT_EVENT = "message";

export function createSseFramer(onFrame: (frame: SseFrame) => void): SseFramer {
  const decoder = new TextDecoder();
  let buffer = "";
  /** Start of the first line that has not been consumed yet. */
  let cursor = 0;
  let event = DEFAULT_EVENT;
  const data: string[] = [];

  const dispatch = () => {
    if (data.length) onFrame({ event, data: data.join("\n") });
    event = DEFAULT_EVENT;
    data.length = 0;
  };

  /** One complete line of the event stream. */
  const consume = (text: string) => {
    if (text === "") {
      dispatch();
      return;
    }
    // ":" starts a comment; providers use it for keep-alive pings.
    if (text.charCodeAt(0) === COLON) return;
    const colon = text.indexOf(":");
    const field = colon === -1 ? text : text.slice(0, colon);
    let value = colon === -1 ? "" : text.slice(colon + 1);
    if (value.charCodeAt(0) === SPACE) value = value.slice(1);
    if (field === "event") event = value.trim() || DEFAULT_EVENT;
    else if (field === "data") data.push(value);
  };

  const drain = (final: boolean) => {
    const length = buffer.length;
    let index = cursor;
    while (index < length) {
      const code = buffer.charCodeAt(index);
      if (code === LF) {
        consume(buffer.slice(cursor, index));
        cursor = index + 1;
        index = cursor;
        continue;
      }
      if (code === CR) {
        // A trailing CR may be the first half of a CRLF split across chunks.
        if (index + 1 >= length && !final) break;
        consume(buffer.slice(cursor, index));
        cursor = index + (buffer.charCodeAt(index + 1) === LF ? 2 : 1);
        index = cursor;
        continue;
      }
      index += 1;
    }
    if (final && cursor < length) {
      consume(buffer.slice(cursor));
      cursor = length;
    }
    // Drop everything that was already consumed; only an incomplete line and a
    // possibly-split CR remain, so this copy stays O(line).
    if (cursor > 0) {
      buffer = buffer.slice(cursor);
      cursor = 0;
    }
  };

  return {
    push(chunk: Uint8Array) {
      buffer += decoder.decode(chunk, { stream: true });
      drain(false);
    },
    end() {
      buffer += decoder.decode();
      drain(true);
      // A provider that closes without the final blank line still sent a frame.
      dispatch();
    },
  };
}
