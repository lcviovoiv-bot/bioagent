import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { BIOAGENT_TOOLS, runBioAgentTool } from "../src/lib/agent/biomni/registry";
import { parseRun } from "../src/lib/agent/plan-steps";

const dbUrl = "file:./agent-biomni-route.db";
process.env.DATABASE_URL = dbUrl;

const ROUTED = BIOAGENT_TOOLS.filter((t) => t.kind === "routed");

before(async () => {
  const { rm: rmf } = await import("fs/promises");
  await rmf("prisma/agent-biomni-route.db", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { rm } = await import("fs/promises");
  await rm("prisma/agent-biomni-route.db", { force: true }).catch(() => undefined);
});

let n = 0;
async function seed() {
  n += 1;
  const uid = `u-biomni-route-${n}`;
  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: uid,
      nickname: "biomni-route",
      orgName: "x",
      phone: `1390003${String(n).padStart(4, "0")}`,
      wallet: { create: { availableFen: 500000, frozenFen: 0 } },
    },
  });
  const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
  return { prisma, uid, projectId: project.id };
}

describe("biomni / routed tools draft a real, confirm-gated plan", () => {
  it("turns a GPU tool into a draft plan instead of refusing", async () => {
    const { prisma, uid, projectId } = await seed();

    const out = await runBioAgentTool(
      "create_scvi_embeddings_scRNA",
      JSON.stringify({ adata_filename: "pbmc.h5ad", batch_key: "sample", label_key: "celltype" }),
      { userId: uid, projectId },
    );

    assert.match(out, /已把它起草为/, out);
    assert.match(out, /未确认不会预冻结积分/, "must not promise work has happened");

    const planId = out.match(/草稿 (\S+?)，/)?.[1];
    assert.ok(planId, "the draft id must be surfaced to the user");

    const plan = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: planId } });
    assert.equal(plan.status, "draft", "a routed tool may never submit on its own");
    assert.equal(plan.pipelineId, "scrna-seq-v1");

    const params = JSON.parse(plan.paramsJson) as Record<string, unknown>;
    assert.equal(params.biomniTool, "create_scvi_embeddings_scRNA");
    assert.equal(params.biomniModule, "genomics");
    assert.equal(params.routeSourceOverride ?? params.selectedRouteSource, "biomni:genomics");

    // The drafted plan carries a step contract and a run, like any other plan.
    const run = parseRun(params);
    assert.ok(run, "routed plans must be gate-able too");
    assert.equal(run.phase, "intake");
    assert.ok(run.steps.length > 0);

    await prisma.$disconnect();
  });

  it("drafts every routed tool, or says plainly why it cannot", async () => {
    for (const tool of ROUTED) {
      const { prisma, uid, projectId } = await seed();
      const out = await runBioAgentTool(tool.name, "{}", { userId: uid, projectId });
      assert.equal(typeof out, "string");
      assert.ok(out.length > 0);
      // Either a draft was produced, or the reason is stated — never silence,
      // and never a claim that the tool ran.
      assert.doesNotMatch(out, /执行完成|已跑完|结果如下/);
      if (/已把它起草为/.test(out)) {
        const planId = out.match(/草稿 (\S+?)，/)?.[1]!;
        const plan = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: planId } });
        assert.equal(plan.pipelineId, tool.pipelineId);
      } else {
        assert.match(out, /暂未能起草计划|尚未绑定/, `${tool.name}: ${out}`);
      }
      await prisma.$disconnect();
    }
  });

  it("does not draft when the caller has no project", async () => {
    const out = await runBioAgentTool("analyze_chromatin_interactions", "{}", { userId: "u-x" });
    assert.match(out, /不能在对话中直接运行/);
    assert.doesNotMatch(out, /已把它起草为/);
  });
});
