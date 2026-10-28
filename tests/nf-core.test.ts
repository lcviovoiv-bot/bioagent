import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { freezeSubmitBundle, verifySubmitBundle } from "../src/lib/references/nextflow/submit-bundle";
import type { NextflowBundleFile } from "../src/lib/references/nextflow/preflight";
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
  const files = (): NextflowBundleFile[] => [
    { path: "main.nf", content: "workflow {}\n" },
    { path: "conf/portable.config", content: "process.executor = 'local'\n" },
  ];

  it("binds the component manifest to the audited and frozen bundle hash", () => {
    const compose = (commit: string) => composeNfCore({
      components: [pinNfCoreComponent("modules/nf-core/fastqc", commit)!], files: files(),
    });
    const first = compose(COMMIT);
    assert.equal(first.ok, true);
    assert.ok(first.bundleFiles);
    assert.ok(first.preflight?.submissionFiles.includes("modules.json"));
    assert.deepEqual(JSON.parse(String(first.bundleFiles.find(file => file.path === "modules.json")!.content)), first.modulesJson);
    const frozen = freezeSubmitBundle(first.bundleFiles);
    assert.equal(frozen.ok, true);
    assert.equal(frozen.bundle?.bundleHash, first.preflight?.bundleHash);
    assert.equal(compose(COMMIT).preflight?.bundleHash, first.preflight?.bundleHash);
    const changed = compose("b".repeat(40));
    assert.ok(changed.bundleFiles);
    const drift = verifySubmitBundle(changed.bundleFiles, frozen.bundle);
    assert.equal(drift.submittable, false);
    assert.deepEqual(drift.driftedFiles, ["modules.json"]);
    assert.equal(changed.sourceVerification, "unverified");
  });

  it("rejects empty bundles and conflicting caller manifests without returning submit files", () => {
    const components = [pinNfCoreComponent("modules/nf-core/fastqc", COMMIT)!];
    for (const supplied of [[], [...files(), { path: "modules.json", content: "{}" }]]) {
      const result = composeNfCore({ components, files: supplied });
      assert.equal(result.ok, false);
      assert.ok(result.preflight);
      assert.equal(result.bundleFiles, null);
      assert.equal(result.modulesJson, null);
    }
    const conflict = composeNfCore({ components, files: [...files(), { path: "modules.json", content: "{}" }] });
    assert.ok(conflict.preflight?.securityErrors.some(error => error.includes("duplicate alias")));
    const manifestOnly = composeNfCore({ components });
    assert.equal(manifestOnly.ok, true);
    assert.equal(manifestOnly.bundleFiles, null);
    assert.equal(manifestOnly.preflight, null);
  });

  it("owns source file bytes and component keywords in the returned snapshot", () => {
    const source = files();
    const bytes = Buffer.from("original\n");
    source.push({ path: "README.md", content: bytes });
    const component = pinNfCoreComponent("modules/nf-core/fastqc", COMMIT)!;
    const result = composeNfCore({ components: [component], files: source });
    assert.ok(result.bundleFiles);
    const hash = result.preflight?.bundleHash;
    bytes.fill(0);
    source[0].content = "tampered";
    assert.equal(freezeSubmitBundle(result.bundleFiles).bundle?.bundleHash, hash);
    assert.notEqual(result.components[0].keywords, component.keywords);
    assert.notEqual(result.components[0].keywords, getNfCoreComponent(component.id)!.keywords);
  });

  it("preserves structured preflight rejection for malformed runtime entries", () => {
    const components = [pinNfCoreComponent("modules/nf-core/fastqc", COMMIT)!];
    for (const entry of [null, undefined, 42, "invalid", {}, { path: 42, content: "x" }, { path: "README.md", content: null }, { path: "README.md", content: {} }]) {
      const result = composeNfCore({ components, files: [...files(), entry] as NextflowBundleFile[] });
      assert.equal(result.ok, false);
      assert.ok(result.preflight);
      assert.ok(result.preflight.securityErrors.length > 0);
      assert.equal(result.bundleFiles, null);
      assert.equal(result.modulesJson, null);
    }
  });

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
