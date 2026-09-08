import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { yuanLabel } from "@/lib/format";
import { priceIntakeAnswers, serializeIntakePricing } from "@/lib/intake/pricing";
import { serializeResultZipMeta } from "@/lib/intake/result-zip";
import { getIntakeSchema } from "@/lib/intake/schema";
import type { IntakeAnswers, IntakeField, IntakeUploadMeta } from "@/lib/intake/types";
import { getTestService } from "@/lib/tools";

function formatAnswerDisplay(field: IntakeField, value: unknown): string {
  if (field.type === "upload") {
    const files = Array.isArray(value) ? (value as { name?: string }[]) : [];
    return files.length ? files.map((x) => x.name || "文件").join("、") : "—";
  }
  if (field.type === "multi") {
    const vals = Array.isArray(value) ? (value as string[]) : [];
    if (!vals.length) return "—";
    return vals.map((x) => field.options?.find((o) => o.value === x)?.label || x).join("、");
  }
  if (field.type === "single") {
    if (value === undefined || value === null || value === "") return "—";
    return field.options?.find((o) => o.value === value)?.label || String(value);
  }
  if (value === undefined || value === null || value === "") return "—";
  return String(value);
}

function collectUploads(answers: IntakeAnswers, schemaFields: IntakeField[]): IntakeUploadMeta[] {
  const files: IntakeUploadMeta[] = [];
  for (const field of schemaFields) {
    if (field.type !== "upload") continue;
    const list = answers[field.id];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const meta = item as Partial<IntakeUploadMeta>;
      if (!meta.url) continue;
      files.push({
        id: meta.id || meta.url,
        name: meta.name || "文件",
        mime: meta.mime || "",
        size: typeof meta.size === "number" ? meta.size : 0,
        url: meta.url,
        fieldId: meta.fieldId || field.id,
      });
    }
  }
  return files;
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const row = await prisma.intakeSession.findUnique({ where: { id } });
  if (!row) return NextResponse.json({ error: "测试单不存在" }, { status: 404 });

  const schema = getIntakeSchema(row.schemaId);
  if (!schema) return NextResponse.json({ error: "委托表单定义不存在" }, { status: 404 });

  const test = await getTestService(row.testServiceId);
  let answers: IntakeAnswers = {};
  try {
    answers = JSON.parse(row.answers || "{}") as IntakeAnswers;
  } catch {
    answers = {};
  }

  const breakdown = priceIntakeAnswers(schema, answers, test?.priceFen ?? 0);
  const pricing = serializeIntakePricing(breakdown);
  const fields = schema.sections.flatMap((sec) => sec.fields);

  const answerSections = schema.sections.map((sec) => ({
    id: sec.id,
    title: sec.title,
    fields: sec.fields.map((f) => ({
      id: f.id,
      label: f.label,
      type: f.type,
      display: formatAnswerDisplay(f, answers[f.id]),
      value: answers[f.id] ?? null,
    })),
  }));

  let orderId: string | null = null;
  if (row.quoteId) {
    const order = await prisma.order.findFirst({
      where: { quoteId: row.quoteId },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    orderId = order?.id ?? null;
  }

  return NextResponse.json({
    id: row.id,
    schemaId: row.schemaId,
    testServiceId: row.testServiceId,
    title: schema.title,
    testCode: schema.testCode || "",
    status: row.status,
    quoteId: row.quoteId,
    orderId,
    summary: row.summary,
    answers,
    answerSections,
    files: collectUploads(answers, fields),
    pricing,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    downloadUrl: `/api/ops/test-orders/${row.id}/download`,
    resultZip: serializeResultZipMeta(row),
    resultZipUploadUrl: `/api/ops/test-orders/${row.id}/result-zip`,
    subtotal: pricing.subtotal,
    tax: pricing.tax,
    freight: pricing.freight,
    total: pricing.total,
    totalFen: pricing.totalFen,
  });
}
