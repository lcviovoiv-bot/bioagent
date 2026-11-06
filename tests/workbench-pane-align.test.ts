import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();

function read(rel: string) {
  return readFileSync(join(root, rel), "utf8");
}

/**
 * The three-pane shell draws one vertical divider between the left rail and the
 * centre surface, and another between the centre and the right dock. For those
 * dividers to land in clean corners, the horizontal separators on either side
 * must sit on the same baseline:
 *
 *   - top:    the rail's icon row  ≡  the centre tab row  ≡  the dock headers
 *   - bottom: the rail's profile card  ≡  the composer form
 *
 * These are pure CSS-height couplings, so they are pinned here by asserting the
 * exact padding tokens that produce the shared heights (37px top / 65px bottom).
 * A future edit that retunes one side without the other trips this test instead
 * of silently re-opening the 12px / 4px steps that made the seal look broken.
 */
describe("workbench pane divider alignment", () => {
  it("keeps the rail header row on the shared 37px baseline", () => {
    const wb = read("src/components/workbench/Workbench.tsx");
    // py-1 + the 28px (size-7) glyph = 37px, matching the other pane headers.
    assert.match(wb, /justify-between gap-2 border-b border-sidebar-border px-2 py-1"/);
    // The old py-2.5 pushed it to 49px and left a 12px step at the top junction.
    assert.doesNotMatch(wb, /border-b border-sidebar-border px-2 py-2\.5/);
  });

  it("keeps the centre tab row and dock headers on the shared 37px baseline", () => {
    const chat = read("src/components/workbench/ChatPane.tsx");
    assert.match(chat, /border-b border-border px-3 py-2"/);
    const plan = read("src/components/workbench/PlanPane.tsx");
    assert.match(plan, /border-b border-border px-3 py-2"/);
    const jobs = read("src/components/workbench/JobsPane.tsx");
    assert.match(jobs, /border-b border-border px-3 py-2"/);
  });

  it("keeps the rail footer on the shared 65px baseline with the composer", () => {
    const wb = read("src/components/workbench/Workbench.tsx");
    // p-2.5 + the profile button = 65px, matching the composer's 65px form.
    assert.match(wb, /relative border-t border-sidebar-border p-2\.5"/);
    assert.doesNotMatch(wb, /relative border-t border-sidebar-border p-2"/);
    const chat = read("src/components/workbench/ChatPane.tsx");
    assert.match(chat, /className="flex items-center gap-2 border-t border-border p-3"/);
  });
});

/**
 * The composer's send control is an icon button (an upward arrow, WorkBuddy
 * parity) — not a text button. The accessible name is still 发送.
 */
describe("workbench composer send affordance", () => {
  it("renders an up-arrow icon button rather than the 发送 text label", () => {
    const chat = read("src/components/workbench/ChatPane.tsx");
    assert.match(chat, /function ArrowUp\(/);
    assert.match(chat, /<path d="m3\.5 7\.5 4\.5-4\.5 4\.5 4\.5" \/>/);
    assert.match(chat, /aria-label="发送"/);
    assert.match(chat, /className="h-10 w-10 shrink-0 bg-sky-600 px-0 text-white"/);
    assert.match(chat, /<ArrowUp \/>/);
    // The button no longer prints a 发送 text node.
    assert.doesNotMatch(chat, />\s*发送\s*<\/Button>/);
  });
});
