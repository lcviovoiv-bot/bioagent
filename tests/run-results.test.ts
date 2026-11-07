import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runArtifactsToResultFiles } from "../src/lib/workbench/run-results";

/**
 * 结果区第二个数据源：run 产物。
 *
 * Biomni 里产物属于某次 run（`/results/{run_id}`），不属于用户数据区；云盘和
 * run 产物在 UI 上是同一个列表，所以映射必须给出 run 级下载地址，而不是拼
 * `/api/files/...`（那会 404）。
 */

describe("right-hand results panel maps run artifacts", () => {
  it("points every row at the run-scoped artifact endpoint", () => {
    const files = runArtifactsToResultFiles("run-1", [
      { id: "a1", name: "deg.tsv", sha256: "f".repeat(64), sizeBytes: "12" },
      { id: "a2", name: "volcano.png" },
    ]);
    assert.deepEqual(files.map((f) => f.name), ["deg.tsv", "volcano.png"]);
    assert.equal(files[0].href, "/api/agent-runs/run-1/artifacts/a1");
    assert.equal(files[1].href, "/api/agent-runs/run-1/artifacts/a2");
    // 云盘文件的下载走 userId + relPath，run 产物不能退化成那个地址。
    assert.ok(files.every((f) => f.href?.startsWith("/api/agent-runs/")));
  });

  it("drops rows the download route could not serve", () => {
    const files = runArtifactsToResultFiles("run-1", [
      { id: "ok", name: "ok.tsv" },
      { id: "no-name" },
      { name: "no-id.tsv" },
      { id: "", name: "empty-id.tsv" },
      null,
      "junk",
    ]);
    assert.deepEqual(files.map((f) => f.name), ["ok.tsv"]);
  });

  it("returns nothing without a run id or a list", () => {
    assert.deepEqual(runArtifactsToResultFiles("", [{ id: "a", name: "b" }]), []);
    assert.deepEqual(runArtifactsToResultFiles("run-1", undefined), []);
    assert.deepEqual(runArtifactsToResultFiles("run-1", "nope"), []);
  });

  it("encodes ids and names that carry URL characters", () => {
    const [file] = runArtifactsToResultFiles("run/../1", [{ id: "a b", name: "x y.tsv" }]);
    assert.equal(file.href, "/api/agent-runs/run%2F..%2F1/artifacts/a%20b");
    assert.equal(file.relPath, "x y.tsv");
  });
});
