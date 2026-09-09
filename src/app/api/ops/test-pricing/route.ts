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
    formula:
      "total = baseFen×(按样数?) + Σ(已选选项单价×样数?)；运费通常 0；税 = round((小计+运费)×13%)",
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

    if (body.patches?.length) {
      schema = patchIntakeOptionPrices(schemaId, body.patches);
    }

    const test = await getTestService(schema.testServiceId);
    return NextResponse.json({
      ok: true,
      schema,
      baseFen: schema.pricing?.baseFen ?? test?.priceFen ?? 0,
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
