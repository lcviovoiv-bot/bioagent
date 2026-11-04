/**
 * P4': the runtime boundary for one organisation's A1 container.
 *
 * Upstream Biomni executes model-generated code in the caller's process. In the
 * hosted multi-tenant build that is replaced by one container per organisation:
 * the container boundary (namespaces, no network, read-only root, a single
 * read-only data-lake bind) is the isolation, so the generated payload inside
 * it does not stack a second bubblewrap sandbox.
 *
 * The frozen gate must never reach this module. `frozen` keeps running the
 * existing bwrap/cgroup path, where the host itself owns the sandbox; a
 * container boundary is only a substitute for that path in `biomni` mode.
 */
import { a1GateMode } from "./gate-mode";

/** Server-owned data-lake root. Never accepted from request/config input. */
export const TENANT_DATA_LAKE_ROOT = "/data";
/** Where the organisation's data lake appears inside the container. */
export const TENANT_DATA_LAKE_MOUNT = "/data";
/** Unprivileged uid:gid used by the payload image. */
export const TENANT_CONTAINER_USER = "65534:65534";

const ORGANIZATION_ID = /^[A-Za-z0-9_-]{1,64}$/;
// Repository/name:tag plus optional @sha256 digest. No whitespace, comma, or
// leading dash, so an image can never smuggle another docker option.
const IMAGE = /^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,255}$/;

const DEFAULT_MEMORY_MB = 2048;
const DEFAULT_CPUS = 1;
const DEFAULT_WALL_SECONDS = 900;
const MIN_MEMORY_MB = 64;
const MAX_MEMORY_MB = 131_072;
const MAX_CPUS = 64;
const MAX_WALL_SECONDS = 86_400;

export type TenantRuntimeSpec = {
  organizationId: string;
  image: string;
  dataLakePath: string;
  memoryMb: number;
  cpus: number;
  wallSeconds: number;
};

/**
 * Operator/organisation configuration. `dataLakePath` is deliberately absent:
 * a caller cannot override it, and any such field on the object is ignored.
 */
export type TenantRuntimeInput = {
  organizationId: string;
  image: string;
  memoryMb?: number;
  cpus?: number;
  wallSeconds?: number;
};

export class TenantRuntimeError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "TenantRuntimeError";
  }
}

/**
 * True only when the Biomni gate is open. Container isolation is the substitute
 * for the hosted bwrap path, not an extra layer on top of the frozen one.
 */
export function tenantRuntimeAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return a1GateMode(env) === "biomni";
}

export function assertTenantRuntimeGate(env: NodeJS.ProcessEnv = process.env): void {
  if (!tenantRuntimeAllowed(env)) {
    throw new TenantRuntimeError("tenant_runtime_gate_mode_denied");
  }
}

function requireInteger(value: unknown, low: number, high: number, code: string, fallback?: number): number {
  if (value === undefined && fallback !== undefined) {
    return fallback;
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < low || value > high) {
    throw new TenantRuntimeError(code);
  }
  return value;
}

function requireCpus(value: unknown): number {
  if (value === undefined) {
    return DEFAULT_CPUS;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0.1 || value > MAX_CPUS) {
    throw new TenantRuntimeError("tenant_cpus_invalid");
  }
  // Docker accepts fractional CPUs; round to milli-CPU to keep the rendered
  // argument deterministic across JS engines.
  const rounded = Math.round(value * 1000) / 1000;
  if (rounded <= 0) {
    throw new TenantRuntimeError("tenant_cpus_invalid");
  }
  return rounded;
}

function requireOrganizationId(value: unknown): string {
  if (typeof value !== "string" || !ORGANIZATION_ID.test(value)) {
    throw new TenantRuntimeError("tenant_organization_id_invalid");
  }
  return value;
}

function requireImage(value: unknown): string {
  if (
    typeof value !== "string" ||
    !IMAGE.test(value) ||
    value.startsWith("-") ||
    value.includes("..") ||
    /\s/.test(value) ||
    value.includes(",")
  ) {
    throw new TenantRuntimeError("tenant_image_invalid");
  }
  return value;
}

/** The only place the data-lake path is built. It is never read from input. */
export function tenantDataLakePath(organizationId: string): string {
  const id = requireOrganizationId(organizationId);
  return `${TENANT_DATA_LAKE_ROOT}/org-${id}`;
}

/** Build the canonical runtime spec from trusted organisation configuration. */
export function buildTenantRuntimeSpec(
  input: TenantRuntimeInput,
  env: NodeJS.ProcessEnv = process.env,
): TenantRuntimeSpec {
  // Frozen mode must keep the existing bwrap/cgroup runtime; it must not
  // silently switch to a container boundary.
  assertTenantRuntimeGate(env);
  if (typeof input !== "object" || input === null) {
    throw new TenantRuntimeError("tenant_runtime_config_invalid");
  }
  const organizationId = requireOrganizationId(input.organizationId);
  const image = requireImage(input.image);
  const memoryMb = requireInteger(input.memoryMb, MIN_MEMORY_MB, MAX_MEMORY_MB, "tenant_memory_limit_invalid", DEFAULT_MEMORY_MB);
  const cpus = requireCpus(input.cpus);
  const wallSeconds = requireInteger(input.wallSeconds, 1, MAX_WALL_SECONDS, "tenant_wall_limit_invalid", DEFAULT_WALL_SECONDS);
  return {
    organizationId,
    image,
    // Derived on the server; a user-supplied `dataLakePath` is ignored even if
    // the caller smuggles one into the object.
    dataLakePath: tenantDataLakePath(organizationId),
    memoryMb,
    cpus,
    wallSeconds,
  };
}

function validateSpecFields(spec: TenantRuntimeSpec): void {
  if (typeof spec !== "object" || spec === null) {
    throw new TenantRuntimeError("tenant_runtime_spec_invalid");
  }
  const organizationId = requireOrganizationId(spec.organizationId);
  requireImage(spec.image);
  if (spec.dataLakePath !== tenantDataLakePath(organizationId)) {
    throw new TenantRuntimeError("tenant_datalake_path_not_canonical");
  }
  requireInteger(spec.memoryMb, MIN_MEMORY_MB, MAX_MEMORY_MB, "tenant_memory_limit_missing");
  requireInteger(spec.wallSeconds, 1, MAX_WALL_SECONDS, "tenant_wall_limit_invalid");
  requireCpus(spec.cpus);
}

function renderArgsUnchecked(spec: TenantRuntimeSpec): string[] {
  validateSpecFields(spec);
  return [
    "docker",
    "run",
    "--rm",
    "--interactive",
    "--network",
    "none",
    "--memory",
    `${spec.memoryMb}m`,
    "--memory-swap",
    `${spec.memoryMb}m`,
    "--cpus",
    String(spec.cpus),
    "--read-only",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--pids-limit",
    "256",
    "--user",
    TENANT_CONTAINER_USER,
    "--tmpfs",
    "/tmp:rw,nosuid,nodev,noexec,size=64m",
    "--tmpfs",
    "/work:rw,nosuid,nodev,noexec,size=256m",
    "--workdir",
    "/work",
    // The only host path exposed to the payload. The source is the
    // server-derived canonical path, never caller input.
    "--mount",
    `type=bind,source=${spec.dataLakePath},target=${TENANT_DATA_LAKE_MOUNT},readonly`,
    spec.image,
  ];
}

/** Render `docker run` arguments for one tenant. */
export function renderContainerArgs(
  spec: TenantRuntimeSpec,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  assertTenantRuntimeGate(env);
  const args = renderArgsUnchecked(spec);
  // Check the exact vector that will be executed, not just the spec.
  assertTenantIsolation(spec, args);
  return args;
}

type ParsedMount = { source: string; target: string; readonly: boolean };

function parseMount(value: string, index: number): ParsedMount {
  if (typeof value !== "string" || value.length === 0) {
    throw new TenantRuntimeError("tenant_mount_invalid");
  }
  const fields = new Map<string, string>();
  let readonly = false;
  for (const token of value.split(",")) {
    if (token === "readonly" || token === "ro") {
      readonly = true;
      continue;
    }
    const at = token.indexOf("=");
    if (at <= 0) {
      throw new TenantRuntimeError("tenant_mount_invalid");
    }
    const key = token.slice(0, at);
    const item = token.slice(at + 1);
    if (key === "type" || key === "source" || key === "src" || key === "target" || key === "dst" || key === "readonly") {
      if (key === "readonly") {
        readonly = true;
        continue;
      }
      fields.set(key === "src" ? "source" : key === "dst" ? "target" : key, item);
    } else {
      throw new TenantRuntimeError("tenant_mount_option_forbidden");
    }
  }
  const source = fields.get("source");
  const target = fields.get("target");
  const type = fields.get("type");
  if (!source || !target || type !== "bind") {
    throw new TenantRuntimeError("tenant_mount_invalid");
  }
  void index;
  return { source, target, readonly };
}

function parseVolume(value: string): ParsedMount {
  if (typeof value !== "string") {
    throw new TenantRuntimeError("tenant_mount_invalid");
  }
  const parts = value.split(":");
  if (parts.length < 2 || parts.length > 3 || !parts[0] || !parts[1]) {
    throw new TenantRuntimeError("tenant_mount_invalid");
  }
  const [source, target, options = ""] = parts;
  const flags = options.split(",");
  return { source, target, readonly: flags.includes("ro") || flags.includes("readonly") };
}

/**
 * Validate the isolation invariants for a spec and, when supplied, the exact
 * `docker run` vector that will execute it. Violations throw rather than
 * degrading to a weaker boundary.
 */
export function assertTenantIsolation(
  spec: TenantRuntimeSpec,
  args: readonly string[] = renderArgsUnchecked(spec),
): void {
  validateSpecFields(spec);
  if (!Array.isArray(args) || args.length < 2 || args[0] !== "docker" || args[1] !== "run") {
    throw new TenantRuntimeError("tenant_docker_run_argv_invalid");
  }
  const vector = args as string[];
  if (vector.some((item) => typeof item !== "string" || item.length === 0)) {
    throw new TenantRuntimeError("tenant_docker_run_argv_invalid");
  }

  const has = (flag: string) => vector.includes(flag);
  const valueOf = (flag: string): string | undefined => {
    const at = vector.indexOf(flag);
    if (at < 0) return undefined;
    if (at + 1 >= vector.length) throw new TenantRuntimeError("tenant_docker_run_argv_invalid");
    return vector[at + 1];
  };

  if (!has("--rm")) {
    throw new TenantRuntimeError("tenant_ephemeral_flag_missing");
  }

  // --- network: must be exactly `none`, and must be present -----------------
  let network: string | undefined;
  for (let i = 0; i < vector.length; i += 1) {
    const token = vector[i];
    if (token === "--network" || token === "--net") {
      network = vector[i + 1];
    } else if (token.startsWith("--network=") || token.startsWith("--net=")) {
      network = token.slice(token.indexOf("=") + 1);
    }
  }
  if (network === undefined) {
    throw new TenantRuntimeError("tenant_network_isolation_missing");
  }
  if (network !== "none") {
    throw new TenantRuntimeError("tenant_network_not_none");
  }

  // --- memory: hard cap required, and it must match the spec ---------------
  const memory = valueOf("--memory") ?? vector.find((item) => item.startsWith("--memory="))?.slice("--memory=".length);
  if (memory === undefined) {
    throw new TenantRuntimeError("tenant_memory_limit_missing");
  }
  if (memory !== `${spec.memoryMb}m`) {
    throw new TenantRuntimeError("tenant_memory_limit_mismatch");
  }
  const cpus = valueOf("--cpus");
  if (cpus !== String(spec.cpus)) {
    throw new TenantRuntimeError("tenant_cpu_limit_missing");
  }

  // --- read-only root -------------------------------------------------------
  if (!has("--read-only")) {
    throw new TenantRuntimeError("tenant_readonly_root_missing");
  }

  // --- privilege and host escape hatches -----------------------------------
  for (const token of vector) {
    if (
      token === "--privileged" ||
      token.startsWith("--privileged=") ||
      token === "--cap-add" ||
      token.startsWith("--cap-add=") ||
      token === "--device" ||
      token.startsWith("--device=") ||
      token === "--env-file" ||
      token.startsWith("--env-file=") ||
      token === "--volumes-from" ||
      token.startsWith("--volumes-from=") ||
      token === "--pid=host" ||
      token === "--ipc=host" ||
      token === "--userns=host" ||
      token === "--uts=host"
    ) {
      throw new TenantRuntimeError("tenant_privilege_option_forbidden");
    }
  }

  // --- bind mounts: exactly the canonical data-lake path -------------------
  const mounts: ParsedMount[] = [];
  for (let i = 0; i < vector.length; i += 1) {
    const token = vector[i];
    if (token === "--mount") {
      mounts.push(parseMount(vector[i + 1], i));
      i += 1;
    } else if (token.startsWith("--mount=")) {
      mounts.push(parseMount(token.slice("--mount=".length), i));
    } else if (token === "--volume" || token === "-v") {
      mounts.push(parseVolume(vector[i + 1]));
      i += 1;
    } else if (token.startsWith("--volume=")) {
      mounts.push(parseVolume(token.slice("--volume=".length)));
    }
  }
  if (mounts.length !== 1) {
    throw new TenantRuntimeError(mounts.length === 0 ? "tenant_datalake_mount_missing" : "tenant_extra_mount_forbidden");
  }
  const mount = mounts[0];
  if (mount.source !== spec.dataLakePath) {
    throw new TenantRuntimeError("tenant_mount_out_of_bounds");
  }
  if (mount.target !== TENANT_DATA_LAKE_MOUNT) {
    throw new TenantRuntimeError("tenant_mount_target_invalid");
  }
  if (!mount.readonly) {
    throw new TenantRuntimeError("tenant_mount_not_readonly");
  }
  for (const path of [mount.source, mount.target]) {
    if (
      path === "/" ||
      path.startsWith("/opt") ||
      path.includes("/.env") ||
      path.endsWith("/.env") ||
      path.includes("docker.sock")
    ) {
      throw new TenantRuntimeError("tenant_mount_out_of_bounds");
    }
  }

  // A `.env` file is never passed by path, inside an image option or as an
  // environment file; the payload must not load caller credentials.
  for (const token of vector) {
    if (token.includes(".env")) {
      throw new TenantRuntimeError("tenant_dotenv_forbidden");
    }
  }
}
