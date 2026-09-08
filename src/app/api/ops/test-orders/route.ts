import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { yuanLabel } from "@/lib/format";
import { priceIntakeAnswers } from "@/lib/intake/pricing";
import { getIntakeSchema } from "@/lib/intake/schema";
import { getTestService } from "@/lib/tools";

/** Ops filter buckets → IntakeSession.status values */
const STATUS_FILTER: Record<string, string[]> = {
  filling: ["draft", "in_progress", "ready"],
  quoted: ["quoted"],
  ordered: ["ordered", "confirmed"],
};

export async function GET(req: NextRequest) {
  const raw = (req.nextUrl.searchParams.get("status") || "all").trim().toLowerCase();
  const statuses = raw && raw !== "all" ? STATUS_FILTER[raw] : undefined;
  if (raw && raw !== "all" && !statuses) {
    return NextResponse.json(
      { error: "invalid status; use all|filling|quoted|ordered" },
      { status: 400 },
    );
  }

  const rows = await prisma.intakeSession.findMany({
    where: statuses ? { status: { in: statuses } } : undefined,
    orderBy: { updatedAt: "desc" },
    take: 100,
  });
  const items = [];
  for (const row of rows) {
    const schema = getIntakeSchema(row.schemaId);
    const test = await getTestService(row.testServiceId);
    let totalFen = 0;
    let total = "—";
    try {
      if (schema) {
        const answers = JSON.parse(row.answers || "{}") as Record<string, unknown>;
        const breakdown = priceIntakeAnswers(schema, answers, test?.priceFen ?? 0);
        totalFen = breakdown.totalFen;
        total = yuanLabel(totalFen);
      }
    } catch {
      /* ignore */
    }
    items.push({
      id: row.id,
      schemaId: row.schemaId,
      testServiceId: row.testServiceId,
      title: schema?.title || row.schemaId,
      testCode: schema?.testCode || "",
      status: row.status,
      quoteId: row.quoteId,
      summary: row.summary,
      totalFen,
      total,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      downloadUrl: `/api/ops/test-orders/${row.id}/download`,
    });
  }
  return NextResponse.json({ items, status: raw || "all" });
}
