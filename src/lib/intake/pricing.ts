import { quoteTotals } from "@/lib/freight";
import { yuanLabel } from "@/lib/format";
import type {
  IntakeAnswers,
  IntakeOption,
  IntakePriceBreakdown,
  IntakePriceLine,
  IntakeSchema,
} from "@/lib/intake/types";

function allFields(schema: IntakeSchema) {
  return schema.sections.flatMap((sec) => sec.fields);
}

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
 * baseFen 优先 schema.pricing.baseFen，否则用 TestService.priceFen。
 * 报价单行项目 = 基础价一行 + 每个有计价的已选选项一行（即测试清单）。
 */

export function resolveQuantity(schema: IntakeSchema, answers: IntakeAnswers): number {
  const fieldId = schema.pricing?.quantityFieldId || "sampleCount";
  const raw = answers[fieldId];
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.floor(n);
}

function optionPerSample(opt: IntakeOption): boolean {
  if (typeof opt.perSample === "boolean") return opt.perSample;
  return (opt.priceFen ?? 0) > 0;
}

function linePrefix(schema: IntakeSchema): string {
  return schema.pricing?.linePrefix || schema.testCode || schema.title;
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

  for (const field of allFields(schema)) {
    if (field.type !== "single" && field.type !== "multi") continue;
    if (!field.options?.length) continue;

    const selected: string[] =
      field.type === "multi"
        ? Array.isArray(answers[field.id])
          ? (answers[field.id] as string[])
          : []
        : answers[field.id] !== undefined && answers[field.id] !== ""
          ? [String(answers[field.id])]
          : [];

    for (const value of selected) {
      const opt = field.options.find((o) => o.value === value);
      if (!opt) continue;
      // Include option in checklist when priceFen is explicitly set (incl. 0),
      // or when it has a positive price. Skip unset/undefined free labels.
      if (opt.priceFen === undefined) continue;
      const unit = Math.max(0, Math.round(opt.priceFen));
      const lineQty = optionPerSample(opt) ? qty : 1;
      lines.push({
        key: `${field.id}:${opt.value}`,
        fieldId: field.id,
        optionValue: opt.value,
        name: `${prefix}·${opt.label}`,
        spec: field.label,
        quantity: lineQty,
        unitPriceFen: unit,
        amountFen: unit * lineQty,
        role: "option",
      });
    }
  }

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
    "`合计 = 基础价×(按样数?) + Σ(已选选项单价×样数?)`；运费通常为 0；税额 = round((小计+运费)×13%)。",
  );
  lines.push("");
  lines.push("## 委托选项（测试清单）");
  lines.push("");
  for (const sec of schema.sections) {
    lines.push(`### ${sec.title}`);
    lines.push("");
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
      lines.push(`- **${f.label}**：${text || "—"}`);
    }
    lines.push("");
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
