import test from "node:test";
import assert from "node:assert/strict";

import {
  forkSkill,
  nextCopyName,
  parseSkillCopies,
  readSkillCopies,
  writeSkillCopies,
} from "../src/lib/biomni/skill-copies";

function createStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem(key: string): string | null {
      return values.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      values.set(key, value);
    },
  };
}

test("copy names follow Biomni {name}-copy and increment on collision", () => {
  assert.equal(nextCopyName("sgrna-design", []), "sgrna-design-copy");
  assert.equal(nextCopyName("sgrna-design", ["sgrna-design-copy"]), "sgrna-design-copy-2");
  assert.equal(nextCopyName("sgrna-design-copy", ["sgrna-design-copy"]), "sgrna-design-copy-2");
});

test("parseSkillCopies ignores malformed storage", () => {
  assert.deepEqual(parseSkillCopies(null), []);
  assert.deepEqual(parseSkillCopies("{nope"), []);
  assert.deepEqual(parseSkillCopies("{}"), []);
});

test("forkSkill writes a private user-owned copy that cannot be forked again", () => {
  const storage = createStorage();
  const now = new Date("2026-11-10T12:00:00.000Z");
  const copy = forkSkill(
    {
      id: "sgrna-design",
      name: "sgrna-design",
      category: "Molecular Design",
      description: "Design CRISPR guides.",
      enabled: true,
    },
    "# sgRNA\n",
    storage,
    now,
  );
  assert.ok(copy);
  assert.match(copy.id, /^skill_[0-9a-f]{32}$/);
  assert.equal(copy.name, "sgrna-design-copy");
  assert.equal(copy.owner_type, "user");
  assert.equal(copy.visibility, "private");
  assert.equal(copy.can_edit, true);
  assert.equal(copy.can_fork, false);
  assert.equal(copy.forked_from_skill_id, "sgrna-design");
  assert.equal(copy.markdown, "# sgRNA\n");
  const stored = readSkillCopies(storage);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].id, copy.id);

  const second = forkSkill(
    {
      id: "sgrna-design",
      name: "sgrna-design",
      category: "Molecular Design",
      description: "Design CRISPR guides.",
    },
    "# sgRNA\n",
    storage,
    now,
  );
  assert.ok(second);
  assert.equal(second.name, "sgrna-design-copy-2");
  assert.notEqual(second.id, copy.id);
});

test("forkSkill degrades when storage is unavailable", () => {
  assert.equal(
    forkSkill(
      { id: "sgrna-design", name: "sgrna-design", category: "x", description: "y" },
      "",
      null,
    ),
    null,
  );
  const broken = {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("denied");
    },
  };
  assert.deepEqual(readSkillCopies(broken), []);
  assert.equal(writeSkillCopies([], broken), false);
});
