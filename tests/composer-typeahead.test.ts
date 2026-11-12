import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyComposerTypeaheadSelection,
  detectComposerTrigger,
  filterComposerResources,
  filterComposerSkills,
  insertComposerTrigger,
} from "@/lib/biomni/composer-typeahead";

test("detectComposerTrigger finds @/# resources and +/* skills at the caret", () => {
  assert.deepEqual(detectComposerTrigger("hello @Pub", 10), {
    kind: "resource",
    trigger: "@",
    start: 6,
    end: 10,
    query: "Pub",
  });
  assert.equal(detectComposerTrigger("note #geo", 9)?.trigger, "#");
  assert.equal(detectComposerTrigger("+deseq", 6)?.kind, "skill");
  assert.equal(detectComposerTrigger("use *scan", 9)?.trigger, "*");
  // Mid-token email-style @ is ignored.
  assert.equal(detectComposerTrigger("user@host", 9), null);
  // Caret before a later token does not match.
  assert.equal(detectComposerTrigger("a @x b", 2), null);
});

test("filterComposerResources and filterComposerSkills match the curated indexes", () => {
  const pubmed = filterComposerResources("pub", true);
  assert.ok(pubmed.some((item) => item.id === "pubmed"));
  assert.equal(pubmed[0]?.kind, "resource");

  const toolsOnly = filterComposerResources("", true, 20, "tool");
  assert.ok(toolsOnly.every((item) => item.badge === "tool"));
  assert.ok(toolsOnly.some((item) => item.id === "star"));

  const skills = filterComposerSkills("clinical-trial", true);
  assert.ok(skills.length > 0);
  assert.equal(skills[0]?.kind, "skill");
  assert.ok(skills.every((item) =>
    item.id.includes("clinical")
    || item.name.includes("clinical")
    || item.description.toLowerCase().includes("clinical"),
  ));
});

test("applyComposerTypeaheadSelection inserts @mentions and clears skill tokens", () => {
  const resource = applyComposerTypeaheadSelection(
    "Search @Pu",
    { kind: "resource", trigger: "@", start: 7, end: 10, query: "Pu" },
    { id: "pubmed", label: "PubMed", name: "PubMed", description: "", kind: "resource" },
  );
  assert.equal(resource.value, "Search @PubMed ");
  assert.equal(resource.caret, "Search @PubMed ".length);

  const skill = applyComposerTypeaheadSelection(
    "run +cli",
    { kind: "skill", trigger: "+", start: 4, end: 8, query: "cli" },
    {
      id: "clinical-trial-design-simulation",
      label: "clinical-trial-design-simulation",
      name: "clinical-trial-design-simulation",
      description: "",
      kind: "skill",
    },
  );
  assert.equal(skill.value, "run ");
  assert.equal(skill.caret, 4);
});

test("insertComposerTrigger appends @ or + at the caret", () => {
  assert.deepEqual(insertComposerTrigger("hello", 5, "@"), { value: "hello @", caret: 7 });
  assert.deepEqual(insertComposerTrigger("hello", 5, "+"), { value: "hello +", caret: 7 });
  assert.deepEqual(insertComposerTrigger("hello world", 5, "@"), { value: "hello @ world", caret: 7 });
});
