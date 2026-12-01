/**
 * `/api/know-how/*` 路由共用的小工具。
 *
 * 只做三件事：取 actor、把 store 的失败翻译成 HTTP、把状态机动作包成一次
 * 「读 → 判权 → 迁移 → 落盘」。状态机有 6 个端点，动作逻辑只写一遍。
 */
import { NextResponse } from "next/server";
import { resolveActor } from "./know-how-actor";
import {
  nextStatus,
  summarize,
  type KnowHowAction,
  type KnowHowDocument,
} from "./know-how";
import { loadSkill, saveSkill } from "./know-how-store";
import {
  decideMutate,
  decidePublish,
  DENIAL_MESSAGES,
  type KnowHowActor,
} from "./know-how-permissions";

export async function actorFrom(req: Request): Promise<KnowHowActor> {
  return resolveActor(req);
}

export function denialResponse(decision: { reason: keyof typeof DENIAL_MESSAGES; status: 401 | 403 }) {
  return NextResponse.json(
    { error: DENIAL_MESSAGES[decision.reason], reason: decision.reason },
    { status: decision.status },
  );
}

export type Loaded = { ok: true; document: KnowHowDocument } | { ok: false; response: NextResponse };

/** 读技能；不存在 404，坏包 500（坏包不能伪装成空包）。 */
export function loadOr404(id: string): Loaded {
  const decoded = decodeURIComponent(id);
  const loaded = loadSkill(decoded);
  if (loaded.ok) return { ok: true, document: loaded.skill.document };
  if (loaded.reason === "not_found") {
    return { ok: false, response: NextResponse.json({ error: loaded.message, reason: "not_found" }, { status: 404 }) };
  }
  return {
    ok: false,
    response: NextResponse.json({ error: loaded.message, reason: loaded.reason }, { status: 500 }),
  };
}

/**
 * 状态迁移的统一入口。
 *
 * 判权分两档：`approve_publication`（pending → published）只认审核人，其余五个
 * 动作只认所有者。官方包 `owner === ""` 因此连申请发布都做不了 —— 想改先 fork。
 */
export async function runStatusAction(
  req: Request,
  rawId: string,
  action: KnowHowAction,
): Promise<NextResponse> {
  const actor = await actorFrom(req);
  const id = decodeURIComponent(rawId);
  const loaded = loadOr404(id);
  if (!loaded.ok) return loaded.response;

  // 判权按**动作**而不是按目标状态：审核人发布别人的技能时不该被 owner 检查拦住，
  // 而所有者对已发布技能发起 request-publication（必然是 409）也应该先看到 403 ——
  // 权限先于状态，避免用状态码泄漏「这个 id 存不存在、处于什么状态」。
  const gate = action === "approve_publication" ? decidePublish(actor) : decideMutate(actor, loaded.document);
  if (!gate.ok) return denialResponse(gate);

  const previous = loaded.document.status;
  const transition = nextStatus(previous, action);
  if (!transition.ok) {
    return NextResponse.json(
      { error: transition.message, reason: "invalid_transition", from: previous, action },
      { status: 409 },
    );
  }

  const next = { ...loaded.document, status: transition.status };
  const saved = saveSkill(next);
  return NextResponse.json({
    skill: summarize(next),
    previousStatus: previous,
    status: transition.status,
    changed: transition.changed,
    from: previous,
    action,
    path: saved.path,
  });
}
