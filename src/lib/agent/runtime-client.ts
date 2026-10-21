export type RuntimeFrame = { id: number; type: string; payload: Record<string, unknown> };

/** Incremental SSE parsing handles CRLF, split UTF-8 chunks and reconnect cursors. */
export function createRuntimeFrameParser(onFrame: (frame: RuntimeFrame) => void) {
  let buffer = "";
  return (text: string) => {
    buffer += text;
    for (;;) {
      const match = /\r?\n\r?\n/.exec(buffer);
      if (!match) return;
      const frame = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      let id = 0, type = "message";
      const data: string[] = [];
      for (const line of frame.split(/\r?\n/)) {
        if (line.startsWith("id:")) id = Number(line.slice(3).trim());
        else if (line.startsWith("event:")) type = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      if (!Number.isSafeInteger(id) || id < 1 || !data.length) continue;
      try {
        const payload: unknown = JSON.parse(data.join("\n"));
        if (payload && typeof payload === "object" && !Array.isArray(payload)) onFrame({ id, type, payload: payload as Record<string, unknown> });
      } catch { /* an invalid frame cannot advance the persisted cursor */ }
    }
  };
}
