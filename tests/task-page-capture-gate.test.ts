import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MESSAGES } from "@/lib/i18n/messages";
import {
  getCapturedSession,
  getCapturedSidebar,
  WHAT_CAN_CAPTURED_SESSION,
} from "@/lib/biomni/captured-sessions";
import { PANEL_EMPTY } from "@/components/workbench/biomni/task/TaskDock";

/** REFERENCE-INDEX row `task.proj_8c9b116ac5.sess_28e869298616.default`. */
export const TASK_PAGE_CAPTURE = {
  slug: "projects__proj_8c9b116ac5__tasks__sess_28e869298616",
  html: "_ui_capture/pages/projects__proj_8c9b116ac5__tasks__sess_28e869298616.html",
  png: "_ui_capture/pages/projects__proj_8c9b116ac5__tasks__sess_28e869298616.png",
  biomniRoute: "/projects/proj_8c9b116ac5/tasks/sess_28e869298616",
  bioAgentRoute: "/workbench/t/captured-what-can-biomni-help",
  conversationId: "captured-what-can-biomni-help",
} as const;

const REF_DOM_PATH = "docs/biomni-parity/evidence/task-page-ref-dom-20261112.json";

type RefDom = {
  staticControlTotal: number;
  staticControlCounts: Record<string, number>;
  text: string;
};

test("authoritative capture paths and replay route resolve", () => {
  assert.ok(readFileSync(TASK_PAGE_CAPTURE.html, "utf8").includes("What can Biomni help me with?"));
  assert.ok(readFileSync(TASK_PAGE_CAPTURE.png).length > 10_000);
  const session = getCapturedSession(TASK_PAGE_CAPTURE.conversationId);
  assert.equal(session?.conversationId, WHAT_CAN_CAPTURED_SESSION.conversationId);
  assert.equal(session?.title, "What can Biomni help me with?");
  const sidebar = getCapturedSidebar(TASK_PAGE_CAPTURE.conversationId);
  assert.equal(sidebar?.projectName, "Quick Tasks");
  assert.equal(sidebar?.tasks.filter((task) => !task.done).length, 2);
  assert.deepEqual(
    sidebar?.tasks.filter((task) => !task.done).map((task) => task.title).sort(),
    ["Analyze gene expression data", "Explore a GEO dataset"],
  );
  assert.equal(
    sidebar?.tasks.find((task) => task.conversationId === TASK_PAGE_CAPTURE.conversationId)?.done,
    true,
  );
});

test("dock empty-state copy matches archived Biomni task-page HTML", () => {
  const ref = JSON.parse(readFileSync(REF_DOM_PATH, "utf8")) as RefDom;
  const zh = MESSAGES.zh;
  for (const key of ["todo", "results"] as const) {
    const { titleKey, hintKey } = PANEL_EMPTY[key];
    assert.ok(ref.text.includes(zh[titleKey]), `${titleKey} missing from reference DOM`);
    assert.ok(ref.text.includes(zh[hintKey]), `${hintKey} missing from reference DOM`);
  }
  for (const needle of ["分享", "Transfer", "布局", "后续问题", "从此处新建任务", "审查", "自动", "Standard"]) {
    assert.ok(ref.text.includes(needle), `reference DOM missing: ${needle}`);
  }
});

test("reference static control inventory is pinned for regression", () => {
  const ref = JSON.parse(readFileSync(REF_DOM_PATH, "utf8")) as RefDom;
  assert.equal(ref.staticControlTotal, 68);
  assert.equal(ref.staticControlCounts.button, 61);
  assert.equal(ref.staticControlCounts.input, 6);
});

test("pixel-diff CLI documents neutralize-brand for DSH vs Biomni archive", () => {
  const cli = readFileSync("scripts/pixel-diff/pixel-diff.mjs", "utf8");
  const diffLib = readFileSync("scripts/pixel-diff/lib/diff.mjs", "utf8");
  assert.match(cli, /neutralize-brand/);
  assert.match(diffLib, /neutralizeBrandAndSurfaces/);
  assert.match(diffLib, /4176|lime|parchment|DSH|0\.52/i);
});

test("captured what-can transcript carries follow-ups from capture", () => {
  const session = WHAT_CAN_CAPTURED_SESSION;
  assert.equal(session.messages.length, 2);
  const assistant = session.messages[1];
  const followups = (assistant.cards ?? []).find((card) => card.kind === "followups") as
    | { questions: string[] }
    | undefined;
  assert.equal(followups?.questions.length, 4);
  assert.ok(!followups?.questions.some((q) => /Hub/i.test(q)));
  assert.ok(!(assistant.cards ?? []).some((card) => card.kind === "traces"));
  assert.ok(followups?.questions[0].includes("Describe your current project"));
});
