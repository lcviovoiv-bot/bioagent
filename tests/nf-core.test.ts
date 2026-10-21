import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  composeNfCore,
  getNfCoreComponent,
  NF_CORE_COMPONENTS,
  pinNfCoreComponent,
  retrieveNfCoreComponents,
} from "../src/lib/references/nextflow/nf-core";

const COMMIT = "a1b2c3d4e5f6789012345678901234567890abcd";

describe("retrieveNfCoreComponents (deterministic, separate from LLM)", () => {
  it("returns candidates with matched tokens and a stable score order", () => {
    const hits = retrieveNfCoreComponents("align rna reads with star");
    assert.ok(hits.length > 0);
    const first = hits[0];
    assert.equal(first.component.id, "modules/nf-core/star/align");
    assert.ok(first.matchedTokens.includes("star"));
    assert.ok(first.matchedTokens.includes("align"));
    assert.ok(first.matchedTokens.includes("rna"));
    // sorted by score desc; first has the most matched tokens
    for (let i = 1; i < hits.length; i++) assert.ok(hits[i - 1].score >= hits[i].score);
  });

  it("returns an empty list honestly when nothing matches", () => {
    assert.deepEqual(retrieveNfCoreComponents("zzz_does_not_exist"), []);
  });

  it("matches the rnaseq pipeline by its aggregate keywords", () => {
    const hits = retrieveNfCoreComponents("rna expression quant salmon");
    assert.ok(hits.some((h) => h.component.id === "pipelines/nf-core/rnaseq"));
  });
});

describe("getNfCoreComponent / index honesty", () => {
  it("looks up by exact id", () => {
    assert.equal(getNfCoreComponent("modules/nf-core/fastqc")?.container, "quay.io/biocontainers/fastqc:0.12.1--hdfd78af_11");
    assert.equal(getNfCoreComponent("nope"), null);
  });

  it("never fabricates a commit — every indexed component is unpinned offline", () => {
    for (const component of NF_CORE_COMPONENTS) {
      assert.equal(component.commit, null);
      assert.equal(component.pinState, "unpinned");
      assert.ok(component.container.startsWith("quay.io/biocontainers/"));
    }
  });
});

describe("pinNfCoreComponent", () => {
  it("records only a caller-supplied full SHA, else stays unpinned (fail-closed)", () => {
    const pinned = pinNfCoreComponent("modules/nf-core/fastqc", COMMIT);
    assert.equal(pinned?.pinState, "pinned");
    assert.equal(pinned?.commit, COMMIT);

    assert.equal(pinNfCoreComponent("modules/nf-core/fastqc", "a1b2c3d4e5f6")?.pinState, "unpinned");

    const garbage = pinNfCoreComponent("modules/nf-core/fastqc", "not-a-sha!!");
    assert.equal(garbage?.pinState, "unpinned");
    assert.equal(garbage?.commit, null);

    assert.equal(pinNfCoreComponent("modules/nf-core/fastqc", null)?.pinState, "unpinned");
    assert.equal(pinNfCoreComponent("does/not/exist", "a1b2c3d4"), null);
  });
});

describe("composeNfCore", () => {
  it("refuses to compose when any component is unpinned", () => {
    const result = composeNfCore({ components: [getNfCoreComponent("modules/nf-core/fastqc")!] });
    assert.equal(result.ok, false);
    assert.deepEqual(result.unpinned, ["modules/nf-core/fastqc"]);
    assert.equal(result.modulesJson, null);
  });

  it("composes a pinned manifest and locks container + commit", () => {
    const pinned = pinNfCoreComponent("modules/nf-core/fastqc", COMMIT)!;
    const result = composeNfCore({ components: [pinned] });
    assert.equal(result.ok, true);
    assert.deepEqual(result.unpinned, []);
    const modules = result.modulesJson as { sourceVerification: string; components: Record<string, { container: string; commit: string; pinState: string; sourceVerification: string }> };
    assert.equal(modules.components["modules/nf-core/fastqc"].commit, COMMIT);
    assert.equal(modules.components["modules/nf-core/fastqc"].pinState, "pinned");
    assert.equal(modules.components["modules/nf-core/fastqc"].container, "quay.io/biocontainers/fastqc:0.12.1--hdfd78af_11");
    assert.equal(result.sourceVerification, "unverified");
    assert.equal(modules.sourceVerification, "caller-supplied-unverified");
    assert.equal(modules.components["modules/nf-core/fastqc"].sourceVerification, "caller-supplied-unverified");
  });

  it("preserves preflight checks when a bundle is supplied (八类检查保留)", () => {
    const pinned = pinNfCoreComponent("modules/nf-core/fastqc", COMMIT)!;
    // A bundle missing conf/portable.config must fail the preserved preflight.
    const result = composeNfCore({
      components: [pinned],
      files: [{ path: "main.nf", content: "process X { container 'x' }" }],
    });
    assert.ok(result.preflight);
    assert.equal(result.preflight!.ok, false);
    assert.ok(result.preflight!.compatibilityErrors.some((e) => e.includes("portable.config")));
    assert.equal(result.ok, false);
    assert.equal(result.modulesJson, null);
  });

  it("deduplicates repeated component ids", () => {
    const pinned = pinNfCoreComponent("modules/nf-core/fastqc", COMMIT)!;
    const result = composeNfCore({ components: [pinned, pinNfCoreComponent("modules/nf-core/fastqc", COMMIT)!] });
    assert.equal(result.components.length, 1);
  });

  it("rejects forged pinState, absent commits, and mismatched registry identity", () => {
    const canonical = getNfCoreComponent("modules/nf-core/fastqc")!;
    const forged = composeNfCore({ components: [{ ...canonical, pinState: "pinned", commit: null }] });
    assert.equal(forged.ok, false);
    assert.deepEqual(forged.unpinned, [canonical.id]);
    assert.equal(forged.modulesJson, null);
    assert.equal(forged.sourceVerification, "unverified");

    const spoofed = composeNfCore({ components: [{ ...pinNfCoreComponent(canonical.id, COMMIT)!, repo: "attacker/fork" }] });
    assert.equal(spoofed.ok, false);
    assert.deepEqual(spoofed.unpinned, [canonical.id]);

    const unknown = composeNfCore({ components: [{ ...canonical, id: "modules/nf-core/not-real", pinState: "pinned", commit: COMMIT }] });
    assert.equal(unknown.ok, false);
    assert.deepEqual(unknown.unpinned, ["modules/nf-core/not-real"]);
  });

  it("does not accept an empty component list as a successful manifest", () => {
    const result = composeNfCore({ components: [] });
    assert.equal(result.ok, false);
    assert.deepEqual(result.unpinned, ["(no components selected)"]);
    assert.equal(result.modulesJson, null);
    assert.equal(result.sourceVerification, "unverified");
  });
});
