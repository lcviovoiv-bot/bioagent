import { NextResponse } from "next/server";
import { forbidden } from "@/lib/auth";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { resolveOrganizationAccess } from "@/lib/organizations/scoped-access";
import { OrganizationPolicyError } from "@/lib/organizations/usage";
import { changeOrganizationMember, MemberChangeError } from "@/lib/organizations/member-management";
import {
  auditErrorCode,
  newAuditEventKey,
  newAuditRequestId,
  writeOrganizationAuditEvent,
} from "@/lib/organizations/scoped-audit";

export const dynamic = "force-dynamic";

/** Trusted deployment origin only; Host/forwarded headers never grant access. */
function memberOriginError(req: Request): "origin_configuration_required" | "forbidden" | null {
  const configured = process.env.BIOMNI_PUBLIC_URL?.trim();
  const production = process.env.NODE_ENV !== "development" && process.env.NODE_ENV !== "test";
  let expected: string;
  try {
    if (production && !configured) return "origin_configuration_required";
    const trusted = new URL(configured || req.url);
    if (!["http:", "https:"].includes(trusted.protocol) || trusted.username || trusted.password || (production && trusted.protocol !== "https:")) return "origin_configuration_required";
    expected = trusted.origin;
  } catch { return "origin_configuration_required"; }
  const origin = req.headers.get("origin");
  // Existing token/CLI clients may omit Origin. Production configuration is
  // still mandatory above. An explicit empty or opaque Origin is not omission.
  if (origin === null) return null;
  try {
    const supplied = new URL(origin);
    if (supplied.username || supplied.password || supplied.pathname !== "/" || supplied.search || supplied.hash) return "forbidden";
    return supplied.origin === expected ? null : "forbidden";
  } catch { return "forbidden"; }
}

/** Count actual UTF-8 bytes, independent of absent or forged Content-Length. */
async function readMemberBody(req: Request): Promise<unknown> {
  const limit = 4096;
  const claimed = req.headers.get("content-length");
  if (claimed && /^\d+$/.test(claimed) && Number(claimed) > limit) throw new MemberChangeError("body_too_large", 413);
  const reader = req.body?.getReader();
  if (!reader) throw new MemberChangeError("invalid_json", 400);
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength === 0) continue;
      size += value.byteLength;
      if (size > limit) {
        // Cancellation is best effort: a stalled/rejected source cancellation
        // must not keep the rejection response pending or turn 413 into 400.
        void reader.cancel().catch(() => undefined);
        throw new MemberChangeError("body_too_large", 413);
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

/** Change an existing membership. The platform ops session is not a user identity. */
export async function PATCH(req: Request, ctx: { params: Promise<{ organizationId: string }> }) {
  const respond = (body: unknown, status: number) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
  let userId: Awaited<ReturnType<typeof requireLinkedUser>>;
  try { userId = await requireLinkedUser(req); }
  catch { return respond({ error: "authentication_unavailable" }, 503); }
  if (userId instanceof NextResponse) { userId.headers.set("Cache-Control", "private, no-store"); return userId; }
  const originError = memberOriginError(req);
  if (originError) return respond({ error: originError }, originError === "forbidden" ? 403 : 503);
  if (req.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") return respond({ error: "json_required" }, 415);
  const { organizationId } = await ctx.params;
  let body: unknown;
  try {
    body = await readMemberBody(req);
  } catch (error) { return respond({ error: error instanceof MemberChangeError ? error.code : "invalid_json" }, error instanceof MemberChangeError ? error.status : 400); }
  try {
    const member = await changeOrganizationMember(prisma, organizationId, userId, body);
    return respond({ member }, 200);
  } catch (error) {
    const status = error instanceof MemberChangeError ? error.status :
      error && typeof error === "object" && "code" in error && ["P1008", "P2034", "P2028"].includes(String(error.code)) ? 409 : 503;
    const code = error instanceof MemberChangeError ? error.code : status === 409 ? "membership_retry" : "unavailable";
    // Failure audit is separate from the rolled-back mutation, and contains no
    // target details (including when a caller substitutes a foreign target ID).
    await writeOrganizationAuditEvent(prisma, {
      organizationId, eventKey: newAuditEventKey(), actor: { kind: "user", id: userId, role: "unverified" },
      action: "organization.members.change", resourceType: "organization", resourceId: organizationId,
      outcome: status === 403 ? "denied" : "error", requestId: newAuditRequestId(), detail: {},
    });
    return respond({ error: code }, status);
  }
}

function page(url: URL) {
  const take = Number(url.searchParams.get("take") ?? 25);
  const skip = Number(url.searchParams.get("skip") ?? 0);
  return {
    take: Number.isInteger(take) ? Math.max(1, Math.min(take, 100)) : 25,
    skip: Number.isInteger(skip) ? Math.max(0, Math.min(skip, 100_000)) : 0,
  };
}

/**
 * GET /api/organizations/[organizationId]/members
 *
 * 组织自助读取：仅本组织 owner（映射为 org-admin）可读取本组织分页成员。
 *  - 返回白名单字段：userId、membership role、membership status；
 *  - 不返回电话、邮箱、session 或凭据；
 *  - 查询、count、分页均带同一 organizationId 约束，杜绝跨组织泄露。
 *
 * 鉴权只来自服务端 DB 成员关系；member 读取成员列表一律 403。
 *
 * 审计：成功前先持久 success 事件（含 take/skip/count）；member 读列表写 denied
 * （role=member，身份解析成功但权限不足）；非成员/组织不存在写 denied（role=unverified）；
 * 匿名 401 不写事件。
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ organizationId: string }> },
) {
  let response: NextResponse;
  try { response = await scopedMembersGET(req, ctx); }
  catch { response = NextResponse.json({ error: "unavailable" }, { status: 503 }); }
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

async function scopedMembersGET(
  req: Request,
  ctx: { params: Promise<{ organizationId: string }> },
) {
  const { organizationId } = await ctx.params;
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  try {
    // Session resolution retains its existing contract outside this transaction.
    // Membership authorization, rows/count and success audit share one snapshot;
    // SQLite serializes this operation with revocation and conflicts fail closed.
    return await prisma.$transaction(async (tx) => {
    const access = await resolveOrganizationAccess(organizationId, userId, tx);
    // member（非 org-admin）读成员列表 → denied（身份可信，权限不足）。
    if (!access.isOrgAdmin) {
      await writeOrganizationAuditEvent(tx, {
        organizationId: access.organizationId,
        eventKey: newAuditEventKey(),
        actor: { kind: "user", id: userId, role: access.rbacRole },
        action: "organization.members.read",
        resourceType: "organization",
        resourceId: access.organizationId,
        outcome: "denied",
        requestId: newAuditRequestId(),
        detail: { errorCode: "members_requires_org_admin" },
      });
      return forbidden("members_requires_org_admin");
    }

    const { take, skip } = page(new URL(req.url));
    // 查询、count、分页均使用服务端解析出的 organizationId（与成员关系一致），
    // 不用 URL 原始参数作授权范围，杜绝任何路径参数与成员关系错位的可能。
    const [members, total] = await Promise.all([
      tx.organizationMember.findMany({
        where: { organizationId: access.organizationId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take,
        skip,
        select: { userId: true, role: true, status: true },
      }),
      tx.organizationMember.count({ where: { organizationId: access.organizationId } }),
    ]);

    // 成功响应前先持久成功事件；审计不可用不能返回已审计的 200。
    const audit = await writeOrganizationAuditEvent(tx, {
      organizationId: access.organizationId,
      eventKey: newAuditEventKey(),
      actor: { kind: "user", id: userId, role: access.rbacRole },
      action: "organization.members.read",
      resourceType: "organization",
      resourceId: access.organizationId,
      outcome: "success",
      requestId: newAuditRequestId(),
      detail: { take, skip, count: total },
    });
    if (!audit.ok) {
      return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
    }

    return NextResponse.json({ members, total, take, skip });
    }, { isolationLevel: "Serializable", maxWait: 5_000, timeout: 15_000 });
  } catch (error) {
    if (error instanceof OrganizationPolicyError) {
      await writeOrganizationAuditEvent(prisma, {
        organizationId,
        eventKey: newAuditEventKey(),
        actor: { kind: "user", id: userId, role: "unverified" },
        action: "organization.members.read",
        resourceType: "organization",
        resourceId: organizationId,
        outcome: "denied",
        requestId: newAuditRequestId(),
        detail: { errorCode: auditErrorCode(error.code) },
      });
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    await writeOrganizationAuditEvent(prisma, {
      organizationId,
      eventKey: newAuditEventKey(),
      actor: { kind: "user", id: userId, role: "unverified" },
      action: "organization.members.read",
      resourceType: "organization",
      resourceId: organizationId,
      outcome: "error",
      requestId: newAuditRequestId(),
      detail: {},
    });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
