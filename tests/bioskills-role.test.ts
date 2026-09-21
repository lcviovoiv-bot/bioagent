import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isSkillAllowedForScope,
  skillRoleOf,
  searchBioskills,
  type SkillRoleScope,
} from "../src/lib/pipelines/bioskills";

/**
 * BioMaster parity: BioSkills declare their agent role via an id prefix.
 * The planning surface must never retrieve execution/verification/debug
 * knowledge (fail-closed isolation), so a mis-routed skill cannot leak
 * commands into a plan it does not belong to.
 */
describe("bioskills role isolation", () => {
  it("maps each prefix to its declaring role", () => {
    assert.equal(skillRoleOf("plan-foo"), "plan");
    assert.equal(skillRoleOf("exec-bar"), "execute");
    assert.equal(skillRoleOf("verify-baz"), "check");
    assert.equal(skillRoleOf("debug-qux"), "debug");
    // Unprefixed / domain-hub knowledge is role-agnostic.
    assert.equal(skillRoleOf("scanpy-pp"), null);
    assert.equal(skillRoleOf("openclaw-tooluniverse-single-cell"), null);
  });

  it("prefers the longest matching prefix (verify-/debug- over v/d)", () => {
    assert.equal(skillRoleOf("verify-check-output"), "check");
    assert.equal(skillRoleOf("debug-repro"), "debug");
  });

  it("fails closed for a cross-role id but passes its own role", () => {
    assert.equal(isSkillAllowedForScope("exec-run", "plan"), false);
    assert.equal(isSkillAllowedForScope("exec-run", "execute"), true);
    assert.equal(isSkillAllowedForScope("verify-out", "plan"), false);
    assert.equal(isSkillAllowedForScope("verify-out", "check"), true);
    assert.equal(isSkillAllowedForScope("debug-log", "check"), false);
    assert.equal(isSkillAllowedForScope("debug-log", "debug"), true);
  });

  it("shared and catalog scopes are cross-role (index/管理 must see all)", () => {
    for (const scope of ["shared", "catalog"] as SkillRoleScope[]) {
      assert.equal(isSkillAllowedForScope("exec-run", scope), true);
      assert.equal(isSkillAllowedForScope("plan-draft", scope), true);
    }
  });

  it("unprefixed (domain/hub) skills pass every role scope", () => {
    for (const scope of ["plan", "execute", "check", "debug"] as SkillRoleScope[]) {
      assert.equal(isSkillAllowedForScope("scanpy-pp", scope), true);
    }
  });

  it("searchBioskills(scope=plan) never returns exec-/verify-/debug- ids", () => {
    const hits = searchBioskills("单细胞 执行 校验 调试 plan", { limit: 50, scope: "plan" });
    for (const h of hits) {
      const role = skillRoleOf(h.id);
      assert.ok(role === null || role === "plan", `leaked ${h.id} into plan scope`);
    }
  });

  it("searchBioskills scope defaults to shared (index building not narrowed)", () => {
    const withDefault = searchBioskills("单细胞");
    const explicitShared = searchBioskills("单细胞", { scope: "shared" });
    assert.deepEqual(withDefault.map((s) => s.id), explicitShared.map((s) => s.id));
  });
});
