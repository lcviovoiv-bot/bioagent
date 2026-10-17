import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, accessSync, constants } from "fs";
import { join } from "path";
import { execFileSync, spawnSync } from "child_process";
import { ANNOTATION_LAYERS } from "../src/lib/pipelines/analysis-chain";

const DEPLOY = join(process.cwd(), "deploy", "sc-spatial-tme");
const TENCENT_DEPLOY = join(process.cwd(), "deploy", "tencent-cloud", "deploy.sh");
const INSTALL = join(DEPLOY, "install_skills.sh");
const POST_INSTALL = join(DEPLOY, "post-install-sc-base.sh");
const README = join(DEPLOY, "README.md");
const OPENCLAW_README = join(DEPLOY, "openclaw", "README.md");
const COMPOSE = join(DEPLOY, "docker-compose.yml");

const PHASE1_REQUIRED = [
  "bioinformatics-singlecell",
  "fastq-analysis",
  "ngs-analysis",
  "data-visualization-biomedical",
  "single-cell-rna-qc",
  "single-preprocessing",
  "single-clustering",
];

describe("deploy/sc-spatial-tme install freeze (P0)", () => {
  it("keeps install_skills.sh as the unique executable skill entry", () => {
    assert.ok(existsSync(INSTALL), INSTALL);
    accessSync(INSTALL, constants.X_OK);
    const body = readFileSync(INSTALL, "utf8");
    assert.match(body, /UNIQUE FI skill install entry/i);
    assert.match(body, /never.*full.*869/i);
    assert.match(body, /Never: full-tree copy/i);
    // No whole-tree copy helpers
    assert.doesNotMatch(body, /cp\s+-a\s+.*skills\/\*/);
  });

  it("expands PHASE1_SKILLS with FI dirs that exist on main", () => {
    const body = readFileSync(INSTALL, "utf8");
    const block = body.match(/PHASE1_SKILLS=\(([\s\S]*?)\)/)?.[1] ?? "";
    for (const skill of PHASE1_REQUIRED) {
      assert.match(block, new RegExp(`^\\s*${skill}\\s*$`, "m"), skill);
    }
    assert.ok(
      block.includes("bio-spatial-transcriptomics-spatial-neighbors"),
      "keeps existing spatial Phase1 skills",
    );
  });

  it("ships post-install-sc-base.sh as Phase2 CellTypist download step", () => {
    assert.ok(existsSync(POST_INSTALL), POST_INSTALL);
    accessSync(POST_INSTALL, constants.X_OK);
    const body = readFileSync(POST_INSTALL, "utf8");
    assert.match(body, /download_models/);
    assert.match(body, /Phase 2 required/i);
    assert.match(body, /celltypist/i);
    assert.match(body, /NOT.*Biomni|Will NOT pull Biomni/i);
  });

  it("documents never-869, CellTypist Phase2, and annotation triad in READMEs", () => {
    const deployReadme = readFileSync(README, "utf8");
    const openclawReadme = readFileSync(OPENCLAW_README, "utf8");
    const compose = readFileSync(COMPOSE, "utf8");

    for (const text of [deployReadme, openclawReadme]) {
      assert.match(text, /install_skills\.sh/);
      assert.match(text, /869/);
      assert.match(text, /post-install-sc-base\.sh/);
      assert.match(text, /sc-annotation-v1/);
      assert.match(text, /sc-cellagent-v1/);
      assert.match(text, /sc-foundation-v1/);
      assert.match(text, /never merge|never the full|Hard ban|Forbidden/i);
    }
    assert.match(deployReadme, /Unique FI skill install entry|unique install entry/i);
    assert.match(compose, /post-install-sc-base\.sh/);
    assert.match(compose, /never full ~869/);
  });

  it("keeps annotation triad as three catalog install units", () => {
    assert.equal(ANNOTATION_LAYERS.length, 3);
    assert.deepEqual(
      ANNOTATION_LAYERS.map((l) => l.id),
      ["sc-annotation-v1", "sc-cellagent-v1", "sc-foundation-v1"],
    );
  });

  it("PHASE=1 dry-run resolves new skills without missing dirs (cached FI)", () => {
    const cache = process.env.FI_CACHE_DIR || "/tmp/fi-skills-check";
    if (!existsSync(join(cache, "skills", "bioinformatics-singlecell"))) {
      // Skip network clone in CI-less sandboxes without prior cache
      return;
    }
    const out = execFileSync(
      "bash",
      [INSTALL],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PHASE: "1",
          DRY_RUN: "1",
          CACHE_DIR: cache,
          DEST: "/tmp/biogenius-phase1-dry-dest",
        },
      },
    );
    for (const skill of PHASE1_REQUIRED) {
      assert.match(out, new RegExp(`DRY_RUN would copy: ${skill}`), skill);
    }
    assert.doesNotMatch(out, /MISSING:/);
    assert.match(out, /copied=12/);
  });
});

function runTencentDeploy(buildMode: string | undefined) {
  const env = { ...process.env };
  if (buildMode === undefined) delete env.BUILD_MODE;
  else env.BUILD_MODE = buildMode;
  return spawnSync("bash", [TENCENT_DEPLOY], { encoding: "utf8", env });
}

describe("tencent deploy.sh host build refusal", () => {
  it("fails the old default when BUILD_MODE is unset", () => {
    const body = readFileSync(TENCENT_DEPLOY, "utf8");
    assert.doesNotMatch(body, /BUILD_MODE:-remote/);
    assert.match(body, /preflight_production_env/);
    assert.match(body, /ensure-sqlite-additive\.sh/);
    const hostBuild = body.indexOf("exec -- next build");
    const refusal = body.lastIndexOf("build-and-ship-win.sh", hostBuild);
    const early = body.indexOf('if [ "${BUILD_MODE:-}" != "skip" ]');
    const rootCheck = body.indexOf("id -u");
    assert.ok(hostBuild !== -1 && refusal !== -1 && refusal < hostBuild);
    assert.ok(early !== -1 && rootCheck !== -1 && early < rootCheck);

    const result = runTencentDeploy(undefined);
    assert.equal(result.status, 1);
    const text = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
    assert.match(text, /deploy\/tencent-cloud\/build-and-ship-win\.sh/);
    assert.doesNotMatch(text, /exec -- next build/);
  });

  it("BUILD_MODE=remote exits 1 and names build-and-ship-win.sh", () => {
    const result = runTencentDeploy("remote");
    assert.equal(result.status, 1);
    const text = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
    assert.match(text, /deploy\/tencent-cloud\/build-and-ship-win\.sh/);
    assert.doesNotMatch(text, /exec -- next build/);
  });
});
