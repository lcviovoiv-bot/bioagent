import type {
  IntakeAnswers,
  IntakeField,
  IntakeSampleGroupAnswers,
  IntakeSchema,
  IntakeSection,
  IntakeVisibleWhen,
} from "@/lib/intake/types";

export function allFields(schema: IntakeSchema): IntakeField[] {
  return schema.sections.flatMap((sec) => sec.fields);
}

export function sampleGroupsEnabled(schema: IntakeSchema): boolean {
  return Boolean(schema.sampleGroups?.enabled);
}

export function sectionScope(schema: IntakeSchema, section: IntakeSection): "group" | "shared" {
  if (!sampleGroupsEnabled(schema)) return "shared";
  return section.scope === "shared" ? "shared" : "group";
}

export function groupSections(schema: IntakeSchema): IntakeSection[] {
  return schema.sections.filter((sec) => sectionScope(schema, sec) === "group");
}

export function sharedSections(schema: IntakeSchema): IntakeSection[] {
  return schema.sections.filter((sec) => sectionScope(schema, sec) === "shared");
}

export function groupFields(schema: IntakeSchema): IntakeField[] {
  return groupSections(schema).flatMap((s) => s.fields);
}

export function sharedFields(schema: IntakeSchema): IntakeField[] {
  return sharedSections(schema).flatMap((s) => s.fields);
}

export function isFieldVisible(field: IntakeField, bag: IntakeAnswers): boolean {
  const rule = field.visibleWhen;
  if (!rule?.fieldId) return true;
  return matchesVisibleWhen(rule, bag[rule.fieldId]);
}

function matchesVisibleWhen(rule: IntakeVisibleWhen, value: unknown): boolean {
  if (rule.in && Array.isArray(rule.in)) {
    return rule.in.some((x) => String(x) === String(value));
  }
  if (rule.equals !== undefined) {
    return String(value) === String(rule.equals);
  }
  return value !== undefined && value !== null && value !== "";
}

function emptyFieldValue(f: IntakeField): unknown {
  if (f.defaultValue !== undefined) return f.defaultValue;
  if (f.type === "multi" || f.type === "upload") return [];
  return "";
}

export function newSampleGroupId(): string {
  return `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function defaultGroupAnswers(schema: IntakeSchema): IntakeSampleGroupAnswers {
  const out: IntakeSampleGroupAnswers = { _id: newSampleGroupId() };
  for (const f of groupFields(schema)) {
    out[f.id] = emptyFieldValue(f);
  }
  return out;
}

export function getSampleGroups(schema: IntakeSchema, answers: IntakeAnswers): IntakeSampleGroupAnswers[] {
  if (!sampleGroupsEnabled(schema)) return [];
  const raw = answers.groups;
  if (!Array.isArray(raw) || raw.length === 0) {
    // Stable fallback for render/pricing — do not allocate random ids here.
    const bag = defaultGroupAnswers(schema);
    bag._id = "g1";
    return [bag];
  }
  return raw.map((g, i) => {
    const bag = g && typeof g === "object" ? ({ ...(g as IntakeSampleGroupAnswers) }) : {};
    if (!bag._id) bag._id = `g${i + 1}`;
    for (const f of groupFields(schema)) {
      if (bag[f.id] === undefined) bag[f.id] = emptyFieldValue(f);
    }
    return bag;
  });
}

export function defaultAnswers(schema: IntakeSchema): IntakeAnswers {
  if (sampleGroupsEnabled(schema)) {
    const out: IntakeAnswers = {
      groups: [defaultGroupAnswers(schema)],
    };
    for (const f of sharedFields(schema)) {
      out[f.id] = emptyFieldValue(f);
    }
    return out;
  }
  const out: IntakeAnswers = {};
  for (const f of allFields(schema)) {
    out[f.id] = emptyFieldValue(f);
  }
  return out;
}

function isEmptyRequired(field: IntakeField, v: unknown): boolean {
  if (field.type === "multi" || field.type === "upload") {
    return !Array.isArray(v) || v.length === 0;
  }
  if (field.type === "number") {
    return v === "" || v === null || v === undefined || Number.isNaN(Number(v));
  }
  return v === "" || v === null || v === undefined;
}

/**
 * Missing required field keys.
 * Flat schemas: fieldId.
 * Sample-group schemas: `g{index}:{fieldId}` for group fields, or fieldId for shared.
 */
export function missingRequired(schema: IntakeSchema, answers: IntakeAnswers): string[] {
  const missing: string[] = [];
  if (sampleGroupsEnabled(schema)) {
    const groups = getSampleGroups(schema, answers);
    groups.forEach((bag, gi) => {
      for (const f of groupFields(schema)) {
        if (!f.required) continue;
        if (!isFieldVisible(f, bag)) continue;
        if (isEmptyRequired(f, bag[f.id])) missing.push(`g${gi}:${f.id}`);
      }
    });
    for (const f of sharedFields(schema)) {
      if (!f.required) continue;
      if (!isFieldVisible(f, answers)) continue;
      if (isEmptyRequired(f, answers[f.id])) missing.push(f.id);
    }
    return missing;
  }

  for (const f of allFields(schema)) {
    if (!f.required) continue;
    if (!isFieldVisible(f, answers)) continue;
    if (isEmptyRequired(f, answers[f.id])) missing.push(f.id);
  }
  return missing;
}

function formatFieldValue(f: IntakeField, v: unknown): string {
  if (f.type === "upload") {
    const files = Array.isArray(v) ? (v as { name?: string }[]) : [];
    return files.length ? files.map((x) => x.name || "文件").join("、") : "无";
  }
  if (f.type === "multi") {
    const vals = Array.isArray(v) ? (v as string[]) : [];
    return vals.map((x) => f.options?.find((o) => o.value === x)?.label || x).join("、");
  }
  if (f.type === "single") {
    return f.options?.find((o) => o.value === v)?.label || String(v ?? "");
  }
  return String(v ?? "");
}

export function formatAnswersSummary(schema: IntakeSchema, answers: IntakeAnswers): string {
  const lines: string[] = [`【${schema.title}】委托摘要`];
  if (sampleGroupsEnabled(schema)) {
    const groups = getSampleGroups(schema, answers);
    const title = schema.sampleGroups?.groupTitle || "样品组";
    groups.forEach((bag, i) => {
      lines.push(`— ${title} ${i + 1} —`);
      for (const sec of groupSections(schema)) {
        for (const f of sec.fields) {
          if (!isFieldVisible(f, bag)) continue;
          const text = formatFieldValue(f, bag[f.id]);
          if (text) lines.push(`${f.label}：${text}`);
        }
      }
    });
    for (const sec of sharedSections(schema)) {
      for (const f of sec.fields) {
        if (!isFieldVisible(f, answers)) continue;
        const text = formatFieldValue(f, answers[f.id]);
        if (text) lines.push(`${f.label}：${text}`);
      }
    }
    return lines.join("\n");
  }

  for (const sec of schema.sections) {
    for (const f of sec.fields) {
      if (!isFieldVisible(f, answers)) continue;
      const text = formatFieldValue(f, answers[f.id]);
      if (text) lines.push(`${f.label}：${text}`);
    }
  }
  return lines.join("\n");
}

export function findField(schema: IntakeSchema, fieldId: string): IntakeField | undefined {
  return allFields(schema).find((f) => f.id === fieldId);
}

/** Resolve missing key to human label (supports g0:fieldId). */
export function missingLabel(schema: IntakeSchema, key: string): string {
  const m = /^g(\d+):(.+)$/.exec(key);
  if (m) {
    const f = findField(schema, m[2]);
    const title = schema.sampleGroups?.groupTitle || "样品组";
    return `${title}${Number(m[1]) + 1}·${f?.label || m[2]}`;
  }
  const f = findField(schema, key);
  return f?.label || key;
}
