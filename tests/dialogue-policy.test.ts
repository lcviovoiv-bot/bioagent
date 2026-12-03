import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  blockingMissing,
  buildClarificationCard,
  buildDecisionPrompt,
  classifyFamily,
  decideDialogueHeuristic,
  emptyFacts,
  explainFallback,
  parseModelDecision,
  topicFor,
  type DecideInput,
  type ProjectFacts,
} from "../src/lib/agent/dialogue-policy";
import { parseClarificationCard, validateClarificationSubmission } from "../src/lib/agent/clarification-contract";

function facts(patch: Partial<ProjectFacts> = {}): ProjectFacts {
  return { ...emptyFacts(), ...patch };
}

function decide(query: string, projectFacts: ProjectFacts = facts(), extra: Partial<DecideInput> = {}) {
  return decideDialogueHeuristic({ query, facts: projectFacts, ...extra });
}

const countsFacts = facts({
  countsFiles: ["counts.tsv"],
  metadataFiles: ["metadata.tsv"],
  metadataColumns: ["sample", "condition"],
  metadataGroupColumn: "condition",
  metadataGroupCount: 2,
  tableColumns: { "counts.tsv": ["gene", "c1", "c2", "t1", "t2"] },
});

const fastqFacts = facts({ fastqSamples: 4, pairedFastqSamples: 4 });
const deFacts = facts({
  deTables: ["deg.tsv"],
  tableColumns: { "deg.tsv": ["gene", "log2FC", "pvalue", "padj"] },
});

describe("dialogue policy: explain never drafts", () => {
  it("answers a concept question instead of pricing a pipeline", () => {
    const decision = decide("FDR 是什么？和 p 值有什么区别");
    assert.equal(decision.action, "explain");
    assert.equal(decision.family, "knowledge");
    assert.deepEqual(decision.missing, []);
    assert.equal(decision.pipelineId, undefined);
  });

  it("answers an English concept question in English", () => {
    const decision = decide("What is FDR and how is it different from a p-value?");
    assert.equal(decision.action, "explain");
    assert.equal(decision.language, "en");
    assert.match(explainFallback(decision, "What is FDR"), /conceptual question/);
  });

  it("is honest about capabilities the platform does not run", () => {
    const decision = decide("帮我预测这个蛋白的结构并做分子对接");
    assert.equal(decision.action, "explain");
    assert.equal(decision.family, "unsupported");
    assert.match(explainFallback(decision, "蛋白结构"), /不会伪造|超出/);
  });

  it("does not treat a lone 确认 as a proposal trigger", () => {
    const decision = decide("确认");
    assert.notEqual(decision.action, "execute");
    assert.equal(decision.pipelineId, undefined);
  });
});

describe("dialogue policy: clarify only what blocks the next step", () => {
  it("asks for the four RNA-seq planning details together when no files exist", () => {
    const decision = decide("帮我做个 RNA-seq 差异分析");
    assert.equal(decision.action, "clarify");
    assert.equal(decision.family, "rnaseq_generic");
    assert.deepEqual(decision.missing, ["data_source", "comparison", "thresholds", "deliverables"]);

    const card = buildClarificationCard(decision, { query: "帮我做个 RNA-seq 差异分析", facts: facts() });
    assert.equal(card.kind, "clarification");
    assert.equal(card.questions.length, 4, "collect the research design and preferences together");
    assert.equal(card.questions[0].id, "data_source");
    // Never the fixed bulk four-question form: no sample-count / group / species.
    assert.ok(!card.questions.some((q) => /样本数|species|物种/.test(q.title)));
    assert.ok(parseClarificationCard(card), "card must satisfy the shared contract");
  });

  it("keeps an English request in English", () => {
    const decision = decide("Run an RNA-seq differential expression analysis for me");
    assert.equal(decision.action, "clarify");
    assert.equal(decision.language, "en");
    const card = buildClarificationCard(decision, { query: "Run an RNA-seq differential expression analysis for me", facts: facts() });
    assert.match(card.title, /details/i);
    assert.match(card.questions[0].title, /what data/i);
  });

  it("asks which column holds groups using the real metadata headers", () => {
    const projectFacts = facts({
      countsFiles: ["counts.tsv"],
      metadataFiles: ["metadata.tsv"],
      metadataColumns: ["sample", "tissue", "age"],
      metadataGroupColumn: null,
      metadataGroupCount: 0,
    });
    const decision = decide("用我的 counts 做差异分析", projectFacts);
    assert.equal(decision.family, "counts_differential");
    assert.equal(decision.action, "clarify");
    assert.deepEqual(decision.missing, ["group_column"]);
    const card = buildClarificationCard(decision, { query: "用我的 counts 做差异分析", facts: projectFacts });
    assert.deepEqual(
      card.questions[0].options.map((option) => option.label),
      ["sample", "tissue", "age"],
    );
  });

  it("asks for the differential table when a plot request has none", () => {
    const decision = decide("画个火山图");
    assert.equal(decision.family, "de_visualization");
    assert.equal(decision.action, "clarify");
    assert.deepEqual(decision.missing, ["de_table"]);
  });

  it("asks for column mapping when the DE table lacks padj", () => {
    const projectFacts = facts({
      deTables: ["deg.tsv"],
      tableColumns: { "deg.tsv": ["gene", "log2FoldChange", "pvalue"] },
    });
    const decision = decide("用我上传的差异表画火山图", projectFacts);
    assert.equal(decision.family, "de_visualization");
    assert.deepEqual(decision.missing, ["de_columns"]);
  });

  it("asks for raw reads only when the user wants a FASTQ run without any", () => {
    const decision = decide("用 FASTQ 跑 Bulk RNA-Seq 全流程");
    assert.equal(decision.family, "fastq_pipeline");
    assert.deepEqual(decision.missing, ["fastq_input"]);
  });

  it("asks accession before pretending to download public data", () => {
    const decision = decide("用 GEO 上的公共数据做差异分析");
    assert.equal(decision.family, "public_data");
    assert.equal(decision.action, "clarify");
    assert.deepEqual(decision.missing, ["accession"]);
  });

  it("asks for the paper itself when reproduction has no PDF", () => {
    const decision = decide("复现这篇文献");
    assert.equal(decision.family, "literature_reproduce");
    assert.equal(decision.action, "clarify");
    assert.deepEqual(decision.missing, ["pdf"]);
  });
});

describe("dialogue policy: execute only with data", () => {
  it("executes the bulk SKU when counts + grouped metadata exist", () => {
    const decision = decide("用我的 counts 做差异分析", countsFacts);
    assert.equal(decision.action, "execute");
    assert.deepEqual(decision.missing, []);
    assert.equal(decision.pipelineId, "bulk-rnaseq-v1");
  });

  it("plots a finished DE table instead of re-running the RNA pipeline", () => {
    const decision = decide("用我上传的差异表画火山图", deFacts);
    assert.equal(decision.action, "execute");
    assert.equal(decision.family, "de_visualization");
    assert.equal(decision.pipelineId, "plot-agent-v1");
  });

  it("executes the FASTQ SKU when reads are present", () => {
    const decision = decide("用我上传的 FASTQ 做全流程（质控、比对、定量）", fastqFacts);
    assert.equal(decision.action, "execute");
    assert.equal(decision.pipelineId, "bulk-rnaseq-fastq-v1");
  });

  it("asks species for a non-model organism even with reads", () => {
    const projectFacts = facts({ ...fastqFacts, fastqSamples: 2, pairedFastqSamples: 2 });
    const decision = decide("用斑马鱼的 FASTQ 做全流程", projectFacts);
    assert.equal(decision.action, "clarify");
    assert.deepEqual(decision.missing, ["species"]);
  });

  it("never executes without the data it would have to invent", () => {
    const decision = decide("用我上传的 FASTQ 做全流程", facts());
    assert.notEqual(decision.action, "execute");
  });

  it("does not re-ask an answered slot", () => {
    const projectFacts = facts({
      countsFiles: ["counts.tsv"],
      metadataFiles: ["metadata.tsv"],
      metadataColumns: ["sample", "tissue"],
      metadataGroupColumn: null,
    });
    const decision = decide("用我的 counts 做差异分析", projectFacts, { answeredSlots: ["group_column"] });
    assert.equal(decision.action, "execute");
  });

  it("moves to public-data handling when the answer says public archive", () => {
    const decision = decide("澄清回答：这次用什么数据？：用公共数据（GEO/SRA）", facts(), {
      familyHint: "rnaseq_generic",
      answers: [{ questionId: "data_source", optionIds: ["public"] }],
      answeredSlots: ["data_source"],
    });
    assert.equal(decision.family, "public_data");
    assert.deepEqual(decision.missing, ["accession"]);
  });

  it("waits for an upload instead of re-asking after 我马上上传", () => {
    const decision = decide("澄清回答：原始读段从哪来？：我马上上传 FASTQ", facts(), {
      familyHint: "fastq_pipeline",
      answers: [{ questionId: "fastq_input", optionIds: ["upload"] }],
      answeredSlots: ["fastq_input"],
    });
    assert.equal(decision.action, "inspect", "cannot execute without files, and must not loop the question");
    assert.deepEqual(decision.missing, []);
  });
});

describe("dialogue policy: topics and card shape", () => {
  it("keys topics by family and the real data anchor, so a new topic invalidates old cards", () => {
    const one = topicFor({ query: "分析 counts", facts: countsFacts }, "counts_differential");
    const other = topicFor({ query: "画火山图", facts: deFacts }, "de_visualization");
    assert.notEqual(one, other);
    assert.equal(one, "counts_differential:counts.tsv");
  });

  it("never asks more than six questions and every question is contract-valid", () => {
    const decision = decide("做单细胞分析");
    assert.equal(decision.action, "clarify");
    const card = buildClarificationCard(decision, { query: "做单细胞分析", facts: facts() });
    assert.ok(card.questions.length >= 1 && card.questions.length <= 6);
    const parsed = parseClarificationCard(card);
    assert.ok(parsed);
    const submission = validateClarificationSubmission(parsed, {
      cardId: card.id,
      submissionId: "attempt-1",
      answers: card.questions.map((question) => ({
        questionId: question.id,
        optionIds: question.type === "text" ? [] : [question.options[0].id],
        ...(question.type === "text" ? { text: "10x 3' data" } : {}),
      })),
    });
    assert.equal(submission.ok, true);
  });

  it("rejects a forged answer that is not one of the offered options", () => {
    const decision = decide("做单细胞分析");
    const card = buildClarificationCard(decision, { query: "做单细胞分析", facts: facts() });
    const parsed = parseClarificationCard(card);
    assert.ok(parsed);
    const forged = validateClarificationSubmission(parsed, {
      cardId: card.id,
      submissionId: "attempt-1",
      answers: parsed.questions.map((question) => ({ questionId: question.id, optionIds: ["forged-option"] })),
    });
    assert.equal(forged.ok, false);
  });
});

describe("dialogue policy: model decisions are validated", () => {
  const input: DecideInput = { query: "帮我分析这批数据", facts: facts() };

  it("accepts a well-formed decision", () => {
    const decision = parseModelDecision(
      JSON.stringify({
        action: "clarify",
        family: "rnaseq_generic",
        topic: "rnaseq_generic:none",
        language: "zh",
        missing: ["data_source", "comparison", "thresholds", "deliverables"],
        reason: "no data",
      }),
      input,
    );
    assert.ok(decision);
    assert.equal(decision?.source, "model");
    assert.deepEqual(decision?.missing, ["data_source", "comparison", "thresholds", "deliverables"]);
  });

  it("rejects malformed JSON, unknown families, invented slots and extra keys", () => {
    assert.equal(parseModelDecision("not json", input), null);
    assert.equal(
      parseModelDecision(
        JSON.stringify({ action: "execute", family: "astrology", topic: "t", language: "zh", missing: [] }),
        input,
      ),
      null,
    );
    assert.equal(
      parseModelDecision(
        JSON.stringify({ action: "clarify", family: "rnaseq_generic", topic: "t", language: "zh", missing: ["dna_sequencer"] }),
        input,
      ),
      null,
    );
    assert.equal(
      parseModelDecision(
        JSON.stringify({ action: "execute", family: "rnaseq_generic", topic: "t", language: "zh", missing: [], extra: 1 }),
        input,
      ),
      null,
    );
  });

  it("rejects a propose that still has a gap, and an explain outside knowledge", () => {
    assert.equal(
      parseModelDecision(
        JSON.stringify({ action: "execute", family: "rnaseq_generic", topic: "t", language: "zh", missing: ["data_source"] }),
        input,
      ),
      null,
    );
    assert.equal(
      parseModelDecision(
        JSON.stringify({ action: "explain", family: "counts_differential", topic: "t", language: "zh", missing: [] }),
        input,
      ),
      null,
    );
  });

  it("cannot propose counts_differential when the model hides the missing metadata (server-side gap re-check)", () => {
    // P1-①: counts present but metadata absent. The model claims propose with
    // missing=[]; the server must re-run blockingMissing and reject, because a
    // counts-only project still needs a comparison/group column before drafting.
    const countsOnly = { query: "做差异分析", facts: facts({ countsFiles: ["counts.tsv"] }) };
    assert.equal(
      parseModelDecision(
        JSON.stringify({ action: "execute", family: "counts_differential", topic: "counts_differential:counts.tsv", language: "zh", missing: [] }),
        countsOnly,
      ),
      null,
    );
    // The same model output against a fully-gapped project is legal.
    const ready = { query: "做差异分析", facts: countsFacts };
    assert.ok(
      parseModelDecision(
        JSON.stringify({ action: "execute", family: "counts_differential", topic: "counts_differential:counts.tsv", language: "zh", missing: [] }),
        ready,
      ),
    );
    // And a family that is not an execute family can never execute, gap or not.
    assert.equal(
      parseModelDecision(
        JSON.stringify({ action: "execute", family: "knowledge", topic: "knowledge:x", language: "zh", missing: [] }),
        { query: "什么是FDR", facts: countsFacts },
      ),
      null,
    );
  });

  it("hands the model the real project state, not a template of fixed questions", () => {
    const prompt = buildDecisionPrompt({ query: "q", facts: countsFacts });
    assert.match(prompt, /counts\.tsv/);
    assert.match(prompt, /condition/);
    assert.doesNotMatch(prompt, /样本数.*分组.*物种.*配对/);
  });
});

describe("dialogue policy: classification coverage", () => {
  it("routes wallet, catalog, troubleshooting and literature separately", () => {
    assert.equal(classifyFamily({ query: "我还有多少积分", facts: facts() }), "wallet");
    assert.equal(classifyFamily({ query: "你们能做什么分析", facts: facts() }), "catalog");
    assert.equal(
      classifies("任务失败了，根据日志修订计划再跑一次"),
      "troubleshoot",
    );
    assert.equal(classifyFamily({ query: "看看这篇论文讲了什么", facts: facts() }), "literature_read");
  });

  it("only executes a revise when a failed job really exists", () => {
    const withoutJob = decide("任务失败了，根据日志修订计划再跑一次");
    assert.equal(withoutJob.action, "inspect");
    const withJob = decide("任务失败了，根据日志修订计划再跑一次", facts({ failedJobId: "job-1", failedJobPipelineId: "bulk-rnaseq-v1" }));
    assert.equal(withJob.action, "execute");
  });

  it("asks nothing extra for a healthy FASTQ run", () => {
    assert.deepEqual(blockingMissing({ query: "用我上传的 FASTQ 做全流程", facts: fastqFacts }, "fastq_pipeline"), []);
  });
});

function classifies(query: string) {
  return classifyFamily({ query, facts: facts() });
}
