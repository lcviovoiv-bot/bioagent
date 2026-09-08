import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { formatTestOrderMarkdown, priceIntakeAnswers } from "@/lib/intake/pricing";
import { getIntakeSchema } from "@/lib/intake/schema";
import { getTestService } from "@/lib/tools";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const row = await prisma.intakeSession.findUnique({ where: { id } });
  if (!row) return NextResponse.json({ error: "测试单不存在" }, { status: 404 });
  const schema = getIntakeSchema(row.schemaId);
  if (!schema) return NextResponse.json({ error: "委托表单定义不存在" }, { status: 404 });
  const test = await getTestService(row.testServiceId);
  let answers: Record<string, unknown> = {};
  try {
    answers = JSON.parse(row.answers || "{}") as Record<string, unknown>;
  } catch {
    answers = {};
  }
  const breakdown = priceIntakeAnswers(schema, answers, test?.priceFen ?? 0);
  const md = formatTestOrderMarkdown({
    sessionId: row.id,
    schema,
    answers,
    breakdown,
    status: row.status,
    summary: row.summary,
    quoteId: row.quoteId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
  const filename = `test-order-${schema.testCode || schema.id}-${row.id.slice(0, 8)}.md`;
  return new NextResponse(md, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
