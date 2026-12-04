import { NextResponse } from "next/server";
import { adminRead } from "@/lib/admin/surface/gate";
import { configResource, readConfigResource } from "@/lib/admin/surface/config-resource";
import { fail } from "@/lib/admin/surface/http";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

type BucketDef = { id?: unknown; label?: unknown; minCreditsFen?: unknown; maxCreditsFen?: unknown };

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * `GET /api/admin/customer-buckets/inventory` —— 对应上游同名端点。
 *
 * 分桶规则来自配置文档（`/api/admin/customer-buckets/config`），成员**现算不落快照**：
 * 组织 → 成员 → 成员钱包可用余额求和 → 命中哪个区间就属于哪个桶。
 * 余额口径是 `availableFen`（整数分），不含冻结额度，也不含未结算账单。
 */
export async function GET(req: Request) {
  const gate = await adminRead(req, "admin.customer-buckets.inventory.read");
  if (gate instanceof NextResponse) return gate;

  const def = configResource("customer-buckets");
  if (!def) return fail("unknown_resource", 404);
  const config = await readConfigResource(def);
  const rawBuckets = Array.isArray(config.value.buckets) ? (config.value.buckets as BucketDef[]) : [];

  const buckets = rawBuckets.map((bucket, index) => ({
    id: typeof bucket.id === "string" ? bucket.id : `bucket-${index + 1}`,
    label: typeof bucket.label === "string" ? bucket.label : `Bucket ${index + 1}`,
    minCreditsFen: numberOrNull(bucket.minCreditsFen),
    maxCreditsFen: numberOrNull(bucket.maxCreditsFen),
    organizations: [] as { id: string; name: string; slug: string; members: number; availableFen: number }[],
  }));

  const organizations = await prisma.organization.findMany({
    select: { id: true, name: true, slug: true },
    orderBy: { createdAt: "asc" },
    take: 2000,
  });
  const orgIds = organizations.map((org) => org.id);

  const members = orgIds.length
    ? await prisma.organizationMember.findMany({
        where: { organizationId: { in: orgIds }, status: "active" },
        select: { organizationId: true, userId: true },
      })
    : [];
  const userIds = [...new Set(members.map((member) => member.userId))];
  const wallets = userIds.length
    ? await prisma.userWallet.findMany({ where: { userId: { in: userIds } }, select: { userId: true, availableFen: true } })
    : [];
  const balanceByUser = new Map(wallets.map((wallet) => [wallet.userId, wallet.availableFen]));

  const membersByOrg = new Map<string, string[]>();
  for (const member of members) {
    const list = membersByOrg.get(member.organizationId) ?? [];
    list.push(member.userId);
    membersByOrg.set(member.organizationId, list);
  }

  const unassigned: { id: string; name: string; slug: string; members: number; availableFen: number }[] = [];
  for (const org of organizations) {
    const userIdsOfOrg = membersByOrg.get(org.id) ?? [];
    const availableFen = userIdsOfOrg.reduce((sum, userId) => sum + (balanceByUser.get(userId) ?? 0), 0);
    const entry = { id: org.id, name: org.name, slug: org.slug, members: userIdsOfOrg.length, availableFen };
    const hit = buckets.find((bucket) => {
      const min = bucket.minCreditsFen;
      const max = bucket.maxCreditsFen;
      if (min !== null && availableFen < min) return false;
      if (max !== null && availableFen >= max) return false;
      return min !== null || max !== null;
    });
    if (hit) hit.organizations.push(entry);
    else unassigned.push(entry);
  }

  return NextResponse.json({
    buckets: buckets.map((bucket) => ({
      ...bucket,
      organizationCount: bucket.organizations.length,
      totalAvailableFen: bucket.organizations.reduce((sum, org) => sum + org.availableFen, 0),
    })),
    unassigned,
    totals: {
      organizations: organizations.length,
      members: members.length,
      configuredBuckets: buckets.length,
      assignedOrganizations: organizations.length - unassigned.length,
    },
    configVersion: config.version,
    notice:
      "桶成员是现算的（组织成员钱包 availableFen 求和），没有落快照表；未配置任何区间时所有组织都会落在 unassigned。",
  });
}
