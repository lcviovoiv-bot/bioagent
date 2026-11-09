# App panel 1:1 state verification (task-18)

Date: 2026-11-09. Scope: Target Atlas (beta) + MJFF T2T Parkinson's app panel states
(app route `/workbench/apps/<appId>` and inline task-page panel `/workbench/t/<session>`).
All screenshots in this folder are 1440x900 local dev captures; the "Compiling" pill is the
Next dev indicator, not product UI. Per the task rule (no licensed raw data in git) only this
manifest and the state metrics JSON are committed; the PNGs stay in the worktree at
`docs/biomni-rebuild/rea-20261109/app-panel-states-20261109/`.

## States checked

| # | State | Capture reference | Local screenshot | Result |
|---|---|---|---|---|
| 1 | Atlas dashboard (147 targets, heatmap, pager) | `ui__app_target_atlas.png` | `ui__atlas__dashboard.png` | real bundle + snapshot, breadcrumb "Target Atlas \| Alzheimer's Disease" |
| 2 | Atlas target summary panel (click heatmap cell) | `ui__app_target_atlas__target_detail.png` | `ui__atlas__target-summary.png` | dashboard behind + TARGET SUMMARY panel, breadcrumb unchanged |
| 3 | Atlas target profile (APP) | `...__target_detail__expression/genetics.png` | `ui__atlas__target-profile.png` | breadcrumb "APP \| Target Atlas"; profile sections + external source links from bundle |
| 4 | Atlas 2x2 view | `ui__app_target_atlas__2x2_view.png` | `ui__atlas__2x2.png` | scatter, axis selectors, swap axes, colour key; breadcrumb unchanged |
| 5 | Atlas column weights | `ui__app_target_atlas__column_weights.png` | `ui__atlas__column-weights.png` | panel, pillars 45/36/9/10, visibility summary |
| 6 | MJFF dashboard | `ui__app_mjff_t2t_parkinsons.png` | `ui__mjff__dashboard.png` | real bundle + snapshot |
| 7 | MJFF target profile (TMEM175) | `ui__app_mjff_t2t_parkinsons__target_profile.png` | `ui__mjff__target.png` | breadcrumb "TMEM175 \| MJFF Target Prioritization" |
| 8 | Task page app loading | click-tour 011/012 | `ui__task__loading.png` | tab + "index" breadcrumb + spinner + "Loading app..." |
| 9 | Task page app loaded | click-tour 013 (app ready) | `ui__task__loaded.png` | real dashboard; breadcrumb from bundle title |
| 10 | Task page target profile | click-tour 011 -> target | `ui__task__target.png` | breadcrumb "APP \| Target Atlas" |
| 11 | Task page panel collapsed | (not captured by reference) | `ui__task__collapsed.png` | panel unmounts, chat returns to full width |
| 12 | Task page MJFF session | click-tour 017 | `ui__task__mjff.png` | MJFF bundle + breadcrumb |
| 13 | Task page without app | click-tour 012 (Data Analysis session) | `ui__task__no-app.png` | no app panel rendered |

## Fixes landed for these states

- `AppFrame`/app route iframe now loads only after the parent bridge listens; previously the
  bundle's first `app.query` raced the React effect and the app painted
  "Phylo app request timed out" (task page and app page).
- Bridge moved to a page-lifetime singleton per app (`atlas/app-bridge.ts`), so a panel
  unmount/remount (StrictMode, message reload) cannot drop an in-flight query.
- Profile snapshots are matched per target symbol (`upper('APP')`, `= 'TMEM175'`); previously
  any profile query fell back to the first captured profile and could show another target's data.
- App route breadcrumb follows the bundle document title (dashboard -> `APP | Target Atlas`).
- App route chat/app split now uses the captured 38.5/61.5 ratio instead of a fixed 537px chat
  column, so the app panel does not collapse at 1440.
- Task loading state matches the capture: lime spinner, 20px #625950 text, 18px gap, centered
  in the app panel; it hides on `app-ready`/`app-state` instead of iframe `onLoad`.
- Task panel breadcrumb starts at "index" (011/012), shows the bundle document title on load
  (013), then the bundle page title.

## Known remaining items

- Click-tour 013's intermediate breadcrumb "Target Atlas" is a transient frame between
  `app-ready` and the first `app-state`; on a fast local snapshot the dashboard title wins
  before a screenshot (final state is correct).
- Capture shell geometry (rail 60 / sidebar 320) differs from the current themed shell
  (rail 100 / sidebar 470); app-panel width/ratio is preserved but page x-offsets differ.
  Shell is out of this task's scope.
- MJFF snapshot only carries the TMEM175 profile; uncaptured targets fall back to the
  bundle's own error/empty state. No licensed raw rows were added to the repo for this task.
- The app bundle's external "source file" links open third-party URLs (not routed through
  `app.getFileUrl`); verified present in the captured snapshot and rendered by the bundle.
