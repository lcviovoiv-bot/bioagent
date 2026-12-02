import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";

import {
  PROJECT_CONTEXT_MAX,
  PROJECT_INSTRUCTION_COUNT_MAX,
  decodeProjectSettings,
  encodeProjectSettings,
  parseAutoSkillSlugs,
  parseContext,
  parseInstructions,
  parseProjectSettingsPatch,
} from "@/lib/projects/settings";

/**
 * 项目设置三块（Project context / Custom instructions / Auto attached Skills）
 * 的编解码与校验。口径来自 docs.biomni.phylo.bio「Project settings」：
 * 三块都是**有序**配置，建任务时快照，只影响新任务。
 */

describe("project settings decoding", () => {
  it("keeps stored order and degrades corrupt json to empty arrays", () => {
    const rows = decodeProjectSettings({
      context: "小鼠皮层 scRNA-seq",
      customInstructions: '["先给方法","再给代码"]',
      autoSkillSlugs: '["deseq2","go-enrichment"]',
    });
    assert.equal(rows.context, "小鼠皮层 scRNA-seq");
    assert.deepEqual(rows.customInstructions, ["先给方法", "再给代码"]);
    assert.deepEqual(rows.autoSkillSlugs, ["deseq2", "go-enrichment"]);

    // 坏值（半截 JSON / 非数组 / 非字符串元素）一律降级，不把异常抛到界面上。
    assert.deepEqual(decodeProjectSettings({ customInstructions: "[oops" }).customInstructions, []);
    assert.deepEqual(decodeProjectSettings({ autoSkillSlugs: '{"a":1}' }).autoSkillSlugs, []);
    assert.deepEqual(decodeProjectSettings({ customInstructions: '["ok",7]' }).customInstructions, ["ok"]);
    assert.equal(decodeProjectSettings({ context: null }).context, "");
  });

  it("round-trips through encode", () => {
    const encoded = encodeProjectSettings({
      context: "x",
      customInstructions: ["a", "b"],
      autoSkillSlugs: ["skill-one"],
    });
    const decoded = decodeProjectSettings(encoded);
    assert.equal(decoded.context, "x");
    assert.deepEqual(decoded.customInstructions, ["a", "b"]);
    assert.deepEqual(decoded.autoSkillSlugs, ["skill-one"]);
  });
});

describe("project context validation", () => {
  it("normalises line endings and rejects oversize instead of truncating", () => {
    const parsed = parseContext("第一行\r\n第二行  \n\n");
    assert.ok(parsed.ok);
    assert.equal(parsed.value, "第一行\n第二行");

    const tooLong = parseContext("x".repeat(PROJECT_CONTEXT_MAX + 1));
    assert.equal(tooLong.ok, false);
    assert.equal(!tooLong.ok && tooLong.error, "context_too_long");
    assert.equal(parseContext(123).ok, false);
  });
});

describe("custom instructions validation", () => {
  it("drops blank rows and keeps order", () => {
    const parsed = parseInstructions(["先给方法", "   ", "", "再给代码"]);
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.value, ["先给方法", "再给代码"]);
  });

  it("rejects non-string rows and over-long lists", () => {
    assert.equal(parseInstructions(["ok", 3]).ok, false);
    assert.equal(parseInstructions("not-an-array").ok, false);
    const tooMany = Array.from({ length: PROJECT_INSTRUCTION_COUNT_MAX + 1 }, (_, i) => `i${i}`);
    assert.equal(parseInstructions(tooMany).ok, false);
  });
});

describe("auto attached skill validation", () => {
  it("lowercases, de-duplicates and preserves order", () => {
    const parsed = parseAutoSkillSlugs(["DESeq2", "go-enrichment", "deseq2"]);
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.value, ["deseq2", "go-enrichment"]);
  });

  it("rejects slugs that could not match a Skill row", () => {
    for (const bad of ["", "-leading", "has space", "a/b", 12]) {
      assert.equal(parseAutoSkillSlugs([bad]).ok, false, String(bad));
    }
  });
});

describe("patch parsing", () => {
  it("only carries the fields the caller actually sent", () => {
    const parsed = parseProjectSettingsPatch({ context: "only context" });
    assert.ok(parsed.ok);
    assert.deepEqual(Object.keys(parsed.value), ["context"]);

    const second = parseProjectSettingsPatch({ customInstructions: ["a"] });
    assert.ok(second.ok);
    assert.deepEqual(Object.keys(second.value), ["customInstructions"]);

    const none = parseProjectSettingsPatch({});
    assert.ok(none.ok);
    assert.deepEqual(none.value, {});
  });

  it("surfaces the failing field's own code", () => {
    const parsed = parseProjectSettingsPatch({ autoSkillSlugs: ["Not A Slug"] });
    assert.equal(parsed.ok, false);
    assert.equal(!parsed.ok && parsed.error, "skill_slug_invalid");
    assert.equal(parseProjectSettingsPatch(null).ok, false);
  });
});

describe("settings → projects wiring", () => {
  const read = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

  it("passes the selected project from the query string into the panel", () => {
    const page = read("src/app/settings/page.tsx");
    assert.match(page, /searchParams: Promise<\{ section\?: string; project\?: string \}>/);
    assert.match(page, /section === "projects" \? <ProjectsSettingsPanel projectId=\{project\} \/>/);
  });

  it("renders the three captured blocks in the documented order", () => {
    const panel = read("src/components/workbench/biomni/ProjectsSettingsPanel.tsx");
    const contextAt = panel.indexOf('t("settings.projectContext")');
    const instructionsAt = panel.indexOf('t("settings.projectInstructions")');
    const skillsAt = panel.indexOf('t("settings.projectAutoSkills")');
    assert.ok(contextAt > 0 && instructionsAt > contextAt && skillsAt > instructionsAt);
    assert.match(panel, /settings\.projectSnapshotNote/);
    assert.match(panel, /\/settings\?section=projects&project=/);
  });

  it("persists each block through PATCH and snapshots it when a task is created", () => {
    const route = read("src/app/api/projects/[id]/route.ts");
    assert.match(route, /parseProjectSettingsPatch\(body\)/);
    assert.match(route, /canManageProject\(access\.role\)/);

    const create = read("src/app/api/conversations/route.ts");
    assert.match(create, /options\.project_settings = projectSettingsSnapshot/);
    assert.match(create, /capturedAt: new Date\(\)\.toISOString\(\)/);
  });
});
