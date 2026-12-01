import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import {
  mutateOrganizationMember,
  OrgWriteError,
  orgWriteResponse,
  parseDepartment,
  parseRole,
  type MemberVerb,
} from "./member-write";

const headers = { "Cache-Control": "private, no-store" };

export type MemberVerbParams = { targetUserId: string; organizationId: string };

/**
 * 兼容面统一执行器：五个 verb 共用一套鉴权、来源校验、body 白名单与错误映射。
 *
 * 路径形态严格对齐 INV-07 §1.2：`/api/users/{target}/organizations/{org}/<verb>`，
 * 其中 `DELETE .../{org}` 等价 `remove`，其余为 POST/PATCH 子路径。
 */
export async function runMemberVerb(
  req: Request,
  ctx: { params: Promise<MemberVerbParams> },
  verb: MemberVerb,
): Promise<NextResponse> {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }

  try {
    assertSameOrigin(req);
    const { targetUserId, organizationId } = await ctx.params;
    if (!targetUserId || !organizationId) return NextResponse.json({ error: "invalid_path" }, { status: 400, headers });

    let role: "owner" | "member" | undefined;
    let department: string | undefined;

    if (verb === "role" || verb === "department") {
      const body = await readJsonObject(req, 1024);
      const allowed = verb === "role" ? ["role"] : ["department"];
      if (Object.keys(body).some((key) => !allowed.includes(key))) {
        return NextResponse.json({ error: "unexpected_fields" }, { status: 400, headers });
      }
      if (verb === "role") role = parseRole(body.role);
      else department = parseDepartment(body.department);
    }

    const result = await mutateOrganizationMember(prisma, {
      organizationId,
      targetUserId,
      actorUserId: userId,
      verb,
      role,
      department,
    });
    return NextResponse.json({ member: result }, { status: 200, headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status, headers });
    }
    if (error instanceof OrgWriteError && error.status === 400) {
      return NextResponse.json({ error: error.code }, { status: 400, headers });
    }
    const mapped = orgWriteResponse(error);
    return NextResponse.json(mapped.body, { status: mapped.status, headers });
  }
}
