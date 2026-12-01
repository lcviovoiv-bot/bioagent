import { NextResponse } from "next/server";
import { sharesActiveOrganization } from "@/lib/organizations/sharing";
import { actorFrom, denialResponse, loadOr404 } from "@/lib/skills/know-how-http";
import { decideMutate } from "@/lib/skills/know-how-permissions";
import { summarize } from "@/lib/skills/know-how";
import { saveSkill } from "@/lib/skills/know-how-store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

type SharedOrgUserEntry = {
  user_id: string;
  role: "viewer" | "editor";
  shared_at: string;
};

function readSharedUsers(meta: Record<string, unknown>): SharedOrgUserEntry[] {
  const raw = meta.shared_org_users;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (entry): entry is SharedOrgUserEntry =>
      Boolean(entry) &&
      typeof entry === "object" &&
      typeof (entry as SharedOrgUserEntry).user_id === "string" &&
      ((entry as SharedOrgUserEntry).role === "viewer" || (entry as SharedOrgUserEntry).role === "editor") &&
      typeof (entry as SharedOrgUserEntry).shared_at === "string",
  );
}

function parseUserIds(body: Record<string, unknown>): string[] | null {
  const rawList = body.user_ids ?? body.userIds;
  if (rawList !== undefined) {
    if (!Array.isArray(rawList)) return null;
    const cleaned = rawList
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean);
    return cleaned.length === rawList.length && cleaned.length > 0 ? [...new Set(cleaned)] : null;
  }
  const single = body.user_id ?? body.userId;
  if (typeof single === "string" && single.trim()) {
    return [single.trim()];
  }
  return null;
}

/**
 * `POST /api/know-how/skills/[id]/share-org-users` (write-only; GET -> 405).
 *
 * Grants org-colleague access on an owned skill package. Every target user MUST
 * share an active organization with the skill owner (`sharesActiveOrganization`);
 * cross-organization targets are rejected fail-closed with 403.
 */
export async function POST(req: Request, { params }: Params) {
  const actor = await actorFrom(req);
  if (!actor.userId) {
    return denialResponse({ reason: "unauthenticated", status: 401 });
  }
  const { id } = await params;
  const loaded = loadOr404(id);
  if (!loaded.ok) return loaded.response;

  const gate = decideMutate(actor, loaded.document);
  if (!gate.ok) return denialResponse(gate);

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "invalid_body", reason: "invalid_body" }, { status: 400 });
  }

  const userIds = parseUserIds(body);
  if (!userIds || userIds.length > 100) {
    return NextResponse.json({ error: "user_ids_required", reason: "invalid_users" }, { status: 400 });
  }

  const role = body.role === undefined ? "viewer" : body.role;
  if (role !== "viewer" && role !== "editor") {
    return NextResponse.json({ error: "invalid_role", reason: "invalid_role" }, { status: 400 });
  }

  for (const targetId of userIds) {
    if (targetId === actor.userId) continue;
    const sameOrg = await sharesActiveOrganization(actor.userId, targetId);
    if (!sameOrg) {
      return NextResponse.json(
        { error: "cross_org_user_forbidden", reason: "cross_org_user_forbidden", user_id: targetId },
        { status: 403 },
      );
    }
  }

  const now = new Date().toISOString();
  const byId = new Map(readSharedUsers(loaded.document._meta).map((entry) => [entry.user_id, entry]));
  for (const targetId of userIds) {
    if (targetId === actor.userId) continue;
    byId.set(targetId, { user_id: targetId, role, shared_at: now });
  }

  const sharedUsers = [...byId.values()];
  const nextDoc = {
    ...loaded.document,
    _meta: {
      ...loaded.document._meta,
      shared_org_users: sharedUsers,
    },
  };
  saveSkill(nextDoc);

  return NextResponse.json({
    skill: summarize(nextDoc),
    shared_users: sharedUsers,
  });
}
