import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { FAQ_ITEMS } from "../src/lib/geo/faq";
import {
  ENGLISH_ENTITY,
  META_DESCRIPTION,
  META_TITLE,
  THIRD_PARTY_LINKS,
  THIRD_PARTY_X_PROFILE,
  TRIPLE_BINDING,
} from "../src/lib/geo/facts";
import { loadStage1RealSkus } from "../src/lib/geo/public-skus";

const root = process.cwd();

function read(path: string) {
  return readFileSync(join(root, path), "utf8");
}

const BINDING = "湖南研域科技有限公司 · 智生云算（BioAgent） · https://bioagent.cloud/";
const SAVINGS = "省时、省力、省经费";
const FLOW = "一键式全流程";

describe("GEO public facts", () => {
  it("keeps the triple binding and English entity stable", () => {
    assert.equal(TRIPLE_BINDING, BINDING);
    assert.match(ENGLISH_ENTITY, /BioAgent/);
    assert.match(ENGLISH_ENTITY, /湖南研域科技有限公司/);
    assert.match(ENGLISH_ENTITY, /https:\/\/bioagent\.cloud\//);
  });

  it("weaves savings and one-click flow into public copy and metadata", () => {
    assert.match(META_TITLE, /智生云算/);
    assert.match(META_TITLE, /BioAgent/);
    assert.match(META_TITLE, new RegExp(FLOW));
    assert.match(META_DESCRIPTION, /AI 智能体/);
    // Retired: nothing is frozen after a confirmation step any more; the budget
    // is frozen when the task is submitted.
    assert.match(META_DESCRIPTION, /按预算冻结积分/);
    assert.doesNotMatch(META_DESCRIPTION, /确认后预冻结/);
    assert.match(META_DESCRIPTION, /天河/);
    assert.match(META_DESCRIPTION, new RegExp(SAVINGS));
    assert.match(META_DESCRIPTION, new RegExp(FLOW));
    for (const file of ["src/app/faq/page.tsx", "src/app/capabilities/page.tsx", "public/llms.txt"]) {
      const text = read(file);
      assert.match(text, new RegExp(SAVINGS), file);
      assert.match(text, new RegExp(FLOW), file);
    }
    const layout = read("src/components/layout/public-site.tsx");
    assert.match(layout, /<AuthNav home=\{current === "home"\}/);
    assert.match(read("src/components/layout/auth-nav.tsx"), /href=\{home \? "#signin" : "\/login"\}/);
    // 页脚已拆成三个分区导航，每个分区都必须有自己的无障碍名；单一的
    // `aria-label="页脚"` 已不存在，按分区逐个断言，避免结构回退成无名导航。
    for (const section of ["页脚产品", "页脚资源", "页脚合规"]) {
      assert.match(layout, new RegExp(`aria-label="${section}"`), section);
    }
    for (const file of ["src/app/faq/page.tsx", "src/app/capabilities/page.tsx"]) {
      assert.match(read(file), /<PublicSite/);
    }
  });

  it("retires the standalone about page in favour of the docs introduction", () => {
    assert.equal(existsSync(join(root, "src/app/about/page.tsx")), false);
    const config = read("next.config.ts");
    assert.match(config, /source:\s*"\/about",\s*destination:\s*"\/docs\/introduction"/);
    assert.match(read("src/components/layout/public-site.tsx"), /href: "\/docs\/introduction"/);
  });

  it("lists the same third-party seed URLs on llms.txt", () => {
    const llms = read("public/llms.txt");
    const jsonld = read("src/lib/geo/jsonld.ts");
    assert.match(llms, /## 第三方引用 \/ Third-party/);
    assert.match(jsonld, /sameAs: \[THIRD_PARTY_X_PROFILE\]/);
    assert.doesNotMatch(jsonld, /mp\.weixin\.qq\.com|status\/2108434708518560096/);
    assert.equal(THIRD_PARTY_X_PROFILE, "https://x.com/BioAgentDaily");
    assert.equal(
      THIRD_PARTY_LINKS.find((item) => item.url === THIRD_PARTY_X_PROFILE)?.url,
      THIRD_PARTY_X_PROFILE,
    );
    for (const item of THIRD_PARTY_LINKS) {
      assert.match(llms, new RegExp(`${item.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: ${item.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    }
  });

  it("does not invent funding or user-count claims", () => {
    const blob = ["src/app/faq/page.tsx", "src/app/capabilities/page.tsx", "public/llms.txt"]
      .map(read)
      .join("\n");
    assert.doesNotMatch(blob, /融资|万用户|用户量/);
  });
});

describe("GEO crawler files", () => {
  it("does not publish the former registry host", () => {
    for (const file of [
      "src/lib/geo/facts.ts",
      "src/lib/geo/jsonld.ts",
      "src/app/layout.tsx",
      "src/app/sitemap.ts",
      "public/robots.txt",
      "public/llms.txt",
    ]) {
      assert.doesNotMatch(read(file), /biomni\.online/, file);
    }
  });

  it("robots.txt allows public pages, blocks private paths, and points at the sitemap", () => {
    const robots = read("public/robots.txt");
    assert.match(robots, /Sitemap: https:\/\/bioagent\.cloud\/sitemap\.xml/);
    for (const path of ["/api/", "/ops/", "/wallet", "/jobs", "/invoices", "/account", "/workbench"]) {
      assert.match(robots, new RegExp(`Disallow: ${path.replace("/", "\\/")}`));
    }
    assert.doesNotMatch(robots, /Disallow: \/$/);
  });

  it("sitemap lists the public URLs and no retired about page", () => {
    const source = read("src/app/sitemap.ts");
    assert.match(source, /\/docs\/introduction/);
    assert.doesNotMatch(source, /\/about/);
    assert.match(source, /\/faq/);
    assert.match(source, /\/capabilities/);
    assert.doesNotMatch(source, /\/api\/|\/wallet|\/jobs|\/workbench/);
  });
});

describe("public capability catalog", () => {
  it("publishes stage-1 real SKUs and drops stubs", () => {
    const markdown = read("docs/sku-capability-matrix.md");
    const skus = loadStage1RealSkus();
    const ids = new Set(skus.map((sku) => sku.id));
    let expected = 0;
    for (const line of markdown.split("\n")) {
      if (!line.startsWith("|")) continue;
      const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
      const id = cells[0] ?? "";
      if (!id || id === "id" || id.startsWith("-")) continue;
      const stage = cells[2];
      const runner = cells[4];
      const location = cells[3] ?? "";
      if (stage === "1" && runner === "real") {
        expected += 1;
        assert.equal(ids.has(id), true, id);
        assert.equal(location.includes("已上线"), true, id);
      } else {
        assert.equal(ids.has(id), false, id);
        assert.equal(location.includes("已上线"), false, id);
      }
    }
    assert.equal(skus.length, expected);
    assert.equal(ids.size, skus.length);
    for (const id of ["biomni-v1", "bulk-rnaseq-v1", "bulk-rnaseq-fastq-v1", "plot-agent-v1"]) {
      const sku = skus.find((item) => item.id === id);
      assert.ok(sku, id);
      assert.equal(sku?.live, true, id);
      assert.match(sku?.name ?? "", /\S/);
    }
    const newlyLive = [
      "bulk-bridge-v1",
      "cell-comm-v1",
      "flow-cyto-v1",
      "multiomics-grn-v1",
      "proteomics-v1",
      "scrna-seq-v1",
      "trajectory-v1",
      "crispr-edit-v1",
      "enrichment-v1",
      "enzyme-kinetics-v1",
      "glycoengineering-v1",
      "immunology-assay-v1",
      "molbio-clone-v1",
      "physiology-v1",
      "plot-pro-v1",
      "tf-motif-v1",
      "sc-annotation-v1",
      "sc-batch-v1",
      "spatial-tx-v1",
      "spatial-neighbors-v1",
      "spatial-stats-v1",
      "spatial-domains-v1",
      "spatial-comm-v1",
      "tcr-bcr-v1",
      "metagenome-v1",
      "tumor-mut-pack-v1",
      "bacterial-genome-v1",
      "cell-free-tx-v1",
      "perturb-seq-v1",
      "longread-v1",
      "gwas-v1",
      "heritability-v1",
      "protocols-lookup-v1",
      "fba-metabolic-v1",
      "synbio-circuit-v1",
      "bioengineering-v1",
      "lab-liquid-handler-v1",
      "pathology-image-v1",
    ];
    for (const id of newlyLive) {
      assert.equal(skus.find((item) => item.id === id)?.live, true, id);
    }
    for (const sku of skus) assert.equal(sku.live, true, sku.id);
    const bannedVenue = /生产机|不占天河|本地算力|自建集群|应用服务器/;
    for (const sku of skus) {
      assert.match(sku.summary, /\S/);
      assert.equal(sku.place, "国家超算长沙（天河）");
      assert.match(sku.summary, /国家超算长沙（天河）/);
      assert.doesNotMatch(sku.summary, bannedVenue, sku.id);
    }
    for (const id of ["chipseq-v1", "atac-bulk-v1", "mirna-seq-v1", "methylation-v1"]) {
      const sku = skus.find((item) => item.id === id);
      assert.ok(sku, id);
      assert.equal(sku?.place, "国家超算长沙（天河）", id);
    }
    for (const id of ["infercnv-v1", "hic-v1", "scatac-multiome-v1", "spatial-agent-v1"]) {
      const sku = skus.find((item) => item.id === id);
      assert.ok(sku, id);
      assert.equal(sku?.live, true, id);
      assert.equal(sku?.place, "国家超算长沙（天河）", id);
    }
    for (const id of ["wgs-v1", "wes-v1"]) {
      const sku = skus.find((item) => item.id === id);
      assert.ok(sku, id);
      assert.equal(sku?.live, true, id);
      assert.match(sku?.summary ?? "", /已呼叫|VCF/, id);
    }
    for (const id of ["literature-search-v1", "database-query-v1", "structure-query-v1", "pharmacology-admet-v1"]) {
      const sku = skus.find((item) => item.id === id);
      assert.ok(sku, id);
      assert.match(sku?.summary ?? "", /不提交到国家超算长沙（天河）/, id);
      assert.match(sku?.summary ?? "", /外网/, id);
    }
    const page = read("src/app/capabilities/page.tsx");
    assert.doesNotMatch(page, /hic-v1|chipseq-v1|wgs-v1|wes-v1|Hi-C|ChIP/);
    assert.match(page, /国家超算长沙（天河）/);
  });

  it("does not describe analysis as running on a production machine", () => {
    const bannedVenue = /生产机|不占天河|本地算力|自建集群|应用服务器/;
    for (const file of [
      "src/app/faq/page.tsx",
      "src/app/capabilities/page.tsx",
      "src/lib/geo/faq.ts",
      "src/lib/geo/facts.ts",
      "src/lib/geo/public-skus.ts",
      "public/llms.txt",
    ]) {
      const text = read(file);
      assert.doesNotMatch(text, bannedVenue, file);
      assert.match(text, /国家超算长沙（天河）/, file);
    }
    const tianhe = FAQ_ITEMS.find((item) => item.question.includes("天河"));
    assert.match(tianhe?.answer ?? "", /调度到国家超算长沙（天河）执行/);
    assert.doesNotMatch(tianhe?.answer ?? "", bannedVenue);
    const catalog = FAQ_ITEMS.find((item) => item.question === "现在哪些分析可以跑？");
    assert.match(catalog?.answer ?? "", /每一条都标明已上线/);
    assert.doesNotMatch(catalog?.answer ?? "", /标明已上线的包括/);
  });
});
