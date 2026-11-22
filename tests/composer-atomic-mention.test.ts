import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyComposerTypeaheadSelection,
  atomicMentionDeletion,
  type ComposerTrigger,
  type ComposerTypeaheadItem,
} from "../src/lib/biomni/composer-typeahead";

/**
 * Resource mentions in the composer are one unit:
 *   - the character that lands in the prompt is the one the user typed (`#` stays
 *     `#`, not `@`);
 *   - one Backspace removes `@UniProt ` whole, so the token cannot degrade into
 *     `@UniPro`, which looks like a live mention but resolves to nothing.
 */

const LABELS = ["UniProt", "PDB", "Ensembl"];

describe("applyComposerTypeaheadSelection: trigger fidelity", () => {
  const item: ComposerTypeaheadItem = {
    id: "uniprot",
    label: "UniProt",
    name: "UniProt",
    description: "",
    kind: "resource",
  };

  function trigger(overrides: Partial<ComposerTrigger> = {}): ComposerTrigger {
    return { kind: "resource", trigger: "@", start: 0, end: 5, query: "unip", ...overrides };
  }

  it("keeps `@` when the user typed `@`", () => {
    const result = applyComposerTypeaheadSelection("@unip", trigger(), item);
    assert.equal(result.value, "@UniProt ");
    assert.equal(result.caret, 9);
  });

  it("keeps `#` when the user typed `#`", () => {
    const result = applyComposerTypeaheadSelection("#unip", trigger({ trigger: "#" }), item);
    assert.equal(result.value, "#UniProt ", "the menu row said #, so the prompt gets #");
  });

  it("replaces the whole partial token, not just its tail", () => {
    const result = applyComposerTypeaheadSelection("look at @unip", trigger({ start: 8, end: 13 }), item);
    assert.equal(result.value, "look at @UniProt ");
  });
});

describe("atomicMentionDeletion", () => {
  it("removes a completed mention including its trailing space in one step", () => {
    const value = "compare @UniProt ";
    assert.deepEqual(atomicMentionDeletion(value, value.length, LABELS), { from: 8, to: value.length });
  });

  it("removes a mention with no trailing space", () => {
    const value = "compare @UniProt";
    assert.deepEqual(atomicMentionDeletion(value, value.length, LABELS), { from: 8, to: value.length });
  });

  it("works for `#` mentions too", () => {
    const value = "use #PDB ";
    assert.deepEqual(atomicMentionDeletion(value, value.length, LABELS), { from: 4, to: value.length });
  });

  it("does nothing in the middle of a word", () => {
    const value = "compare @UniProt now";
    // Caret sits inside the token (`@UniPr|ot`): the partial name is not a
    // known label, so the deletion stays byte-wise.
    assert.equal(atomicMentionDeletion(value, "compare @UniPr".length, LABELS), null);
    assert.equal(atomicMentionDeletion(value, 5, LABELS), null);
  });

  it("leaves a hand-typed token alone when it names no known resource", () => {
    const value = "ask @someone ";
    assert.equal(atomicMentionDeletion(value, value.length, LABELS), null);
  });

  it("does not treat an email address as a mention", () => {
    const value = "mail me at me@UniProt";
    assert.equal(atomicMentionDeletion(value, value.length, LABELS), null);
  });

  it("returns null at offset 0", () => {
    assert.equal(atomicMentionDeletion("@UniProt ", 0, LABELS), null);
  });
});
