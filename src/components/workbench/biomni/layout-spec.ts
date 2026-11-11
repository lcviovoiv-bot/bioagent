/**
 * Workbench layout measured from the captured Biomni Lab DOM
 * (`_ui_capture/pages/*.html`: rail `w-[60px]`, sidebar `width: 320px`, task
 * split `width: 66%; min-width: 250px` / `width: 34%; min-width: 200px`, dock
 * sections `flex: 0.5 1 0%` with compute/notes collapsed).
 *
 * Frozen. `tests/biomni-layout-lock.test.ts` fails on any change; a value may
 * only change with the user's written approval and a new Biomni capture.
 */
export const BIOMNI_LAYOUT = {
  railWidthPx: 60,
  sidebarWidthPx: 320,
  sidebarMinPx: 220,
  sidebarMaxPx: 480,
  taskDockWidth: "34%",
  taskDockMinPx: 200,
  taskChatMinPx: 250,
  dockDefaultCollapsed: ["compute", "notes"],
  dockEqualSplit: ["todo", "results"],
} as const;
