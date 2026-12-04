import { NextResponse } from "next/server";
import { adminRead, adminWrite, adminWriteError, inAdminWriteTx } from "@/lib/admin/surface/gate";
import { decidePublicationRequest, listPublicationRequests, PublicationNotFound } from "@/lib/admin/surface/skills";
import { fail, pickFields, queryOf, readJsonObject } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

/**
 * `GET|POST /api/admin/skills/publication-requests` —— 对应上游同名端点。
 *
 * GET：申请列表（默认全部，`status=pending` 只看待审）。
 * POST：`{id, decision: "approve"|"reject", note}` 决策。
 *
 * 幂等：已经决策过的申请再次提交同一决策返回 `replayed: true`，不改写已决策记录；
 * 批准时会同时把该技能可见性提到 `org`（写一条配置版本 + 变更记录）。
 */
export async function GET(req: Request) {
  const gate = await adminRead(req, "admin.skills.publication-requests.read");
  if (gate instanceof NextResponse) return gate;
  const status = queryOf(req).get("status") ?? undefined;
  return NextResponse.json(await listPublicationRequests(status));
}

export async function POST(req: Request) {
  const gate = await adminWrite(req);
  if (gate instanceof NextResponse) return gate;
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");
  const { value, unsupported } = pickFields<{ id: string; decision: "approve" | "reject"; note?: string }>(
    body,
    ["id", "decision", "note"],
  );
  if (unsupported.length) return fail(`unsupported_fields:${unsupported.join(",")}`);
  if (typeof value.id !== "string" || !value.id) return fail("id_required");
  if (value.decision !== "approve" && value.decision !== "reject") return fail("invalid_decision");

  try {
    const result = await inAdminWriteTx(
      gate,
      `admin.skills.publication-requests.${value.decision}`,
      async (tx) => decidePublicationRequest(tx, {
        id: value.id,
        decision: value.decision,
        note: value.note ?? "",
        adminUserId: gate.credential.adminId,
      }),
      `request=${value.id}`,
    );
    return NextResponse.json({
      id: result.request.id,
      skillId: result.request.skillId,
      status: result.request.status,
      replayed: result.replayed,
    });
  } catch (error) {
    if (error instanceof PublicationNotFound) return fail("not_found", 404);
    return adminWriteError(error);
  }
}
