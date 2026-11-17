import { NextResponse } from "next/server";
import { adminRead } from "@/lib/admin/surface/gate";
import { listCapabilities } from "@/lib/admin/surface/capabilities";
import { readPage } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

/**
 * `GET /api/admin/capabilities` —— 对应上游同名端点。
 *
 * 返回 84 条上游契约能力 id 与本地技能索引的对账结果（匹配/未匹配），
 * 叠加运营在 `PlatformConfig(capabilities)` 里设的开关。
 * 契约条数不是验收数，未匹配不等于“做完了”。
 */
export async function GET(req: Request) {
  const gate = await adminRead(req, "admin.capabilities.read");
  if (gate instanceof NextResponse) return gate;

  const report = await listCapabilities();
  const { limit, offset } = readPage(req);
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().toLowerCase();
  const filtered = q
    ? report.items.filter((item) =>
        item.id.toLowerCase().includes(q)
        || (item.matchedSkillId ?? "").toLowerCase().includes(q)
        || (item.skillCategory ?? "").toLowerCase().includes(q))
    : report.items;

  return NextResponse.json({
    items: filtered.slice(offset, offset + limit),
    total: filtered.length,
    totals: report.totals,
    contract: report.contract,
    localSkillCount: report.localSkillCount,
    notice: report.notice,
  });
}
