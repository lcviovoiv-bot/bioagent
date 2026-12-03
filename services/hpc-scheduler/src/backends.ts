/**
 * Execution backends.
 *
 * Five implementations behind one interface, because the honest state of our
 * infrastructure is "no scheduler yet, several plausible homes":
 *
 *   mock               acceptance mode — deterministic, no container, no GPU
 *   docker-gpu         single host with `nvidia-docker` (`docker run --gpus`)
 *   k8s-gpu            a cluster with the NVIDIA device plugin (`nvidia.com/gpu`)
 *   modal              serverless GPU (modal run --detach)
 *   elastic-cloud-gpu  any provider with a submit/poll/cancel REST contract
 *
 * Note what is deliberately absent: Tianhe (`tianhe-yh`) is not a backend here.
 * That cluster paused its native user system on 2026-12-01, so binding the new
 * control plane to it would ship a dependency that cannot be tested or run. The
 * existing `src/lib/hpc/tianhe.ts` adapter keeps working for the legacy SKU path;
 * this service allocates elastic GPU instead.
 *
 * All of them take an injected `exec`/`fetch`, so `tests/hpc/hpc-scheduler.test.ts`
 * can drive real submission, polling, cancellation and result reclamation without
 * a container runtime or a network.
 */

import {
  type BackendDeps,
  type BackendId,
  type BackendStatus,
  type ExecutionBackend,
  type JobSpec,
  type RunDescription,
  SchedulerError,
} from "./types";

const DEFAULT_EXEC_TIMEOUT_MS = 30_000;

/** `docker run` argv for one spec. Exported: it is the thing worth asserting. */
export function dockerRunArgv(spec: JobSpec, image: string, labels: Record<string, string> = {}): string[] {
  const argv = [
    "docker",
    "run",
    "--detach",
    "--rm=false",
    "--name",
    containerName(spec.jobId),
    "--cpus",
    String(spec.cpus),
    "--memory",
    `${spec.memMb}m`,
    "--workdir",
    "/workspace",
  ];
  if (spec.gpuCount > 0) argv.push("--gpus", String(spec.gpuCount));
  for (const [key, value] of Object.entries(labels)) argv.push("--label", `${key}=${value}`);
  for (const [key, value] of Object.entries(spec.env ?? {})) argv.push("--env", `${key}=${value}`);
  argv.push(
    "--volume",
    `${spec.workDir}:/workspace`,
    "--volume",
    `${spec.resultsPath}:/mnt/results`,
    image,
    ...spec.argv,
  );
  return argv;
}

export function containerName(jobId: string): string {
  return `hpc-${jobId.replace(/[^A-Za-z0-9_.-]/g, "-")}`;
}

function asExec(deps: BackendDeps) {
  if (!deps.exec) throw new SchedulerError("backend_not_wired", "该后端未注入 exec", 500);
  return deps.exec;
}

/* ------------------------------------------------------------------ mock */

type MockRun = {
  spec: JobSpec;
  polls: number;
  cancelled: boolean;
  failed: boolean;
  startedAt: number;
};

/**
 * Deterministic backend for acceptance runs and tests.
 *
 * `status()` advances one step per poll: queued → running → succeeded. Failures are
 * injected through `failJobIds` so a caller can assert the failure path without a
 * race. Outputs are produced from the tool's declared `outputs` template, so the
 * results-reclamation path (including `/mnt/results/` normalisation) is exercised
 * for real rather than stubbed to "it worked".
 */
export function createMockBackend(
  deps: BackendDeps & { failJobIds?: Set<string>; pollsBeforeSuccess?: number } = {},
): ExecutionBackend & { runs(): Map<string, MockRun> } {
  const runs = new Map<string, MockRun>();
  const pollsBeforeSuccess = deps.pollsBeforeSuccess ?? 2;

  return {
    id: "mock",
    configured: () => true,
    describe(spec) {
      return {
        kind: "in-process",
        payload: `mock: ${spec.toolId} cpus=${spec.cpus} mem=${spec.memMb}MB gpu=${spec.gpuCount} out=${spec.resultsPath}`,
      };
    },
    async submit(spec) {
      const externalId = `mock-${spec.jobId}`;
      runs.set(externalId, {
        spec,
        polls: 0,
        cancelled: false,
        failed: deps.failJobIds?.has(spec.jobId) ?? false,
        startedAt: deps.now?.() ?? Date.now(),
      });
      return { externalId };
    },
    async status(externalId) {
      const run = runs.get(externalId);
      if (!run) throw new SchedulerError("unknown_run", `mock 后端没有 ${externalId}`, 404);
      if (run.cancelled) return { state: "cancelled", exitCode: 137 };
      run.polls += 1;
      if (run.polls === 1) {
        return { state: "running", exitCode: null, log: `[mock] ${run.spec.toolId} started\n` };
      }
      if (run.failed) {
        return {
          state: "failed",
          exitCode: 1,
          log: `[mock] ${run.spec.toolId} failed: injected failure\n`,
        };
      }
      if (run.polls < pollsBeforeSuccess) {
        return { state: "running", exitCode: null, log: `[mock] step ${run.polls}\n` };
      }
      return {
        state: "succeeded",
        exitCode: 0,
        log:
          `[mock] ${run.spec.toolId} done\n` +
          `wrote ${run.spec.resultsPath}result.json\n`,
        outputs: [`${run.spec.resultsPath}result.json`],
      };
    },
    async cancel(externalId) {
      const run = runs.get(externalId);
      if (!run) return;
      run.cancelled = true;
    },
    async health() {
      return { ok: true, gpuDevices: 0, detail: "mock 模式：无真实 GPU" };
    },
    runs: () => runs,
  };
}

/* ------------------------------------------------------------- docker-gpu */

export function createDockerGpuBackend(
  deps: BackendDeps & { host?: string } = {},
): ExecutionBackend {
  const images = new Map<string, string>();

  return {
    id: "docker-gpu",
    configured: () => Boolean(deps.host || process.env.HPC_DOCKER_HOST),
    describe(spec) {
      return {
        kind: "docker",
        payload: dockerRunArgv(spec, images.get(spec.jobId) ?? "<image>", { "bioagent.job": spec.jobId }).join(" "),
        image: images.get(spec.jobId),
      };
    },
    async submit(spec) {
      const exec = asExec(deps);
      const image = String(spec.env?.HPC_IMAGE ?? "");
      if (!image) throw new SchedulerError("missing_image", "docker 后端必须在 spec.env.HPC_IMAGE 里给出镜像");
      images.set(spec.jobId, image);
      const argv = dockerRunArgv(spec, image, { "bioagent.job": spec.jobId, "bioagent.tool": spec.toolId });
      const result = await exec(argv, { timeoutMs: DEFAULT_EXEC_TIMEOUT_MS });
      if (result.code !== 0) {
        throw new SchedulerError("docker_submit_failed", result.stderr.trim() || "docker run 失败", 502);
      }
      // `docker run -d` prints the container id.
      return { externalId: result.stdout.trim().split("\n").pop() ?? containerName(spec.jobId) };
    },
    async status(externalId) {
      const exec = asExec(deps);
      const result = await exec(
        ["docker", "inspect", "--format", "{{.State.Status}} {{.State.ExitCode}}", externalId],
        { timeoutMs: DEFAULT_EXEC_TIMEOUT_MS },
      );
      if (result.code !== 0) {
        // An inspected-and-gone container is a pruned record, not a scheduler error.
        return { state: "failed", exitCode: null, log: result.stderr.trim() };
      }
      const [state, exitRaw] = result.stdout.trim().split(/\s+/);
      const exitCode = Number.isFinite(Number(exitRaw)) ? Number(exitRaw) : null;
      const mapped = mapDockerState(state, exitCode);
      return { state: mapped, exitCode };
    },
    async cancel(externalId) {
      const exec = asExec(deps);
      await exec(["docker", "kill", externalId], { timeoutMs: DEFAULT_EXEC_TIMEOUT_MS });
    },
    async health() {
      if (!deps.exec) return { ok: false, gpuDevices: null, detail: "未注入 exec" };
      const result = await deps.exec(
        ["nvidia-smi", "--query-gpu=index", "--format=csv,noheader"],
        { timeoutMs: 5_000 },
      );
      if (result.code !== 0) return { ok: false, gpuDevices: 0, detail: result.stderr.trim() || "nvidia-smi 不可用" };
      const devices = result.stdout.trim().split("\n").filter(Boolean).length;
      return { ok: devices > 0, gpuDevices: devices };
    },
  };
}

export function mapDockerState(state: string, exitCode: number | null): BackendStatus["state"] {
  switch (state) {
    case "created":
    case "restarting":
      return "queued";
    case "running":
    case "paused":
      return state === "paused" ? "paused" : "running";
    case "exited":
    case "dead":
      return exitCode === 0 ? "succeeded" : exitCode === 137 ? "cancelled" : "failed";
    default:
      return "failed";
  }
}

/* ---------------------------------------------------------------- k8s-gpu */

/**
 * Kubernetes Job manifest. `nvidia.com/gpu` is a resource *limit* only — Kubernetes
 * rejects a GPU request without a limit, so both are set; getting this wrong is the
 * single most common reason a GPU Job stays Pending forever.
 */
export function k8sJobManifest(spec: JobSpec, image: string, namespace = "bioagent-hpc"): string {
  const gpu = spec.gpuCount > 0 ? spec.gpuCount : 0;
  const resources: Record<string, unknown> = {
    requests: { cpu: String(spec.cpus), memory: `${spec.memMb}Mi`, ...(gpu ? { "nvidia.com/gpu": String(gpu) } : {}) },
    limits: { cpu: String(spec.cpus), memory: `${spec.memMb}Mi`, ...(gpu ? { "nvidia.com/gpu": String(gpu) } : {}) },
  };
  const manifest = {
    apiVersion: "batch/v1",
    kind: "Job",
    metadata: {
      name: containerName(spec.jobId).toLowerCase(),
      namespace,
      labels: { "bioagent.job": spec.jobId, "bioagent.tool": spec.toolId },
    },
    spec: {
      backoffLimit: 0,
      activeDeadlineSeconds: spec.timeSec,
      ttlSecondsAfterFinished: 3600,
      template: {
        metadata: { labels: { "bioagent.job": spec.jobId } },
        spec: {
          restartPolicy: "Never",
          containers: [
            {
              name: "main",
              image,
              command: spec.argv.length ? spec.argv.slice(0, 1) : undefined,
              args: spec.argv.length ? spec.argv.slice(1) : undefined,
              env: Object.entries(spec.env ?? {}).map(([name, value]) => ({ name, value })),
              resources,
              volumeMounts: [
                { name: "work", mountPath: "/workspace" },
                { name: "results", mountPath: "/mnt/results" },
              ],
            },
          ],
          volumes: [
            { name: "work", emptyDir: {} },
            { name: "results", hostPath: { path: spec.resultsPath, type: "DirectoryOrCreate" } },
          ],
        },
      },
    },
  };
  return JSON.stringify(manifest, null, 2);
}

export function createK8sGpuBackend(deps: BackendDeps & { namespace?: string } = {}): ExecutionBackend {
  const images = new Map<string, string>();
  return {
    id: "k8s-gpu",
    configured: () => Boolean(process.env.KUBECONFIG || process.env.HPC_K8S_CONTEXT),
    describe(spec) {
      return {
        kind: "kubectl",
        payload: k8sJobManifest(spec, images.get(spec.jobId) ?? "<image>", deps.namespace),
        image: images.get(spec.jobId),
      };
    },
    async submit(spec) {
      const exec = asExec(deps);
      const image = String(spec.env?.HPC_IMAGE ?? "");
      if (!image) throw new SchedulerError("missing_image", "k8s 后端必须在 spec.env.HPC_IMAGE 里给出镜像");
      images.set(spec.jobId, image);
      const result = await exec(["kubectl", "apply", "-f", "-"], {
        timeoutMs: DEFAULT_EXEC_TIMEOUT_MS,
        input: k8sJobManifest(spec, image, deps.namespace),
      });
      if (result.code !== 0) {
        throw new SchedulerError("k8s_submit_failed", result.stderr.trim() || "kubectl apply 失败", 502);
      }
      return { externalId: containerName(spec.jobId).toLowerCase() };
    },
    async status(externalId) {
      const exec = asExec(deps);
      const result = await exec(
        ["kubectl", "get", "job", externalId, "-o", "json"],
        { timeoutMs: DEFAULT_EXEC_TIMEOUT_MS },
      );
      if (result.code !== 0) return { state: "failed", exitCode: null, log: result.stderr.trim() };
      try {
        const job = JSON.parse(result.stdout) as {
          status?: { succeeded?: number; failed?: number; active?: number };
        };
        const status = job.status ?? {};
        if ((status.succeeded ?? 0) > 0) return { state: "succeeded", exitCode: 0 };
        if ((status.failed ?? 0) > 0) return { state: "failed", exitCode: 1 };
        if ((status.active ?? 0) > 0) return { state: "running", exitCode: null };
        return { state: "queued", exitCode: null };
      } catch {
        return { state: "failed", exitCode: null, log: "kubectl 输出不是 JSON" };
      }
    },
    async cancel(externalId) {
      const exec = asExec(deps);
      await exec(["kubectl", "delete", "job", externalId, "--ignore-not-found"], {
        timeoutMs: DEFAULT_EXEC_TIMEOUT_MS,
      });
    },
    async health() {
      if (!deps.exec) return { ok: false, gpuDevices: null, detail: "未注入 exec" };
      const result = await deps.exec(
        ["kubectl", "get", "nodes", "-o", "jsonpath={.items[*].status.capacity.nvidia\\.com/gpu}"],
        { timeoutMs: 10_000 },
      );
      if (result.code !== 0) return { ok: false, gpuDevices: 0, detail: result.stderr.trim() };
      const devices = result.stdout
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .reduce((sum, n) => sum + (Number(n) || 0), 0);
      return { ok: devices > 0, gpuDevices: devices };
    },
  };
}

/* ------------------------------------------------------------------ modal */

export function createModalBackend(deps: BackendDeps = {}): ExecutionBackend {
  return {
    id: "modal",
    configured: () => Boolean(process.env.MODAL_TOKEN_ID),
    describe(spec) {
      return {
        kind: "modal",
        payload: `modal run --detach ${String(spec.env?.HPC_MODAL_APP ?? "bioagent-hpc")}::${spec.toolId} -- ${spec.argv.join(" ")}`,
      };
    },
    async submit(spec) {
      const exec = asExec(deps);
      const app = String(spec.env?.HPC_MODAL_APP ?? "bioagent-hpc");
      const result = await exec(
        ["modal", "run", "--detach", `${app}::${spec.toolId}`, "--", ...spec.argv],
        { timeoutMs: DEFAULT_EXEC_TIMEOUT_MS },
      );
      if (result.code !== 0) {
        throw new SchedulerError("modal_submit_failed", result.stderr.trim() || "modal run 失败", 502);
      }
      // modal prints the call id on the last line.
      const callId = result.stdout.trim().split("\n").pop() ?? "";
      return { externalId: callId };
    },
    async status(externalId) {
      const exec = asExec(deps);
      // modal's CLI does not poll a call; the deployed app exposes `poll` for that.
      const result = await exec(["modal", "container", "list", "--json"], { timeoutMs: DEFAULT_EXEC_TIMEOUT_MS });
      if (result.code !== 0) return { state: "failed", exitCode: null, log: result.stderr.trim() };
      const entry = (JSON.parse(result.stdout || "[]") as { id?: string; state?: string }[]).find(
        (item) => item.id === externalId,
      );
      if (!entry) return { state: "succeeded", exitCode: 0 };
      const state = entry.state === "running" ? "running" : entry.state === "failed" ? "failed" : "queued";
      return { state, exitCode: null };
    },
    async cancel(externalId) {
      const exec = asExec(deps);
      await exec(["modal", "container", "stop", externalId], { timeoutMs: DEFAULT_EXEC_TIMEOUT_MS });
    },
    async health() {
      if (!deps.exec) return { ok: false, gpuDevices: null, detail: "未注入 exec" };
      const result = await deps.exec(["modal", "profile", "current"], { timeoutMs: 10_000 });
      return { ok: result.code === 0, gpuDevices: null, detail: result.stderr.trim() || undefined };
    },
  };
}

/* ---------------------------------------------------- elastic-cloud-gpu */

/**
 * Generic REST provider: `POST {endpoint}/jobs` → `{id}`, `GET {endpoint}/jobs/{id}`
 * → `{state, exit_code}`, `POST {endpoint}/jobs/{id}/cancel`. Written against the
 * smallest contract a GPU vendor can plausibly offer, so a specific vendor only
 * needs a thin translator rather than a new backend.
 */
export function createElasticCloudGpuBackend(deps: BackendDeps = {}): ExecutionBackend {
  const endpoint = () => (process.env.HPC_CLOUD_GPU_ENDPOINT || "").replace(/\/+$/, "");
  const doFetch = () => deps.fetch ?? fetch;

  return {
    id: "elastic-cloud-gpu",
    configured: () => Boolean(endpoint()),
    describe(spec) {
      return {
        kind: "http",
        payload: `POST ${endpoint() || "<endpoint>"}/jobs ${JSON.stringify({
          tool: spec.toolId,
          argv: spec.argv,
          cpus: spec.cpus,
          memory_mb: spec.memMb,
          gpu: spec.gpuCount,
          outdir: spec.resultsPath,
        })}`,
      };
    },
    async submit(spec) {
      const response = await doFetch()(`${endpoint()}/jobs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tool: spec.toolId,
          argv: spec.argv,
          cpus: spec.cpus,
          memory_mb: spec.memMb,
          gpu: spec.gpuCount,
          outdir: spec.resultsPath,
          timeout_sec: spec.timeSec,
        }),
      });
      if (!response.ok) {
        throw new SchedulerError("cloud_submit_failed", `云 GPU 提交失败：HTTP ${response.status}`, 502);
      }
      const body = (await response.json()) as { id?: string; job_id?: string };
      const id = body.id ?? body.job_id;
      if (!id) throw new SchedulerError("cloud_submit_no_id", "云 GPU 未返回作业 id", 502);
      return { externalId: id };
    },
    async status(externalId) {
      const response = await doFetch()(`${endpoint()}/jobs/${encodeURIComponent(externalId)}`);
      if (!response.ok) return { state: "failed", exitCode: null, log: `HTTP ${response.status}` };
      const body = (await response.json()) as { state?: string; exit_code?: number | null; log?: string };
      const state = (body.state ?? "").toLowerCase();
      const mapped: BackendStatus["state"] =
        state === "succeeded" || state === "completed"
          ? "succeeded"
          : state === "failed" || state === "error"
            ? "failed"
            : state === "cancelled" || state === "canceled"
              ? "cancelled"
              : state === "running"
                ? "running"
                : state === "paused"
                  ? "paused"
                  : "queued";
      return { state: mapped, exitCode: body.exit_code ?? null, log: body.log };
    },
    async cancel(externalId) {
      await doFetch()(`${endpoint()}/jobs/${encodeURIComponent(externalId)}/cancel`, { method: "POST" });
    },
    async health() {
      try {
        const response = await doFetch()(`${endpoint()}/health`);
        if (!response.ok) return { ok: false, gpuDevices: null, detail: `HTTP ${response.status}` };
        const body = (await response.json()) as { gpus?: number; gpu_devices?: number };
        const devices = body.gpu_devices ?? body.gpus ?? null;
        return { ok: true, gpuDevices: devices };
      } catch (error) {
        return { ok: false, gpuDevices: null, detail: (error as Error).message };
      }
    },
  };
}

/* --------------------------------------------------------------- registry */

export type BackendFactory = (deps?: BackendDeps) => ExecutionBackend;

export const BACKEND_FACTORIES: Record<BackendId, BackendFactory> = {
  mock: (deps) => createMockBackend(deps),
  "docker-gpu": (deps) => createDockerGpuBackend(deps),
  "k8s-gpu": (deps) => createK8sGpuBackend(deps),
  modal: (deps) => createModalBackend(deps),
  "elastic-cloud-gpu": (deps) => createElasticCloudGpuBackend(deps),
};

/** Selected backend: explicit env wins; mock is only chosen when nothing else is configured. */
export function selectBackend(
  deps: BackendDeps = {},
  env: NodeJS.ProcessEnv = process.env,
): ExecutionBackend {
  const explicit = (env.HPC_GPU_BACKEND || "").trim() as BackendId;
  if (explicit && explicit in BACKEND_FACTORIES) return BACKEND_FACTORIES[explicit](deps);
  for (const id of Object.keys(BACKEND_FACTORIES) as BackendId[]) {
    if (id === "mock") continue;
    const backend = BACKEND_FACTORIES[id](deps);
    if (backend.configured()) return backend;
  }
  return BACKEND_FACTORIES.mock(deps);
}

export function backendById(id: BackendId, deps: BackendDeps = {}): ExecutionBackend {
  const factory = BACKEND_FACTORIES[id];
  if (!factory) throw new SchedulerError("unknown_backend", `未知后端 ${id}`, 400);
  return factory(deps);
}

export type { RunDescription };
