/**
 * Plan drafts for `plan_mode` tasks.
 *
 * Upstream's `CreateTaskRequest.plan_mode` is a boolean only (captured
 * `openapi.json` → `components.schemas.CreateTaskRequest.properties.plan_mode`);
 * the contract has no plan object, no `plan_id` and no approval field. So a
 * draft is a normal assistant message the caller reads back with
 * `GET /messages/{id}` — the same shape upstream uses for every other agent
 * output — and the gate records its id (`apiPlanGate.plan_message_id`).
 *
 * The default path is now a model-authored plan (`src/lib/agent/plan-turn.ts`,
 * one tool-free completion); `draftPlanForPrompt` below is the *explicit
 * fallback* used only when no usable model answer exists, and the message is
 * labelled `确定性派生` so a caller can always tell the two apart. The engine
 * still has no tool-free plan turn primitive of its own: the model call here is
 * a bounded helper call, not a `runZhisheng` turn, and it never executes tools.
 *
 * The deterministic fallback builds an inspectable draft from two real inputs:
 *
 *   1. the catalog pipeline the existing lexical/regex retrieval selects for
 *      the instruction (`selectPipelineFromQuery`), including the parameters it
 *      drafted and its delivery contract (`requiredOutputsFor`); or
 *   2. when no catalog pipeline matches, an explicit *instruction breakdown* —
 *      labelled as such in the message so a caller is never told a fabricated
 *      tool sequence is an engine plan.
 *
 * Every draft (model or fallback) carries acceptance criteria through the same
 * `criteriaFor` contract the plan→run bridge uses
 * (`src/lib/agent/plan-steps.ts`) where a step list exists, so the steps are
 * checkable rather than decorative.
 */

import { criteriaFor } from "@/lib/agent/plan-steps";
import { MAX_PLAN_CHARS } from "@/lib/agent/plan-turn";
import { selectPipelineFromQuery } from "@/lib/agent/retrieve";
import { getPipeline, requiredOutputsFor } from "@/lib/pipelines/catalog";

export type PlanDraftProvenance = "model" | "catalog_pipeline" | "instruction_breakdown";

/** Gate-level provenance: whether the model wrote the plan or we degraded. */
export type PlanProvenance = "model" | "deterministic_fallback";

export type PlanDraftStep = {
  label: string;
  detail?: string;
  /** Machine-checkable criteria from the plan→run contract. */
  acceptance: string[];
  expectedOutputs: string[];
};

export type PlanDraftPipeline = {
  id: string;
  name: string;
  params: Record<string, unknown>;
  sampleCount: number;
};

export type PlanDraft = {
  title: string;
  objective: string;
  provenance: PlanDraftProvenance;
  pipeline: PlanDraftPipeline | null;
  steps: PlanDraftStep[];
  risks: string[];
  /** The exact assistant message body persisted for the caller to read. */
  markdown: string;
};

const OBJECTIVE_MAX = 300;
const MAX_STEPS = 8;

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function objectiveOf(prompt: string): string {
  const line = oneLine(prompt);
  return line.length > OBJECTIVE_MAX ? `${line.slice(0, OBJECTIVE_MAX - 1)}…` : line;
}

function provenanceLabel(provenance: PlanDraftProvenance): string {
  if (provenance === "model") return "草案由模型生成，批准后按其执行。";
  return provenance === "catalog_pipeline"
    ? "确定性派生：目录流程事实（检索到的既有流程 + 其交付契约）"
    : "确定性派生：指令结构化（未匹配到目录流程；步骤是通用拆解，不是引擎排出的工具序列）";
}

function pipelineSteps(
  pipeline: PlanDraftPipeline,
  objective: string,
  minInputs: number,
  outputs: string[],
): PlanDraftStep[] {
  // The objective names the analysis kind ("差异表达", "聚类"…), so it supplies
  // the acceptance preset more reliably than the catalog display name does.
  const main = criteriaFor(`${pipeline.name} ${objective}`);
  const params = Object.keys(pipeline.params).length ? JSON.stringify(pipeline.params) : "无显式参数";
  const steps: PlanDraftStep[] = [
    {
      label: "输入与设计校验",
      detail: `核对输入文件、分组/对照与样本数（${pipeline.sampleCount}）；该流程至少需要 ${minInputs} 个输入。`,
      acceptance: ["non_empty"],
      expectedOutputs: ["输入与设计校验结果"],
    },
    {
      label: `执行流程「${pipeline.name}」`,
      detail: `按目录参数运行：${params}。`,
      acceptance: main.criteria,
      expectedOutputs: main.outputs,
    },
    {
      label: "产物验收",
      detail: outputs.length ? `逐项核对交付产物：${outputs.join("、")}。` : "核对流程报告与关键中间产物。",
      acceptance: outputs.length ? ["artifacts>=1"] : ["non_empty"],
      expectedOutputs: outputs.length ? outputs : ["流程报告"],
    },
    {
      label: "结果解读与报告",
      detail: "把验收通过的产物整理成可读结论，并标注仍未解决的限制。",
      acceptance: ["non_empty"],
      expectedOutputs: ["分析报告"],
    },
  ];
  return steps.slice(0, MAX_STEPS);
}

function breakdownSteps(): PlanDraftStep[] {
  return [
    {
      label: "明确目标与范围",
      detail: "把研究问题收敛为一句可验收的目标，并列出明确不做的事情。",
      acceptance: ["non_empty"],
      expectedOutputs: ["目标与范围说明"],
    },
    {
      label: "核对输入与设计",
      detail: "确认输入文件、分组/对照、样本数与缺失值处理；缺失项在执行前补齐。",
      acceptance: ["non_empty"],
      expectedOutputs: ["输入清单与设计校验结果"],
    },
    {
      label: "拆解分析步骤",
      detail: "目录未匹配到既有流程；执行阶段由引擎在运行时确定工具序列，本草案不虚构具体工具。",
      acceptance: ["non_empty"],
      expectedOutputs: ["分析步骤清单"],
    },
    {
      label: "定义产物与验收",
      detail: "为每一步写出预期产物，并明确什么算通过。",
      acceptance: ["non_empty"],
      expectedOutputs: ["产物与验收标准"],
    },
    {
      label: "风险与限制",
      detail: "列出数据、方法与环境层面的已知风险，以及需要调用方确认的假设。",
      acceptance: ["non_empty"],
      expectedOutputs: ["风险清单"],
    },
  ];
}

function buildMarkdown(input: {
  title: string;
  objective: string;
  provenance: PlanDraftProvenance;
  pipeline: PlanDraftPipeline | null;
  steps: PlanDraftStep[];
  risks: string[];
}): string {
  const lines: string[] = [
    `# ${input.title}`,
    "",
    "> 状态：等待批准；尚未执行任何步骤，也未冻结额度。",
    `> 生成方式：${provenanceLabel(input.provenance)}`,
    "",
    "## 目标",
    input.objective || "（指令未给出明确目标）",
    "",
    "## 输入与参数",
  ];
  if (input.pipeline) {
    lines.push(`- 流程：${input.pipeline.name}（\`${input.pipeline.id}\`）`);
    lines.push(`- 样本数：${input.pipeline.sampleCount}`);
    lines.push(`- 参数：${Object.keys(input.pipeline.params).length ? JSON.stringify(input.pipeline.params) : "无显式参数"}`);
  } else {
    lines.push("- 目录流程未匹配：输入以调用方消息和项目文件为准，执行前需核对。");
  }
  lines.push("", "## 步骤");
  input.steps.forEach((step, index) => {
    lines.push(`${index + 1}. **${step.label}**`);
    if (step.detail) lines.push(`   - 做法：${step.detail}`);
    lines.push(`   - 验收：${step.acceptance.join("、") || "non_empty"}`);
    lines.push(`   - 预期产物：${step.expectedOutputs.join("、") || "非空结果"}`);
  });
  lines.push("", "## 风险与待确认");
  for (const risk of input.risks) lines.push(`- ${risk}`);
  lines.push("");
  return lines.join("\n");
}

/**
 * Build the draft for one instruction. Pure and deterministic: no model call,
 * no database write, no billing. The caller persists the returned markdown.
 */
export function draftPlanForPrompt(prompt: string): PlanDraft {
  const objective = objectiveOf(prompt);
  const retrieved = selectPipelineFromQuery(prompt);
  const risks: string[] = [];
  let pipeline: PlanDraftPipeline | null = null;
  let steps: PlanDraftStep[];
  let provenance: PlanDraftProvenance;
  let title: string;

  if (retrieved) {
    const pipe = getPipeline(retrieved.pipelineId);
    const outputs = requiredOutputsFor(pipe.id);
    pipeline = {
      id: pipe.id,
      name: pipe.name,
      params: retrieved.params,
      sampleCount: retrieved.sampleCount,
    };
    steps = pipelineSteps(pipeline, objective, pipe.deliverySpec?.minInputs ?? 1, outputs);
    provenance = "catalog_pipeline";
    title = `${pipe.name} · 计划草案`;
    risks.push("参数来自目录默认值或指令抽取，尚未与真实数据逐项核对。");
    risks.push(`样本数 ${retrieved.sampleCount} 为默认值或从指令抽取，执行前需确认。`);
    if (outputs.length) risks.push(`交付验收要求产物：${outputs.join("、")}；缺失即视为未完成。`);
  } else {
    steps = breakdownSteps();
    provenance = "instruction_breakdown";
    title = "分析计划草案";
    risks.push("目录中没有匹配到既有流程，本草案只做指令结构化，执行阶段的工具序列由引擎在运行时决定。");
  }
  risks.push("本草案不包含任何执行结果；批准后才会运行，运行结果另行落库。");

  return {
    title,
    objective,
    provenance,
    pipeline,
    steps,
    risks,
    markdown: buildMarkdown({ title, objective, provenance, pipeline, steps, risks }),
  };
}

/**
 * Wrap a model-written plan in the same `PlanDraft` shape as the fallback.
 *
 * The body is the model's text verbatim (plus the status/provenance header the
 * caller needs to see). `steps`/`risks`/`pipeline` stay empty on purpose: this
 * module must not decorate a model plan with deterministic steps it did not
 * write, and the message body is the only plan the caller approves.
 */
export function assemblePlanDraft(input: { markdown: string; provenance: PlanDraftProvenance }): PlanDraft {
  const header = [
    "> 状态：等待批准；尚未执行任何步骤，也未冻结额度。",
    `> 生成方式：${provenanceLabel(input.provenance)}`,
  ].join("\n");
  return {
    title: input.provenance === "model" ? "模型撰写计划草案" : "分析计划草案",
    objective: "",
    provenance: input.provenance,
    pipeline: null,
    steps: [],
    risks: [],
    markdown: `${header}\n\n${input.markdown.trim()}`.slice(0, MAX_PLAN_CHARS),
  };
}
