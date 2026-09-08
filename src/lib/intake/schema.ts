import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { join } from "path";
import type { IntakeAnswers, IntakeField, IntakeOption, IntakeSchema } from "@/lib/intake/types";

const DIR = join(process.cwd(), "data/test-intakes");

let cache: IntakeSchema[] | null = null;

export function loadIntakeSchemas(force = false): IntakeSchema[] {
  if (cache && !force) return cache;
  if (!existsSync(DIR)) {
    cache = [];
    return cache;
  }
  cache = readdirSync(DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")) as IntakeSchema);
  return cache;
}

export function invalidateIntakeSchemaCache() {
  cache = null;
}

/** Persist intake schema JSON (ops 检测报价配置). */
export function saveIntakeSchema(schema: IntakeSchema): IntakeSchema {
  if (!schema?.id) throw new Error("schema.id required");
  if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true });
  const file = join(DIR, `${schema.id}.json`);
  writeFileSync(file, `${JSON.stringify(schema, null, 2)}\n`, "utf8");
  invalidateIntakeSchemaCache();
  return getIntakeSchema(schema.id)!;
}

export type OptionPricePatch = {
  fieldId: string;
  optionValue: string;
  priceFen: number;
  perSample?: boolean;
};

/** Update option priceFen / perSample in place and save. */
export function patchIntakeOptionPrices(schemaId: string, patches: OptionPricePatch[]): IntakeSchema {
  const existing = getIntakeSchema(schemaId);
  if (!existing) throw new Error(`委托表单不存在：${schemaId}`);
  const schema = JSON.parse(JSON.stringify(existing)) as IntakeSchema;
  const fields = allFields(schema);
  for (const p of patches) {
    const field = fields.find((f) => f.id === p.fieldId);
    if (!field?.options) throw new Error(`字段不存在：${p.fieldId}`);
    const opt = field.options.find((o) => o.value === p.optionValue);
    if (!opt) throw new Error(`选项不存在：${p.fieldId}/${p.optionValue}`);
    const fen = Math.max(0, Math.round(Number(p.priceFen) || 0));
    opt.priceFen = fen;
    if (typeof p.perSample === "boolean") opt.perSample = p.perSample;
    else opt.perSample = fen > 0;
  }
  if (schema.pricing == null) {
    schema.pricing = {
      basePerSample: true,
      quantityFieldId: "sampleCount",
      linePrefix: schema.testCode || schema.id.toUpperCase(),
    };
  }
  return saveIntakeSchema(schema);
}

export function listPricedOptions(schema: IntakeSchema): Array<{
  sectionId: string;
  sectionTitle: string;
  fieldId: string;
  fieldLabel: string;
  option: IntakeOption;
}> {
  const out: Array<{
    sectionId: string;
    sectionTitle: string;
    fieldId: string;
    fieldLabel: string;
    option: IntakeOption;
  }> = [];
  for (const sec of schema.sections) {
    for (const field of sec.fields) {
      if (field.type !== "single" && field.type !== "multi") continue;
      for (const option of field.options || []) {
        out.push({
          sectionId: sec.id,
          sectionTitle: sec.title,
          fieldId: field.id,
          fieldLabel: field.label,
          option,
        });
      }
    }
  }
  return out;
}

export function getIntakeSchema(id: string): IntakeSchema | null {
  return loadIntakeSchemas().find((s) => s.id === id || s.testServiceId === id || s.testCode === id) || null;
}

export function resolveIntakeByQuery(q: string): IntakeSchema | null {
  const raw = q.trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const schemas = loadIntakeSchemas();

  for (const s of schemas) {
    if (s.id === raw || s.testCode.toLowerCase() === lower || s.testServiceId === raw) return s;
    for (const a of s.aliases) {
      if (a.toLowerCase() === lower) return s;
    }
  }

  // Avoid hijacking knowledge queries (预约须知 / 仪器详情 / FAQ)
  if (/预约须知|仪器详情|常见问题|多少钱|价格|喷金|寄样/.test(raw)) return null;

  const ranked = schemas
    .flatMap((s) => s.aliases.map((a) => ({ s, a })))
    .sort((x, y) => y.a.length - x.a.length);
  for (const { s, a } of ranked) {
    if (a.length < 4) continue; // short aliases like SEM only exact-match above
    if (lower.includes(a.toLowerCase())) return s;
  }

  for (const s of schemas) {
    if (s.title && lower.includes(s.title.toLowerCase())) return s;
  }
  return null;
}

export function allFields(schema: IntakeSchema): IntakeField[] {
  return schema.sections.flatMap((sec) => sec.fields);
}

export function defaultAnswers(schema: IntakeSchema): IntakeAnswers {
  const out: IntakeAnswers = {};
  for (const f of allFields(schema)) {
    if (f.defaultValue !== undefined) out[f.id] = f.defaultValue;
    else if (f.type === "multi" || f.type === "upload") out[f.id] = [];
    else out[f.id] = "";
  }
  return out;
}

export function missingRequired(schema: IntakeSchema, answers: IntakeAnswers): string[] {
  const missing: string[] = [];
  for (const f of allFields(schema)) {
    if (!f.required) continue;
    const v = answers[f.id];
    if (f.type === "multi" || f.type === "upload") {
      if (!Array.isArray(v) || v.length === 0) missing.push(f.id);
    } else if (f.type === "number") {
      if (v === "" || v === null || v === undefined || Number.isNaN(Number(v))) missing.push(f.id);
    } else if (v === "" || v === null || v === undefined) {
      missing.push(f.id);
    }
  }
  return missing;
}

export function formatAnswersSummary(schema: IntakeSchema, answers: IntakeAnswers): string {
  const lines: string[] = [`【${schema.title}】委托摘要`];
  for (const sec of schema.sections) {
    for (const f of sec.fields) {
      const v = answers[f.id];
      let text = "";
      if (f.type === "upload") {
        const files = Array.isArray(v) ? (v as { name?: string }[]) : [];
        text = files.length ? files.map((x) => x.name || "文件").join("、") : "无";
      } else if (f.type === "multi") {
        const vals = Array.isArray(v) ? (v as string[]) : [];
        text = vals.map((x) => f.options?.find((o) => o.value === x)?.label || x).join("、");
      } else if (f.type === "single") {
        text = f.options?.find((o) => o.value === v)?.label || String(v ?? "");
      } else {
        text = String(v ?? "");
      }
      if (text) lines.push(`${f.label}：${text}`);
    }
  }
  return lines.join("\n");
}

export function hasIntakeForTest(testServiceId: string): boolean {
  return Boolean(getIntakeSchema(testServiceId));
}
