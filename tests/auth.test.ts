import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { issueToken, tokenMatches } from "../src/lib/auth";

describe("tokenMatches", () => {
  it("rejects empty token", () => {
    assert.equal(tokenMatches("user-demo", ""), false);
    assert.equal(tokenMatches("user-demo", null), false);
    assert.equal(tokenMatches("user-demo", undefined), false);
  });

  it("accepts only the issued token", () => {
    const token = issueToken("user-demo");
    assert.equal(tokenMatches("user-demo", token), true);
    assert.equal(tokenMatches("user-demo", "deadbeef"), false);
    assert.equal(tokenMatches("someone-else", token), false);
  });
});
