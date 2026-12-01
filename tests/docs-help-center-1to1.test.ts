/**
 * Workstream B — Help Center 1:1 Layout, Bilingual 69-Page Content,
 * BioAgent Native Palette & Zero Brand-Leak Regression Suite.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  DOC_NAV_TABS,
  DOC_ORDER,
  DOC_SLUG_ALIASES,
  canonicalDocSlug,
  docNeighbours,
  findDoc,
  type DocNavGroup,
  type DocNavSubgroup,
} from "../src/lib/docs/manifest";
import {
  extractHeadings,
  getDocPage,
  getDocsSearchIndex,
} from "../src/lib/docs/content";
import { parseDocBlocks } from "../src/components/docs/doc-markdown";
import { queryDocsIndex } from "../src/components/docs/docs-search-modal";
import { GET as getLlmsTxt } from "../src/app/docs/llms.txt/route";
import { GET as getLlmsFullTxt } from "../src/app/docs/llms-full.txt/route";

function collectSubgroupSlugs(sub: DocNavSubgroup): string[] {
  const out = [...sub.slugs];
  for (const child of sub.children ?? []) {
    out.push(...collectSubgroupSlugs(child));
  }
  return out;
}

function collectGroupSlugs(groups: DocNavGroup[]): string[] {
  const out: string[] = [];
  for (const group of groups) {
    if (group.slugs) out.push(...group.slugs);
    for (const sub of group.subgroups ?? []) {
      out.push(...collectSubgroupSlugs(sub));
    }
  }
  return out;
}

function listFilesRecursive(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listFilesRecursive(full));
    else out.push(full);
  }
  return out;
}

describe("Help Center 1:1 — Manifest, 3-Tab Isolation & API Metadata", () => {
  it("registers all 69 canonical pages across 3 isolated tabs (36 help + 1 whats-new + 32 api)", () => {
    assert.equal(DOC_ORDER.length, 69);

    const byTab = { help: 0, "whats-new": 0, api: 0 };
    for (const item of DOC_ORDER) {
      byTab[item.tab] += 1;
      assert.ok(findDoc(item.slug), `findDoc missing ${item.slug}`);
      assert.ok(item.title.en.length > 0 && item.title.zh.length > 0);
      assert.ok(item.breadcrumb.en.length > 0 && item.breadcrumb.zh.length > 0);
    }

    assert.equal(byTab.help, 36);
    assert.equal(byTab["whats-new"], 1);
    assert.equal(byTab.api, 32);

    // Every nav item maps to a valid canonical doc and all 69 are reachable from the sidebar tree
    const navSlugs = new Set<string>();
    for (const groups of Object.values(DOC_NAV_TABS)) {
      for (const slug of collectGroupSlugs(groups)) {
        assert.ok(findDoc(slug), `Sidebar references unknown slug: ${slug}`);
        navSlugs.add(slug);
      }
    }
    for (const item of DOC_ORDER) {
      assert.equal(navSlugs.has(item.slug), true, `Canonical slug missing from DOC_NAV_TABS: ${item.slug}`);
    }
  });

  it("includes Team badge on For admins, nested Messages subgroup, and HTTP methods on all 24 API Reference pages", () => {
    const guidesGroup = DOC_NAV_TABS.help.find((g) => g.id === "guides");
    assert.ok(guidesGroup?.subgroups);
    const adminsSub = guidesGroup.subgroups.find((s) => s.id === "for-admins");
    assert.equal(adminsSub?.badge?.en, "Team");

    const apiRefGroup = DOC_NAV_TABS.api.find((g) => g.id === "api-reference");
    assert.ok(apiRefGroup?.subgroups);
    const tasksSub = apiRefGroup.subgroups.find((s) => s.id === "api-tasks");
    assert.ok(tasksSub?.children?.some((c) => c.id === "api-task-messages"));

    const apiRefPages = DOC_ORDER.filter((d) => d.slug.startsWith("api-reference/"));
    assert.equal(apiRefPages.length, 24);
    for (const page of apiRefPages) {
      assert.ok(
        page.method && ["GET", "POST", "PUT", "DELETE", "PATCH"].includes(page.method),
        `Missing valid HTTP method on ${page.slug}`,
      );
      assert.ok(page.endpoint?.startsWith("/"), `Missing endpoint path on ${page.slug}`);
    }
  });

  it("resolves legacy slug aliases and scopes prev/next pagination within the active tab", () => {
    assert.equal(canonicalDocSlug("features/deployment-options"), "deployment-options");
    assert.equal(canonicalDocSlug("features/structure-editing"), "features/chemical-structures");
    assert.equal(canonicalDocSlug("api/recipes/running-a-benchmark"), "api/recipes/batch-analysis");
    assert.equal(Object.keys(DOC_SLUG_ALIASES).length >= 3, true);

    // Last help page must not spill into whats-new or api
    const helpPages = DOC_ORDER.filter((d) => d.tab === "help");
    const lastHelp = helpPages[helpPages.length - 1]!;
    const lastHelpNeighbours = docNeighbours(lastHelp.slug);
    assert.equal(lastHelpNeighbours.next, undefined);
    assert.equal(lastHelpNeighbours.prev?.tab, "help");

    // First API page must not point back to help/whats-new
    const firstApi = DOC_ORDER.find((d) => d.tab === "api")!;
    const firstApiNeighbours = docNeighbours(firstApi.slug);
    assert.equal(firstApiNeighbours.prev, undefined);
    assert.equal(firstApiNeighbours.next?.tab, "api");
  });
});

describe("Help Center 1:1 — Bilingual 69-Page Content Parity & Brand Hygiene", () => {
  it("loads all 69 EN and 69 ZH pages with fallback=false, real content, and zero upstream brand leaks", () => {
    const leakRe = /biomni|phylo|mintcdn|theme=\{null\}/i;
    for (const meta of DOC_ORDER) {
      for (const locale of ["en", "zh"] as const) {
        const page = getDocPage(meta.slug, locale);
        assert.ok(page, `Missing doc page for ${meta.slug} (${locale})`);
        assert.equal(page.fallback, false, `Unexpected fallback for ${meta.slug} (${locale})`);
        assert.ok(
          page.markdown.length >= 400,
          `Doc page ${meta.slug} (${locale}) is suspiciously short (${page.markdown.length} chars)`,
        );
        assert.doesNotMatch(
          page.markdown,
          leakRe,
          `Brand/Mintlify leak detected in ${meta.slug} (${locale})`,
        );
      }
    }
  });

  it("extracts deduplicated h2 and h3 headings for ScrollSpy TOC", () => {
    const page = getDocPage("quickstart", "en");
    assert.ok(page);
    const headings = extractHeadings(page.markdown);
    assert.ok(headings.length >= 6, "quickstart should have multiple TOC headings");
    const uniqueIds = new Set(headings.map((h) => h.id));
    assert.equal(uniqueIds.size, headings.length, "heading IDs must be unique");
  });
});

describe("Help Center 1:1 — Interactive Markdown Parser & Full-Text Search", () => {
  it("parses Cards, Callouts, Accordions, Tabs, Steps, and Markdown code blocks", () => {
    const sample = [
      "> [card] [Get started](/docs/quickstart)",
      ">",
      "> First task walkthrough.",
      "",
      "> [card] [Run a task](/docs/tasks/run-a-task)",
      ">",
      "> Follow progress and steer.",
      "",
      "> [!TIP]",
      ">",
      "> Attach up to 100 files at once.",
      "",
      "> [accordion] How do I cancel?",
      ">",
      "> Click Stop in the task header.",
      "",
      "> [tab] Curl",
      ">",
      "> ```bash",
      "> curl https://api.bioagent.cloud/experimental/projects",
      "> ```",
      "",
      "> [tab] Python",
      ">",
      "> ```python",
      "> print('hello')",
      "> ```",
      "",
      "> [step] Upload data",
      ">",
      "> Drag your CSV into the project.",
      "",
      "```python",
      "x = 42",
      "```",
    ].join("\n");

    const blocks = parseDocBlocks(sample);
    const types = blocks.map((b) => b.type);
    assert.ok(types.includes("cards"), "should parse card group");
    assert.ok(types.includes("callout"), "should parse [!TIP] callout");
    assert.ok(types.includes("accordions"), "should parse accordion group");
    assert.ok(types.includes("tabs"), "should parse tab group");
    assert.ok(types.includes("steps"), "should parse step timeline");
    assert.ok(types.includes("markdown"), "should preserve fenced code block in markdown");

    const cardsBlock = blocks.find((b) => b.type === "cards");
    assert.equal(cardsBlock?.type === "cards" ? cardsBlock.cards.length : 0, 2);

    const tabsBlock = blocks.find((b) => b.type === "tabs");
    assert.equal(tabsBlock?.type === "tabs" ? tabsBlock.items.length : 0, 2);
  });

  it("indexes all 69 pages and returns ranked matches with snippets in EN and ZH", () => {
    const enIndex = getDocsSearchIndex("en");
    const zhIndex = getDocsSearchIndex("zh");
    assert.equal(enIndex.length, 69);
    assert.equal(zhIndex.length, 69);

    const nextflowHits = queryDocsIndex(enIndex, "Nextflow");
    assert.ok(nextflowHits.length > 0);
    assert.equal(nextflowHits[0]?.slug, "features/pipelines");

    const adaptiveHits = queryDocsIndex(enIndex, "Adaptive");
    assert.ok(adaptiveHits.some((h) => h.slug === "features/models-and-compute"));

    const zhHits = queryDocsIndex(zhIndex, "科学复核");
    assert.ok(zhHits.length > 0);
    assert.equal(zhHits[0]?.slug, "features/scientific-review");
  });
});

describe("Help Center 1:1 — AI Discovery Endpoints (/docs/llms.txt & llms-full.txt)", () => {
  it("serves /docs/llms.txt and /docs/llms-full.txt cleanly with all 69 pages and zero leaks", async () => {
    const r1 = await getLlmsTxt();
    assert.equal(r1.status, 200);
    assert.match(r1.headers.get("content-type") ?? "", /text\/plain/i);
    const txt1 = await r1.text();
    assert.match(txt1, /^# BioAgent Help Center/);
    assert.doesNotMatch(txt1, /biomni|phylo/i);
    for (const doc of DOC_ORDER) {
      assert.ok(txt1.includes(`/docs/${doc.slug}`), `llms.txt missing /docs/${doc.slug}`);
    }

    const r2 = await getLlmsFullTxt();
    assert.equal(r2.status, 200);
    const txt2 = await r2.text();
    assert.ok(txt2.length > 250_000, "llms-full.txt should embed full 69-page markdown corpus");
    assert.doesNotMatch(txt2, /biomni|phylo/i);
  });
});

describe("Help Center 1:1 — BioAgent Native Palette & UI Brand Guardrails", () => {
  const FORBIDDEN_HEX = [
    "#eaed69",
    "#e3e64a",
    "#6b6e1a",
    "#d6d96a",
    "#f7f6f2",
    "#efeee6",
    "#fbfaf7",
    "#f0efe9",
    "#d8d5cc",
    "#bdb8ac",
    "#2b2926",
    "#57534e",
    "#6e6961",
  ];

  it("uses BioAgent cool-slate + #4176E6 blue palette and zero Phylo lime/beige hex tokens", () => {
    const globalsCss = readFileSync(path.resolve("src/app/globals.css"), "utf8");
    assert.match(globalsCss, /\.bioagent-docs\s*\{/);
    assert.match(globalsCss, /#4176e6/i);
    assert.match(globalsCss, /#edf3fe/i);

    const filesToCheck = [
      path.resolve("src/app/globals.css"),
      ...listFilesRecursive(path.resolve("src/components/docs")),
      ...listFilesRecursive(path.resolve("src/app/docs")),
    ];

    for (const file of filesToCheck) {
      const content = readFileSync(file, "utf8").toLowerCase();
      for (const hex of FORBIDDEN_HEX) {
        assert.equal(
          content.includes(hex),
          false,
          `Forbidden Phylo palette hex ${hex} found in ${path.relative(process.cwd(), file)}`,
        );
      }
      if (!file.endsWith("globals.css")) {
        assert.doesNotMatch(
          content,
          /biomni|phylo/,
          `Upstream brand string found in ${path.relative(process.cwd(), file)}`,
        );
      }
    }
  });
});
