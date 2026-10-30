import { beforeEach, afterEach, it } from "node:test";
import assert from "node:assert/strict";
import { runScientificDialogue, modelClarificationCard } from "../src/lib/agent/scientific-dialogue";
import { researchAnswersForTurn } from "../src/lib/agent/clarification-context";
import type { CardRecord } from "../src/lib/agent/clarification-state";
import { PIPELINES } from "../src/lib/pipelines/catalog";
import { runResearchResourceTool } from "../src/lib/agent/research-resources";

const realFetch = globalThis.fetch;
let savedEnv: NodeJS.ProcessEnv;
beforeEach(() => {
  savedEnv = { ...process.env };
  for (const key of Object.keys(process.env)) if (/^(BIOMNI_|LLM_|DEEPSEEK_|ANTHROPIC_|OPENAI_)/.test(key)) delete process.env[key];
  Object.assign(process.env, { BIOMNI_SOURCE: "Custom", BIOMNI_LLM: "synthetic-research", BIOMNI_CUSTOM_BASE_URL: "https://model.invalid/v1", BIOMNI_CUSTOM_API_KEY: "synthetic-key" });
});
afterEach(() => { globalThis.fetch = realFetch; process.env = savedEnv; });

const form = {
  title: "Research design", description: "A few details will shape the plan.",
  questions: [{ id: "donor_covariates", title: "Which donor covariates should be included?", type: "single", required: true, allowCustomAnswer: true,
    options: [{ id: "age_and_sex", label: "Age and sex", description: "Adjust the statistical model for both.", recommended: true }, { id: "custom_design", label: "I will specify the design" }] }],
};
const call = (name: string, args: unknown, id = "call-1") => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });
function completion(message: object, total = 20) {
  return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", ...message } }], usage: { total_tokens: total } }), { status: 200 });
}

it("admits every registered pipeline through the same model path without a fixed question vocabulary", async () => {
  let requests = 0;
  globalThis.fetch = (async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    requests++;
    assert.ok(body.tools.some((t: { function: { name: string } }) => t.function.name === "ask_clarification"));
    assert.ok(body.tools.some((t: { function: { name: string } }) => t.function.name === "propose_official_biomni_research"));
    assert.equal(body.response_format, undefined, "no separate closed-family classifier request");
    return completion({ content: "Before planning, please confirm the research design.", tool_calls: [call("ask_clarification", form)] });
  }) as typeof fetch;
  for (const pipeline of PIPELINES) {
    const result = await runScientificDialogue({ query: `Help me with ${pipeline.name}`, history: [], context: {}, runTool: async () => { throw new Error("no tool should execute during clarification"); } });
    assert.equal(result.clarification?.questions[0].id, "donor_covariates", pipeline.id);
  }
  assert.equal(requests, PIPELINES.length, "exactly one model request for each initial clarification");
});

it("repairs malformed model forms without running a simultaneous proposal", async () => {
  let requests = 0, executed = 0;
  globalThis.fetch = (async () => ++requests === 1
    ? completion({ content: null, tool_calls: [call("ask_clarification", form), call("propose_official_biomni_research", { goal: "unsafe simultaneous proposal" }, "call-2")] })
    : completion({ tool_calls: [call("ask_clarification", form)] })) as typeof fetch;
  const result = await runScientificDialogue({ query: "Analyze my proteomics data", history: [], context: {}, runTool: async () => { executed++; return "should not execute"; } });
  assert.ok(result.clarification);
  assert.equal(executed, 0);
  assert.equal(result.totalTokens, 40);
});

it("preserves actual tool observations and prevents duplicate proposal requests", async () => {
  const executed: string[] = [];
  let requests = 0;
  globalThis.fetch = (async (_url, init) => {
    requests++;
    if (requests === 1) return completion({ tool_calls: [call("propose_official_biomni_research", { goal: "paired proteomics with age and sex covariates" }), call("run_python_repl", { code: "print('duplicate')" }, "call-2")] });
    const messages = JSON.parse(String(init?.body)).messages;
    assert.match(JSON.stringify(messages), /proposal_already_requested/);
    assert.match(JSON.stringify(messages), /owned-plan-123/);
    return completion({ content: "I drafted the plan for review." });
  }) as typeof fetch;
  await runScientificDialogue({ query: "Create a plan", history: [], context: {}, runTool: async (name) => { executed.push(name); return "owned-plan-123"; } });
  assert.deepEqual(executed, ["propose_official_biomni_research"]);
});

it("never executes model-invented tools or computation in explore mode", async () => {
  let requests = 0, executed = 0;
  globalThis.fetch = (async () => ++requests === 1
    ? completion({ tool_calls: [call("propose_official_biomni_research", { goal: "not permitted in explore" }), call("shell", { command: "unsafe" }, "call-2")] })
    : completion({ content: "Here are methods to consider." })) as typeof fetch;
  await runScientificDialogue({ query: "Explore treatment effects", mode: "explore", history: [], context: {}, runTool: async () => { executed++; return "unexpected"; } });
  assert.equal(executed, 0);
});

it("uses stored question meanings while a successor is being submitted", () => {
  const card = modelClarificationCard(JSON.stringify(form))!;
  const current: CardRecord = { messageId: "m1", createdAt: new Date(), rawPayload: "{}", card,
    record: { cardId: card.id, topic: "research:conversation", status: "processing", contextAnswers: [] } };
  const answers = researchAnswersForTurn({ records: [current], topic: "research:conversation", currentCardId: card.id, answers: [{ questionId: "donor_covariates", optionIds: ["age_and_sex"] }] });
  assert.equal(answers[0].question, form.questions[0].title);
  assert.equal(answers[0].selectedOptions?.[0].label, "Age and sex");
  assert.match(answers[0].selectedOptions?.[0].description ?? "", /Adjust the statistical model/);
  assert.equal(modelClarificationCard(JSON.stringify({ ...form, id: "client-owned-card" })), null);
});

it("does not retry ambiguous provider failures or substitute a fixed analysis response", async () => {
  let requests = 0;
  globalThis.fetch = (async () => { requests++; return new Response("private provider body", { status: 503 }); }) as typeof fetch;
  await assert.rejects(() => runScientificDialogue({ query: "Run spatial transcriptomics", history: [], context: {}, runTool: async () => "" }));
  assert.equal(requests, 1);
});

it("discovers research skills as read-only references without pretending they are installed", () => {
  const search = JSON.parse(runResearchResourceTool("search_research_resources", JSON.stringify({ query: "rna seq" }))!);
  assert.equal(search.readiness, "reference_only");
  assert.ok(search.skills.length > 0);
  const skill = search.skills[0];
  const detail = JSON.parse(runResearchResourceTool("read_research_skill", JSON.stringify({ skill_id: skill.id }))!);
  assert.equal(detail.id, skill.id);
  assert.equal(detail.readiness, "reference_only");
  assert.equal(runResearchResourceTool("shell", "{}"), undefined);
  assert.equal(JSON.parse(runResearchResourceTool("read_research_skill", '{"skill_id":"../../secret"}')!).error, "skill_not_available");
});

it("retains usage from completed model rounds when a later provider request fails", async () => {
  let requests = 0, usage = 0;
  globalThis.fetch = (async () => ++requests === 1
    ? completion({ tool_calls: [call("list_uploaded_files", {})] }, 75)
    : new Response("unavailable", { status: 503 })) as typeof fetch;
  await assert.rejects(() => runScientificDialogue({ query: "Inspect my data", history: [], context: {}, onUsage: total => { usage = total; }, runTool: async () => "no files" }));
  assert.equal(usage, 75);
  assert.equal(requests, 2);
});

it("keeps the supplied configuration fixed across all model rounds", async () => {
  const { resolveLlmConfig } = await import("../src/lib/agent/llm-client");
  const config = resolveLlmConfig();
  const models: string[] = [];
  globalThis.fetch = (async (_url, init) => {
    models.push(JSON.parse(String(init?.body)).model);
    if (models.length === 1) {
      process.env.BIOMNI_LLM = "changed-during-turn";
      return completion({ tool_calls: [call("list_uploaded_files", {})] });
    }
    return completion({ content: "Done." });
  }) as typeof fetch;
  await runScientificDialogue({ query: "Inspect files", history: [], context: {}, config, runTool: async () => "no files" });
  assert.deepEqual(models, ["synthetic-research", "synthetic-research"]);
});
