import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireSuperAdmin } from "@/lib/auth";
import { publicChange } from "@/lib/ops/ai-ops";

/** Sensitive + pending review inbox (gate 3). */
export async function GET(req: Request) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const url = new URL(req.url);
  const status = url.searchParams.get("status") || "pending";
  // No `track` param means every track. Pinning this to `sensitive` used to
  // hide the `propose` rows (lesson.review / lesson.publish / noop.ping) that
  // the Feishu outlet notifies about, so a notice could arrive for something
  // the console showed no trace of.
  const track = url.searchParams.get("track") || "";
  const take = Math.min(Number(url.searchParams.get("take") || 50), 100);

  const rows = await prisma.opsChangeRequest.findMany({
    where: {
      ...(track ? { track } : {}),
      ...(status === "all" ? {} : { status }),
    },
    orderBy: { createdAt: "desc" },
    take,
    include: {
      proposedBy: { select: { username: true } },
      approvals: {
        orderBy: { createdAt: "desc" },
        take: 3,
        include: { reviewer: { select: { username: true } } },
      },
    },
  });

  return NextResponse.json({
    reviews: rows.map((r) => ({
      ...publicChange(r),
      proposedBy: r.proposedBy.username,
      payloadPreview: safePayloadPreview(r.payloadJson),
      approvals: r.approvals.map((a) => ({
        decision: a.decision,
        note: a.note,
        reviewer: a.reviewer.username,
        createdAt: a.createdAt.toISOString(),
      })),
    })),
    admin: gate.admin.username,
  });
}

function safePayloadPreview(payloadJson: string): Record<string, unknown> {
  try {
    const p = JSON.parse(payloadJson || "{}") as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of ["userId", "invoiceRequestId", "amountFen", "credits", "decision", "note"]) {
      if (key in p) out[key] = p[key];
    }
    return out;
  } catch {
    return {};
  }
}
