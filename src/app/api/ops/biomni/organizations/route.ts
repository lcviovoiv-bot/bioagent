import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

function page(url: URL) {
  const take = Number(url.searchParams.get("take") ?? 25);
  const skip = Number(url.searchParams.get("skip") ?? 0);
  return { take: Number.isInteger(take) ? Math.max(1, Math.min(take, 100)) : 25, skip: Number.isInteger(skip) ? Math.max(0, Math.min(skip, 100_000)) : 0 };
}

export async function GET(req: Request) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;
  const url = new URL(req.url);
  const q = url.searchParams.get("q")?.trim().slice(0, 120) ?? "";
  const status = url.searchParams.get("status")?.trim().slice(0, 32) ?? "";
  const { take, skip } = page(url);
  const where = { ...(status ? { status } : {}), ...(q ? { OR: [{ name: { contains: q } }, { slug: { contains: q } }, { id: { contains: q } }] } : {}) };
  try {
    const [organizations, total] = await Promise.all([
      prisma.organization.findMany({ where, orderBy: { createdAt: "desc" }, take, skip }),
      prisma.organization.count({ where }),
    ]);
    const ids = organizations.map((organization) => organization.id);
    const [members, entitlements] = await Promise.all([
      prisma.organizationMember.groupBy({ by: ["organizationId"], where: { organizationId: { in: ids }, status: "active" }, _count: { _all: true } }),
      prisma.organizationEntitlement.findMany({ where: { organizationId: { in: ids } } }),
    ]);
    const memberCounts = new Map(members.map((row) => [row.organizationId, row._count._all]));
    const entitlementMap = new Map(entitlements.map((row) => [row.organizationId, row]));
    await prisma.opsAudit.create({ data: { adminUserId: gate.admin.id, action: "biomni.organizations.read", note: `count=${organizations.length}; take=${take}; skip=${skip}` } });
    return NextResponse.json({
      organizations: organizations.map((organization) => ({ ...organization, activeMemberCount: memberCounts.get(organization.id) ?? 0, entitlement: entitlementMap.get(organization.id) ?? null })),
      total, take, skip, admin: gate.admin.username,
    });
  } catch {
    return NextResponse.json({ error: "organizations_unavailable" }, { status: 503 });
  }
}

export async function POST(req: Request) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;
  let input: Record<string, unknown>;
  try {
    const body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "invalid_body" }, { status: 400 });
    input = body as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const slug = typeof input.slug === "string" ? input.slug.trim().toLowerCase() : "";
  const ownerUserId = typeof input.ownerUserId === "string" ? input.ownerUserId.trim() : "";
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  const timezone = typeof input.timezone === "string" ? input.timezone.trim() : "Asia/Shanghai";
  const dailyLimitFen = input.dailyLimitFen === null ? null : input.dailyLimitFen;
  const maxConcurrent = input.maxConcurrent ?? 2;
  const maxCpuCores = input.maxCpuCores ?? 8;
  const maxMemoryMb = input.maxMemoryMb ?? 32768;
  if (!name || name.length > 120 || !/^[a-z0-9](?:[a-z0-9-]{0,60}[a-z0-9])?$/.test(slug)) return NextResponse.json({ error: "invalid_organization_identity" }, { status: 400 });
  if (!ownerUserId || ownerUserId.length > 128) return NextResponse.json({ error: "owner_user_required" }, { status: 400 });
  if (reason.length < 8 || reason.length > 500) return NextResponse.json({ error: "reason_required" }, { status: 400 });
  if (typeof dailyLimitFen !== "number" && dailyLimitFen !== null || dailyLimitFen !== null && (!Number.isSafeInteger(dailyLimitFen) || dailyLimitFen < 0)) return NextResponse.json({ error: "invalid_daily_limit" }, { status: 400 });
  if (![maxConcurrent, maxCpuCores, maxMemoryMb].every(Number.isSafeInteger) || Number(maxConcurrent) < 1 || Number(maxCpuCores) < 1 || Number(maxMemoryMb) < 1) return NextResponse.json({ error: "invalid_resource_limits" }, { status: 400 });
  try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }); } catch { return NextResponse.json({ error: "invalid_timezone" }, { status: 400 }); }

  try {
    const created = await prisma.$transaction(async (tx) => {
      const owner = await tx.user.findUnique({ where: { id: ownerUserId }, select: { id: true } });
      if (!owner) throw new Error("organization_owner_not_found");
      const organization = await tx.organization.create({ data: { name, slug, ownerUserId } });
      await tx.organizationMember.create({ data: { organizationId: organization.id, userId: owner.id, role: "owner", status: "active" } });
      const entitlement = await tx.organizationEntitlement.create({ data: { organizationId: organization.id, timezone, dailyLimitFen: dailyLimitFen as number | null, maxConcurrent: Number(maxConcurrent), maxCpuCores: Number(maxCpuCores), maxMemoryMb: Number(maxMemoryMb) } });
      await tx.opsAudit.create({ data: { adminUserId: gate.admin.id, targetUserId: owner.id, action: "biomni.organization.create", note: JSON.stringify({ organizationId: organization.id, slug, reason, entitlementVersion: entitlement.version }) } });
      return { organization, entitlement };
    });
    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    const code = error && typeof error === "object" && "message" in error ? String(error.message) : "";
    const prismaCode = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code === "organization_owner_not_found") return NextResponse.json({ error: code }, { status: 404 });
    if (prismaCode === "P2002") return NextResponse.json({ error: "organization_slug_conflict" }, { status: 409 });
    return NextResponse.json({ error: "organization_create_failed" }, { status: 409 });
  }
}
