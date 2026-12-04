/**
 * 配置对齐的「接线」测试：证明上游键名不只是被解析，而是真的改变了行为。
 *
 * 三个接点：
 *   1. BIOMNI_TIMEOUT_SECONDS → 内核 / worker 的单次代码执行超时（上游默认 600s）。
 *   2. BIOMNI_COMMERCIAL_MODE → 数据湖目录从 76 项收到 41 项（上游 env_desc_cm.py）。
 *   3. 上游 llm.py 的 max_tokens=8192 → 未显式配置时的生成上限。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { kernelA1Config } from "../src/lib/agent/biomni/a1-kernel-transport";
import { biomniDataLakeCatalog, biomniUpstreamDataLakeCatalog } from "../src/lib/agent/biomni/data-lake";
import { resolveLlmConfig } from "../src/lib/agent/llm-client";

const TOKEN = "k".repeat(40);
const kernelEnv = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({
  BIOMNI_A1_KERNEL_URL: "http://127.0.0.1:9",
  BIOMNI_A1_KERNEL_TOKEN: TOKEN,
  ...extra,
});

describe("BIOMNI_TIMEOUT_SECONDS drives the execution timeout", () => {
  it("defaults to upstream's 600s when no product override is set", () => {
    assert.equal(kernelA1Config(kernelEnv())?.timeoutMs, 600_000);
  });

  it("honours BIOMNI_TIMEOUT_SECONDS", () => {
    assert.equal(kernelA1Config(kernelEnv({ BIOMNI_TIMEOUT_SECONDS: "1200" }))?.timeoutMs, 1_200_000);
  });

  it("lets the existing ms-level product overrides win", () => {
    const env = kernelEnv({ BIOMNI_TIMEOUT_SECONDS: "1200", BIOMNI_A1_KERNEL_TIMEOUT_MS: "45000" });
    assert.equal(kernelA1Config(env)?.timeoutMs, 45_000);
  });
});

describe("BIOMNI_COMMERCIAL_MODE switches the lake catalog", () => {
  // 只数上游 env_desc.py 的条目：平台补充项（data-lake-platform-supplement.json，5 条）
  // 不参与上游 1:1 parity，确认它们在生效目录里但仍然可分账。
  it("keeps the full upstream list (76) when commercial mode is off", () => {
    const catalog = biomniUpstreamDataLakeCatalog({});
    assert.equal(catalog.length, 76);
    // 完整清单里必须还能看到非商用资源，否则「关」等于没关。
    assert.ok(catalog.some((entry) => entry.id === "DisGeNET.parquet"));
    assert.ok(catalog.some((entry) => entry.id === "omim.parquet"));
    // 生效目录 = 上游 76 + 平台补充 5。
    assert.equal(biomniDataLakeCatalog({}).length, 81);
  });

  it("drops exactly the 35 entries upstream excludes in commercial mode", () => {
    const catalog = biomniUpstreamDataLakeCatalog({ BIOMNI_COMMERCIAL_MODE: "true" });
    assert.equal(catalog.length, 41);
    // 逐条核对上游 env_desc_cm.py 与 env_desc.py 的差集代表项。
    for (const id of [
      "BindingDB_All_202409.tsv",
      "DisGeNET.parquet",
      "omim.parquet",
      "miRDB_v6.0_results.parquet",
      "msigdb_human_h_hallmark_geneset.parquet",
      "evebio_assay_table.csv",
      "ddinter_antineoplastic.csv",
    ]) {
      assert.equal(catalog.some((entry) => entry.id === id), false, id + " must be excluded");
    }
    // 商用许可内的资源不能被误删。
    assert.ok(catalog.some((entry) => entry.id === "affinity_capture-ms.parquet"));
    // 平台补充项同样受商用过滤：DDInter 归并表被排除，其余 4 条保留。
    const merged = biomniDataLakeCatalog({ BIOMNI_COMMERCIAL_MODE: "true" });
    assert.equal(merged.length, 45);
    assert.equal(merged.some((entry) => entry.id === "ddinter_2.0_all_interactions.csv"), false);
    assert.ok(merged.some((entry) => entry.id === "archs4/human_gene_v2.latest.h5"));
  });
});

describe("upstream max_tokens default", () => {
  it("sets 8192 for Anthropic like upstream llm.py, and lets env override it", () => {
    const base = { BIOMNI_LLM: "claude-sonnet-4-5", ANTHROPIC_API_KEY: "sk-test" };
    assert.equal(resolveLlmConfig({ ...base }).maxOutputTokens, 8192);
    assert.equal(resolveLlmConfig({ ...base, LLM_MAX_OUTPUT_TOKENS: "2048" }).maxOutputTokens, 2048);
  });

  it("does not invent a cap for a plain OpenAI profile", () => {
    const config = resolveLlmConfig({ BIOMNI_LLM: "gpt-4o", BIOMNI_SOURCE: "OpenAI", OPENAI_API_KEY: "sk-test" });
    assert.equal(config.maxOutputTokens, undefined);
  });
});
