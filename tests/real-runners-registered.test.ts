import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getPipeline } from "../src/lib/pipelines/catalog";
import { SERVER_REAL_PIPELINE_IDS } from "../src/lib/pipelines/real-ids";
import { getRealRunner, hasRealRunner, listRealRunners } from "../src/lib/pipelines/real/registry";
import {
  hasRealRunner as legacyHasRealRunner,
  listRealRunners as legacyListRealRunners,
  registerRunner as legacyRegisterRunner,
  unregisteredIds,
} from "../src/lib/pipelines/real-runner";

// Baseline measured on origin/main f78bf8c7 before this guard was added:
// listRealRunners() returned 64 live runners.
const BASELINE_RUNNER_COUNT = 64;

const MISSING = "definitely-not-a-real-pipeline-v1";

describe("real runner registration", () => {
  it("resolves every server-real pipeline id to a live runner and a catalog SKU", () => {
    for (const id of SERVER_REAL_PIPELINE_IDS) {
      const runner = getRealRunner(id);
      assert.ok(runner, `${id} 没有注册进 real/registry`);
      assert.equal(runner.pipelineId, id, `${id} 的 runner.pipelineId 不一致`);
      assert.equal(getPipeline(id).id, id, `${id} 没有在 catalog 登记`);
    }
  });

  it("does not shrink the live runner registry below the measured baseline", () => {
    const count = listRealRunners().length;
    assert.ok(
      count >= BASELINE_RUNNER_COUNT,
      `真实 runner 数量 ${count} 少于基线 ${BASELINE_RUNNER_COUNT}`,
    );
  });

  it("keeps hasRealRunner and getRealRunner in agreement", () => {
    for (const runner of listRealRunners()) {
      assert.equal(hasRealRunner(runner.pipelineId), true, `${runner.pipelineId} hasRealRunner 与 list 不一致`);
      assert.equal(getRealRunner(runner.pipelineId)?.pipelineId, runner.pipelineId);
    }
    assert.equal(hasRealRunner(MISSING), false);
    assert.equal(getRealRunner(MISSING), undefined);
  });

  it("answers consistently through the legacy real-runner module", () => {
    const liveIds = listRealRunners().map((runner) => runner.pipelineId).sort();
    const legacyIds = legacyListRealRunners().sort();
    assert.deepEqual(legacyIds, liveIds, "旧模块 listRealRunners 必须与活注册表一致");

    for (const id of SERVER_REAL_PIPELINE_IDS) {
      assert.equal(legacyHasRealRunner(id), true, `${id} 在旧模块里应为 true`);
      assert.equal(legacyHasRealRunner(id), hasRealRunner(id), `${id} 新旧模块回答不一致`);
    }
    assert.equal(legacyHasRealRunner(MISSING), false);
    assert.equal(hasRealRunner(MISSING), false);
  });

  it("records deprecated registerRunner calls without touching the live registry", () => {
    const before = listRealRunners().map((runner) => runner.pipelineId).sort();
    const probe = {
      id: "shadow-probe",
      dependencies: [],
      run: async () => ({ report: "", artifacts: [] }),
    };
    legacyRegisterRunner(probe);
    legacyRegisterRunner(probe);

    const after = listRealRunners().map((runner) => runner.pipelineId).sort();
    assert.deepEqual(after, before, "旧 registerRunner 不能改变活注册表");
    assert.equal(hasRealRunner("shadow-probe"), false);
    assert.ok(unregisteredIds().includes("shadow-probe"));
    assert.equal(
      unregisteredIds().filter((id) => id === "shadow-probe").length,
      1,
      "同一个 id 只记录一次",
    );
  });
});
