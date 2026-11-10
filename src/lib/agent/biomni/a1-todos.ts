/** Derive a Biomni-style plan checklist from A1 think/execute/observe/solve events. */

export type A1TodoState = "done" | "running" | "pending";

export type A1TodoItem = {
  id: string;
  label: string;
  state: A1TodoState;
};

function firstLine(text: unknown): string {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean) ?? "";
}

export function deriveTodosFromA1Events(events: unknown[]): A1TodoItem[] {
  type Slot = { think?: string; executed?: boolean; observed?: boolean; solved?: boolean };
  const byRound = new Map<number, Slot>();
  for (const raw of events) {
    if (!raw || typeof raw !== "object") continue;
    const ev = raw as { type?: string; kind?: string; round?: number; text?: string };
    const kind = ev.type || ev.kind || "";
    if (!kind) continue;
    const round = typeof ev.round === "number" ? ev.round : 0;
    const slot = byRound.get(round) ?? {};
    if (kind === "think" || kind === "thinking") {
      const line = firstLine(ev.text);
      if (line) slot.think = line.slice(0, 80);
    }
    if (kind === "execute") slot.executed = true;
    if (kind === "observation") slot.observed = true;
    if (kind === "solution" || kind === "answer") slot.solved = true;
    byRound.set(round, slot);
  }
  return [...byRound.keys()]
    .sort((a, b) => a - b)
    .map((round) => {
      const slot = byRound.get(round)!;
      const label = slot.think || `\u7b2c ${round + 1} \u8f6e\u5206\u6790`;
      const state: A1TodoState = slot.solved || slot.observed
        ? "done"
        : slot.executed || slot.think
          ? "running"
          : "pending";
      return { id: `round-${round}`, label, state };
    });
}


const SUMMARY_HEADING = /^(#{1,3})\s+(summary|摘要)\b/im;
const STEPS_HEADING = /^(#{1,3})\s+(steps|步骤)\b/im;

export function looksLikePlanMarkdown(text: string): boolean {
  return Boolean(text && SUMMARY_HEADING.test(text) && STEPS_HEADING.test(text));
}

export function planTitleFromMarkdown(text: string, fallback = "\u5206\u6790\u8ba1\u5212"): string {
  const match = String(text ?? "").match(/^#\s+(.+)$/m);
  const title = match?.[1]?.trim() ?? "";
  return title || fallback;
}

function sectionBody(text: string, names: string[]): string {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  const lines = String(text ?? "").split(/\r?\n/);
  const out: string[] = [];
  let collecting = false;
  for (const line of lines) {
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      const title = heading[2].trim().split(/\s+/)[0]?.replace(/[:：]+$/, "").toLowerCase() ?? "";
      if (collecting) break;
      collecting = wanted.has(title);
      continue;
    }
    if (collecting) out.push(line);
  }
  return out.join("\n");
}

export function planStepsFromMarkdown(text: string): A1TodoItem[] {
  const body = sectionBody(text, ["Steps", "\u6b65\u9aa4"]);
  const items: A1TodoItem[] = [];
  for (const line of body.split(/\n/)) {
    const match = /^\s*\d+[\.)]\s+(.*)$/.exec(line);
    if (!match) continue;
    const rest = match[1].trim();
    const bold = /^\*\*(.+?)\*\*/.exec(rest);
    const label = (bold?.[1] || rest).replace(/[.:：]+$/, "").trim();
    if (!label) continue;
    items.push({ id: `plan-${items.length}`, label: label.slice(0, 80), state: "pending" });
  }
  return items;
}
