import assert from "node:assert/strict";
import { test } from "node:test";
import { parseClarificationCard, validateClarificationSubmission, type ClarificationCard } from "../src/lib/agent/clarification-contract";

const card: ClarificationCard = {
  kind: "clarification", version: 1, id: "clarify-1", title: "Clarify the research task",
  questions: [
    { id: "source", title: "What data is available?", type: "single", required: true, allowCustomAnswer: true,
      options: [{ id: "counts", label: "Counts matrix" }, { id: "public", label: "Public dataset" }] },
    { id: "outputs", title: "Requested outputs", type: "multiple", required: false, allowCustomAnswer: false,
      options: [{ id: "table", label: "Table" }, { id: "plot", label: "Plot" }] },
    { id: "contrast", title: "Which groups?", type: "text", required: true, allowCustomAnswer: true, options: [] },
  ],
};
const submission = () => ({ cardId: card.id, submissionId: "answer-1", answers: [
  { questionId: "contrast", optionIds: [], text: " treated versus control " },
  { questionId: "outputs", optionIds: ["plot", "table"] },
  { questionId: "source", optionIds: ["public"], text: "GSE-example" },
] });

test("copies bounded cards and canonicalizes answers without selecting recommendations", () => {
  const parsed = parseClarificationCard(card)!;
  assert.ok(parsed); assert.notEqual(parsed.questions, card.questions);
  parsed.questions[0].options[0].label = "changed";
  assert.equal(card.questions[0].options[0].label, "Counts matrix");
  const result = validateClarificationSubmission(card, submission());
  assert.ok(result.ok);
  assert.deepEqual(result.submission.answers.map((answer) => answer.questionId), ["source", "outputs", "contrast"]);
  assert.deepEqual(result.submission.answers[1].optionIds, ["table", "plot"]);
  assert.equal(result.submission.answers[2].text, "treated versus control");
});

for (const [name, mutate] of [
  ["foreign card", (s: ReturnType<typeof submission>) => { s.cardId = "foreign"; }],
  ["missing submission id", (s: ReturnType<typeof submission>) => { s.submissionId = ""; }],
  ["missing required question", (s: ReturnType<typeof submission>) => { s.answers = s.answers.filter((a) => a.questionId !== "source"); }],
  ["unknown question", (s: ReturnType<typeof submission>) => { s.answers[0].questionId = "foreign"; }],
  ["unknown option", (s: ReturnType<typeof submission>) => { s.answers[2].optionIds = ["fabricated"]; }],
  ["duplicate question", (s: ReturnType<typeof submission>) => { s.answers[0] = s.answers[2]; }],
  ["duplicate option", (s: ReturnType<typeof submission>) => { s.answers[1].optionIds = ["table", "table"]; }],
  ["multiple choices on single", (s: ReturnType<typeof submission>) => { s.answers[2].optionIds = ["counts", "public"]; }],
  ["choice on text question", (s: ReturnType<typeof submission>) => { s.answers[0].optionIds = ["counts"]; }],
  ["forbidden custom answer", (s: ReturnType<typeof submission>) => { s.answers[1].text = "unexpected"; }],
  ["oversized answer", (s: ReturnType<typeof submission>) => { s.answers[0].text = "x".repeat(2001); }],
] as const) test(`rejects ${name}`, () => {
  const value = submission(); mutate(value);
  assert.equal(validateClarificationSubmission(card, value).ok, false);
});

test("rejects client-injected definitions and approval fields", () => {
  assert.equal(validateClarificationSubmission(card, { ...submission(), approved: true }).ok, false);
  assert.equal(validateClarificationSubmission(card, { ...submission(), questions: card.questions }).ok, false);
  assert.equal(validateClarificationSubmission(card, { ...submission(), answers: [{ ...submission().answers[0], label: "trusted?" }] }).ok, false);
});

test("requires valid bounded definitions, identities and explicit question flags", () => {
  for (const value of [null, { ...card, version: 2 }, { ...card, id: "" }, { ...card, questions: [] },
    { ...card, questions: [...card.questions, card.questions[0]] },
    { ...card, questions: [{ ...card.questions[0], required: undefined }] },
    { ...card, questions: [{ ...card.questions[0], options: [{ id: "a", label: "A", recommended: true }, { id: "b", label: "B", recommended: true }] }] }]) {
    assert.equal(parseClarificationCard(value), null);
  }
});

test("accepts a custom required answer and optional omissions without granting execution", () => {
  const result = validateClarificationSubmission(card, { cardId: card.id, submissionId: "answer-2", answers: [
    { questionId: "source", optionIds: [], text: "I am not sure" },
    { questionId: "contrast", optionIds: [], text: "Please help define the design" },
  ] });
  assert.ok(result.ok);
  assert.equal("approved" in result.submission, false);
  assert.equal(result.submission.answers.length, 2);
});
