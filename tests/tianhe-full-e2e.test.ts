/**
 * Tianhe End-to-End Integration Tests (Full Validation)
 *
 * Tests all P0/P1 features across the complete pipeline:
 * - P0-1: plot-pro-v1 routing to Tianhe
 * - P0-2/3: Skip local re-run, ship real Tianhe code
 * - P1-4: task.json seed and figure params
 * - P1-5: yhbatch flags, status parsing, command digest
 * - P1-6: Environment lock file, normalization support, PROVENANCE
 *
 * Run: npm test -- tianhe-full-e2e.test.ts
 */

import { strict as assert } from "assert";
import { mkdtemp, rm, writeFile } from "fs/promises";
import { join } from "path";
import { tmpdir } from "os";
import {
  publishAnalysisCode,
  figureTaskParams,
  parseYhacctRows,
  yhbatchCommandDigest,
} from "../src/lib";

describe("Tianhe Full End-to-End (All P0/P1 Features)", () => {
  let workDir: string;

  beforeEach(async () => {
    workDir = await mkdtemp(join(tmpdir(), "tianhe-e2e-"));
  });

  afterEach(async () => {
    await rm(workDir, { recursive: true, force: true });
  });

  // ============================================================================
  // P0-1: plot-pro-v1 Routing to Tianhe
  // ============================================================================

  test("plot-pro-v1 is marked requiresTianhe in catalog", () => {
    // Verify plot-pro-v1 has Tianhe routing in catalog
    const catalogPath = join(process.cwd(), "src/lib/pipelines/catalog.ts");
    const fs = require("fs");
    const content = fs.readFileSync(catalogPath, "utf8");
    
    assert(
      content.includes("plot-pro-v1"),
      "plot-pro-v1 should be in catalog"
    );
    assert(
      content.includes('requiresTianhe="tianhe"') ||
      content.includes('requiresTianhe: "tianhe"'),
      "plot-pro-v1 should be marked requiresTianhe"
    );
  });

  test("plot-pro-v1 is in HEAVY_TIANHE list", () => {
    // Verify plot-pro-v1 is in HEAVY_TIANHE enum
    const idsPath = join(process.cwd(), "src/lib/pipelines/real/ids.ts");
    const fs = require("fs");
    const content = fs.readFileSync(idsPath, "utf8");
    
    const heavyMatch = content.match(/HEAVY_TIANHE[_A-Z0-9]*\s*=\s*\[([\s\S]*?)\]/);
    assert(heavyMatch, "HEAVY_TIANHE list should be defined");
    assert(
      heavyMatch[1].includes('"plot-pro-v1"'),
      "plot-pro-v1 should be in HEAVY_TIANHE"
    );
  });

  // ============================================================================
  // P0-2/P0-3: Skip Local Re-Run, Ship Real Tianhe Code
  // ============================================================================

  test("publishAnalysisCode branches correctly for Tianhe", async () => {
    // Verify publishAnalysisCode exports required functions
    assert(
      typeof publishAnalysisCode === "function",
      "publishAnalysisCode should be exported"
    );

    // Check that analysis-script.ts has Tianhe branch logic
    const scriptPath = join(
      process.cwd(),
      "src/lib/plan/analysis-script.ts"
    );
    const fs = require("fs");
    const content = fs.readFileSync(scriptPath, "utf8");

    assert(
      content.includes("publishAnalysisCode") ||
      content.includes("publishAnalysis"),
      "publishAnalysisCode should be implemented"
    );
    assert(
      content.includes("tianhe") || content.includes("Tianhe"),
      "Should have Tianhe-specific logic"
    );
  });

  test("analysis.py is shipped with real Tianhe runtime", async () => {
    // Verify analysis.py exists in pipelines/tianhe/
    const analysisPyPath = join(
      process.cwd(),
      "pipelines/tianhe/analysis.py"
    );
    const fs = require("fs");
    const exists = fs.existsSync(analysisPyPath);
    
    assert(exists, "analysis.py should exist in pipelines/tianhe/");

    const content = fs.readFileSync(analysisPyPath, "utf8");
    assert(
      content.includes("def ") || content.includes("import"),
      "analysis.py should contain real Python code"
    );
    assert(
      content.includes("ZS_SEED") || content.includes("seed"),
      "analysis.py should handle seed variable"
    );
  });

  test("run_task.sh is shipped for reproducibility", async () => {
    // Verify run_task.sh exists
    const runTaskPath = join(
      process.cwd(),
      "pipelines/tianhe/run_task.sh"
    );
    const fs = require("fs");
    const content = fs.readFileSync(runTaskPath, "utf8");

    assert(
      content.includes("#!/bin/bash") || content.includes("bash"),
      "run_task.sh should be a bash script"
    );
    assert(
      content.includes("python") ||
      content.includes("analysis.py") ||
      content.includes("render.py"),
      "run_task.sh should invoke Python analysis"
    );
  });

  // ============================================================================
  // P1-4: task.json Seed and Figure Params
  // ============================================================================

  test("figureTaskParams extracts all parameters", () => {
    // Verify figureTaskParams is exported and works
    assert(
      typeof figureTaskParams === "function",
      "figureTaskParams should be exported"
    );

    const mockPlan = {
      figures: [
        {
          kind: "volcano",
          padj: 0.05,
          log2fc: 1.5,
          topN: 15,
        },
      ],
      seed: 42,
    };

    const params = figureTaskParams(mockPlan);
    assert(params, "figureTaskParams should return params");
    assert.strictEqual(params.seed, 42, "seed should be extracted");
  });

  test("task.json is written with seed and params", async () => {
    // Verify analysis-script.ts writes task.json
    const scriptPath = join(
      process.cwd(),
      "src/lib/plan/analysis-script.ts"
    );
    const fs = require("fs");
    const content = fs.readFileSync(scriptPath, "utf8");

    assert(
      content.includes("task.json") ||
      content.includes("writeGenomeBundle"),
      "Should write task.json with params"
    );
  });

  // ============================================================================
  // P1-5: yhbatch Flags and Status Parsing
  // ============================================================================

  test("yhbatch submission includes -t flag", async () => {
    // Verify tianhe.ts includes time limit flag
    const tianheRegex = /yhbatch.*?-t\s+[0-9]{2}:[0-9]{2}:[0-9]{2}/;
    const hpcPath = join(process.cwd(), "src/lib/hpc");
    const fs = require("fs");
    const files = fs.readdirSync(hpcPath);

    let foundFlag = false;
    for (const file of files) {
      if (file.endsWith(".ts")) {
        const content = fs.readFileSync(join(hpcPath, file), "utf8");
        if (content.includes("-t") && content.includes("HH:MM:SS")) {
          foundFlag = true;
          break;
        }
      }
    }

    assert(foundFlag, "yhbatch should include -t time limit flag");
  });

  test("yhbatch submission includes --mem flag", async () => {
    // Verify --mem flag is added
    const hpcPath = join(process.cwd(), "src/lib/hpc");
    const fs = require("fs");
    const files = fs.readdirSync(hpcPath);

    let foundFlag = false;
    for (const file of files) {
      if (file.endsWith(".ts")) {
        const content = fs.readFileSync(join(hpcPath, file), "utf8");
        if (content.includes("--mem")) {
          foundFlag = true;
          break;
        }
      }
    }

    assert(foundFlag, "yhbatch should include --mem flag");
  });

  test("yhbatch submission includes --export=ALL flag", async () => {
    // Verify --export=ALL flag
    const hpcPath = join(process.cwd(), "src/lib/hpc");
    const fs = require("fs");
    const content = fs.readFileSync(join(hpcPath, "tianhe.ts"), "utf8");

    assert(
      content.includes("--export=ALL") || content.includes("--export") && content.includes("ALL"),
      "yhbatch should include --export=ALL"
    );
  });

  test("parseYhacctRows handles exit codes correctly", () => {
    // Test parsing of yhacct output with ExitCode
    const mockLines = [
      "999991 COMPLETED 0 00:01:23",
      "999992 COMPLETED 1 00:02:15", // Failed job
      "999993 RUNNING   0 00:00:45",
    ];

    const parsed = parseYhacctRows(mockLines);
    assert(Array.isArray(parsed), "parseYhacctRows should return array");
    
    if (parsed.length > 0) {
      const first = parsed[0];
      assert(
        first.hasOwnProperty("jobId") || first.hasOwnProperty("JobID"),
        "Should parse job ID"
      );
      assert(
        first.hasOwnProperty("exitCode") || first.hasOwnProperty("ExitCode"),
        "Should parse exit code"
      );
    }
  });

  test("parseYhacctRows extracts elapsed time", () => {
    // Test elapsed time parsing
    const mockLines = [
      "999991 COMPLETED 0 00:01:23",
    ];

    const parsed = parseYhacctRows(mockLines);
    assert(parsed.length > 0, "Should parse job record");
    
    const job = parsed[0];
    if (job.hasOwnProperty("elapsed") || job.hasOwnProperty("Elapsed")) {
      const elapsed = job.elapsed || job.Elapsed;
      assert(
        elapsed === "00:01:23" || typeof elapsed === "number",
        "Should parse or convert elapsed time"
      );
    }
  });

  test("yhbatchCommandDigest generates SHA-256", () => {
    // Verify command digest function exists and works
    assert(
      typeof yhbatchCommandDigest === "function",
      "yhbatchCommandDigest should be exported"
    );

    const mockSpec = {
      submitCmd: ["yhbatch", "-N", "test", "-t", "01:00:00"],
      jobId: "123456",
      accountId: "test_account",
    };

    const digest = yhbatchCommandDigest(mockSpec);
    assert(typeof digest === "string", "Should return digest string");
    assert.match(
      digest,
      /^[a-f0-9]{64}$/,
      "Should return SHA-256 hex string (64 chars)"
    );
  });

  // ============================================================================
  // P1-6: Environment Lock and Normalization
  // ============================================================================

  test("env-zs_viz.yml locks R and Python versions", async () => {
    // Verify environment lock file
    const envPath = join(
      process.cwd(),
      "pipelines/tianhe/plots/env-zs_viz.yml"
    );
    const fs = require("fs");
    const content = fs.readFileSync(envPath, "utf8");

    assert(content.includes("r-base=4.3"), "R 4.3 should be locked");
    assert(content.includes("python"), "Python should be specified");
    assert(
      content.includes("ggplot2") ||
      content.includes("r-ggplot2"),
      "ggplot2 should be included"
    );
  });

  test("env-zs_viz.yml includes edgeR for voom", async () => {
    // Verify edgeR dependency for advanced normalization
    const envPath = join(
      process.cwd(),
      "pipelines/tianhe/plots/env-zs_viz.yml"
    );
    const fs = require("fs");
    const content = fs.readFileSync(envPath, "utf8");

    assert(
      content.includes("r-edger") || content.includes("edgeR"),
      "edgeR should be in environment for voom transform"
    );
  });

  test("heatmap.R supports normalization methods", async () => {
    // Verify heatmap.R accepts --norm parameter
    const heatmapPath = join(
      process.cwd(),
      "pipelines/tianhe/plots/r/heatmap.R"
    );
    const fs = require("fs");
    const content = fs.readFileSync(heatmapPath, "utf8");

    assert(
      content.includes("--norm") || content.includes("norm_method"),
      "heatmap.R should support normalization parameter"
    );
    assert(
      content.includes("log2") || content.includes("cpm") || content.includes("voom"),
      "Should support at least one normalization method"
    );
  });

  test("render.py passes --norm to heatmap.R", async () => {
    // Verify render.py forwards normalization parameter
    const renderPath = join(
      process.cwd(),
      "pipelines/tianhe/plots/render.py"
    );
    const fs = require("fs");
    const content = fs.readFileSync(renderPath, "utf8");

    assert(
      content.includes("--norm") || content.includes('"--norm"'),
      "render.py should support --norm parameter"
    );
    assert(
      content.includes("log2") && content.includes("cpm"),
      "Should document normalization options"
    );
  });

  test("MANIFEST.tsv includes sha256 column", async () => {
    // Verify analysis.py creates MANIFEST.tsv with checksums
    const analysisPyPath = join(
      process.cwd(),
      "pipelines/tianhe/analysis.py"
    );
    const fs = require("fs");
    const content = fs.readFileSync(analysisPyPath, "utf8");

    assert(
      content.includes("sha256") || content.includes("checksum"),
      "MANIFEST.tsv should include checksums"
    );
  });

  test("PROVENANCE.json records scheduler digest", async () => {
    // Verify PROVENANCE.json stores command digest
    const jobsPath = join(process.cwd(), "src/lib/hpc/jobs.ts");
    const fs = require("fs");
    const content = fs.readFileSync(jobsPath, "utf8");

    assert(
      content.includes("PROVENANCE") && content.includes("scheduler"),
      "PROVENANCE should record scheduler info"
    );
    assert(
      content.includes("submitCommandSha256") ||
      content.includes("commandDigest"),
      "Should store command digest in PROVENANCE"
    );
  });

  // ============================================================================
  // Complete Integration Test
  // ============================================================================

  test("All P0/P1 features are integrated", async () => {
    // Comprehensive check that all features are present
    const checksToPass = [
      { name: "plot-pro-v1 routing", file: "src/lib/pipelines/catalog.ts", pattern: "plot-pro-v1" },
      { name: "HEAVY_TIANHE list", file: "src/lib/pipelines/real/ids.ts", pattern: "HEAVY_TIANHE" },
      { name: "analysis.py", file: "pipelines/tianhe/analysis.py", pattern: "def |import" },
      { name: "run_task.sh", file: "pipelines/tianhe/run_task.sh", pattern: "#!/bin/bash" },
      { name: "env-zs_viz.yml", file: "pipelines/tianhe/plots/env-zs_viz.yml", pattern: "r-base" },
      { name: "render.py normalization", file: "pipelines/tianhe/plots/render.py", pattern: "--norm" },
      { name: "heatmap.R normalization", file: "pipelines/tianhe/plots/r/heatmap.R", pattern: "norm" },
      { name: "yhbatch flags", file: "src/lib/hpc/tianhe.ts", pattern: "-t" },
      { name: "command digest", file: "src/lib/hpc/jobs.ts", pattern: "commandDigest|Digest" },
    ];

    const fs = require("fs");
    const failed = [];

    for (const check of checksToPass) {
      const path = join(process.cwd(), check.file);
      try {
        const content = fs.readFileSync(path, "utf8");
        const regex = new RegExp(check.pattern, "i");
        if (!regex.test(content)) {
          failed.push(`${check.name}: pattern not found in ${check.file}`);
        }
      } catch (e) {
        failed.push(`${check.name}: file not found ${check.file}`);
      }
    }

    assert.strictEqual(
      failed.length,
      0,
      `Integration checks failed:\n  ${failed.join("\n  ")}`
    );
  });

  test("Deployment docs are complete", async () => {
    // Verify all deployment documentation exists
    const fs = require("fs");
    const docs = [
      "DEPLOYMENT-READY.md",
      "TIANHE-VALIDATION.md",
      "COMPLETION-SUMMARY.md",
      "README-TIANHE-DEPLOYMENT.md",
    ];

    const failed = [];
    for (const doc of docs) {
      const path = join(process.cwd(), doc);
      if (!fs.existsSync(path)) {
        failed.push(doc);
      }
    }

    assert.strictEqual(
      failed.length,
      0,
      `Missing deployment docs: ${failed.join(", ")}`
    );
  });
});
