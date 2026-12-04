import { NextResponse } from "next/server";
import { adminRead, adminWrite, adminWriteError, inAdminWriteTx } from "@/lib/admin/surface/gate";
import { readSyncMetadata, recordSyncMetadata } from "@/lib/admin/surface/skills";

export const dynamic = "force-dynamic";

/**
 * `GET|POST /api/admin/skills/sync-metadata` —— 对应上游同名端点。
 *
 * 我们**没有**上游技能仓的拉取通道，所以这个端点同步的是“本地技能索引的摘要”，
 * 不是远端技能包：
 *   - GET：当前本地摘要 + 上次记录 + `stale`（索引变了但元数据没更新）
 *   - POST：重算并记录摘要（版本化写入 PlatformConfig）
 *
 * 响应里的 `scope: "local-index"` 是硬约束，不允许被读成“已与上游同步”。
 */
export async function GET(req: Request) {
  const gate = await adminRead(req, "admin.skills.sync-metadata.read");
  if (gate instanceof NextResponse) return gate;
  return NextResponse.json({ scope: "local-index", ...(await readSyncMetadata()) });
}

export async function POST(req: Request) {
  const gate = await adminWrite(req);
  if (gate instanceof NextResponse) return gate;
  try {
    const result = await inAdminWriteTx(
      gate,
      "admin.skills.sync-metadata.write",
      async (tx) => recordSyncMetadata(tx, gate.credential.adminId),
    );
    return NextResponse.json({ scope: "local-index", ...result }, { status: result.changed ? 201 : 200 });
  } catch (error) {
    return adminWriteError(error);
  }
}
