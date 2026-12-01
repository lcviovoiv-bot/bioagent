/**
 * Know-How 权限钩子。
 *
 * 为什么单独一层：INV-09 §4.4 的结论是写面（fork / share-org / publication）在
 * 组织协作能力落地前「做了也是空转」，但端点契约又必须先立起来。这里的做法是
 * 把判定**集中到一处**，路由只调 `decide*`，将来接 `OrganizationEntitlement`
 * 与审核流时只改这一个文件，不用回头翻 15 个路由。
 *
 * 当前口径（保守，宁可 403 不放行）：
 * - 读：`published` 公开；`pending_publication` 仅 owner 与审核人；`private` 仅 owner。
 * - 改（改文件/fork/改状态）：仅 owner。
 * - 发布审核（pending → published）：仅审核人（`BIOMNI_KNOWHOW_REVIEWER_IDS`）。
 *   未配置时**没有任何人是审核人**，管理台不能自我审核上线 —— 这是刻意的。
 */
import type { KnowHowDocument } from "./know-how";

export interface KnowHowActor {
  userId: string | null;
  orgId?: string | null;
}

export type KnowHowDenial = "unauthenticated" | "not_owner" | "not_reviewer" | "not_published";

export type KnowHowDecision = { ok: true } | { ok: false; reason: KnowHowDenial; status: 401 | 403 };

const ALLOW: KnowHowDecision = { ok: true };

export function reviewerIds(): string[] {
  return (process.env.BIOMNI_KNOWHOW_REVIEWER_IDS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function isReviewer(actor: KnowHowActor): boolean {
  if (!actor.userId) return false;
  return reviewerIds().includes(actor.userId);
}

export function isOwner(actor: KnowHowActor, document: Pick<KnowHowDocument, "owner">): boolean {
  return Boolean(actor.userId) && document.owner === actor.userId;
}

export function decideRead(actor: KnowHowActor, document: KnowHowDocument): KnowHowDecision {
  if (document.status === "published") return ALLOW;
  if (!actor.userId) return { ok: false, reason: "unauthenticated", status: 401 };
  if (isOwner(actor, document) || isReviewer(actor)) return ALLOW;
  return { ok: false, reason: "not_owner", status: 403 };
}

/**
 * 写判定。官方目录（`owner === ""`）永远不可写：它是随镜像发布的只读真值，
 * 想改必须先 fork 成自己的覆盖层副本。
 */
export function decideMutate(actor: KnowHowActor, document: Pick<KnowHowDocument, "owner">): KnowHowDecision {
  if (!actor.userId) return { ok: false, reason: "unauthenticated", status: 401 };
  if (!document.owner) return { ok: false, reason: "not_owner", status: 403 };
  if (!isOwner(actor, document)) return { ok: false, reason: "not_owner", status: 403 };
  return ALLOW;
}

export function decidePublish(actor: KnowHowActor): KnowHowDecision {
  if (!actor.userId) return { ok: false, reason: "unauthenticated", status: 401 };
  if (!isReviewer(actor)) return { ok: false, reason: "not_reviewer", status: 403 };
  return ALLOW;
}

export const DENIAL_MESSAGES: Record<KnowHowDenial, string> = {
  unauthenticated: "需要登录",
  not_owner: "只有技能所有者可以操作",
  not_reviewer: "只有审核人可以发布技能",
  not_published: "技能尚未发布",
};
