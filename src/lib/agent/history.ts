import { prisma } from "@/lib/db";

/**
 * Conversation memory for 智生.
 *
 * Messages were always persisted (Conversation/Message), but the LLM call only
 * ever received the current query — so every turn was amnesiac: 「它/这个/改成3个」
 * referred to nothing, and a refresh started a whole new thread. This module
 * reads the stored transcript back and hands a bounded slice of it to the model.
 */

/** A single replayed turn handed back to the model. */
export type HistoryTurn = { role: "user" | "assistant"; content: string };

/**
 * How much history rides along. Answers that carry a catalog card can be
 * thousands of characters of near-boilerplate, so the window is bounded three
 * ways: by turn count, by per-message length, and by a total character budget.
 */
export const HISTORY_MAX_MESSAGES = 12;
export const HISTORY_MAX_CHARS_PER_MESSAGE = 1200;
export const HISTORY_MAX_CHARS = 6000;

const ELLIPSIS = "…（已截断）";

/**
 * Attachment names are replayed in one fixed sentence, never as a list or a
 * table. The names themselves come from the database — i.e. from whatever the
 * researcher uploaded — so they stay data: "<" is escaped so a crafted file
 * name cannot open a tag the model reads as an instruction, and a long name is
 * capped instead of stretching the turn.
 */
const ATTACHMENT_NAME_MAX = 60;
const ATTACHMENT_NAMES_MAX = 3;

function renderAttachmentLine(payload: string): string {
  let list: unknown;
  try {
    list = (JSON.parse(payload || "{}") as { attachments?: unknown }).attachments;
  } catch {
    return "";
  }
  if (!Array.isArray(list)) return "";
  const names: string[] = [];
  for (const raw of list) {
    const name = (raw as { name?: unknown })?.name;
    if (typeof name !== "string") continue;
    const clean = name.replace(/</g, "\\u003c").replace(/\s+/g, " ").trim();
    if (!clean) continue;
    names.push(clean.length > ATTACHMENT_NAME_MAX ? `${clean.slice(0, ATTACHMENT_NAME_MAX)}…` : clean);
  }
  if (!names.length) return "";
  const shown = names.slice(0, ATTACHMENT_NAMES_MAX).join("、");
  const rest = names.length > ATTACHMENT_NAMES_MAX ? ` 等 ${names.length} 个` : "";
  // The transport really does hand nothing to the sandbox: say so, so a replay
  // never reads as "these bytes are here for you".
  return `本轮附件：${shown}${rest}（未载入执行环境）`;
}

type LooseCard = {
  kind?: unknown;
  plan?: { name?: unknown; estimateCredits?: unknown; status?: unknown };
  name?: unknown;
  items?: unknown;
  headline?: unknown;
  jobId?: unknown;
  status?: unknown;
  docs?: unknown;
  text?: unknown;
};

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}${ELLIPSIS}`;
}

/**
 * Compress a stored assistant payload into one line of plain prose.
 *
 * The reply text alone loses what was actually *produced* — a catalog, a data
 * check, a run. Replaying a short digest of the cards keeps follow-ups like
 * 「把刚才那个分析的样本数改成 3」 answerable without spending a screenful of
 * tokens re-serialising the card JSON.
 */
export function renderCardsDigest(payload: string): string {
  let cards: unknown;
  try {
    cards = (JSON.parse(payload || "{}") as { cards?: unknown }).cards;
  } catch {
    return "";
  }
  if (!Array.isArray(cards)) return "";

  const notes: string[] = [];
  for (const raw of cards) {
    const c = raw as LooseCard;
    switch (c?.kind) {
      case "pipelines":
        notes.push(`展示了 ${Array.isArray(c.items) ? c.items.length : 0} 个分析项目目录`);
        break;
      case "wallet":
        notes.push("查询了积分余额");
        break;
      case "data_qa":
        notes.push(`完成一次数据体检：${String(c.headline ?? "").slice(0, 60)}`);
        break;
      case "job":
        notes.push(`任务 ${String(c.jobId ?? "")} 当前状态 ${String(c.status ?? "")}`);
        break;
      case "citations":
        notes.push(`引用了 ${Array.isArray(c.docs) ? c.docs.length : 0} 条内部依据`);
        break;
      case "notice":
        notes.push(`给出提示：${String(c.text ?? "").slice(0, 60)}`);
        break;
      case "clarification": {
        // Keep what was actually asked so a later turn never re-asks it and the
        // model can tell an old topic from the current one.
        const questions = Array.isArray((raw as { questions?: unknown }).questions)
          ? ((raw as { questions: { title?: unknown }[] }).questions)
          : [];
        const titles = questions.map((q) => String(q?.title ?? "")).filter(Boolean).slice(0, 6);
        notes.push(
          `发起了澄清${titles.length ? `：${titles.join("；")}` : ""}`,
        );
        break;
      }
      default:
        break;
    }
  }
  return notes.join("；");
}

/**
 * Trim a transcript to the replayable window.
 *
 * Newest turns matter most, so the head is dropped rather than the tail, and
 * the result never opens on an assistant line — a transcript that starts with
 * an answer to nothing reads to the model as a half turn.
 */
export function windowHistory(
  turns: HistoryTurn[],
  opts: { maxMessages?: number; maxChars?: number; maxCharsPerMessage?: number } = {},
): HistoryTurn[] {
  const maxMessages = opts.maxMessages ?? HISTORY_MAX_MESSAGES;
  const maxChars = opts.maxChars ?? HISTORY_MAX_CHARS;
  const perMessage = opts.maxCharsPerMessage ?? HISTORY_MAX_CHARS_PER_MESSAGE;

  let kept = turns
    .slice(-maxMessages)
    .map((t) => ({ role: t.role, content: clip((t.content || "").trim(), perMessage) }))
    .filter((t) => t.content.length > 0);

  let total = kept.reduce((n, t) => n + t.content.length, 0);
  while (kept.length > 0 && total > maxChars) {
    total -= kept[0].content.length;
    kept = kept.slice(1);
  }

  while (kept.length > 0 && kept[0].role !== "user") kept = kept.slice(1);
  return kept;
}

/**
 * Read the transcript of `conversationId` back as replayable turns.
 *
 * Scoped by `userId` as well as conversation id so a guessed id can never pull
 * another account's history into a prompt.
 */
export async function loadConversationHistory(input: {
  conversationId: string;
  userId: string;
  /**
   * The current turn's user message, when the caller already persisted it
   * (the public API answers with its id before the turn runs). It is the
   * prompt itself, so replaying it through history would send it twice.
   */
  excludeMessageId?: string;
}): Promise<HistoryTurn[]> {
  const rows = await prisma.message.findMany({
    // Projected run-event lines (role `run_event`) are display-only; a model
    // turn must never read them as something the user said.
    where: {
      conversationId: input.conversationId,
      conversation: { userId: input.userId },
      role: { in: ["user", "assistant"] },
      ...(input.excludeMessageId ? { id: { not: input.excludeMessageId } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: HISTORY_MAX_MESSAGES,
  });

  const turns: HistoryTurn[] = rows.reverse().map((m) => {
    const digest = m.role === "assistant" ? renderCardsDigest(m.payload) : "";
    const attachments = m.role === "assistant" ? "" : renderAttachmentLine(m.payload);
    return {
      role: m.role === "assistant" ? "assistant" : "user",
      content: digest ? `${m.content}\n（本轮结果：${digest}）` : [m.content, attachments].filter(Boolean).join("\n"),
    };
  });

  return windowHistory(turns);
}
