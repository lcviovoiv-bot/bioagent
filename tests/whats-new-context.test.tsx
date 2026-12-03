import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { whatsNewCloseHref } from "../src/components/workbench/biomni/overlays";

/**
 * P2-2: 「最新动态」 used to link to `/workbench/whats-new`, a route that does
 * not exist — the panel opened onto a 404 and lost the task the user was in.
 * It is an in-place overlay now, and closing it must come back to where the
 * user was, never to `/new`.
 */

describe("whatsNewCloseHref", () => {
  it("returns to the page the user came from", () => {
    assert.equal(whatsNewCloseHref("/task/abc", "/task/abc"), "");
    assert.equal(whatsNewCloseHref("/projects/p1", "/task/abc"), "/task/abc");
  });

  it("never sends the user to /new when no origin was recorded", () => {
    assert.equal(whatsNewCloseHref("/task/abc", null), "");
    assert.equal(whatsNewCloseHref("/task/abc", undefined), "");
    assert.equal(whatsNewCloseHref("/task/abc", ""), "");
  });

  it("does not treat an empty origin as a destination", () => {
    assert.equal(whatsNewCloseHref("/files?drive=project-drive", ""), "");
  });

  it("keeps the query string of the origin it returns to", () => {
    assert.equal(whatsNewCloseHref("/task/abc", "/files?drive=project-drive&previewFile=x.tsv"), "/files?drive=project-drive&previewFile=x.tsv");
  });
});
