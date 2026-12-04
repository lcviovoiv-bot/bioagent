import { NextResponse } from "next/server";
import { adminRead, adminWrite, adminWriteError, inAdminWriteTx } from "@/lib/admin/surface/gate";
import { readSharedAccess, writeSharedAccess } from "@/lib/admin/surface/skills";
import { fail, readJsonObject } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

function stringList(value: unknown, limit: number): string[] | null {
  if (!Array.isArray(value)) return null;
  if (value.length > limit) return null;
  if (!value.every((item) => typeof item === "string" && item.length > 0 && item.length <= 120)) return null;
  return [...new Set(value as string[])];
}

/**
 * `GET|PUT /api/admin/skills/system/shared-access` —— 对应上游同名端点。
 *
 * 系统技能的共享授权：哪些组织能用到哪些系统技能。文档落
 * `PlatformConfig(skills/shared-access)`，每次写入产生新版本 + 变更记录。
 *
 * 与逐技能 `visibility` 的关系：这里是**组织维度**的批量授权，`visibility=org`
 * 的技能只对 `sharedOrgIds` 里的组织可见；`visibility=public` 不受此限制。
 */
export async function GET(req: Request) {
  const gate = await adminRead(req, "admin.skills.system.shared-access.read");
  if (gate instanceof NextResponse) return gate;
  const { doc, version, isDefault } = await readSharedAccess();
  return NextResponse.json({ ...doc, version, isDefault });
}

export async function PUT(req: Request) {
  const gate = await adminWrite(req);
  if (gate instanceof NextResponse) return gate;
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");
  const sharedOrgIds = stringList(body.sharedOrgIds, 200);
  const skillIds = stringList(body.skillIds, 500);
  if (!sharedOrgIds) return fail("invalid_shared_org_ids");
  if (!skillIds) return fail("invalid_skill_ids");
  try {
    const result = await inAdminWriteTx(
      gate,
      "admin.skills.system.shared-access.write",
      async (tx) => writeSharedAccess(tx, { sharedOrgIds, skillIds, adminUserId: gate.credential.adminId }),
      `orgs=${sharedOrgIds.length}; skills=${skillIds.length}`,
    );
    return NextResponse.json({ sharedOrgIds, skillIds, version: result.version });
  } catch (error) {
    return adminWriteError(error);
  }
}
