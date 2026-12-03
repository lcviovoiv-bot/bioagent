import { it } from "node:test";
import assert from "node:assert/strict";
import { buildClarificationCard, clarificationReply, decideDialogueHeuristic, emptyFacts, parseModelDecision } from "../src/lib/agent/dialogue-policy";
import { classifyProjectFile } from "../src/lib/agent/project-file-kind";
import { parseClarificationCard, validateClarificationSubmission } from "../src/lib/agent/clarification-contract";

const query = "I have RNA-seq data and want to perform differential gene expression analysis. Can you help me identify significantly differentially expressed genes and create a volcano plot?";

it("keeps the exact mixed analysis/volcano request in RNA-seq intake", () => {
  const input = { query, facts: emptyFacts() };
  const decision = decideDialogueHeuristic(input);
  assert.equal(decision.family, "rnaseq_generic");
  assert.deepEqual(decision.missing, ["data_source", "comparison", "thresholds", "deliverables"]);
  const card = buildClarificationCard(decision, input);
  assert.ok(parseClarificationCard(card));
  assert.ok(card.questions.every(q => q.options.length === 4 && q.allowCustomAnswer));
  assert.match(card.questions[2].options[0].label, /FDR < 0.05/);
  const prose = clarificationReply(decision, card, input.facts);
  assert.match(prose, /No usable RNA-seq input files/);
  assert.doesNotMatch(prose, /This turn I only ask|credits|default|differential table should/);
});

it("acknowledges real FASTQs and asks remaining study details, not for a DE table", () => {
  const input = { query, facts: { ...emptyFacts(), fastqSamples: 2, pairedFastqSamples: 2 } };
  const decision = decideDialogueHeuristic(input);
  assert.deepEqual(decision.missing, ["comparison", "thresholds", "deliverables"]);
  assert.equal(decision.pipelineId, "bulk-rnaseq-fastq-v1");
  const card = buildClarificationCard(decision, input);
  assert.match(clarificationReply(decision, card, input.facts), /2 FASTQ samples/);
});

it("excludes the reported plots/log from input roles even with misleading kind tags", () => {
  for (const name of ["fig_top_expressed_genes.svg", "fig_expression_distribution.svg", "featurecounts.log", "volcano.png", "deg.log"]) {
    assert.equal(classifyProjectFile(name, "counts"), "other", name);
  }
  assert.equal(classifyProjectFile("counts.tsv", "counts"), "counts");
  assert.equal(classifyProjectFile("deg.csv", "table"), "de");
  assert.equal(classifyProjectFile("sample_R1.fastq.gz", "fastq"), "fastq");
});

it("does not permit a model to reduce the request to plotting or one question", () => {
  const input = { query, facts: emptyFacts() };
  const model = { action: "clarify", family: "rnaseq_generic", topic: "rna", language: "en", missing: ["data_source"] };
  assert.equal(parseModelDecision(JSON.stringify(model), input), null);
  assert.equal(parseModelDecision(JSON.stringify({ ...model, family: "de_visualization", missing: ["de_table"] }), input), null);
  assert.equal(parseModelDecision(JSON.stringify({ ...model, action: "inspect", missing: [] }), input), null);
});

it("saves a complete intake without inventing files, then resumes against real counts", () => {
  const input = { query, facts: emptyFacts() };
  const card = buildClarificationCard(decideDialogueHeuristic(input), input);
  const answers = [
    { questionId: "data_source", optionIds: ["counts"] },
    { questionId: "comparison", optionIds: ["two_groups"], text: "treated vs control" },
    { questionId: "thresholds", optionIds: ["strict"] },
    { questionId: "deliverables", optionIds: ["qc_heatmap"] },
  ];
  assert.equal(validateClarificationSubmission(card, { cardId: card.id, submissionId: "intake-1", answers }).ok, true);
  const resumed = { ...input, query: "继续", answers, answeredSlots: answers.map(a => a.questionId) as ("data_source" | "comparison" | "thresholds" | "deliverables")[], familyHint: "rnaseq_generic" as const };
  assert.equal(decideDialogueHeuristic(resumed).action, "inspect");
  assert.equal(decideDialogueHeuristic({ ...resumed, facts: { ...emptyFacts(), countsFiles: ["counts.tsv"] } }).action, "execute");
});

it("honors an explicit FASTQ choice when counts also exist or reads are missing", () => {
  const input = {
    query: "continue", familyHint: "rnaseq_generic" as const,
    facts: { ...emptyFacts(), countsFiles: ["counts.tsv"], fastqSamples: 2 },
    answers: [{ questionId: "data_source", optionIds: ["fastq"] }],
    answeredSlots: ["data_source", "comparison", "thresholds", "deliverables"] as ("data_source" | "comparison" | "thresholds" | "deliverables")[],
  };
  assert.equal(decideDialogueHeuristic(input).pipelineId, "bulk-rnaseq-fastq-v1");
  assert.equal(decideDialogueHeuristic({ ...input, facts: { ...input.facts, fastqSamples: 0 } }).action, "inspect");
});

it("uses a server-authored topic when the model supplies an arbitrary topic key", () => {
  const input = { query, facts: emptyFacts() };
  const decision = parseModelDecision(JSON.stringify({ action: "clarify", family: "rnaseq_generic", topic: "rna-intake", language: "en", missing: ["data_source", "comparison", "thresholds", "deliverables"] }), input);
  assert.equal(decision?.topic, "rnaseq_generic:none");
});
