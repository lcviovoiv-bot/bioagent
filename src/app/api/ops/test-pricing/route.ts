import { NextResponse } from "next/server";
import { yuanLabel } from "@/lib/format";
import {
  getIntakeSchema,
  listPricedOptions,
  loadIntakeSchemas,
  patchIntakeOptionPrices,
  saveIntakeSchema,
} from "@/lib/intake/schema";
import { requireOpsWrite } from "@/lib/ops-auth";
import { getTestService } from "@/lib/tools";
import type { IntakeElementRateGroup } from "@/lib/intake/types";

function formulaFor(schema: { pricing?: { elementPricing?: unknown; basePerSample?: boolean } }) {
  if (schema.pricing?.elementPricing) {
    return "total = (元素数×OES/MS单价) + Σ(其它选项单价×样数?)；运费通常 0；税 = round((小计+运费)×13%)。测试项目本身不加价。";
  }
  return "total = baseFen×(按样数?) + Σ(已选选项单价×样数?)；运费通常 0；税 = round((小计+运费)×13%)";
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const schemaId = url.searchParams.get("schemaId") || "sem";
  const schemas = loadIntakeSchemas(true);
  const schema = getIntakeSchema(schemaId) || schemas[0];
  if (!schema) return NextResponse.json({ error: "暂无检测委托配置" }, { status: 404 });
  const test = await getTestService(schema.testServiceId);
  const options = listPricedOptions(schema).map((row) => ({
    sectionId: row.sectionId,
    sectionTitle: row.sectionTitle,
    fieldId: row.fieldId,
    fieldLabel: row.fieldLabel,
    optionValue: row.option.value,
    optionLabel: row.option.label,
    priceFen: row.option.priceFen ?? 0,
    price: yuanLabel(row.option.priceFen ?? 0),
    perSample: row.option.perSample ?? (row.option.priceFen ?? 0) > 0,
    hasPrice: row.option.priceFen !== undefined,
    hideOptionPrice: Boolean(row.option.hideOptionPrice),
  }));
  return NextResponse.json({
    schemas: schemas.map((s) => ({
      id: s.id,
      title: s.title,
      testCode: s.testCode,
      testServiceId: s.testServiceId,
    })),
    schema,
    test: test
      ? {
          id: test.id,
          code: test.code,
          name: test.name,
          priceFen: test.priceFen,
          price: yuanLabel(test.priceFen),
        }
      : null,
    baseFen: schema.pricing?.baseFen ?? test?.priceFen ?? 0,
    basePerSample: schema.pricing?.basePerSample !== false,
    quantityFieldId: schema.pricing?.quantityFieldId || "sampleCount",
    elementPricing: schema.pricing?.elementPricing || null,
    formula: formulaFor(schema),
    options,
  });
}

export async function PATCH(req: Request) {
  const auth = await requireOpsWrite(req, "pricing");
  if ("error" in auth) return auth.error;

  try {
    const body = (await req.json()) as {
      schemaId?: string;
      baseFen?: number | null;
      basePerSample?: boolean;
      quantityFieldId?: string;
      linePrefix?: string;
      elementPricing?: {
        fieldId?: string;
        testProjectFieldId?: string;
        oes?: IntakeElementRateGroup;
        ms?: IntakeElementRateGroup;
      };
      patches?: Array<{
        fieldId: string;
        optionValue: string;
        priceFen: number;
        perSample?: boolean;
      }>;
    };
    const schemaId = body.schemaId || "sem";
    const existing = getIntakeSchema(schemaId);
    if (!existing) return NextResponse.json({ error: "委托表单不存在" }, { status: 404 });
    let schema = existing;

    if (
      body.baseFen !== undefined ||
      body.basePerSample !== undefined ||
      body.quantityFieldId !== undefined ||
      body.linePrefix !== undefined
    ) {
      const next = JSON.parse(JSON.stringify(schema)) as typeof schema;
      next.pricing = {
        ...(next.pricing || {}),
        basePerSample: body.basePerSample ?? next.pricing?.basePerSample ?? true,
        quantityFieldId: body.quantityFieldId || next.pricing?.quantityFieldId || "sampleCount",
        linePrefix: body.linePrefix || next.pricing?.linePrefix || next.testCode,
      };
      if (body.baseFen === null) delete next.pricing.baseFen;
      else if (typeof body.baseFen === "number" && Number.isFinite(body.baseFen)) {
        next.pricing.baseFen = Math.max(0, Math.round(body.baseFen));
      }
      schema = saveIntakeSchema(next);
    }

    if (body.elementPricing && typeof body.elementPricing === "object") {
      const next = JSON.parse(JSON.stringify(schema)) as typeof schema;
      const cur = next.pricing?.elementPricing || {
        fieldId: "selectedElements",
        testProjectFieldId: "testProject",
      };
      const patch = body.elementPricing;
      next.pricing = {
        ...(next.pricing || {}),
        elementPricing: {
          fieldId: patch.fieldId || cur.fieldId || "selectedElements",
          testProjectFieldId: patch.testProjectFieldId || cur.testProjectFieldId || "testProject",
          oes: patch.oes
            ? {
                pricePerElementFen: Math.max(0, Math.round(Number(patch.oes.pricePerElementFen) || 0)),
                projects: patch.oes.projects?.length
                  ? patch.oes.projects
                  : cur.oes?.projects || ["icpoes", "full_oes"],
              }
            : cur.oes,
          ms: patch.ms
            ? {
                pricePerElementFen: Math.max(0, Math.round(Number(patch.ms.pricePerElementFen) || 0)),
                projects: patch.ms.projects?.length
                  ? patch.ms.projects
                  : cur.ms?.projects || ["icpms", "full_ms"],
              }
            : cur.ms,
        },
      };
      schema = saveIntakeSchema(next);
    }

    if (body.patches?.length) {
      schema = patchIntakeOptionPrices(schemaId, body.patches);
    }

    const test = await getTestService(schema.testServiceId);
    return NextResponse.json({
      ok: true,
      schema,
      baseFen: schema.pricing?.baseFen ?? test?.priceFen ?? 0,
      elementPricing: schema.pricing?.elementPricing || null,
      options: listPricedOptions(schema).map((row) => ({
        fieldId: row.fieldId,
        optionValue: row.option.value,
        priceFen: row.option.priceFen ?? 0,
        perSample: row.option.perSample ?? (row.option.priceFen ?? 0) > 0,
      })),
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "保存失败" }, { status: 400 });
  }
}
