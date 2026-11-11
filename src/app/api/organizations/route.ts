import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import { createTeam } from "@/lib/organizations/team";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

function integer(value: string | null, fallback: number, min: number, max: number) {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= min && number <= max ? number : null;
}

/** Create a team: the caller becomes the owner (org-admin) in the same transaction. */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) { userId.headers.set("Cache-Control", headers["Cache-Control"]); return userId; }
  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, 4096);
    const organization = await createTeam(userId, body);
    return NextResponse.json({ organization }, { status: 201, headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers });
    }
    return NextResponse.json({ error: "organizations_unavailable" }, { status: 503, headers });
  }
}

/** User discovery only: active membership ∩ active organization ∩ legal role. */
export async function GET(req: Request) {
  try {
    const userId = await requireLinkedUser(req);
    if (userId instanceof NextResponse) { userId.headers.set("Cache-Control", headers["Cache-Control"]); return userId; }
    const url = new URL(req.url);
    const take = integer(url.searchParams.get("take"), 25, 1, 50);
    const skip = integer(url.searchParams.get("skip"), 0, 0, 100_000);
    if (take === null || skip === null) return NextResponse.json({ error: "invalid_paging" }, { status: 400, headers });
    const result = await prisma.$transaction(async (tx) => {
      const scope = Prisma.sql`FROM "Organization" o JOIN "OrganizationMember" m ON m."organizationId" = o."id"
        WHERE m."userId" = ${userId} AND m."status" = 'active' AND o."status" = 'active' AND m."role" IN ('owner', 'member')`;
      const organizations = await tx.$queryRaw<Array<{ id: string; name: string; role: "owner" | "member" }>>(Prisma.sql`
        SELECT o."id", o."name", m."role" ${scope} ORDER BY o."createdAt" ASC, o."id" ASC LIMIT ${take} OFFSET ${skip}`);
      const counts = await tx.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`SELECT COUNT(*) AS total ${scope}`);
      return { organizations: organizations.map((org) => ({ id: org.id, name: org.name, role: org.role === "owner" ? "org-admin" : "member" })), total: Number(counts[0].total), take, skip };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json(result, { headers });
  } catch {
    return NextResponse.json({ error: "organizations_unavailable" }, { status: 503, headers });
  }
}
