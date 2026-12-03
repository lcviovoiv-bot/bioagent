/**
 * 新建页 → 任务页的首轮交接。
 *
 * 新建页不再在本地等整轮跑完（`POST /api/chat` 是同步的，要等 agent 出结果才
 * 返回 conversationId），而是把这一轮写进 sessionStorage 后立刻跳到任务页，
 * 由任务页用 SSE 跑首轮。这样点发送后立刻能看到三面板和「分析中…」。
 *
 * sessionStorage 而不是路由参数：prompt 可能很长、含附件名，放进 URL 不合适，
 * 而且同一个 tab 的草稿本来就不该跨标签共享。
 */

/** 草稿路由的 conversationId。与 `src/app/workbench/t/new/page.tsx` 对应。 */
export const DRAFT_CONVERSATION_ID = "new";

const DRAFT_KEY = `bioagent:draft:${DRAFT_CONVERSATION_ID}`;

/** 草稿超过这个时间就不重放了：刷新页面时宁可变回空态，也不要偷偷重跑一轮。 */
const DRAFT_TTL_MS = 10 * 60 * 1000;

import type { ModelProfileId } from "@/lib/models";

export type DraftAttachment = { id: string; name: string };

export type DraftTurn = {
  query: string;
  attachments: DraftAttachment[];
  skills?: string[];
  modelTier?: "standard" | "max" | "fast" | "adaptive";
  modelProfile?: ModelProfileId;
  autoMode?: boolean;
  agentSwarm?: boolean;
  createdAt: number;
};

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    // 隐私模式或策略禁用 storage：这时退化成"跳过去但不自动发送"。
    return null;
  }
}

/** 写草稿。发送失败时任务页会保留消息，用户可原地重试。 */
export function stashDraftTurn(turn: Omit<DraftTurn, "createdAt">) {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(DRAFT_KEY, JSON.stringify({ ...turn, createdAt: Date.now() }));
  } catch {
    /* 配额满或被拒：任务页会显示空态，不阻塞跳转 */
  }
}

/**
 * 取草稿并立即删除，保证一次跳转只消费一次（StrictMode 双执行、刷新都不会重发）。
 * 过期或读不出来时返回 null。
 */
export function takeDraftTurn(): DraftTurn | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(DRAFT_KEY);
    if (!raw) return null;
    store.removeItem(DRAFT_KEY);
    const parsed = JSON.parse(raw) as Partial<DraftTurn>;
    const query = typeof parsed.query === "string" ? parsed.query.trim() : "";
    if (!query) return null;
    if (Date.now() - (Number(parsed.createdAt) || 0) > DRAFT_TTL_MS) return null;
    return {
      query,
      attachments: Array.isArray(parsed.attachments)
        ? parsed.attachments.filter(
            (item): item is DraftAttachment =>
              Boolean(item) && typeof item.id === "string" && typeof item.name === "string",
          )
        : [],
      ...(Array.isArray(parsed.skills) && parsed.skills.length ? { skills: parsed.skills.filter((s) => typeof s === "string") } : {}),
      ...(parsed.modelTier === "max" || parsed.modelTier === "standard" || parsed.modelTier === "fast" || parsed.modelTier === "adaptive"
        ? { modelTier: parsed.modelTier }
        : {}),
      ...(parsed.modelProfile === "standard" || parsed.modelProfile === "fast" || parsed.modelProfile === "premium" || parsed.modelProfile === "adaptive"
        ? { modelProfile: parsed.modelProfile }
        : {}),
      ...(typeof parsed.autoMode === "boolean" ? { autoMode: parsed.autoMode } : {}),
      ...(parsed.agentSwarm === true ? { agentSwarm: true } : {}),
      createdAt: Number(parsed.createdAt) || 0,
    };
  } catch {
    return null;
  }
}
