import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin } from "@/lib/settings/http";
import { sharingCapability } from "@/lib/organizations/sharing";
import { ArtifactShareError, createArtifactShare, listArtifactShares } from "@/lib/shares/artifact-share";

export const dynamic = "force-dynamic";

/**
 * GET  /api/artifact-shares?kind=&artifactId=   我发起的分享 + 本工作区的分享能力
 * POST /api/artifact-shares {kind, artifactIds, audience, granteeUserIds}
 *
 * 对齐上游 `GET/POST /v2/artifact-shares`：分享是独立资源，不是会话分享的开关。
 * 个人工作区下 POST 返回 403 `sharing_disabled_for_workspace`（与上游同码）；
 * GET 里带 `capability`，前端据此决定「分享链接」这一项显不显示 —— 上游也是
 * `fileSharing` 为空就整块不渲染。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const url = new URL(req.url);
  try {
    const [shares, capability] = await Promise.all([
      listArtifactShares({
        userId,
        kind: url.searchParams.get("kind"),
        artifactId: url.searchParams.get("artifactId"),
      }),
      sharingCapability(userId),
    ]);
    return NextResponse.json(
      {
        shares,
        capability: {
          enabled: capability.enabled,
          workspaceType: capability.workspaceType,
          canShareWithWorkspace: capability.canShareWithWorkspace,
          onlyAdminsCanShareProjectsWithWorkspace: capability.onlyAdminsCanShareProjectsWithWorkspace,
          deniedReason: capability.deniedReason,
        },
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    assertSameOrigin(req);
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const body = (await req.json().catch(() => null)) as
    | { kind?: unknown; artifactIds?: unknown; artifact_id?: unknown; artifact_ids?: unknown; audience?: unknown; granteeUserIds?: unknown; grantee_user_ids?: unknown }
    | null;
  // 上游字段名（artifact_id / artifact_ids / grantee_user_ids）一并接受，
  // 免得调用方为了对齐再写一层适配。
  const rawIds = body?.artifactIds ?? body?.artifact_ids ?? body?.artifact_id;
  const artifactIds = Array.isArray(rawIds) ? rawIds : typeof rawIds === "string" ? [rawIds] : [];
  const rawGrantees = body?.granteeUserIds ?? body?.grantee_user_ids;
  const granteeUserIds = Array.isArray(rawGrantees) ? rawGrantees : [];

  try {
    const share = await createArtifactShare({
      userId,
      kind: typeof body?.kind === "string" ? body.kind : "",
      artifactIds: artifactIds.filter((id): id is string => typeof id === "string"),
      audience: typeof body?.audience === "string" ? body.audience : "people",
      granteeUserIds: granteeUserIds.filter((id): id is string => typeof id === "string"),
    });
    return NextResponse.json({ share }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ArtifactShareError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
