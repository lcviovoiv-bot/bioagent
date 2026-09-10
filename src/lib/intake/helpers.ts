import type {
  IntakeAnswers,
  IntakeField,
  IntakeOption,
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

/** Prefer showWhen; fall back to visibleWhen (SEM / legacy). */
export function fieldVisibilityRule(field: IntakeField): IntakeVisibleWhen | undefined {
  return field.showWhen?.fieldId ? field.showWhen : field.visibleWhen;
}

export function isFieldVisible(field: IntakeField, bag: IntakeAnswers): boolean {
  const rule = fieldVisibilityRule(field);
  if (!rule?.fieldId) {
    // optionsByParent alone: show only when parent value has a defined option list
    if (field.optionsByParent && Object.keys(field.optionsByParent).length) {
      return false;
    }
    return true;
  }
  const parentVal = bag[rule.fieldId];
  if (!matchesVisibleWhen(rule, parentVal)) return false;
  // If cascading options are configured, hide when this parent value has no options
  if (field.optionsByParent && Object.keys(field.optionsByParent).length) {
    const key = String(parentVal ?? "");
    return Array.isArray(field.optionsByParent[key]) && field.optionsByParent[key].length > 0;
  }
  return true;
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

/** Effective chip/select options for a field given the current answer bag. */
export function resolveFieldOptions(field: IntakeField, bag: IntakeAnswers): IntakeOption[] {
  if (field.optionsByParent && Object.keys(field.optionsByParent).length) {
    const rule = fieldVisibilityRule(field);
    const parentId = rule?.fieldId;
    if (parentId) {
      const key = String(bag[parentId] ?? "");
      return field.optionsByParent[key] || [];
    }
  }
  return field.options || [];
}

/** Display label, including cascading「父选项 + 具体样本类型」. */
export function resolveFieldLabel(field: IntakeField, bag: IntakeAnswers): string {
  if (!field.labelFromParent) return field.label;
  const rule = fieldVisibilityRule(field);
  if (!rule?.fieldId) return field.label;
  const parentId = rule.fieldId;
  const parentVal = String(bag[parentId] ?? "");
  // Look up parent field label from options living on sibling fields is done by caller
  // via resolveFieldLabelWithParent; here use parent value as last resort.
  const suffix = field.labelSuffix ?? "具体样本类型";
  if (!parentVal) return field.label || suffix;
  return `${parentVal}${suffix}`;
}

/**
 * Resolve cascading label using the parent field's option labels when available.
 */
export function resolveFieldLabelWithParent(
  field: IntakeField,
  bag: IntakeAnswers,
  parentField?: IntakeField | null,
): string {
  if (!field.labelFromParent) return field.label;
  const rule = fieldVisibilityRule(field);
  if (!rule?.fieldId) return field.label;
  const parentVal = String(bag[rule.fieldId] ?? "");
  const suffix = field.labelSuffix ?? "具体样本类型";
  if (!parentVal) return field.label || suffix;
  const parentLabel =
    parentField?.options?.find((o) => o.value === parentVal)?.label ||
    resolveFieldOptions(parentField || field, bag).find((o) => o.value === parentVal)?.label ||
    parentVal;
  return `${parentLabel}${suffix}`;
}

/** Fields in `fields` that depend on `parentFieldId` (visibility or optionsByParent). */
export function dependentFields(fields: IntakeField[], parentFieldId: string): IntakeField[] {
  return fields.filter((f) => {
    const rule = fieldVisibilityRule(f);
    if (rule?.fieldId === parentFieldId) return true;
    return false;
  });
}

/**
 * Apply a field change and clear dependent child values (same bag).
 * Recurses so grandchild cascades also reset.
 */
export function applyFieldChange(
  fields: IntakeField[],
  bag: IntakeAnswers,
  fieldId: string,
  value: unknown,
): IntakeAnswers {
  const next: IntakeAnswers = { ...bag, [fieldId]: value };
  const queue = [fieldId];
  const cleared = new Set<string>();
  while (queue.length) {
    const parentId = queue.shift()!;
    for (const child of dependentFields(fields, parentId)) {
      if (cleared.has(child.id) || child.id === fieldId) continue;
      next[child.id] = emptyFieldValue(child);
      cleared.add(child.id);
      queue.push(child.id);
    }
  }
  return next;
}

function emptyFieldValue(f: IntakeField): unknown {
  if (f.defaultValue !== undefined) return f.defaultValue;
  if (f.type === "multi" || f.type === "upload" || f.type === "elementPicker") return [];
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
  if (field.type === "multi" || field.type === "upload" || field.type === "elementPicker") {
    return !Array.isArray(v) || v.length === 0;
  }
  if (field.type === "number") {
    return v === "" || v === null || v === undefined || Number.isNaN(Number(v));
  }
  return v === "" || v === null || v === undefined;
}

/** Whether required is enforced for this field given the current answer bag. */
export function isFieldRequired(field: IntakeField, bag: IntakeAnswers): boolean {
  if (!field.required) return false;
  const rule = field.requiredWhen;
  if (!rule?.fieldId) return true;
  return matchesVisibleWhen(rule, bag[rule.fieldId]);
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
        if (!isFieldRequired(f, bag)) continue;
        if (!isFieldVisible(f, bag)) continue;
        if (isEmptyRequired(f, bag[f.id])) missing.push(`g${gi}:${f.id}`);
      }
    });
    for (const f of sharedFields(schema)) {
      if (!isFieldRequired(f, answers)) continue;
      if (!isFieldVisible(f, answers)) continue;
      if (isEmptyRequired(f, answers[f.id])) missing.push(f.id);
    }
    return missing;
  }

  for (const f of allFields(schema)) {
    if (!isFieldRequired(f, answers)) continue;
    if (!isFieldVisible(f, answers)) continue;
    if (isEmptyRequired(f, answers[f.id])) missing.push(f.id);
  }
  return missing;
}

function formatFieldValue(f: IntakeField, bag: IntakeAnswers, v: unknown): string {
  if (f.type === "upload") {
    const files = Array.isArray(v) ? (v as { name?: string }[]) : [];
    return files.length ? files.map((x) => x.name || "文件").join("、") : "无";
  }
  if (f.type === "elementPicker") {
    const vals = Array.isArray(v) ? (v as string[]) : [];
    return vals.length ? vals.join("、") : "";
  }
  const opts = resolveFieldOptions(f, bag);
  if (f.type === "multi") {
    const vals = Array.isArray(v) ? (v as string[]) : [];
    return vals.map((x) => opts.find((o) => o.value === x)?.label || x).join("、");
  }
  if (f.type === "single") {
    return opts.find((o) => o.value === v)?.label || String(v ?? "");
  }
  return String(v ?? "");
}

function labelForSummary(schema: IntakeSchema, field: IntakeField, bag: IntakeAnswers): string {
  const rule = fieldVisibilityRule(field);
  const parent = rule?.fieldId ? findField(schema, rule.fieldId) : undefined;
  return resolveFieldLabelWithParent(field, bag, parent);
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
          const text = formatFieldValue(f, bag, bag[f.id]);
          if (text) lines.push(`${labelForSummary(schema, f, bag)}：${text}`);
        }
      }
    });
    for (const sec of sharedSections(schema)) {
      for (const f of sec.fields) {
        if (!isFieldVisible(f, answers)) continue;
        const text = formatFieldValue(f, answers, answers[f.id]);
        if (text) lines.push(`${labelForSummary(schema, f, answers)}：${text}`);
      }
    }
    return lines.join("\n");
  }

  for (const sec of schema.sections) {
    for (const f of sec.fields) {
      if (!isFieldVisible(f, answers)) continue;
      const text = formatFieldValue(f, answers, answers[f.id]);
      if (text) lines.push(`${labelForSummary(schema, f, answers)}：${text}`);
    }
  }
  return lines.join("\n");
}

export function findField(schema: IntakeSchema, fieldId: string): IntakeField | undefined {
  return allFields(schema).find((f) => f.id === fieldId);
}

/** Resolve missing key to human label (supports g0:fieldId). */
export function missingLabel(schema: IntakeSchema, key: string, answers?: IntakeAnswers): string {
  const m = /^g(\d+):(.+)$/.exec(key);
  if (m) {
    const f = findField(schema, m[2]);
    const title = schema.sampleGroups?.groupTitle || "样品组";
    const gi = Number(m[1]);
    const bag =
      answers && sampleGroupsEnabled(schema)
        ? getSampleGroups(schema, answers)[gi]
        : undefined;
    const label = bag && f ? labelForSummary(schema, f, bag) : f?.label || m[2];
    return `${title}${gi + 1}·${label}`;
  }
  const f = findField(schema, key);
  if (f && answers) return labelForSummary(schema, f, answers);
  return f?.label || key;
}
