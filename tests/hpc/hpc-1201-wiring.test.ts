/**
 * Workstream D — 2026-12-01 HPC increment end-to-end wiring & contract tests.
 *
 * Verifies:
 *   1. `gnina` (`Drug Discovery`, `dev`, `gpu`): catalog lookup, dev + GPU gating
 *      across `checkHpcToolAccess` / `admitHpcJob` / `dispatchHpcTool`, CNN docking
 *      CLI argv assembly + input validation, fail-closed fallback, and `batch-i`
 *      `structure-query-v1` fail-closed refusal.
 *   2. `opengerminal` + alias `open-germinal` (`Structure Prediction`, `dev`, `gpu`):
 *      canonical alias resolution everywhere (`canonicalHpcToolId`, `toJobDto`,
 *      `searchReachableHpcTools`, `admitHpcJob`, `dispatchHpcTool`), dev + GPU gating,
 *      epitope/binder CLI argv + input validation, and `batch-i` refusal.
 *   3. `gromacs-gpu` & `gromacs-cpu` GA promotion: accessible to standard production
 *      GA users with zero dev flags across catalog, search, capabilities, admission,
 *      and container dispatch (with `gromacs-cpu` available even without GPU access).
 *   4. Brand cleanliness across HPC control-plane files (no Phylo/Biomni UI copy leaks).
 */

import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  HPC_TOOL_CATALOG,
  canonicalHpcToolId,
  checkHpcToolAccess,
  getHpcTool,
  hpcCatalogCounts,
  isCanonicalHpcToolId,
  resolveHpcEnvironment,
  searchReachableHpcTools,
} from "../../src/lib/hpc/tool-catalog";
import {
  DISPATCH_SPEC_TOOL_IDS,
  dispatchHpcTool,
  getHpcToolDispatchSpec,
} from "../../src/lib/hpc/tool-dispatch";
import { MemoryHpcStore, setHpcStore } from "../../src/lib/hpc/store";
import { admitHpcJob } from "../../src/lib/hpc/handlers/jobs";
import { toJobDto } from "../../src/lib/hpc/job-view";
import { probeCapabilities } from "../../src/lib/capabilities/runtime";
import {
  requestsBinderDesign,
  requestsDocking,
  structureQueryRunner,
} from "../../src/lib/pipelines/real/runners/batch-i";
import { executeRealRunner } from "../../src/lib/pipelines/real/framework";
import { jobRecord, jsonBody, routeCtx } from "./helpers";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

const PROD_STANDARD_NO_GPU_ENV = {
  NODE_ENV: "production",
} as NodeJS.ProcessEnv;

const PROD_STANDARD_WITH_GPU_ENV = {
  NODE_ENV: "production",
  HPC_GPU_ACCESS: "allowlist",
  HPC_GPU_ACCESS_USERS: "user_ga_gpu",
} as NodeJS.ProcessEnv;

const DEV_WITH_GPU_ENV = {
  NODE_ENV: "development",
  HPC_GPU_ACCESS: "all",
} as NodeJS.ProcessEnv;

const DEV_NO_GPU_ENV = {
  NODE_ENV: "development",
  HPC_GPU_ACCESS: "off",
} as NodeJS.ProcessEnv;

beforeEach(() => {
  setHpcStore(new MemoryHpcStore());
});

describe("2026-12-01 HPC increment: gnina end-to-end wiring", () => {
  it("registers gnina with exact metadata and dispatch spec", () => {
    const tool = getHpcTool("gnina");
    assert.ok(tool);
    assert.equal(tool.id, "gnina");
    assert.equal(tool.displayName, "GNINA");
    assert.equal(tool.category, "Drug Discovery");
    assert.equal(tool.availability, "dev");
    assert.equal(tool.accelerator, "gpu");
    assert.equal(canonicalHpcToolId("  GNINA  "), "gnina");

    const spec = getHpcToolDispatchSpec("gnina");
    assert.ok(spec);
    assert.equal(spec.workflow, "cnn-molecular-docking");
    assert.equal(spec.gpuCount, 1);
    assert.equal(spec.accelerator, "gpu");
    assert.equal(spec.fallback.mode, "fail_closed");

    const overridden = getHpcToolDispatchSpec("gnina", {
      HPC_IMAGE_GNINA: "registry.internal/gnina@sha256:deadbeef",
    } as NodeJS.ProcessEnv);
    assert.equal(overridden?.image, "registry.internal/gnina@sha256:deadbeef");
  });

  it("enforces dev-gate in production and GPU-gate in development across access + admission", async () => {
    assert.equal(resolveHpcEnvironment(PROD_STANDARD_WITH_GPU_ENV), "production");
    assert.equal(resolveHpcEnvironment(DEV_WITH_GPU_ENV), "development");

    // Production with GPU access: still blocked by dev gate
    const prodAccess = checkHpcToolAccess("gnina", { environment: "production", gpuAccess: true });
    assert.equal(prodAccess.ok, false);
    if (!prodAccess.ok) {
      assert.equal(prodAccess.code, "hpc_tool_dev_only");
      assert.equal(prodAccess.httpStatus, 403);
    }

    const prodAdmit = await admitHpcJob(
      routeCtx({ userId: "user_ga_gpu", env: PROD_STANDARD_WITH_GPU_ENV }),
      { toolId: "gnina", cpus: 1, memMb: 4096 },
    );
    assert.equal(prodAdmit.ok, false);
    if (!prodAdmit.ok) {
      assert.equal(prodAdmit.response.status, 403);
      assert.equal((await jsonBody(prodAdmit.response)).code, "hpc_tool_dev_only");
    }

    // Development without GPU: blocked by GPU gate even if caller claims accelerator="cpu"
    const devNoGpuAdmit = await admitHpcJob(
      routeCtx({ env: DEV_NO_GPU_ENV }),
      { toolId: "gnina", cpus: 1, memMb: 4096, accelerator: "cpu" },
    );
    assert.equal(devNoGpuAdmit.ok, false);
    if (!devNoGpuAdmit.ok) {
      assert.equal(devNoGpuAdmit.response.status, 403);
      assert.equal((await jsonBody(devNoGpuAdmit.response)).code, "gpu_access_denied");
    }

    // Development with GPU: admitted
    const devGpuAdmit = await admitHpcJob(
      routeCtx({ env: DEV_WITH_GPU_ENV }),
      { toolId: "gnina", cpus: 1, memMb: 4096 },
    );
    assert.equal(devGpuAdmit.ok, true);
    if (devGpuAdmit.ok) {
      assert.equal(devGpuAdmit.tool?.id, "gnina");
    }
  });

  it("dispatches valid CNN docking params, strips unknown args, and validates inputs", () => {
    const okAutobox = dispatchHpcTool({
      toolId: "gnina",
      reach: { environment: "development", gpuAccess: true },
      jobId: "hpj_gnina_1",
      params: {
        receptor: "/mnt/user-uploads/cdk2.pdb",
        ligand: "/mnt/user-uploads/hit.sdf",
        autobox_ligand: "/mnt/user-uploads/ref_lig.sdf",
        cnn_scoring: "refinement",
        exhaustiveness: 16,
        num_modes: 12,
        seed: 42,
        evil: "; rm -rf /",
      },
    });
    assert.equal(okAutobox.ok, true);
    if (okAutobox.ok && okAutobox.mode === "container") {
      assert.equal(okAutobox.tool.id, "gnina");
      assert.equal(okAutobox.workflow, "cnn-molecular-docking");
      assert.equal(okAutobox.gpuCount, 1);
      assert.equal(okAutobox.resultsPath, "/mnt/results/hpj_gnina_1/");
      assert.deepEqual(okAutobox.argv, [
        "gnina",
        "-r",
        "/mnt/user-uploads/cdk2.pdb",
        "-l",
        "/mnt/user-uploads/hit.sdf",
        "-o",
        "/mnt/results/hpj_gnina_1/docked.sdf.gz",
        "--autobox_ligand",
        "/mnt/user-uploads/ref_lig.sdf",
        "--cnn_scoring",
        "refinement",
        "--exhaustiveness",
        "16",
        "--num_modes",
        "12",
        "--seed",
        "42",
        "--log",
        "/mnt/results/hpj_gnina_1/gnina.log",
      ]);
      assert.equal(okAutobox.argv.some((arg) => arg.includes("rm -rf")), false);
    }

    // Explicit box coordinates work too
    const okBox = dispatchHpcTool({
      toolId: "gnina",
      reach: { environment: "development", gpuAccess: true },
      jobId: "hpj_gnina_2",
      params: {
        receptor: "receptor.pdbqt",
        ligand: "ligand.mol2",
        center_x: 10.5,
        center_y: -3.2,
        center_z: 22.0,
        size_x: 24,
      },
    });
    assert.equal(okBox.ok, true);
    if (okBox.ok && okBox.mode === "container") {
      assert.ok(okBox.argv.includes("--center_x"));
      assert.ok(okBox.argv.includes("10.5"));
      assert.ok(okBox.argv.includes("--size_x"));
      assert.ok(okBox.argv.includes("24"));
      assert.ok(okBox.argv.includes("--cnn_scoring"));
      assert.ok(okBox.argv.includes("rescore"));
    }

    // Missing docking box -> 400
    const noBox = dispatchHpcTool({
      toolId: "gnina",
      reach: { environment: "development", gpuAccess: true },
      jobId: "hpj_gnina_3",
      params: { receptor: "rec.pdb", ligand: "lig.sdf" },
    });
    assert.equal(noBox.ok, false);
    if (!noBox.ok) {
      assert.equal(noBox.code, "invalid_tool_params");
      assert.equal(noBox.httpStatus, 400);
      assert.equal(noBox.fallback?.mode, "fail_closed");
    }

    // Path traversal / invalid cnn_scoring / bad output path -> 400
    const badPath = dispatchHpcTool({
      toolId: "gnina",
      reach: { environment: "development", gpuAccess: true },
      jobId: "hpj_gnina_4",
      params: { receptor: "../etc/passwd.pdb", ligand: "lig.sdf", autobox_ligand: "ref.sdf" },
    });
    assert.equal(badPath.ok, false);
    if (!badPath.ok) assert.equal(badPath.code, "invalid_tool_params");

    const badOut = dispatchHpcTool({
      toolId: "gnina",
      reach: { environment: "development", gpuAccess: true },
      jobId: "hpj_gnina_5",
      params: {
        receptor: "rec.pdb",
        ligand: "lig.sdf",
        autobox_ligand: "ref.sdf",
        out: "/etc/gnina.sdf",
      },
    });
    assert.equal(badOut.ok, false);
    if (!badOut.ok) assert.equal(badOut.code, "invalid_tool_params");

    const badCnn = dispatchHpcTool({
      toolId: "gnina",
      reach: { environment: "development", gpuAccess: true },
      jobId: "hpj_gnina_6",
      params: {
        receptor: "rec.pdb",
        ligand: "lig.sdf",
        autobox_ligand: "ref.sdf",
        cnn_scoring: "bogus",
      },
    });
    assert.equal(badCnn.ok, false);
    if (!badCnn.ok) assert.equal(badCnn.code, "invalid_tool_params");

    // Production dispatch blocked by dev gate with fail-closed fallback
    const prodBlocked = dispatchHpcTool({
      toolId: "gnina",
      reach: { environment: "production", gpuAccess: true },
      jobId: "hpj_gnina_7",
      params: { receptor: "rec.pdb", ligand: "lig.sdf", autobox_ligand: "ref.sdf" },
    });
    assert.equal(prodBlocked.ok, false);
    if (!prodBlocked.ok) {
      assert.equal(prodBlocked.code, "hpc_tool_dev_only");
      assert.equal(prodBlocked.httpStatus, 403);
      assert.equal(prodBlocked.fallback?.mode, "fail_closed");
    }
  });

  it("refuses gnina in read-only batch-i structure-query-v1 via params and query.tsv source", async () => {
    assert.equal(requestsDocking({ tool: "gnina" }), true);
    assert.equal(requestsDocking({ method: "GNINA" }), true);

    const workDir = await mkdtemp(join(tmpdir(), "hpc-1201-gnina-"));
    try {
      await writeFile(join(workDir, "query.tsv"), "source\tid\ngnina\t4HHB\n", "utf8");
      const inDir = join(workDir, "in");
      await (await import("node:fs/promises")).mkdir(inDir, { recursive: true });
      await writeFile(join(inDir, "query.tsv"), "source\tid\ngnina\t4HHB\n", "utf8");

      await assert.rejects(
        () => executeRealRunner({ pipelineId: structureQueryRunner.pipelineId, workDir, params: { tool: "gnina" } }),
        /没有对接引擎/,
      );
      await assert.rejects(
        () => executeRealRunner({ pipelineId: structureQueryRunner.pipelineId, workDir, params: {} }),
        /没有对接引擎/,
      );
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });
});

describe("2026-12-01 HPC increment: opengerminal & alias open-germinal end-to-end wiring", () => {
  it("resolves alias open-germinal to canonical opengerminal across catalog, search, and job DTO", () => {
    assert.equal(canonicalHpcToolId("opengerminal"), "opengerminal");
    assert.equal(canonicalHpcToolId("open-germinal"), "opengerminal");
    assert.equal(canonicalHpcToolId("  OPEN-GERMINAL "), "opengerminal");
    assert.equal(isCanonicalHpcToolId("opengerminal"), true);
    assert.equal(isCanonicalHpcToolId("open-germinal"), false);

    const viaAlias = getHpcTool("open-germinal");
    assert.ok(viaAlias);
    assert.equal(viaAlias.id, "opengerminal");
    assert.equal(viaAlias.displayName, "OpenGerminal");
    assert.equal(viaAlias.category, "Structure Prediction");
    assert.equal(viaAlias.availability, "dev");
    assert.equal(viaAlias.accelerator, "gpu");

    // DTO normalizes alias to canonical id
    const dto = toJobDto(jobRecord({ toolId: "open-germinal" }));
    assert.equal(dto.hpc_tool_id, "opengerminal");
    assert.equal(dto.tool_name, "OpenGerminal");

    // Search resolves alias in dev+GPU, hides in production and dev-no-GPU
    const devSearch = searchReachableHpcTools(
      { environment: "development", gpuAccess: true },
      { q: "open-germinal" },
    );
    assert.deepEqual(
      devSearch.map((t) => t.id),
      ["opengerminal"],
    );

    const prodSearch = searchReachableHpcTools(
      { environment: "production", gpuAccess: true },
      { q: "open-germinal" },
    );
    assert.deepEqual(prodSearch, []);

    const devNoGpuSearch = searchReachableHpcTools(
      { environment: "development", gpuAccess: false },
      { q: "open-germinal" },
    );
    assert.deepEqual(devNoGpuSearch, []);
  });

  it("enforces dev-gate and GPU-gate for both opengerminal and open-germinal", async () => {
    for (const id of ["opengerminal", "open-germinal"]) {
      const prodAdmit = await admitHpcJob(
        routeCtx({ userId: "user_ga_gpu", env: PROD_STANDARD_WITH_GPU_ENV }),
        { toolId: id, cpus: 1, memMb: 8192 },
      );
      assert.equal(prodAdmit.ok, false, `${id} must be dev-gated in production`);
      if (!prodAdmit.ok) {
        assert.equal(prodAdmit.response.status, 403);
        assert.equal((await jsonBody(prodAdmit.response)).code, "hpc_tool_dev_only");
      }

      const devNoGpu = await admitHpcJob(
        routeCtx({ env: DEV_NO_GPU_ENV }),
        { toolId: id, cpus: 1, memMb: 8192, accelerator: "cpu" },
      );
      assert.equal(devNoGpu.ok, false, `${id} must enforce GPU access even if accelerator=cpu`);
      if (!devNoGpu.ok) {
        assert.equal(devNoGpu.response.status, 403);
        assert.equal((await jsonBody(devNoGpu.response)).code, "gpu_access_denied");
      }

      const devOk = await admitHpcJob(
        routeCtx({ env: DEV_WITH_GPU_ENV }),
        { toolId: id, cpus: 1, memMb: 8192 },
      );
      assert.equal(devOk.ok, true, `${id} should be admitted in dev with GPU`);
      if (devOk.ok) {
        assert.equal(devOk.tool?.id, "opengerminal");
      }
    }
  });

  it("dispatches antibody/binder prediction workflow via alias and validates inputs", () => {
    const dispatched = dispatchHpcTool({
      toolId: "open-germinal",
      reach: { environment: "development", gpuAccess: true },
      jobId: "hpj_og_1",
      params: {
        target_pdb: "/mnt/user-uploads/her2.cif",
        binder_type: "nanobody",
        target_chain: "A",
        hotspots: ["A12", "A15", "A:48"],
        num_designs: 20,
        seed: 7,
      },
      env: { HPC_IMAGE_OPENGERMINAL: "registry.internal/opengerminal:0.2.0" } as NodeJS.ProcessEnv,
    });
    assert.equal(dispatched.ok, true);
    if (dispatched.ok && dispatched.mode === "container") {
      assert.equal(dispatched.tool.id, "opengerminal");
      assert.equal(dispatched.workflow, "epitope-binder-structure-prediction");
      assert.equal(dispatched.image, "registry.internal/opengerminal:0.2.0");
      assert.equal(dispatched.gpuCount, 1);
      assert.deepEqual(dispatched.argv, [
        "python",
        "-m",
        "opengerminal.run",
        "--target-pdb",
        "/mnt/user-uploads/her2.cif",
        "--binder-type",
        "nanobody",
        "--out-dir",
        "/mnt/results/hpj_og_1/",
        "--target-chain",
        "A",
        "--hotspots",
        "A12,A15,A:48",
        "--num-designs",
        "20",
        "--seed",
        "7",
      ]);
      assert.ok(dispatched.fallback.recommendedAlternatives.includes("rfantibody"));
    }

    // Invalid binder_type / bad hotspots / missing target -> 400
    const badBinder = dispatchHpcTool({
      toolId: "opengerminal",
      reach: { environment: "development", gpuAccess: true },
      jobId: "hpj_og_2",
      params: { target_pdb: "target.pdb", binder_type: "small-molecule" },
    });
    assert.equal(badBinder.ok, false);
    if (!badBinder.ok) assert.equal(badBinder.code, "invalid_tool_params");

    const badHotspots = dispatchHpcTool({
      toolId: "opengerminal",
      reach: { environment: "development", gpuAccess: true },
      jobId: "hpj_og_3",
      params: { target_pdb: "target.pdb", hotspots: "A12;rm -rf /" },
    });
    assert.equal(badHotspots.ok, false);
    if (!badHotspots.ok) assert.equal(badHotspots.code, "invalid_tool_params");

    const missingTarget = dispatchHpcTool({
      toolId: "open-germinal",
      reach: { environment: "development", gpuAccess: true },
      jobId: "hpj_og_4",
      params: { binder_type: "scfv" },
    });
    assert.equal(missingTarget.ok, false);
    if (!missingTarget.ok) assert.equal(missingTarget.code, "invalid_tool_params");

    // Production blocked with dev-only error
    const prodBlocked = dispatchHpcTool({
      toolId: "open-germinal",
      reach: { environment: "production", gpuAccess: true },
      jobId: "hpj_og_5",
      params: { target_pdb: "target.pdb" },
    });
    assert.equal(prodBlocked.ok, false);
    if (!prodBlocked.ok) {
      assert.equal(prodBlocked.code, "hpc_tool_dev_only");
      assert.equal(prodBlocked.tool?.id, "opengerminal");
    }
  });

  it("refuses opengerminal / open-germinal in batch-i structure-query-v1", async () => {
    assert.equal(requestsBinderDesign({ tool: "opengerminal" }), true);
    assert.equal(requestsBinderDesign({ tool: "open-germinal" }), true);
    assert.equal(requestsBinderDesign({ mode: "nanobody_design" }), true);

    const workDir = await mkdtemp(join(tmpdir(), "hpc-1201-og-"));
    try {
      const inDir = join(workDir, "in");
      await (await import("node:fs/promises")).mkdir(inDir, { recursive: true });
      await writeFile(join(inDir, "query.tsv"), "source\tid\nopen-germinal\tP04626\n", "utf8");

      await assert.rejects(
        () => executeRealRunner({ pipelineId: structureQueryRunner.pipelineId, workDir, params: { tool: "open-germinal" } }),
        /OpenGerminal/,
      );
      await assert.rejects(
        () => executeRealRunner({ pipelineId: structureQueryRunner.pipelineId, workDir, params: {} }),
        /OpenGerminal/,
      );
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });
});

describe("2026-12-01 HPC increment: gromacs-gpu & gromacs-cpu GA promotion", () => {
  it("marks neither gromacs-gpu nor gromacs-cpu as dev anywhere in catalog or capabilities", () => {
    const gpu = getHpcTool("gromacs-gpu");
    const cpu = getHpcTool("gromacs-cpu");
    assert.ok(gpu && cpu);
    assert.equal(gpu.availability, "ga");
    assert.equal(cpu.availability, "ga");
    assert.equal(gpu.accelerator, "gpu");
    assert.equal(cpu.accelerator, "cpu");

    const devIds = HPC_TOOL_CATALOG.filter((t) => t.availability === "dev").map((t) => t.id).sort();
    assert.deepEqual(devIds, ["gnina", "opengerminal"]);
    assert.equal(devIds.includes("gromacs-gpu"), false);
    assert.equal(devIds.includes("gromacs-cpu"), false);

    const counts = hpcCatalogCounts();
    assert.deepEqual(counts.byAvailability, { ga: 61, dev: 2, dev_and_prod: 5 });

    const prodGpuCaps = probeCapabilities({
      env: PROD_STANDARD_WITH_GPU_ENV,
      reach: { environment: "production", gpuAccess: true },
    });
    assert.equal(prodGpuCaps.tools.total, 68);
    assert.equal(prodGpuCaps.tools.reachable, 66);
    assert.deepEqual(prodGpuCaps.tools.by_availability, { ga: 61, dev: 2, dev_and_prod: 5 });
  });

  it("grants standard production GA user WITHOUT gpu_access full access to gromacs-cpu and GPU-only refusal (not dev-only) on gromacs-gpu", async () => {
    const reach = { environment: "production" as const, gpuAccess: false };

    // gromacs-cpu is fully reachable, admitted, and dispatchable in production without GPU or dev flag
    assert.equal(checkHpcToolAccess("gromacs-cpu", reach).ok, true);
    const searchCpu = searchReachableHpcTools(reach, { q: "gromacs" });
    assert.deepEqual(
      searchCpu.map((t) => t.id),
      ["gromacs-cpu"],
    );

    const admitCpu = await admitHpcJob(
      routeCtx({ userId: "user_ga_standard", env: PROD_STANDARD_NO_GPU_ENV }),
      { toolId: "gromacs-cpu", cpus: 1, memMb: 8192 },
    );
    assert.equal(admitCpu.ok, true);
    if (admitCpu.ok) assert.equal(admitCpu.tool?.id, "gromacs-cpu");

    const dispatchCpu = dispatchHpcTool({
      toolId: "gromacs-cpu",
      reach,
      jobId: "hpj_gmx_cpu_1",
      params: { tpr: "/mnt/user-uploads/em.tpr", deffnm: "em", ntomp: 4, nsteps: 50000 },
    });
    assert.equal(dispatchCpu.ok, true);
    if (dispatchCpu.ok && dispatchCpu.mode === "container") {
      assert.equal(dispatchCpu.gpuCount, 0);
      assert.equal(dispatchCpu.accelerator, "cpu");
      assert.deepEqual(dispatchCpu.argv, [
        "gmx",
        "mdrun",
        "-s",
        "/mnt/user-uploads/em.tpr",
        "-deffnm",
        "/mnt/results/hpj_gmx_cpu_1/em",
        "-ntomp",
        "4",
        "-nsteps",
        "50000",
      ]);
    }

    // gromacs-gpu without gpu_access is refused with gpu_access_denied (NOT hpc_tool_dev_only!)
    const accessGpu = checkHpcToolAccess("gromacs-gpu", reach);
    assert.equal(accessGpu.ok, false);
    if (!accessGpu.ok) {
      assert.equal(accessGpu.code, "gpu_access_denied");
      assert.equal(accessGpu.httpStatus, 403);
    }

    const admitGpu = await admitHpcJob(
      routeCtx({ userId: "user_ga_standard", env: PROD_STANDARD_NO_GPU_ENV }),
      { toolId: "gromacs-gpu", cpus: 1, memMb: 8192 },
    );
    assert.equal(admitGpu.ok, false);
    if (!admitGpu.ok) {
      assert.equal(admitGpu.response.status, 403);
      assert.equal((await jsonBody(admitGpu.response)).code, "gpu_access_denied");
    }
  });

  it("grants standard production GA user WITH gpu_access full access to BOTH gromacs-gpu and gromacs-cpu (no dev flag)", async () => {
    const reach = { environment: "production" as const, gpuAccess: true };

    const searchBoth = searchReachableHpcTools(reach, { q: "gromacs" });
    assert.deepEqual(
      searchBoth.map((t) => t.id).sort(),
      ["gromacs-cpu", "gromacs-gpu"],
    );

    const admitGpu = await admitHpcJob(
      routeCtx({ userId: "user_ga_gpu", env: PROD_STANDARD_WITH_GPU_ENV }),
      { toolId: "gromacs-gpu", cpus: 1, memMb: 8192 },
    );
    assert.equal(admitGpu.ok, true);
    if (admitGpu.ok) assert.equal(admitGpu.tool?.id, "gromacs-gpu");

    const dispatchGpu = dispatchHpcTool({
      toolId: "gromacs-gpu",
      reach,
      jobId: "hpj_gmx_gpu_1",
      params: {
        tpr: "/mnt/user-uploads/prod.tpr",
        deffnm: "prod",
        nb: "gpu",
        pme: "gpu",
        cpi: "/mnt/user-uploads/prod.cpt",
        nsteps: 1000000,
      },
    });
    assert.equal(dispatchGpu.ok, true);
    if (dispatchGpu.ok && dispatchGpu.mode === "container") {
      assert.equal(dispatchGpu.tool.id, "gromacs-gpu");
      assert.equal(dispatchGpu.workflow, "molecular-dynamics-gpu");
      assert.equal(dispatchGpu.gpuCount, 1);
      assert.deepEqual(dispatchGpu.argv, [
        "gmx",
        "mdrun",
        "-s",
        "/mnt/user-uploads/prod.tpr",
        "-deffnm",
        "/mnt/results/hpj_gmx_gpu_1/prod",
        "-nb",
        "gpu",
        "-pme",
        "gpu",
        "-nsteps",
        "1000000",
        "-cpi",
        "/mnt/user-uploads/prod.cpt",
      ]);
    }
  });
});

describe("dispatch completeness & brand hygiene", () => {
  it("covers all 4 increment tools in dispatch specs and handles other catalog tools via seed_prompt", () => {
    assert.deepEqual(
      [...DISPATCH_SPEC_TOOL_IDS].sort(),
      ["gnina", "gromacs-cpu", "gromacs-gpu", "opengerminal"],
    );

    const other = dispatchHpcTool({
      toolId: "foldseek",
      reach: { environment: "production", gpuAccess: false },
      jobId: "hpj_foldseek_1",
      subject: "homolog search",
    });
    assert.equal(other.ok, true);
    if (other.ok) {
      assert.equal(other.mode, "seed_prompt");
      assert.equal(other.tool.id, "foldseek");
      assert.match(other.seedPrompt, /foldseek/);
    }

    const unknown = dispatchHpcTool({
      toolId: "does-not-exist",
      reach: { environment: "development", gpuAccess: true },
      jobId: "hpj_bad_1",
    });
    assert.equal(unknown.ok, false);
    if (!unknown.ok) {
      assert.equal(unknown.code, "unknown_hpc_tool_id");
      assert.equal(unknown.httpStatus, 400);
    }
  });

  it("keeps HPC tool catalog, dispatch, and job handler files free of Phylo/Biomni brand leaks", async () => {
    const files = [
      "src/lib/hpc/tool-catalog.ts",
      "src/lib/hpc/tool-dispatch.ts",
      "src/lib/hpc/handlers/jobs.ts",
      "src/lib/hpc/job-view.ts",
      "src/lib/hpc/orchestration.ts",
      "src/lib/hpc/log-diagnosis.ts",
      "src/lib/hpc/approve-adapter.ts",
      "src/lib/hpc/agent-channel.ts",
    ];
    for (const rel of files) {
      const content = await readFile(join(ROOT, rel), "utf8");
      assert.doesNotMatch(content, /\bPhylo\b/i, `${rel} should not leak Phylo brand`);
      assert.doesNotMatch(content, /\bBiomni\b/, `${rel} should not leak Biomni brand copy`);
    }
  });
});
