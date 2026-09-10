import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from "fs";
import { join } from "path";
import type { IntakeOption, IntakeSchema } from "@/lib/intake/types";
import { allFields } from "@/lib/intake/helpers";

export {
  allFields,
  applyFieldChange,
  defaultAnswers,
  defaultGroupAnswers,
  dependentFields,
  fieldVisibilityRule,
  findField,
  formatAnswersSummary,
  getSampleGroups,
  groupFields,
  groupSections,
  isFieldRequired,
  isFieldVisible,
  missingLabel,
  missingRequired,
  newSampleGroupId,
  resolveFieldLabel,
  resolveFieldLabelWithParent,
  resolveFieldOptions,
  sampleGroupsEnabled,
  sectionScope,
  sharedFields,
  sharedSections,
} from "@/lib/intake/helpers";

const DIR = join(process.cwd(), "data/test-intakes");

let cache: IntakeSchema[] | null = null;
let cacheStamp = "";

function intakeDirStamp(): string {
  if (!existsSync(DIR)) return "";
  return readdirSync(DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const p = join(DIR, f);
      try {
        return `${f}:${statSync(p).mtimeMs}`;
      } catch {
        return f;
      }
    })
    .sort()
    .join("|");
}

export function loadIntakeSchemas(force = false): IntakeSchema[] {
  const stamp = intakeDirStamp();
  if (!force && cache && cacheStamp === stamp) return cache;
  if (!existsSync(DIR)) {
    cache = [];
    cacheStamp = "";
    return cache;
  }
  cache = readdirSync(DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")) as IntakeSchema);
  cacheStamp = stamp;
  return cache;
}

export function invalidateIntakeSchemaCache() {
  cache = null;
  cacheStamp = "";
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
    if (a.length < 4) continue; // short aliases like SEM / ICP only exact-match above
    if (lower.includes(a.toLowerCase())) return s;
  }

  for (const s of schemas) {
    if (s.title && lower.includes(s.title.toLowerCase())) return s;
  }
  return null;
}

export function hasIntakeForTest(testServiceId: string): boolean {
  return Boolean(getIntakeSchema(testServiceId));
}
