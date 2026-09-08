import { prisma } from "@/lib/db";
import { DEMO_USER_ID } from "@/lib/format";
import { priceIntakeAnswers, serializeIntakePricing } from "@/lib/intake/pricing";
import {
  defaultAnswers,
  formatAnswersSummary,
  getIntakeSchema,
  missingRequired,
  resolveIntakeByQuery,
} from "@/lib/intake/schema";
import type { IntakeAnswers, IntakeSchema, IntakeUploadMeta } from "@/lib/intake/types";
import {
  createOrUpdateIntakeQuote,
  getTestService,
  serializeQuote,
  serializeTest,
} from "@/lib/tools";

export type SerializedIntakeSession = {
  id: string;
  schemaId: string;
  testServiceId: string;
  testCode: string;
  status: string;
  answers: IntakeAnswers;
  missing: string[];
  quoteId?: string | null;
  schema: IntakeSchema;
  test?: ReturnType<typeof serializeTest>;
  summary?: string;
  pricing?: ReturnType<typeof serializeIntakePricing>;
};

function parseAnswers(raw: string): IntakeAnswers {
  try {
    return JSON.parse(raw) as IntakeAnswers;
  } catch {
    return {};
  }
}

export async function serializeIntakeSession(row: {
  id: string;
  schemaId: string;
  testServiceId: string;
  status: string;
  answers: string;
  quoteId?: string | null;
}): Promise<SerializedIntakeSession> {
  const schema = getIntakeSchema(row.schemaId);
  if (!schema) throw new Error(`委托表单定义不存在：${row.schemaId}`);
  const answers = { ...defaultAnswers(schema), ...parseAnswers(row.answers) };
  const test = await getTestService(row.testServiceId);
  const breakdown = priceIntakeAnswers(schema, answers, test?.priceFen ?? 0);
  return {
    id: row.id,
    schemaId: row.schemaId,
    testServiceId: row.testServiceId,
    testCode: schema.testCode,
    status: row.status,
    answers,
    missing: missingRequired(schema, answers),
    quoteId: row.quoteId,
    schema,
    test: test ? serializeTest(test) : undefined,
    summary: formatAnswersSummary(schema, answers),
    pricing: serializeIntakePricing(breakdown),
  };
}

export async function startTestIntake(opts: {
  userId?: string;
  conversationId?: string;
  query?: string;
  schemaId?: string;
  testServiceId?: string;
}): Promise<SerializedIntakeSession> {
  const userId = opts.userId ?? DEMO_USER_ID;
  let schema: IntakeSchema | null = null;
  if (opts.schemaId) schema = getIntakeSchema(opts.schemaId);
  if (!schema && opts.testServiceId) schema = getIntakeSchema(opts.testServiceId);
  if (!schema && opts.query) schema = resolveIntakeByQuery(opts.query);
  if (!schema) throw new Error("未找到对应的检测委托表单，请说明测试项目（如 SEM）");

  const test = await getTestService(schema.testServiceId);
  if (!test) throw new Error(`检测项目未入库：${schema.testServiceId}`);

  if (opts.conversationId) {
    const existing = await prisma.intakeSession.findFirst({
      where: {
        userId,
        conversationId: opts.conversationId,
        schemaId: schema.id,
        status: { in: ["draft", "ready"] },
      },
      orderBy: { updatedAt: "desc" },
    });
    if (existing) return serializeIntakeSession(existing);
  }

  const answers = defaultAnswers(schema);
  const row = await prisma.intakeSession.create({
    data: {
      userId,
      conversationId: opts.conversationId || null,
      testServiceId: test.id,
      schemaId: schema.id,
      status: "draft",
      answers: JSON.stringify(answers),
    },
  });
  return serializeIntakeSession(row);
}

export async function updateIntakeAnswers(
  sessionId: string,
  patch: IntakeAnswers,
  userId = DEMO_USER_ID,
): Promise<SerializedIntakeSession> {
  const row = await prisma.intakeSession.findFirst({ where: { id: sessionId, userId } });
  if (!row) throw new Error("委托会话不存在");
  const schema = getIntakeSchema(row.schemaId);
  if (!schema) throw new Error("委托表单定义不存在");
  const current = { ...defaultAnswers(schema), ...parseAnswers(row.answers) };
  const next = { ...current, ...patch };
  const missing = missingRequired(schema, next);
  const updated = await prisma.intakeSession.update({
    where: { id: row.id },
    data: {
      answers: JSON.stringify(next),
      status: missing.length ? "draft" : "ready",
    },
  });
  return serializeIntakeSession(updated);
}

export async function attachUpload(
  sessionId: string,
  fieldId: string,
  file: IntakeUploadMeta,
  userId = DEMO_USER_ID,
): Promise<SerializedIntakeSession> {
  const row = await prisma.intakeSession.findFirst({ where: { id: sessionId, userId } });
  if (!row) throw new Error("委托会话不存在");
  const schema = getIntakeSchema(row.schemaId);
  if (!schema) throw new Error("委托表单定义不存在");
  const field = schema.sections.flatMap((s) => s.fields).find((f) => f.id === fieldId);
  if (!field || field.type !== "upload") throw new Error("无效的上传字段");
  const current = { ...defaultAnswers(schema), ...parseAnswers(row.answers) };
  const list = Array.isArray(current[fieldId]) ? ([...(current[fieldId] as IntakeUploadMeta[])]) : [];
  list.push(file);
  return updateIntakeAnswers(sessionId, { [fieldId]: list }, userId);
}

export async function submitTestIntake(
  sessionId: string,
  opts?: { answers?: IntakeAnswers; userId?: string; createQuote?: boolean },
) {
  const userId = opts?.userId ?? DEMO_USER_ID;
  const existing = await prisma.intakeSession.findFirst({ where: { id: sessionId, userId } });
  if (!existing) throw new Error("委托会话不存在");

  let session = opts?.answers
    ? await updateIntakeAnswers(sessionId, opts.answers, userId)
    : await serializeIntakeSession(existing);

  if (session.missing.length) {
    const labels = session.missing.map((id) => {
      const f = session.schema.sections.flatMap((s) => s.fields).find((x) => x.id === id);
      return f?.label || id;
    });
    throw new Error(`请先完善必填项：${labels.join("、")}`);
  }

  const summary = formatAnswersSummary(session.schema, session.answers);
  const test = await getTestService(session.testServiceId);
  const breakdown = priceIntakeAnswers(session.schema, session.answers, test?.priceFen ?? 0);
  let quote = null as Awaited<ReturnType<typeof createOrUpdateIntakeQuote>> | null;

  if (opts?.createQuote !== false) {
    quote = await createOrUpdateIntakeQuote({
      userId,
      testServiceId: session.testServiceId,
      lines: breakdown.lines.map((l) => ({
        name: l.name,
        spec: l.spec,
        quantity: l.quantity,
        unitPriceFen: l.unitPriceFen,
        amountFen: l.amountFen,
        key: l.key,
      })),
      subtotalFen: breakdown.subtotalFen,
      freightFen: breakdown.freightFen,
      taxFen: breakdown.taxFen,
      totalFen: breakdown.totalFen,
      quoteId: session.quoteId || undefined,
      remark: summary,
    });
  }

  const updated = await prisma.intakeSession.update({
    where: { id: sessionId },
    data: {
      status: "quoted",
      answers: JSON.stringify(session.answers),
      quoteId: quote?.id || session.quoteId,
      summary,
    },
  });

  session = await serializeIntakeSession(updated);
  return {
    session,
    quote: quote ? serializeQuote(quote) : null,
    summary,
  };
}

export async function getIntakeSession(sessionId: string, userId = DEMO_USER_ID) {
  const row = await prisma.intakeSession.findFirst({ where: { id: sessionId, userId } });
  if (!row) return null;
  return serializeIntakeSession(row);
}
