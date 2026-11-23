import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { AtlasView } from "../src/components/workbench/biomni/AtlasView";
import { ATLAS, MJFF, MJFF_FILTERS, MJFF_PANEL_GROUPS, MJFF_POINTS, ATLAS_PANEL } from "../src/components/workbench/biomni/atlas/app-data";
import { withAppRouter } from "./support/app-router-stub";

const appRoot = new URL("../", import.meta.url);
const bundle = (app: "atlas" | "mjff", file: string) =>
  readFileSync(new URL(`../public/bioagent-apps/${app}/${file}`, import.meta.url), "utf8");

// AtlasView 内部渲染 AppChatColumn，后者调 useRouter()。纯 renderToStaticMarkup
// 没有 app router context，会抛 "invariant expected app router to be mounted"。
const atlasHtml = () => renderToStaticMarkup(withAppRouter(<AtlasView appId="target-atlas" />));
const mjffHtml = () => renderToStaticMarkup(withAppRouter(<AtlasView appId="mjff" />));

test("Target Atlas app page embeds the captured upstream bundle in the app iframe", () => {
  const html = atlasHtml();
  // shell top bar + chat column（开场白随 app 壳中文化，措辞对应捕获页的英文原文）
  assert.match(html, /欢迎使用 Target Atlas（beta）：先从疾病菜单里选一个疾病，然后：/);
  assert.match(html, /筛选与重排：按任意证据列筛选、排序，或调整列权重，改变各因素的分量。/);
  assert.match(html, /2×2 视图对比：任选两个证据维度，在所有靶点上做对比。/);
  assert.match(html, /打开靶点：查看该评分背后的证据，再进入完整档案。/);
  assert.match(html, /问 BioAgent：就任意档案对话/);
  assert.match(html, /让 BioAgent 创建技能，把可复用流程保存下来/);
  assert.match(html, /问我任何问题\.\.\./);
  // Auto 开关已随自动模式一并退役，composer 只剩一个模式标签。
  assert.doesNotMatch(html, /aria-label="自动"/);
  assert.match(html, /Max/);
  // app panel chrome
  assert.match(html, /Target Atlas \(beta\)/);
  assert.match(html, /Target Atlas \| Alzheimer&#x27;s Disease/);
  // production iframe contract (title, src, class)
  assert.match(html, /<iframe[^>]*title="Target Atlas \(beta\)"/);
  assert.match(html, /<iframe[^>]*data-app-src="\/bioagent-apps\/atlas\/index\.html"/);
  assert.match(html, /<iframe[^>]*class="h-full w-full border-0 bg-white"/);
  assert.equal((html.match(/<iframe/g) || []).length, 1);
  // the app surface is the bundle, not a duplicated React dashboard
  assert.doesNotMatch(html, /Target Atlas is in beta\./);
  assert.doesNotMatch(html, /Reset to defaults/);
  assert.doesNotMatch(html, /演示数据/);
});

test("MJFF app page embeds the captured upstream bundle in the app iframe", () => {
  const html = mjffHtml();
  assert.match(html, /欢迎使用 MJFF 靶点到疗法（T2T）帕金森图谱。你可以：/);
  assert.match(html, /问 BioAgent：就任意档案对话/);
  assert.match(html, /MJFF T2T Parkinson/);
  assert.match(html, /Parkinson&#x27;s Disease Therapeutic Target Prioritization \| Michael J\. Fox Foundation/);
  assert.match(html, /<iframe[^>]*title="MJFF T2T Parkinson&#x27;s Atlas"/);
  assert.match(html, /<iframe[^>]*data-app-src="\/bioagent-apps\/mjff\/index\.html"/);
  assert.match(html, /<iframe[^>]*class="h-full w-full border-0 bg-white"/);
  assert.equal((html.match(/<iframe/g) || []).length, 1);
  assert.doesNotMatch(html, /Search targets or synonyms/);
  assert.doesNotMatch(html, /Point colour — therapeutic direction/);
});

test("the app route keeps the captured top bar, bundle CSS and the production title", () => {
  const page = readFileSync(new URL("../src/app/workbench/apps/[appId]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /import \{ ChatTopbar \}/);
  // 顶部栏文案已按 locale 切换：默认（zh）读「快捷任务 / 未命名会话」，
  // en 才读捕获页面的 "Quick Tasks / Untitled Session"。
  assert.match(page, /projectName=\{locale === "en" \? "Quick Tasks" : "快捷任务"\}/);
  assert.match(page, /taskTitle=\{locale === "en" \? "Untitled Session" : "未命名会话"\}/);
  assert.match(page, /atlas-app\.css/);
  assert.match(page, /mjff-app\.css/);
  assert.match(page, /title: \{ absolute: "应用" \}/);
  assert.doesNotMatch(page, /搴旂敤/);
});

test("the captured app bundles required by both iframes ship with the page", () => {
  for (const app of ["atlas", "mjff"] as const) {
    const index = bundle(app, "index.html");
    assert.match(index, /<div id="root"><\/div>/);
    assert.match(index, /phylo-app-command/);
    assert.match(index, /phylo-app-request|app\.setViewState/);
    const entries = JSON.parse(bundle(app, "app-query-data.json"));
    assert.ok(Array.isArray(entries) && entries.length > 0, app + " app query snapshot");
    assert.ok(entries.every((entry: { sql?: unknown; data?: unknown }) => typeof entry.sql === "string" && "data" in entry));
  }
  assert.match(bundle("atlas", "index.html"), /<title>Target Atlas<\/title>/);
  assert.match(bundle("mjff", "index.html"), /<title>Parkinson&#x27;s Disease Therapeutic Target Prioritization \| Michael J\. Fox Foundation<\/title>|Parkinson's Disease Therapeutic Target Prioritization/);
  assert.ok(existsSync(new URL("../public/bioagent-apps/atlas/index-ClxJF_0i.js", import.meta.url)));
  assert.ok(existsSync(new URL("../public/bioagent-apps/atlas/style-DMVSIxvf.css", import.meta.url)));
  assert.ok(existsSync(new URL("../public/bioagent-apps/mjff/index-C9LEtb-p.js", import.meta.url)));
});

test("Target Atlas source-file links and empty/error states live in the captured snapshot and bundle", () => {
  const snapshot = bundle("atlas", "app-query-data.json");
  // PSEN1 profile source-file links captured from the reference product.
  assert.match(snapshot, /Mathys\/Boix\/Akay 2024 source file/);
  assert.match(snapshot, /Mathys lab ROSMAP 2023 source file/);
  assert.match(snapshot, /https:\/\/personal\.broadinstitute\.org\/cboix\/multiregion\/DEGs\/AD_DEGs\/aggregated_fullset\.Oli_Oli\.tsv\.gz/);
  assert.match(snapshot, /https:\/\/raw\.githubusercontent\.com\/mathyslab7\/ROSMAP_snRNAseq_PFC\/main\/Results\/Differential_gene_expression_analysis\/tangles\/Oli_tangles\.csv/);
  // Empty and error states rendered by the app itself.
  assert.match(bundle("atlas", "index-ClxJF_0i.js"), /No source-called significant DEG row was found/);
  assert.match(bundle("atlas", "index-ClxJF_0i.js"), /This page could not be loaded/);
  assert.match(bundle("atlas", "index-ClxJF_0i.js"), /The data could not be loaded\. Try again\./);
  assert.match(bundle("mjff", "index-C9LEtb-p.js"), /The data could not be loaded\./);
});

test("unknown app ids keep the licensed payload dashboard state", () => {
  const html = renderToStaticMarkup(<AtlasView appId="some-other-app" />);
  assert.match(html, /靶点图谱/);
  assert.match(html, /正在校验数据来源与授权/);
});

test("offline fallback data keeps the captured column/row counts", () => {
  assert.equal(ATLAS.columns.length, 33);
  assert.equal(ATLAS.rows.length, 147);
  assert.equal(ATLAS.rows[0].target, "APP");
  assert.equal(ATLAS.rows[0].score, "0.87");
  assert.deepEqual(
    ATLAS_PANEL.pillars.map((pillar: { name: string }) => pillar.name),
    ["Genetics", "Literature", "Expression", "Clinical"],
  );
  assert.equal(MJFF.rows.length, 229);
  assert.equal(MJFF.columns.length, 25);
  assert.equal(MJFF.rows[0].target, "TMEM175");
  assert.equal(MJFF_POINTS.length, 229);
  assert.deepEqual(
    MJFF_PANEL_GROUPS.map((group: { source: string }) => group.source),
    ["T2T", "T2T", "T2T", "T2T", "T2T", "Biomni Agent", "Biomni Agent", "Biomni Agent"],
  );
  assert.deepEqual(MJFF_FILTERS.map((filter: { label: string }) => filter.label), [
    "Target Selection:",
    "Pathway:",
    "Genetic Variant:",
    "Drug Class:",
    "Discovery Group:",
    "Disease Modifying:",
    "Symptom:",
    "Direction:",
  ]);
});
