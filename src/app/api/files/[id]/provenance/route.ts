import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { resolveFileProvenance } from "@/lib/files/provenance";

export const dynamic = "force-dynamic";

/**
 * GET /api/files/[id]/provenance
 *
 * 结果行「在轨迹中查看来源」的数据源（对齐上游 `View source in trace`）：
 * 文件 → 产出它的助手消息 → 该消息的 tool 级步骤。找不到产出消息时返回
 * `messageId: null`、`steps: []`，前端只显示所属任务，不编造步骤。
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  try {
    const provenance = await resolveFileProvenance(userId, id);
    if (!provenance) return NextResponse.json({ error: "file_not_found" }, { status: 404 });
    return NextResponse.json({ provenance }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
