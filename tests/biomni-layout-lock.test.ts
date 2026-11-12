import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BIOMNI_LAYOUT } from "@/components/workbench/biomni/layout-spec";

/**
 * Layout freeze. The workbench frame must match the captured Biomni Lab DOM and
 * must not drift again. Changing anything asserted here needs the user's
 * written approval and a new capture under `_ui_capture/pages/`.
 */

const read = (path: string) => readFileSync(path, "utf8");
const TASK_CAPTURE = read("_ui_capture/pages/projects__proj_8c9b116ac5__tasks__sess_28e869298616.html");
const NEW_CAPTURE = read("_ui_capture/pages/new.html");

test("spec values equal the captured Biomni DOM", () => {
  for (const html of [TASK_CAPTURE, NEW_CAPTURE]) {
    assert.match(html, new RegExp(`w-\\[${BIOMNI_LAYOUT.railWidthPx}px\\] h-screen bg-sidebar border-r`));
    assert.match(html, new RegExp(`class="h-full relative" style="width: ${BIOMNI_LAYOUT.sidebarWidthPx}px;"`));
  }
  assert.match(TASK_CAPTURE, new RegExp(`style="width: 66%; min-width: ${BIOMNI_LAYOUT.taskChatMinPx}px;"`));
  assert.match(
    TASK_CAPTURE,
    new RegExp(`style="width: ${BIOMNI_LAYOUT.taskDockWidth}; min-width: ${BIOMNI_LAYOUT.taskDockMinPx}px;"`),
  );
});

test("spec values are frozen", () => {
  assert.deepEqual(BIOMNI_LAYOUT, {
    railWidthPx: 60,
    sidebarWidthPx: 320,
    sidebarMinPx: 220,
    sidebarMaxPx: 480,
    taskDockWidth: "34%",
    taskDockMinPx: 200,
    taskChatMinPx: 250,
    dockDefaultCollapsed: ["compute", "notes"],
    dockEqualSplit: ["todo", "results"],
  });
});

test("frame components read the spec instead of hard-coding widths", () => {
  const rail = read("src/components/workbench/biomni/shell.tsx");
  assert.match(rail, /style=\{\{ width: BIOMNI_LAYOUT\.railWidthPx \}\}/);

  const shell = read("src/components/workbench/biomni/BiomniShell.tsx");
  assert.match(shell, /initialSidebarWidth = BIOMNI_LAYOUT\.sidebarWidthPx/);
  assert.match(shell, /useDragWidth\(initialSidebarWidth, BIOMNI_LAYOUT\.sidebarMinPx, BIOMNI_LAYOUT\.sidebarMaxPx\)/);
  assert.match(shell, new RegExp(`left-\\[${BIOMNI_LAYOUT.railWidthPx}px\\]`));

  const task = read("src/components/workbench/biomni/task/TaskShell.tsx");
  assert.match(task, /width: BIOMNI_LAYOUT\.taskDockWidth, minWidth: BIOMNI_LAYOUT\.taskDockMinPx/);
  assert.match(task, /minWidth: BIOMNI_LAYOUT\.taskChatMinPx/);
  assert.match(task, /BIOMNI_LAYOUT\.dockDefaultCollapsed/);
  assert.match(task, /BIOMNI_LAYOUT\.dockEqualSplit/);
  // Archive chat pad order: `p-4 pt-6 space-y-4 px-8` (not Tailwind auto-sort).
  assert.match(task, /className="p-4 pt-6 space-y-4 px-8"/);
});

test("pages do not override the frame", () => {
  const frame = [
    "src/app/projects/[id]/tasks/[session]/page.tsx",
    "src/app/new/page.tsx",
    "src/app/workbench/t/[id]/page.tsx",
    "src/components/workbench/biomni/shell.tsx",
    "src/components/workbench/biomni/BiomniShell.tsx",
    "src/components/workbench/biomni/task/TaskShell.tsx",
    "src/components/workbench/biomni/task/TaskComposer.tsx",
  ];
  for (const path of frame) {
    const source = read(path);
    assert.doesNotMatch(source, /initialSidebarWidth=\{/, `${path} overrides the sidebar width`);
    assert.doesNotMatch(source, /max-w-\[740px\]|translate-x-\[10px\]|w-\[488px\]|w-\[100px\] flex-col/, path);
  }
});
