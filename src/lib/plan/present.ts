import type { PlanStepSummary, PlanSummary } from "@/lib/plan/summary";

/**
 * How 智生 should write a multi-step plan in chat.
 * Workbench cards render the same shape from structured fields; this sentence
 * keeps free-form model replies from collapsing the plan into one wide table.
 */
export const PLAN_LIST_STYLE_PROMPT =
  "展示多步分析计划、步骤参数或全流程配置时，必须逐条罗列，禁止用宽 markdown 表格把多个步骤堆在同一张表里。" +
  "每个步骤单独成块，块与块之间空一行：**步骤 N｜标题**，然后恰好三行：" +
  "1. 输入：… 2. 参数/方法：… 3. 产出：…。" +
  "产出若含多张图、多张表或一段文本，每一项单独用「- 」列出，不要挤在同一格。" +
  "全流程配置另起一节：**全流程定稿配置一览**，下面每一步单独一行，例如 1. 矩阵准备：… 2. 归一化：…。";

const FILE_NOTE =
  /^(.+?\.(?:csv|tsv|txt|gz|fastq|fq|h5ad|h5|mtx|png|svg|pdf|bam|sam))(?:\.gz)?\s*[:：]\s*(.+)$/i;

/** Turn `dir/airway_metadata.csv: group/celltype` into `airway_metadata（group/celltype）`. */
export function displayToken(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  const noted = s.match(FILE_NOTE);
  if (noted) {
    const base = (noted[1].split(/[/\\]/).pop() || noted[1]).replace(
      /\.(csv|tsv|txt|gz|fastq|fq|h5ad|h5|mtx|png|svg|pdf|bam|sam)(\.gz)?$/i,
      "",
    );
    return `${base}（${noted[2].trim()}）`;
  }
  if (/[/\\]/.test(s)) {
    const base = s.split(/[/\\]/).pop() || s;
    return base.replace(/\.(csv|tsv|txt|png|svg|pdf|fastq|fq|bam|sam)(\.gz)?$/i, "");
  }
  return s;
}

function splitPieces(raw: string): string[] {
  return raw
    .split(/\s*[；;\n]\s*/g)
    .map((p) => p.trim())
    .filter(Boolean);
}

function tokens(values: string[] | undefined): string[] {
  if (!values?.length) return [];
  const out: string[] = [];
  for (const value of values) {
    for (const piece of splitPieces(value)) {
      const shown = displayToken(piece);
      if (shown) out.push(shown);
    }
  }
  return out;
}

export type PlanDetailLine = {
  n: number;
  label: "输入" | "参数/方法" | "产出";
  text: string;
  bullets: string[];
};

function methodText(step: PlanStepSummary): string {
  const parts: string[] = [];
  if (step.method) parts.push(step.method);
  if (step.methodNotes?.length) parts.push(...step.methodNotes);
  if (step.tools && !parts.some((p) => p.includes(step.tools!))) parts.push(`工具 ${step.tools}`);
  return parts.join("；");
}

/** The three scan lines under 步骤 N. Null when the step is only a title. */
export function planStepDetail(step: PlanStepSummary): PlanDetailLine[] | null {
  const inputs = tokens(step.inputs);
  const outputs = tokens(step.outputs);
  const method = methodText(step);
  if (!inputs.length && !outputs.length && !method) return null;
  return [
    { n: 1, label: "输入", text: inputs.join("、") || "未给出", bullets: [] },
    { n: 2, label: "参数/方法", text: method || "未给出", bullets: [] },
    {
      n: 3,
      label: "产出",
      text: outputs.length === 1 ? outputs[0] : outputs.length ? "" : "未给出",
      bullets: outputs.length > 1 ? outputs : [],
    },
  ];
}

export function formatPlanStep(step: PlanStepSummary, index: number): string {
  const head = `**步骤 ${index + 1}｜${step.label}**`;
  const detail = planStepDetail(step);
  if (!detail) return head;
  const lines = detail.map((line) => {
    if (line.bullets.length > 1) {
      return `${line.n}. ${line.label}：\n${line.bullets.map((b) => `   - ${b}`).join("\n")}`;
    }
    return `${line.n}. ${line.label}：${line.text}`;
  });
  return [head, ...lines].join("\n");
}

function stripLeadingIndex(line: string): string {
  return line.replace(/^\s*\d+\s*[.、．)\]]\s*/, "").trim();
}

export function overviewEntries(summary: Pick<PlanSummary, "steps" | "overview">): string[] {
  if (summary.overview?.length) {
    return summary.overview.map((line, i) => {
      const body = stripLeadingIndex(line);
      return body ? `${i + 1}. ${body}` : `${i + 1}. 步骤 ${i + 1}`;
    });
  }
  return summary.steps.map((step, i) => {
    const phrase = step.brief || step.method || (step.tools ? `工具 ${step.tools}` : "");
    return phrase ? `${i + 1}. ${step.label}：${phrase}` : `${i + 1}. ${step.label}`;
  });
}

export function formatPlanOverview(summary: Pick<PlanSummary, "steps" | "overview">): string {
  const lines = overviewEntries(summary);
  if (!lines.length) return "";
  return `**全流程定稿配置一览**\n${lines.join("\n")}`;
}

/** Canonical list text for a plan. No markdown tables. */
export function formatPlanPresentation(summary: PlanSummary): string {
  const blocks = summary.steps.map((step, i) => formatPlanStep(step, i));
  const overview = summary.steps.length > 1 || summary.overview?.length ? formatPlanOverview(summary) : "";
  return [...blocks, overview].filter(Boolean).join("\n\n");
}

const PLAN_HEADER = /步骤|输入|产出|参数|方法|配置|阶段|标题|矩阵|归一/;
const TABLE_LINE = /^\s*\|.*\|\s*$/;

function splitCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

function isSeparator(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c.replace(/\s/g, "")));
}

function findCol(header: string[], re: RegExp): number {
  return header.findIndex((c) => re.test(c));
}

function parseTitle(cell: string, fallback: number): { n: number; title: string } {
  const trimmed = cell.trim();
  const m = trimmed.match(/^(?:步骤\s*)?(\d+)\s*[｜|.:：、\-)]\s*(.+)$/);
  if (m) return { n: Number(m[1]), title: m[2].trim() };
  return { n: fallback, title: trimmed || `步骤 ${fallback}` };
}

function listCell(cell: string | undefined): string[] {
  if (!cell?.trim()) return [];
  const parts = cell
    .split(/\s*[；;\n、]\s*/g)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length ? parts : [cell.trim()];
}

function rewriteTable(header: string[], rows: string[][]): string | null {
  if (!header.some((c) => PLAN_HEADER.test(c)) || !rows.length) return null;
  const joined = header.join(" ");
  const inputIdx = findCol(header, /输入/);
  const methodIdx = findCol(header, /参数|方法/);
  const outputIdx = findCol(header, /产出/);
  const titleIdx = findCol(header, /步骤|标题|阶段|名称/);

  if (inputIdx >= 0 && methodIdx >= 0 && outputIdx >= 0) {
    return rows
      .map((row, i) => {
        const titleCell = titleIdx >= 0 ? row[titleIdx] || "" : row[0] || "";
        const parsed = parseTitle(titleCell, i + 1);
        const step: PlanStepSummary = {
          label: parsed.title,
          inputs: listCell(row[inputIdx]),
          method: (row[methodIdx] || "").trim() || undefined,
          outputs: listCell(row[outputIdx]),
        };
        return formatPlanStep(step, parsed.n - 1);
      })
      .join("\n\n");
  }

  if (header.length === 2 && /参数|配置|设置/.test(header[0]) && !/输入|产出/.test(joined)) {
    const lines = rows.map((row, i) => {
      const name = stripLeadingIndex(row[0] || `项 ${i + 1}`);
      const value = (row[1] || "").trim();
      return value ? `${i + 1}. ${name}：${value}` : `${i + 1}. ${name}`;
    });
    const heading = /配置|阶段/.test(header[0]) ? "**全流程定稿配置一览**" : "**参数**";
    return `${heading}\n${lines.join("\n")}`;
  }

  if (header.length <= 3 && (titleIdx >= 0 || /配置|阶段|步骤/.test(joined))) {
    const titleAt = titleIdx >= 0 ? titleIdx : 0;
    const lines = rows.map((row, i) => {
      const title = stripLeadingIndex(row[titleAt] || `步骤 ${i + 1}`);
      const rest = row
        .filter((_, j) => j !== titleAt)
        .map((c) => c.trim())
        .filter(Boolean)
        .join("；");
      return rest ? `${i + 1}. ${title}：${rest}` : `${i + 1}. ${title}`;
    });
    return `**全流程定稿配置一览**\n${lines.join("\n")}`;
  }

  return rows
    .map((row, i) => {
      const parsed = parseTitle(row[0] || "", i + 1);
      const bits = header.slice(1).flatMap((h, j) => {
        const value = (row[j + 1] || "").trim();
        return value ? [`${j + 1}. ${h}：${value}`] : [];
      });
      return [`**步骤 ${parsed.n}｜${parsed.title}**`, ...bits].join("\n");
    })
    .join("\n\n");
}

function rewriteProse(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!TABLE_LINE.test(lines[i])) {
      out.push(lines[i]);
      i += 1;
      continue;
    }
    const start = i;
    while (i < lines.length && TABLE_LINE.test(lines[i])) i += 1;
    const block = lines.slice(start, i);
    const parsed = block.map(splitCells);
    const sep = parsed.findIndex(isSeparator);
    const rewritten =
      sep > 0 ? rewriteTable(parsed[0], parsed.slice(sep + 1).filter((r) => r.some(Boolean))) : null;
    if (rewritten) {
      if (out.length && out[out.length - 1] !== "") out.push("");
      out.push(rewritten);
    } else {
      out.push(...block);
    }
  }
  return out.join("\n");
}

/**
 * Turn plan-shaped markdown tables into the sequential list.
 * Fenced code is left untouched so a script sample can still contain pipes.
 */
export function rewritePlanMarkdownTables(markdown: string): string {
  if (!markdown.includes("|")) return markdown;
  const fence = /```[\s\S]*?```/g;
  let out = "";
  let last = 0;
  for (const match of markdown.matchAll(fence)) {
    const index = match.index ?? 0;
    out += rewriteProse(markdown.slice(last, index));
    out += match[0];
    last = index + match[0].length;
  }
  out += rewriteProse(markdown.slice(last));
  return out;
}
