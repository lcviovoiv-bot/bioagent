import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MESSAGES } from "../src/lib/i18n/messages";

const zh = MESSAGES.zh;

describe("captured shell copy", () => {
  it("keeps the mixed-language labels exactly as captured", () => {
    assert.equal(zh["sidebar.project"], "Project"); // CSS uppercase renders PROJECT
    assert.equal(zh["sidebar.quickTask"], "Quick Tasks");
    assert.equal(zh["sidebar.search"], "搜索");
    assert.equal(zh["sidebar.tasks"], "任务");
    assert.equal(zh["sidebar.newTask"], "新建任务");
    assert.equal(zh["sidebar.awaitingInput"], "等待输入");
    assert.equal(zh["sidebar.drive"], "云盘");
    assert.equal(zh["sidebar.uploads"], "User uploads");
    assert.equal(zh["sidebar.publishedResults"], "Project results"); // 上游 2026-12-02 由 Published results 改名
    assert.equal(zh["sidebar.noPublishedResults"], "No project results yet. Drag results here to publish them.");
    assert.equal(zh["settings.projects"], "Projects"); // 上游 zh 界面这一项就是英文
    assert.equal(zh["topbar.share"], "分享");
    assert.equal(zh["topbar.fork"], "Transfer");
    assert.equal(zh["topbar.layout"], "布局");
  });

  it("keeps the captured Chinese labels Chinese (no locale flip)", () => {
    for (const key of ["sidebar.tasks", "sidebar.newTask", "sidebar.awaitingInput", "sidebar.drive", "sidebar.search"]) {
      assert.match(zh[key], /[\u4e00-\u9fff]/, key + " must stay Chinese");
    }
  });

  it("renders Project with the uppercase class in the shell", () => {
    const shell = readFileSync(new URL("../src/components/workbench/biomni/BiomniShell.tsx", import.meta.url), "utf8");
    const project = shell.slice(shell.indexOf('t("sidebar.project")') - 220, shell.indexOf('t("sidebar.project")'));
    assert.match(project, /uppercase/);
  });

  it("renders the drive empty state through i18n, not a hard-coded sentence", () => {
    const shell = readFileSync(new URL("../src/components/workbench/biomni/BiomniShell.tsx", import.meta.url), "utf8");
    assert.match(shell, /t\("sidebar\.noPublishedResults"\)/);
    assert.doesNotMatch(shell, /No published results yet/);
  });
});

describe("settings → projects (2026-12-02 capture)", () => {
  it("routes the nav item to ?section=projects and mounts the panel", () => {
    const layout = readFileSync(new URL("../src/components/workbench/biomni/SettingsLayout.tsx", import.meta.url), "utf8");
    assert.match(layout, /href: "\/settings\?section=projects", labelKey: "settings\.projects"/);
    assert.doesNotMatch(layout, /href: "\/workbench\/projects"/);

    const page = readFileSync(new URL("../src/app/settings/page.tsx", import.meta.url), "utf8");
    assert.match(page, /import \{ ProjectsSettingsPanel \} from "@\/components\/workbench\/biomni\/ProjectsSettingsPanel"/);
    assert.match(page, /section === "projects" \? <ProjectsSettingsPanel projectId=\{project\} \/>/);
  });

  it("keeps the captured list copy identical in both locales", () => {
    const en = MESSAGES.en;
    for (const key of ["settings.projectsIntro", "settings.projectDefault", "settings.projectNoContext"] as const) {
      assert.equal(zh[key], en[key], key + " must not be translated");
    }
    assert.equal(zh["settings.projectNoContext"], "No project context configured");
  });
});

describe("captured app-page top bar", () => {
  it("renders Quick Tasks / Untitled Session via ChatTopbar", () => {
    const page = readFileSync(new URL("../src/app/workbench/apps/[appId]/page.tsx", import.meta.url), "utf8");
    assert.match(page, /import \{ ChatTopbar \}/);
    assert.match(page, /projectName=\{locale === "en" \? "Quick Tasks" : "快捷任务"\}/);
    assert.match(page, /taskTitle=\{locale === "en" \? "Untitled Session" : "未命名会话"\}/);
  });
});
