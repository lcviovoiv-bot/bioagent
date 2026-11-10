import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

test("skill detail route exposes the Loading skill... hook", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const loading = readFileSync(path.join(root, "src/app/skills/[id]/loading.tsx"), "utf8");
  const component = readFileSync(
    path.join(root, "src/components/workbench/biomni/SkillLoading.tsx"),
    "utf8",
  );
  assert.match(loading, /SkillLoading/);
  assert.match(component, /Loading skill\.\.\./);
  assert.match(component, /data-testid="skill-loading"/);
  assert.match(component, /bg-background/);
});
