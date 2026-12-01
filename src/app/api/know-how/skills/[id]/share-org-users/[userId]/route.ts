import { NextResponse } from "next/server";
import { actorFrom, denialResponse, loadOr404 } from "@/lib/skills/know-how-http";
import { decideMutate } from "@/lib/skills/know-how-permissions";
import { summarize } from "@/lib/skills/know-how";
import { saveSkill } from "@/lib/skills/know-how-store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; userId: string }> };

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

/**
 * `DELETE/PATCH /api/know-how/skills/[id]/share-org-users/[userId]` (write-only; GET -> 405).
 *
 * Updates or revokes one user's shared access entry on an owned skill package.
 */
export async function DELETE(req: Request, { params }: Params) {
  const actor = await actorFrom(req);
  if (!actor.userId) {
    return denialResponse({ reason: "unauthenticated", status: 401 });
  }
  const { id, userId: targetUserId } = await params;
  const loaded = loadOr404(id);
  if (!loaded.ok) return loaded.response;

  const gate = decideMutate(actor, loaded.document);
  if (!gate.ok) return denialResponse(gate);

  const current = readSharedUsers(loaded.document._meta);
  const nextUsers = current.filter((entry) => entry.user_id !== targetUserId);
  const removed = nextUsers.length !== current.length;

  const nextDoc = {
    ...loaded.document,
    _meta: {
      ...loaded.document._meta,
      shared_org_users: nextUsers,
    },
  };
  saveSkill(nextDoc);

  return NextResponse.json({
    skill: summarize(nextDoc),
    removed_user_id: targetUserId,
    removed,
    shared_users: nextUsers,
  });
}

export async function PATCH(req: Request, { params }: Params) {
  const actor = await actorFrom(req);
  if (!actor.userId) {
    return denialResponse({ reason: "unauthenticated", status: 401 });
  }
  const { id, userId: targetUserId } = await params;
  const loaded = loadOr404(id);
  if (!loaded.ok) return loaded.response;

  const gate = decideMutate(actor, loaded.document);
  if (!gate.ok) return denialResponse(gate);

  const body = (await req.json().catch(() => null)) as { role?: unknown } | null;
  if (body?.role !== "viewer" && body?.role !== "editor") {
    return NextResponse.json({ error: "invalid_role", reason: "invalid_role" }, { status: 400 });
  }

  const current = readSharedUsers(loaded.document._meta);
  const index = current.findIndex((entry) => entry.user_id === targetUserId);
  if (index < 0) {
    return NextResponse.json({ error: "shared_user_not_found", reason: "not_found" }, { status: 404 });
  }

  const nextUsers = current.map((entry, i) => (i === index ? { ...entry, role: body.role as "viewer" | "editor" } : entry));
  const nextDoc = {
    ...loaded.document,
    _meta: {
      ...loaded.document._meta,
      shared_org_users: nextUsers,
    },
  };
  saveSkill(nextDoc);

  return NextResponse.json({
    skill: summarize(nextDoc),
    shared_users: nextUsers,
  });
}
