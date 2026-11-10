import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { unauthorized } from "@/lib/auth";
import { requirePlanUser } from "@/lib/control/session-user";
import { safeJobId } from "@/lib/control/handlers";
import { capabilityAllowed, capabilityDeniedBody } from "@/lib/runtime/capability-gate";
import { maintenanceBlocked } from "@/lib/runtime/maintenance-http";

const LOCK_REQUIRED = "请先在对话中锁定计划。锁定不会提交天河；批准后才会进入执行。";

/**
 * SKU / HPC confirm is gone. An official A1 plan still starts through the
 * runtime handlers, which under the only remaining gate do not pre-freeze.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const blocked = maintenanceBlocked("plans.confirm");
  if (blocked) return blocked;
  const { id } = await ctx.params;
  if (!safeJobId(id)) return NextResponse.json({ error: "invalid id" }, { status: 400 });
  const userId = await requirePlanUser(req);
  if (userId instanceof NextResponse) return userId;
  if (!userId) return unauthorized();
  if (!capabilityAllowed("hpcPipelines")) {
    return NextResponse.json(capabilityDeniedBody("hpcPipelines"), { status: 503 });
  }
  let parsed: unknown;
  try { parsed = await req.json(); } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return NextResponse.json({ error: "invalid_json_object" }, { status: 400 });
  const body = parsed as {
    useDemoData?: boolean;
    conversationId?: string;
    inputFileIds?: unknown;
    acknowledgedWarnings?: unknown;
  };
  const existing = await prisma.analysisPlan.findFirst({ where: { id, userId } });
  if (!existing) return NextResponse.json({ error: "计划不存在" }, { status: 404 });
  if (existing.status === "draft") {
    return NextResponse.json({ error: LOCK_REQUIRED }, { status: 409 });
  }
  let params: Record<string, unknown>;
  try { params = JSON.parse(existing.paramsJson || "{}"); } catch { return NextResponse.json({ error: "plan_params_invalid" }, { status: 409 }); }
  if (params.execution !== "a1") {
    return NextResponse.json(
      { error: "sku_track_removed", message: "SKU 计划确认已下线。请在对话里直接描述分析。" },
      { status: 410 },
    );
  }
  const { confirmA1ChatPlan } = await import("@/lib/agent/runtime/chat-confirm");
  return confirmA1ChatPlan(req, existing, body);
}
