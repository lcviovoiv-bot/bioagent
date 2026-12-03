import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (p: string) => readFileSync(resolve(p), "utf8");

describe("Wave 3G Biomni 1:1 UI parity & missing routes", () => {
  it("provides /projects/new and /projects routes matching Biomni Lab project creation", () => {
    assert.ok(existsSync(resolve("src/app/projects/new/page.tsx")));
    assert.ok(existsSync(resolve("src/app/projects/page.tsx")));
    const newProj = read("src/app/projects/new/page.tsx");
    assert.match(newProj, /CreateProjectView/);
    assert.match(newProj, /BioAgentShell/);
  });

  it("provides /docs/whats-new and 3-tab Help Center shell matching docs.biomni.phylo.bio", () => {
    assert.ok(existsSync(resolve("src/app/docs/whats-new/page.tsx")));
    const whatsNew = read("src/app/docs/whats-new/page.tsx");
    assert.match(whatsNew, /nov-23-2026/);
    assert.match(whatsNew, /Adaptive/);
    assert.match(whatsNew, /Target Atlas/);
    const shell = read("src/components/docs/docs-shell.tsx");
    assert.match(shell, /whats-new/);
    assert.match(shell, /帮助中心/);
    assert.match(shell, /更新日志/);
    const docsPage = read("src/app/docs/[[...slug]]/page.tsx");
    assert.match(docsPage, /choose-a-path/);
    assert.match(docsPage, /browse-by-topic/);
    assert.match(docsPage, /deployment-options/);
  });

  it("removes Phylo branding from WhatsNewView and links to /docs/whats-new", () => {
    const view = read("src/components/workbench/biomni/WhatsNewView.tsx");
    assert.doesNotMatch(view, /\bPhylo\b/);
    assert.match(view, /href="\/docs\/whats-new"/);
  });

  it("upgrades /pricing to 4-column Free/Pro/Team/Enterprise layout with bottom CTA banner", () => {
    const pricing = read("src/app/pricing/page.tsx");
    assert.match(pricing, /lg:grid-cols-4/);
    assert.match(pricing, /name: "企业"/);
    assert.match(pricing, /name: "Enterprise"/);
    assert.match(pricing, /限时优惠/);
    assert.match(pricing, /EditorialCtaBanner/);
  });

  it("upgrades /enterprise with interactive value-chain deck and Agentic Decision Apps showcase", () => {
    const ent = read("src/app/enterprise/page.tsx");
    assert.match(ent, /EnterpriseValueChain/);
    assert.match(ent, /EnterpriseDecisionApps/);
    const showcase = read("src/components/marketing/enterprise-showcase.tsx");
    assert.match(showcase, /Target Atlas/);
    assert.match(showcase, /\/workbench\/apps\/target-atlas/);
  });

  it("upgrades /use-cases with interactive domain filters and mini-workbench visual preview cards", () => {
    const uc = read("src/app/use-cases/page.tsx");
    assert.match(uc, /UseCaseGallery/);
    const gallery = read("src/components/marketing/use-case-gallery.tsx");
    assert.match(gallery, /MiniScientificPlot/);
    assert.match(gallery, /BioAgent Workspace/);
  });
});
