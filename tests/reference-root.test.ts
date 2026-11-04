import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { REFERENCE_ROOT_AMBIGUOUS, ReferenceRootError, assertReferenceRootsAgree, referenceRoots } from "../src/lib/references/root";
import { rootsFromEnv } from "../src/lib/data-service/io";

/**
 * One physical reference tree, two historical names. The dangerous state is not
 * "renamed" — it is "both set, pointing at different trees", where the data
 * service serves bytes from one and the validator certifies another, and both
 * report success. These cases pin the single-root contract.
 */
describe("reference root resolution", () => {
  it("uses TIANHE_REF_ROOT when only that name is configured", () => {
    const roots = referenceRoots({ TIANHE_REF_ROOT: "/vol8/ref" });
    assert.equal(roots.reference, "/vol8/ref");
    assert.equal(roots.registry, "/vol8/ref");
    assert.equal(roots.ambiguous, false);
  });

  it("falls back to BIOMNI_REFERENCE_REGISTRY_ROOT when only that name is configured", () => {
    const roots = referenceRoots({ BIOMNI_REFERENCE_REGISTRY_ROOT: "/mnt/registry" });
    assert.equal(roots.reference, "/mnt/registry");
    assert.equal(roots.registry, "/mnt/registry");
    assert.equal(roots.ambiguous, false);
  });

  it("accepts both names when they resolve to the same tree", () => {
    const roots = referenceRoots({ TIANHE_REF_ROOT: "/vol8/ref/", BIOMNI_REFERENCE_REGISTRY_ROOT: "/vol8/ref" });
    assert.equal(roots.ambiguous, false);
  });

  it("fails closed when the two names point at different trees", () => {
    const env = { TIANHE_REF_ROOT: "/vol8/ref", BIOMNI_REFERENCE_REGISTRY_ROOT: "/mnt/registry" };
    assert.equal(referenceRoots(env).ambiguous, true);
    assert.throws(() => assertReferenceRootsAgree(env), (error: unknown) => {
      assert.ok(error instanceof ReferenceRootError);
      assert.equal(error.code, REFERENCE_ROOT_AMBIGUOUS);
      return true;
    });
  });

  it("reports an unconfigured root as empty rather than guessing a default", () => {
    const roots = referenceRoots({});
    assert.equal(roots.reference, "");
    assert.equal(roots.registry, "");
    assert.equal(roots.ambiguous, false);
  });

  it("the data service refuses to resolve an ambiguous pair", () => {
    assert.throws(
      () => rootsFromEnv({ TIANHE_REF_ROOT: "/vol8/ref", BIOMNI_REFERENCE_REGISTRY_ROOT: "/mnt/registry" }),
      /reference_root_ambiguous/,
    );
  });

  it("the data service reads the shared root when only one name is set", () => {
    const roots = rootsFromEnv({ TIANHE_REF_ROOT: "/vol8/ref" });
    assert.equal(roots.reference, "/vol8/ref");
  });
});
