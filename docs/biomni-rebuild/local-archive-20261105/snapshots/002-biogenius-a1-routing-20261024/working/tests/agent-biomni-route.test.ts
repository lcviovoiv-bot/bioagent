import { test } from "node:test";
import assert from "node:assert/strict";
import { BIOAGENT_TOOLS, runBiomniTool as runBioAgentTool } from "../src/lib/agent/biomni/registry";
import { a1ProposalParams } from "../src/lib/agent/runtime/a1-proposal";

// Full DB/approval/worker transport coverage lives in approved-a1-proposal-flow.
// This suite deliberately has no database imports or reset/install commands.
test("routed tools without an owned project only explain requirements", async () => {
  for (const tool of BIOAGENT_TOOLS.filter(t => t.kind === "routed")) {
    const result = await runBioAgentTool(tool.name, "{}", {});
    assert.match(result, /打开一个项目/);
    assert.doesNotMatch(result, /已生成|执行完成/);
  }
});
test("A1 proposal retains requested tool data but removes in-process selectors", () => {
  const args = { sequence: "ACGT" };
  const p = a1ProposalParams({ goal: "analyze", execution: "native", biomniTool: "example", biomniArgs: args, inputFileIds: ["owned"] });
  assert.equal(p.execution, "a1"); assert.equal("biomniTool" in p, false); assert.equal("biomniArgs" in p, false);
  assert.deepEqual(p.requestedBiomniArgs, args); assert.deepEqual(p.inputFileIds, ["owned"]);
  assert.match(p.goal, /example/);
});
test("malformed and non-object tool arguments never create a proposal", async () => {
  for (const arg of ["null", "[]", "{broken"]) assert.match(await runBioAgentTool("run_python_repl", arg, { userId: "test", projectId: "test" }), /错误/);
});
