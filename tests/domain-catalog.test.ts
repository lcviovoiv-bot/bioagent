import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DOMAIN_CATALOG,
  DOMAIN_IDS,
  domainForToolModule,
  domainsForToolModule,
  findDomain,
  isDomainId,
  modulesByDomain,
  navigableDomains,
} from "../src/lib/domains/catalog";

/**
 * biomni 22 个工具模块的权威清单（`biomni/tool/*.py` 主干名）。
 * 抄自 `upstream/biomni`，不是本仓自造 —— 用它当夹具，域目录一旦漏收模块就会红。
 */
const BIOMNI_TOOL_MODULES = [
  "biochemistry", "bioengineering", "bioimaging", "biophysics", "cancer_biology",
  "cell_biology", "database", "genetics", "genomics", "glycoengineering", "immunology",
  "lab_automation", "literature", "microbiology", "molecular_biology", "pathology",
  "pharmacology", "physiology", "protocols", "support_tools", "synthetic_biology",
  "systems_biology",
] as const;

describe("产品域目录", () => {
  it("8 个域，id 与 biomni domains 命名空间一致", () => {
    assert.equal(DOMAIN_IDS.length, 8);
    assert.deepEqual([...DOMAIN_IDS], [
      "omics", "molecular_design", "genome_engineering", "human_genetics",
      "small_molecule", "literature", "explore", "bms_demo",
    ]);
    assert.equal(DOMAIN_CATALOG.length, 8);
  });

  it("每个域都有中英文标签和描述，id 唯一", () => {
    const ids = new Set<string>();
    for (const entry of DOMAIN_CATALOG) {
      assert.ok(entry.label.trim(), `${entry.id} 缺中文标签`);
      assert.ok(entry.labelEn.trim(), `${entry.id} 缺英文标签`);
      assert.ok(entry.description.trim(), `${entry.id} 缺描述`);
      assert.equal(ids.has(entry.id), false, `${entry.id} 重复`);
      ids.add(entry.id);
    }
  });

  it("22 个工具模块全部被显式收录，没有一个是靠兜底才出现的", () => {
    // 注意：`explore` 是兜底域，但它**也显式收录**了一批模块。所以判据不是
    // "结果不等于 explore"，而是"这个模块在某个域的 toolModules 里被写出来过"。
    const explicit = new Set<string>();
    for (const entry of DOMAIN_CATALOG) for (const module of entry.toolModules) explicit.add(module);
    for (const module of BIOMNI_TOOL_MODULES) {
      assert.ok(explicit.has(module), `${module} 没有被任何域显式收录，只能靠兜底`);
      const domain = domainForToolModule(module);
      assert.ok(isDomainId(domain), `${module} 归到了非法域 ${domain}`);
    }
  });

  it("显式收录数与上游模块数对齐（22 个模块，无多收无漏收）", () => {
    const explicit = new Set<string>();
    for (const entry of DOMAIN_CATALOG) for (const module of entry.toolModules) explicit.add(module);
    assert.equal(explicit.size, BIOMNI_TOOL_MODULES.length);
    for (const module of explicit) {
      assert.ok(
        (BIOMNI_TOOL_MODULES as readonly string[]).includes(module),
        `${module} 不在上游模块清单里，可能是拼写错误`,
      );
    }
  });

  it("bms_demo 是策展域，不承接任何工具模块", () => {
    assert.equal(findDomain("bms_demo")?.curated, true);
    assert.deepEqual(findDomain("bms_demo")?.toolModules, []);
    assert.deepEqual(modulesByDomain().bms_demo, []);
    // 任何模块都不会被判进策展域
    for (const module of BIOMNI_TOOL_MODULES) {
      assert.notEqual(domainForToolModule(module), "bms_demo");
    }
  });

  it("跨域模块返回多个域，genetics 同时在组学与遗传学", () => {
    const domains = domainsForToolModule("genetics");
    assert.ok(domains.includes("omics"));
    assert.ok(domains.includes("human_genetics"));
    assert.ok(domains.includes("genome_engineering"));
  });

  it("接受带 .py 后缀与空白的模块名", () => {
    assert.equal(domainForToolModule("genomics.py"), "omics");
    assert.equal(domainForToolModule("  genomics  "), "omics");
  });

  it("未收录的模块兜底到 explore，而不是报错或消失", () => {
    assert.equal(domainForToolModule("some_future_module"), "explore");
    assert.deepEqual(domainsForToolModule("some_future_module"), ["explore"]);
    assert.equal(domainForToolModule(""), "explore");
  });

  it("导航只列有内容的域加策展域，空域不出现", () => {
    const nav = navigableDomains();
    const ids = nav.map((entry) => entry.id);
    assert.ok(ids.includes("bms_demo"), "策展域必须出现");
    assert.ok(ids.includes("omics"));
    assert.equal(ids.length, nav.filter((e) => e.curated || modulesByDomain()[e.id].length > 0).length);
    for (const entry of nav) {
      if (!entry.curated) assert.ok(modulesByDomain()[entry.id].length > 0, `${entry.id} 是空域却进了导航`);
    }
  });

  it("isDomainId 只认枚举内的值", () => {
    assert.equal(isDomainId("omics"), true);
    assert.equal(isDomainId("Omics"), false);
    assert.equal(isDomainId("nope"), false);
    assert.equal(isDomainId(null), false);
    assert.equal(findDomain("nope"), undefined);
  });
});
