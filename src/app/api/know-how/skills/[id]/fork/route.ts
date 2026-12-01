import { NextResponse } from "next/server";
import { actorFrom, denialResponse, loadOr404 } from "@/lib/skills/know-how-http";
import { decideRead, DENIAL_MESSAGES } from "@/lib/skills/know-how-permissions";
import { isValidSkillId, summarize } from "@/lib/skills/know-how";
import { loadSkill, saveSkill } from "@/lib/skills/know-how-store";

type Params = { params: Promise<{ id: string }> };

/** fork 出来的 id 不超过这条线（`<id>-fork-99` 之类），避免无限拼长。 */
const MAX_FORK_ID_CHARS = 100;

function localSlug(raw: string): string {
  return raw
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, MAX_FORK_ID_CHARS - 4);
}

/** 挑一个没被官方／覆盖层占用的 fork id。 */
function availableForkId(base: string): string | null {
  const trimmed = base.slice(0, MAX_FORK_ID_CHARS);
  const stem = trimmed.slice(0, MAX_FORK_ID_CHARS - 4);
  for (let n = 1; n < 100; n += 1) {
    const candidate = n === 1 ? trimmed : `${stem}-${n}`;
    if (!isValidSkillId(candidate)) continue;
    const probe = loadSkill(candidate);
    if (!probe.ok && probe.reason === "not_found") return candidate;
  }
  return null;
}

/**
 * POST /api/know-how/skills/[id]/fork
 *
 * 骨架实现：复制文件与入口，落到调用者的覆盖层，状态一律 `private`。
 * 与上游的差异只有一处 —— 上游 `fork` 在组织内共享语义下可能直接挂 org 可见，
 * 我方等 `OrganizationEntitlement` 接通后再补（INV-09 §4.4）。
 */
export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  const actor = await actorFrom(req);
  if (!actor.userId) {
    return NextResponse.json(
      { error: DENIAL_MESSAGES.unauthenticated, reason: "unauthenticated" },
      { status: 401 },
    );
  }
  const loaded = loadOr404(id);
  if (!loaded.ok) return loaded.response;
  const decision = decideRead(actor, loaded.document);
  if (!decision.ok) return denialResponse(decision);

  let body: { id?: unknown } = {};
  try {
    body = (await req.json()) as { id?: unknown };
  } catch {
    body = {};
  }
  const requested = typeof body.id === "string" ? body.id : undefined;
  const base = requested ? localSlug(requested) : `${loaded.document.id}-fork`;
  const nextId = availableForkId(base);
  if (!nextId) {
    return NextResponse.json({ error: "无法分配 fork id", reason: "id_conflict" }, { status: 409 });
  }

  const document = {
    ...loaded.document,
    id: nextId,
    status: "private" as const,
    owner: actor.userId,
    org_visibility: "private" as const,
    _meta: { ...loaded.document._meta, skill: nextId, forkOf: loaded.document.id },
    files: { ...loaded.document.files },
  };
  const saved = saveSkill(document);
  return NextResponse.json(
    {
      skill: summarize(document),
      forkedFrom: loaded.document.id,
      path: saved.path,
    },
    { status: 201 },
  );
}
