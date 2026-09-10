import type {
  IntakeAnswers,
  IntakeElementRateGroup,
  IntakePriceLine,
  IntakeSchema,
} from "@/lib/intake/types";

/** Confirmed element symbols from picker / multi answers. */
export function selectedElementSymbols(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    if (typeof raw === "string" && raw.trim()) {
      return [
        ...new Set(
          raw
            .split(/[,，、\s]+/)
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ];
    }
    return [];
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    let sym = "";
    if (typeof item === "string") sym = item.trim();
    else if (item && typeof item === "object") {
      const o = item as { symbol?: string; value?: string; confirmed?: boolean };
      if (o.confirmed === false) continue;
      sym = String(o.symbol || o.value || "").trim();
    }
    if (!sym || seen.has(sym)) continue;
    seen.add(sym);
    out.push(sym);
  }
  return out;
}

export function countSelectedElements(raw: unknown): number {
  return selectedElementSymbols(raw).length;
}

function elementRateGroups(schema: IntakeSchema): IntakeElementRateGroup[] {
  const ep = schema.pricing?.elementPricing;
  if (!ep) return [];
  const groups: IntakeElementRateGroup[] = [];
  if (ep.oes?.projects?.length) groups.push(ep.oes);
  if (ep.ms?.projects?.length) groups.push(ep.ms);
  return groups;
}

export function resolvePricePerElementFen(schema: IntakeSchema, testProject: string): number {
  const t = String(testProject || "");
  if (!t) return 0;
  for (const g of elementRateGroups(schema)) {
    if (g.projects.includes(t)) {
      return Math.max(0, Math.round(Number(g.pricePerElementFen) || 0));
    }
  }
  return 0;
}

export function elementPricingFieldIds(schema: IntakeSchema): {
  fieldId: string;
  testProjectFieldId: string;
} {
  const ep = schema.pricing?.elementPricing;
  return {
    fieldId: ep?.fieldId || "selectedElements",
    testProjectFieldId: ep?.testProjectFieldId || "testProject",
  };
}

/** Append ICP element fee line(s): count × rate by test-project path. */
export function appendElementPriceLines(opts: {
  schema: IntakeSchema;
  bag: IntakeAnswers;
  prefix: string;
  keyPrefix: string;
  nameSuffix: string;
  lines: IntakePriceLine[];
}) {
  const ep = opts.schema.pricing?.elementPricing;
  if (!ep) return;
  const { fieldId, testProjectFieldId } = elementPricingFieldIds(opts.schema);
  const project = String(opts.bag[testProjectFieldId] ?? "");
  const rate = resolvePricePerElementFen(opts.schema, project);
  const symbols = selectedElementSymbols(opts.bag[fieldId]);
  const count = symbols.length;
  if (count < 1 || rate <= 0) return;

  const pathLabel =
    ep.oes?.projects.includes(project)
      ? "ICP-OES"
      : ep.ms?.projects.includes(project)
        ? "ICP-MS"
        : project || "元素";

  opts.lines.push({
    key: `${opts.keyPrefix}elements`,
    fieldId,
    optionValue: project || undefined,
    name: `${opts.prefix}·按元素计价（${pathLabel}）${opts.nameSuffix}`,
    spec: symbols.join("、") || "选择元素",
    quantity: count,
    unitPriceFen: rate,
    amountFen: rate * count,
    role: "elements",
  });
}

/** Skip zero-amount option lines for ICP element-priced schemas / hideOptionPrice fields. */
export function shouldSkipZeroOptionLine(
  schema: IntakeSchema,
  field: { hideOptionPrice?: boolean },
  opt: { hideOptionPrice?: boolean },
  unitFen: number,
): boolean {
  if (unitFen !== 0) return false;
  return Boolean(schema.pricing?.elementPricing || field.hideOptionPrice || opt.hideOptionPrice);
}
