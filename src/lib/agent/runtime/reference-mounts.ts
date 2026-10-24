/**
 * WB5B — approved-execution readonly reference-mount contract (runtime side).
 *
 * Division of labour:
 * - `registry.ts` owns manifest truth: server-side registry read, per-file
 *   SHA-256, symlink refusal, owner scope, GPU validation (`preflight...`).
 * - `readonly-mount.ts` owns path separation: host paths are derived only from
 *   the server-side registry root; container aliases live under a fixed
 *   readonly namespace distinct from any writable input.
 * - THIS module owns the approved-run snapshot contract: what an approval may
 *   persist about reference mounts, how a worker re-verifies that snapshot
 *   against the same server-side truth before execution, and the fail-closed
 *   executor seam that decides whether non-empty mounts may approve at all.
 *
 * Hard rules (agents/v35/WB5B.md):
 * - The snapshot carries IDENTITY ONLY (resourceId/version/manifestSha256/
 *   containerAlias/readOnly/isolation). Host paths are never persisted and
 *   never accepted from anywhere; client hostPath/proof booleans are rejected
 *   by the strict parser.
 * - Verification re-reads the registry server-side and requires the manifest
 *   version/hash plus owner/project/run/inputHash/revision to match the
 *   approving snapshot exactly.
 * - Readonly reference mounts and writable inputs live in disjoint
 *   namespaces; `readOnly: true` here is a CONTRACT claim, not OS-isolation
 *   evidence — `isolation` says which, and only a real verified readonly
 *   consumer may ever upgrade it. Without one, approvals with mounts fail
 *   closed (`reference_mount_adapter_unavailable` stays the truth).
 */
import {
  REFERENCE_IDS,
  validateReferenceVersion,
  type ReferenceId,
  type ResolvedReferenceBinding,
} from "@/lib/references/registry";
import {
  assertPathSeparated,
  deriveContainerAlias,
  deriveHostPath,
} from "@/lib/references/readonly-mount";

export const REFERENCE_MOUNT_SNAPSHOT_SCHEMA = 1;
export const READONLY_MOUNT_NAMESPACE = "/mnt/biomni-refs/";
/** Writable user inputs live here (AIRWAY_PLATFORM_INPUT and friends). */
export const WRITABLE_INPUT_NAMESPACE = "/mnt/user-uploads";

export type ReferenceMountIsolation = "contract_only" | "verified_readonly_consumer";

/** Identity-only mount entry persisted with the approval evidence. */
export type ApprovedReferenceMountEntry = {
  resourceId: ReferenceId;
  version: string;
  manifestSha256: string;
  containerAlias: string;
  readOnly: true;
  isolation: ReferenceMountIsolation;
};

export type ApprovedReferenceMountsSnapshot = {
  schema: typeof REFERENCE_MOUNT_SNAPSHOT_SCHEMA;
  runId: string;
  ownerId: string;
  projectId: string;
  inputHash: string;
  revision: number;
  mounts: ApprovedReferenceMountEntry[];
};

/** Server-side resolution adds the derived host path — never persisted. */
export type ResolvedReferenceMount = ApprovedReferenceMountEntry & { hostPath: string };

export class ReferenceMountContractError extends Error {
  constructor(message: string, readonly code: string) { super(message); }
}

function fail(message: string, code: string): never {
  throw new ReferenceMountContractError(message, code);
}

const SHA256 = /^[a-f0-9]{64}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/;

/* ------------------------------------------------------------------ *
 * Build (approve side): validated bindings → identity-only snapshot
 * ------------------------------------------------------------------ */

export function buildApprovedReferenceMounts(input: {
  runId: string;
  ownerId: string;
  projectId: string;
  inputHash: string;
  revision: number;
  bindings: ResolvedReferenceBinding[];
}): ApprovedReferenceMountsSnapshot {
  const seen = new Set<string>();
  const mounts: ApprovedReferenceMountEntry[] = [];
  for (const binding of input.bindings) {
    if (!REFERENCE_IDS.includes(binding.resourceId)) fail("Unknown reference resource", "invalid_binding");
    if (!ID_RE.test(binding.version)) fail("Unsafe reference version", "invalid_binding");
    if (typeof binding.manifestSha256 !== "string" || !SHA256.test(binding.manifestSha256)) {
      fail("Binding lacks a verified manifest SHA-256", "invalid_binding");
    }
    if (seen.has(binding.resourceId)) fail("Duplicate reference resource", "duplicate_binding");
    seen.add(binding.resourceId);
    mounts.push({
      resourceId: binding.resourceId,
      version: binding.version,
      manifestSha256: binding.manifestSha256,
      containerAlias: deriveContainerAlias(binding.resourceId, binding.version),
      readOnly: true,
      // No verified readonly consumer exists yet — a contract snapshot may
      // never claim more. Only real Linux consumer evidence can upgrade this.
      isolation: "contract_only",
    });
  }
  return {
    schema: REFERENCE_MOUNT_SNAPSHOT_SCHEMA,
    runId: input.runId,
    ownerId: input.ownerId,
    projectId: input.projectId,
    inputHash: input.inputHash,
    revision: input.revision,
    mounts,
  };
}

/* ------------------------------------------------------------------ *
 * Parse (worker side): strict, identity-only, rejects client injection
 * ------------------------------------------------------------------ */

const ENTRY_KEYS = new Set(["resourceId", "version", "manifestSha256", "containerAlias", "readOnly", "isolation"]);
const SNAPSHOT_KEYS = new Set(["schema", "runId", "ownerId", "projectId", "inputHash", "revision", "mounts"]);

export function parseApprovedReferenceMounts(raw: unknown): ApprovedReferenceMountsSnapshot | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.schema !== REFERENCE_MOUNT_SNAPSHOT_SCHEMA) return null;
  if (Object.keys(record).some((key) => !SNAPSHOT_KEYS.has(key))) return null;
  if (typeof record.runId !== "string" || !record.runId.trim()) return null;
  if (typeof record.ownerId !== "string" || !record.ownerId.trim()) return null;
  if (typeof record.projectId !== "string" || !record.projectId.trim()) return null;
  if (typeof record.inputHash !== "string" || !SHA256.test(record.inputHash)) return null;
  if (!Number.isSafeInteger(record.revision) || (record.revision as number) < 1) return null;
  if (!Array.isArray(record.mounts) || record.mounts.length > REFERENCE_IDS.length) return null;
  const mounts: ApprovedReferenceMountEntry[] = [];
  for (const entry of record.mounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const item = entry as Record<string, unknown>;
    if (Object.keys(item).some((key) => !ENTRY_KEYS.has(key))) return null; // hostPath/proof/... → reject
    if (!REFERENCE_IDS.includes(item.resourceId as ReferenceId)) return null;
    if (typeof item.version !== "string" || !ID_RE.test(item.version)) return null;
    if (typeof item.manifestSha256 !== "string" || !SHA256.test(item.manifestSha256)) return null;
    if (item.readOnly !== true) return null; // readonly is the only legal contract value
    if (item.isolation !== "contract_only" && item.isolation !== "verified_readonly_consumer") return null;
    if (typeof item.containerAlias !== "string") return null;
    if (item.containerAlias !== deriveContainerAlias(item.resourceId as ReferenceId, item.version)) return null;
    if (!item.containerAlias.startsWith(READONLY_MOUNT_NAMESPACE)) return null;
    mounts.push({
      resourceId: item.resourceId as ReferenceId,
      version: item.version,
      manifestSha256: item.manifestSha256,
      containerAlias: item.containerAlias,
      readOnly: true,
      isolation: item.isolation,
    });
  }
  return {
    schema: REFERENCE_MOUNT_SNAPSHOT_SCHEMA,
    runId: record.runId,
    ownerId: record.ownerId,
    projectId: record.projectId,
    inputHash: record.inputHash,
    revision: record.revision as number,
    mounts,
  };
}

/* ------------------------------------------------------------------ *
 * Namespace separation: readonly refs vs writable inputs
 * ------------------------------------------------------------------ */

export function assertNamespaceSeparated(
  readOnlyAliases: string[],
  writableRoots: string[],
): { ok: true } | { ok: false; reason: string } {
  for (const alias of readOnlyAliases) {
    if (!alias.startsWith(READONLY_MOUNT_NAMESPACE)) {
      return { ok: false, reason: `只读挂载 ${alias} 不在只读命名空间 ${READONLY_MOUNT_NAMESPACE} 下` };
    }
    for (const root of writableRoots) {
      if (root.trim() && (alias === root || alias.startsWith(root.endsWith("/") ? root : `${root}/`) || root.startsWith(alias))) {
        return { ok: false, reason: `只读挂载 ${alias} 与可写输入根 ${root} 命名空间重叠` };
      }
    }
  }
  for (const root of writableRoots) {
    if (root.startsWith(READONLY_MOUNT_NAMESPACE)) {
      return { ok: false, reason: `可写输入根 ${root} 不得位于只读命名空间内` };
    }
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * Verify (worker side): snapshot vs server-side registry truth
 * ------------------------------------------------------------------ */

export async function verifyReferenceMountSnapshot(input: {
  snapshot: ApprovedReferenceMountsSnapshot;
  runId: string;
  ownerId: string;
  projectId: string;
  inputHash: string;
  revision: number;
  registryRoot?: string;
}): Promise<{ mounts: ResolvedReferenceMount[] }> {
  const s = input.snapshot;
  // The approving context must match the snapshot exactly — a snapshot replayed
  // against another run/owner/project/revision/input cannot be trusted.
  if (
    s.runId !== input.runId || s.ownerId !== input.ownerId || s.projectId !== input.projectId ||
    s.inputHash !== input.inputHash || s.revision !== input.revision
  ) {
    fail("Reference-mount snapshot does not match the approving run/owner/project/revision/input", "snapshot_scope_mismatch");
  }
  const resolved: ResolvedReferenceMount[] = [];
  const registryRoot = input.registryRoot ?? process.env.BIOMNI_REFERENCE_REGISTRY_ROOT;
  if (!registryRoot && s.mounts.length) fail("Reference registry root is not configured", "registry_unavailable");
  for (const entry of s.mounts) {
    // Server-side re-read: manifest bytes, per-file hashes, owner scope, GPU
    // evidence — all re-derived NOW, nothing trusted from the snapshot beyond
    // the identity pin above.
    const { manifest, manifestSha256 } = await validateReferenceVersion({
      resourceId: entry.resourceId,
      version: entry.version,
      expectedManifestSha256: entry.manifestSha256,
      registryRoot,
    });
    if (manifestSha256 !== entry.manifestSha256) fail("Manifest hash changed since approval", "manifest_hash_mismatch");
    if (manifest.ownerScope.kind === "project" && (manifest.ownerScope.projectId !== s.projectId || manifest.ownerScope.ownerId !== s.ownerId)) {
      fail("Project-scoped reference left the approving owner scope", "scope_mismatch");
    }
    if (entry.isolation === "verified_readonly_consumer" && manifest.validation.state !== "available") {
      fail("Snapshot claims a verified consumer for a non-available reference", "isolation_claim_invalid");
    }
    const hostPath = deriveHostPath(registryRoot as string, entry.resourceId, entry.version);
    const separated = assertPathSeparated({ hostPath, containerAlias: entry.containerAlias });
    if (!separated.ok) fail(separated.reason, "path_not_separated");
    resolved.push({ ...entry, hostPath });
  }
  const namespace = assertNamespaceSeparated(resolved.map((m) => m.containerAlias), [WRITABLE_INPUT_NAMESPACE]);
  if (!namespace.ok) fail(namespace.reason, "namespace_overlap");
  return { mounts: resolved };
}

/* ------------------------------------------------------------------ *
 * Fail-closed executor seam (approval gate)
 * ------------------------------------------------------------------ */

/**
 * The ONLY way non-empty reference mounts may pass approval: a real, verified
 * readonly consumer registered from the server side. Nothing registers one
 * today — the default stays null and approvals keep failing closed with
 * `reference_mount_adapter_unavailable`. A fake executor proves parameter
 * pass-through in tests only; there is deliberately no "fake" kind here, so
 * no test double can unlock a real approval.
 */
export type ReferenceMountExecutor = {
  kind: "verified_readonly_consumer";
  prepare(snapshot: ApprovedReferenceMountsSnapshot): Promise<void>;
};

let executor: ReferenceMountExecutor | null = null;

export function setReferenceMountExecutor(next: ReferenceMountExecutor | null): void {
  executor = next;
}

export function getReferenceMountExecutor(): ReferenceMountExecutor | null {
  return executor;
}

/** True only when a verified readonly consumer is registered server-side. */
export function referenceMountAdapterAvailable(): boolean {
  return executor?.kind === "verified_readonly_consumer";
}

/**
 * The approve-route decision: non-empty mounts require the verified executor.
 * Throws the historical `reference_mount_adapter_unavailable` otherwise —
 * preflight success alone never equals a real mount capability.
 */
export async function approveReferenceMountsOrThrow(
  snapshot: ApprovedReferenceMountsSnapshot,
): Promise<void> {
  if (snapshot.mounts.length === 0) return;
  const current = getReferenceMountExecutor();
  if (!current || current.kind !== "verified_readonly_consumer") {
    fail(
      "reference_mount_adapter_unavailable",
      "reference_mount_adapter_unavailable",
    );
  }
  await current.prepare(snapshot);
}

/* ------------------------------------------------------------------ *
 * Worker-side evidence reconciliation
 * ------------------------------------------------------------------ */

/**
 * A plan that references referenceBindings MUST carry a matching mount
 * snapshot in its approval evidence — otherwise the approval was tampered
 * with (or predates the contract) and the worker refuses to execute.
 */
export function requireMountsForPlan(params: Record<string, unknown>, evidencePayload: unknown): {
  mounts: ApprovedReferenceMountEntry[];
  evidence: { runId: string; ownerId: string; projectId: string; inputHash: string; revision: number };
} {
  const wantsReferences = Array.isArray(params.referenceBindings) && (params.referenceBindings as unknown[]).length > 0;
  const record = (!evidencePayload || typeof evidencePayload !== "object" || Array.isArray(evidencePayload))
    ? {}
    : evidencePayload as Record<string, unknown>;
  const parsed = record.referenceMounts === undefined ? null : parseApprovedReferenceMounts(record.referenceMounts);
  if (wantsReferences && (!parsed || parsed.mounts.length === 0)) {
    fail("Plan pins reference bindings but the approval evidence carries no reference-mount snapshot", "reference_mount_evidence_missing");
  }
  if (!wantsReferences && parsed && parsed.mounts.length > 0) {
    fail("Approval evidence carries reference mounts the approved plan never requested", "reference_mount_evidence_unexpected");
  }
  if (!parsed) {
    return { mounts: [], evidence: { runId: "", ownerId: "", projectId: "", inputHash: "", revision: 0 } };
  }
  return { mounts: parsed.mounts, evidence: parsed };
}
