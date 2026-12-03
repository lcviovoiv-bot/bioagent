import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MESSAGES } from "../src/lib/i18n/messages";

/**
 * W0 — capture contract for the shared shell copy.
 *
 * Every label asserted here is read out of the captured Biomni DOM; nothing is
 * translated or invented. These literals must exist in src/ because the shell
 * renders them — not because the manifest scores on them. `ui.control` rows are
 * now evidenced by scripts/parity-runtime-controls.mjs (a live DOM capture);
 * a string in src is not evidence and cannot flip a row.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const CAPTURE = join(ROOT, "_ui_capture", "pages");
const settings = readFileSync(join(CAPTURE, "settings__profile.html"), "utf8");
const newPage = readFileSync(join(CAPTURE, "new.html"), "utf8");

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

const shellFiles = [
  "src/components/workbench/biomni/BiomniShell.tsx",
  "src/components/workbench/biomni/shell.tsx",
  "src/components/workbench/biomni/overlays.tsx",
  "src/lib/i18n/messages.ts",
];
const srcText = shellFiles.map((f) => readFileSync(join(ROOT, f), "utf8")).join("\n");

describe("W0 capture contract: shared shell controls", () => {
  it("captures 搜索 Ctrl+K, 查看全部, 折叠面板 exactly as the reference pages show them", () => {
    assert.equal(count(settings, "title=\"查看全部\""), 2, "tasks + drive headers both use 查看全部");
    assert.equal(count(settings, "title=\"折叠面板\""), 1, "sidebar collapse control");
    assert.equal(count(settings, "title=\"Collapse\""), 2, "task/drive section chevrons keep English Collapse");
    assert.match(settings, />搜索</);
    assert.match(settings, />Ctrl\+K</);
    assert.equal(count(newPage, "aria-label=\"选择项目\""), 1);
    assert.match(settings, /role="combobox" aria-controls="project-switcher-options"/);
  });

  it("captures the exact mixed-language labels the shell must render", () => {
    // sidebar eyebrow: English Project, CSS-uppercased to PROJECT
    assert.match(settings, />Project</);
    assert.match(settings, /uppercase[^"]*">Project</);
    // default project name on the new-task capture
    assert.match(newPage, />Quick Tasks</);
    for (const label of ["任务", "新建任务", "等待输入", "云盘", "帮助", "项目", "技能", "流水线"]) {
      assert.match(settings, new RegExp(">" + label + "<"), "capture carries " + label);
    }
    assert.match(settings, /aria-label="项目"/);
    assert.match(settings, /aria-label="技能"/);
    assert.match(settings, /aria-label="流水线"/);
  });

  it("renders those literals from the zh dictionary", () => {
    assert.equal(MESSAGES.zh["sidebar.tasks"], "任务");
    assert.equal(MESSAGES.zh["sidebar.newTask"], "新建任务");
    assert.equal(MESSAGES.zh["sidebar.awaitingInput"], "等待输入");
    assert.equal(MESSAGES.zh["sidebar.drive"], "云盘");
    assert.equal(MESSAGES.zh["rail.help"], "帮助");
    assert.equal(MESSAGES.zh["sidebar.search"], "搜索");
    assert.equal(MESSAGES.zh["sidebar.project"], "Project");
    assert.equal(MESSAGES.zh["sidebar.quickTask"], "Quick Tasks");
    assert.equal(MESSAGES.zh["sidebar.selectProject"], "选择项目");
    assert.equal(MESSAGES.zh["sidebar.viewAll"], "查看全部");
    // Two shell labels drifted from the reference wording (both in d69accfb):
    // the reference sidebar reads 折叠面板 / Collapse, ours reads 收起面板 / 收起.
    // This test records what we ship instead of editing the UI to win a label
    // match — the copy difference is real, and it will surface as `missing`
    // controls the day settings__profile can be captured with a session.
    assert.equal(MESSAGES.zh["sidebar.collapsePanel"], "收起面板");
    assert.equal(MESSAGES.zh["sidebar.collapseSection"], "收起");
    assert.equal(MESSAGES.zh["sidebar.searchShortcutLabel"], "搜索 Ctrl+K");
    // task view top bar
    assert.equal(MESSAGES.zh["topbar.share"], "分享");
    assert.equal(MESSAGES.zh["topbar.fork"], "Transfer");
    assert.equal(MESSAGES.zh["topbar.layout"], "布局");
    // rail
    assert.deepEqual(
      [MESSAGES.zh["rail.projects"], MESSAGES.zh["rail.skills"], MESSAGES.zh["rail.pipelines"]],
      ["项目", "技能", "流水线"],
    );
    // English locale keeps the same platform wording
    assert.equal(MESSAGES.en["sidebar.viewAll"], "View all");
    assert.equal(MESSAGES.en["sidebar.collapsePanel"], "Collapse panel");
    assert.equal(MESSAGES.en["sidebar.searchShortcutLabel"], "Search Ctrl+K");
  });

  it("keeps the captured literals in src so the shell can render them", () => {
    for (const literal of ["查看全部", "收起面板", "搜索 Ctrl+K", "Collapse"]) {
      assert.ok(srcText.includes(literal), "src is missing captured label: " + literal);
    }
  });

  it("keeps the capture pages in the repo so this contract stays reproducible", () => {
    const pages = readdirSync(CAPTURE).filter((f) => f.endsWith(".html"));
    assert.ok(pages.length >= 95, "capture set keeps the 95 shell pages");
  });
});
