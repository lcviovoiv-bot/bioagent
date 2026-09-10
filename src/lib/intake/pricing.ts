import { quoteTotals } from "@/lib/freight";
import { yuanLabel } from "@/lib/format";
import {
  allFields,
  getSampleGroups,
  groupFields,
  groupSections,
  isFieldVisible,
  resolveFieldOptions,
  sampleGroupsEnabled,
  sharedSections,
} from "@/lib/intake/helpers";
import type {
  IntakeAnswers,
  IntakeField,
  IntakeOption,
  IntakePriceBreakdown,
  IntakePriceLine,
  IntakeSampleGroupAnswers,
  IntakeSchema,
} from "@/lib/intake/types";

/**
 * SEM / 检测选项计价公式（分）：
 *
 *   qty      = max(1, answers[quantityFieldId] || 1)
 *   baseAmt  = baseFen * (basePerSample ? qty : 1)
 *   optAmt   = Σ for each selected option:
 *                unit = option.priceFen || 0
 *                qty' = (option.perSample ?? unit > 0) ? qty : 1
 *                unit * qty'
 *   subtotal = baseAmt + optAmt
 *   freight  = 0（纯检测委托）
 *   tax      = round(subtotal * 0.13)
 *   total    = subtotal + freight + tax
 *
 * 多样品组（sampleGroups.enabled）：qty = Σ 各组样品数；选项按组分别计价后合计。
 *
 * baseFen 优先 schema.pricing.baseFen，否则用 TestService.priceFen。
 * 报价单行项目 = 基础价一行 + 每个有计价的已选选项一行（即测试清单）。
 */

function quantityFromBag(schema: IntakeSchema, bag: IntakeAnswers): number {
  const fieldId = schema.pricing?.quantityFieldId || "sampleCount";
  const raw = bag[fieldId];
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.floor(n);
}

export function resolveQuantity(schema: IntakeSchema, answers: IntakeAnswers): number {
  if (sampleGroupsEnabled(schema)) {
    const groups = getSampleGroups(schema, answers);
    const sum = groups.reduce((s, g) => s + quantityFromBag(schema, g), 0);
    return Math.max(1, sum);
  }
  return quantityFromBag(schema, answers);
}

function optionPerSample(opt: IntakeOption): boolean {
  if (typeof opt.perSample === "boolean") return opt.perSample;
  return (opt.priceFen ?? 0) > 0;
}

function linePrefix(schema: IntakeSchema): string {
  return schema.pricing?.linePrefix || schema.testCode || schema.title;
}

function appendOptionLines(opts: {
  schema: IntakeSchema;
  fields: IntakeField[];
  bag: IntakeAnswers;
  qty: number;
  prefix: string;
  keyPrefix: string;
  nameSuffix: string;
  lines: IntakePriceLine[];
}) {
  const { fields, bag, qty, prefix, keyPrefix, nameSuffix, lines } = opts;
  for (const field of fields) {
    if (field.type !== "single" && field.type !== "multi") continue;
    if (!isFieldVisible(field, bag)) continue;
    const options = resolveFieldOptions(field, bag);
    if (!options.length) continue;

    const selected: string[] =
      field.type === "multi"
        ? Array.isArray(bag[field.id])
          ? (bag[field.id] as string[])
          : []
        : bag[field.id] !== undefined && bag[field.id] !== ""
          ? [String(bag[field.id])]
          : [];

    for (const value of selected) {
      const opt = options.find((o) => o.value === value);
      if (!opt) continue;
      if (opt.priceFen === undefined) continue;
      const unit = Math.max(0, Math.round(opt.priceFen));
      const lineQty = optionPerSample(opt) ? qty : 1;
      lines.push({
        key: `${keyPrefix}${field.id}:${opt.value}`,
        fieldId: field.id,
        optionValue: opt.value,
        name: `${prefix}·${opt.label}${nameSuffix}`,
        spec: field.label,
        quantity: lineQty,
        unitPriceFen: unit,
        amountFen: unit * lineQty,
        role: "option",
      });
    }
  }
}

export function buildIntakePriceLines(
  schema: IntakeSchema,
  answers: IntakeAnswers,
  baseFen: number,
): IntakePriceLine[] {
  const qty = resolveQuantity(schema, answers);
  const basePerSample = schema.pricing?.basePerSample !== false;
  const prefix = linePrefix(schema);
  const lines: IntakePriceLine[] = [];

  const baseQty = basePerSample ? qty : 1;
  lines.push({
    key: "base",
    fieldId: "_base",
    name: `${prefix}·基础检测`,
    spec: schema.title,
    quantity: baseQty,
    unitPriceFen: baseFen,
    amountFen: baseFen * baseQty,
    role: "base",
  });

  if (sampleGroupsEnabled(schema)) {
    const groups = getSampleGroups(schema, answers);
    const gTitle = schema.sampleGroups?.groupTitle || "样品组";
    const fields = groupFields(schema);
    groups.forEach((bag: IntakeSampleGroupAnswers, i) => {
      const gQty = quantityFromBag(schema, bag);
      appendOptionLines({
        schema,
        fields,
        bag,
        qty: gQty,
        prefix,
        keyPrefix: `g${i}:`,
        nameSuffix: groups.length > 1 ? `（${gTitle}${i + 1}）` : "",
        lines,
      });
    });
    // Shared single/multi options (rare) still priced once without sample multiplier from groups
    const shared = schema.sections
      .filter((s) => s.scope === "shared")
      .flatMap((s) => s.fields);
    appendOptionLines({
      schema,
      fields: shared,
      bag: answers,
      qty: 1,
      prefix,
      keyPrefix: "",
      nameSuffix: "",
      lines,
    });
    return lines;
  }

  appendOptionLines({
    schema,
    fields: allFields(schema),
    bag: answers,
    qty,
    prefix,
    keyPrefix: "",
    nameSuffix: "",
    lines,
  });
  return lines;
}

export function priceIntakeAnswers(
  schema: IntakeSchema,
  answers: IntakeAnswers,
  testServiceBaseFen: number,
): IntakePriceBreakdown {
  const baseFen =
    typeof schema.pricing?.baseFen === "number" ? schema.pricing.baseFen : testServiceBaseFen;
  const lines = buildIntakePriceLines(schema, answers, Math.max(0, Math.round(baseFen)));
  const subtotalFen = lines.reduce((s, l) => s + l.amountFen, 0);
  const freightFen = 0;
  const { taxFen, totalFen } = quoteTotals(subtotalFen, freightFen);
  return {
    quantity: resolveQuantity(schema, answers),
    baseFen: Math.max(0, Math.round(baseFen)),
    lines,
    subtotalFen,
    freightFen,
    taxFen,
    totalFen,
  };
}

export function serializeIntakePricing(breakdown: IntakePriceBreakdown) {
  return {
    quantity: breakdown.quantity,
    baseFen: breakdown.baseFen,
    subtotalFen: breakdown.subtotalFen,
    freightFen: breakdown.freightFen,
    taxFen: breakdown.taxFen,
    totalFen: breakdown.totalFen,
    subtotal: yuanLabel(breakdown.subtotalFen),
    freight: yuanLabel(breakdown.freightFen),
    tax: yuanLabel(breakdown.taxFen),
    total: yuanLabel(breakdown.totalFen),
    lines: breakdown.lines.map((l) => ({
      ...l,
      unitPrice: yuanLabel(l.unitPriceFen),
      amount: yuanLabel(l.amountFen),
    })),
  };
}

/** Markdown 测试清单（报价单内容），供后台下载。 */
export function formatTestOrderMarkdown(opts: {
  sessionId: string;
  schema: IntakeSchema;
  answers: IntakeAnswers;
  breakdown: IntakePriceBreakdown;
  status: string;
  summary?: string;
  quoteId?: string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}): string {
  const { sessionId, schema, answers, breakdown, status } = opts;
  const lines: string[] = [];
  lines.push(`# 测试清单 / 报价单 — ${schema.title}`);
  lines.push("");
  lines.push(`- 委托单号：\`${sessionId}\``);
  lines.push(`- 项目代码：${schema.testCode}（${schema.testServiceId}）`);
  lines.push(`- 状态：${status}`);
  if (opts.quoteId) lines.push(`- 关联报价：\`${opts.quoteId}\``);
  if (opts.createdAt) lines.push(`- 创建：${new Date(opts.createdAt).toISOString()}`);
  if (opts.updatedAt) lines.push(`- 更新：${new Date(opts.updatedAt).toISOString()}`);
  lines.push("");
  lines.push("## 计价公式");
  lines.push("");
  lines.push(
    "`合计 = 基础价×(按样数?) + Σ(已选选项单价×样数?)`；运费通常为 0；税额 = round((小计+运费)×13%)。多样品组时按组分别累计样品数与选项费。",
  );
  lines.push("");
  lines.push("## 委托选项（测试清单）");
  lines.push("");

  if (sampleGroupsEnabled(schema)) {
    const groups = getSampleGroups(schema, answers);
    const gTitle = schema.sampleGroups?.groupTitle || "样品组";
    groups.forEach((bag, i) => {
      lines.push(`### ${gTitle} ${i + 1}`);
      lines.push("");
      for (const sec of groupSections(schema)) {
        lines.push(`#### ${sec.title}`);
        lines.push("");
        for (const f of sec.fields) {
          if (!isFieldVisible(f, bag)) continue;
          lines.push(`- **${f.label}**：${formatMdValue(f, bag[f.id])}`);
        }
        lines.push("");
      }
    });
    for (const sec of sharedSections(schema)) {
      lines.push(`### ${sec.title}`);
      lines.push("");
      for (const f of sec.fields) {
        if (!isFieldVisible(f, answers)) continue;
        lines.push(`- **${f.label}**：${formatMdValue(f, answers[f.id])}`);
      }
      lines.push("");
    }
  } else {
    for (const sec of schema.sections) {
      lines.push(`### ${sec.title}`);
      lines.push("");
      for (const f of sec.fields) {
        lines.push(`- **${f.label}**：${formatMdValue(f, answers[f.id])}`);
      }
      lines.push("");
    }
  }

  lines.push("## 费用明细");
  lines.push("");
  lines.push("| 项目 | 说明 | 数量 | 单价 | 金额 |");
  lines.push("| --- | --- | ---: | ---: | ---: |");
  for (const l of breakdown.lines) {
    lines.push(
      `| ${l.name} | ${l.spec} | ${l.quantity} | ${yuanLabel(l.unitPriceFen)} | ${yuanLabel(l.amountFen)} |`,
    );
  }
  lines.push("");
  lines.push(`- 样品数量：${breakdown.quantity}`);
  lines.push(`- 小计：${yuanLabel(breakdown.subtotalFen)}`);
  lines.push(`- 运费：${yuanLabel(breakdown.freightFen)}（检测委托通常为 0）`);
  lines.push(`- 税额(13%)：${yuanLabel(breakdown.taxFen)}`);
  lines.push(`- **应付合计：${yuanLabel(breakdown.totalFen)}**`);
  lines.push("");
  if (opts.summary) {
    lines.push("## 委托摘要");
    lines.push("");
    lines.push("```");
    lines.push(opts.summary);
    lines.push("```");
    lines.push("");
  }
  return lines.join("\n");
}

function formatMdValue(f: IntakeField, v: unknown): string {
  if (f.type === "upload") {
    const files = Array.isArray(v) ? (v as { name?: string }[]) : [];
    return files.length ? files.map((x) => x.name || "文件").join("、") : "—";
  }
  if (f.type === "multi") {
    const vals = Array.isArray(v) ? (v as string[]) : [];
    return vals.map((x) => f.options?.find((o) => o.value === x)?.label || x).join("、") || "—";
  }
  if (f.type === "single") {
    return f.options?.find((o) => o.value === v)?.label || String(v ?? "") || "—";
  }
  return String(v ?? "") || "—";
}
