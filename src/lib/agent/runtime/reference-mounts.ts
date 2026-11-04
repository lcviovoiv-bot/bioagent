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
import { referenceRoots } from "@/lib/references/root";

export const REFERENCE_MOUNT_SNAPSHOT_SCHEMA = 1;
export const READONLY_MOUNT_NAMESPACE = "/mnt/biomni-refs/";
/** Writable user inputs live here (AIRWAY_PLATFORM_INPUT and friends). */
export const WRITABLE_INPUT_NAMESPACE = "/mnt/user-uploads";

/** V3.7 WB5R: contract-level only — no verified consumer exists to upgrade to. */
export type ReferenceMountIsolation = "contract_only";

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
  const seenResources = new Set<string>();
  for (const entry of record.mounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const item = entry as Record<string, unknown>;
    if (Object.keys(item).some((key) => !ENTRY_KEYS.has(key))) return null; // hostPath/proof/... → reject
    if (!REFERENCE_IDS.includes(item.resourceId as ReferenceId)) return null;
    if (seenResources.has(item.resourceId as string)) return null; // duplicate resource → reject
    seenResources.add(item.resourceId as string);
    if (typeof item.version !== "string" || !ID_RE.test(item.version)) return null;
    if (typeof item.manifestSha256 !== "string" || !SHA256.test(item.manifestSha256)) return null;
    if (item.readOnly !== true) return null; // readonly is the only legal contract value
    // V3.7 WB5R: snapshots are contract-level ONLY. There is no verified
    // readonly consumer, so any claimed upgrade (e.g. derived from a manifest
    // being "available") is rejected here — never normalized into trust.
    if (item.isolation !== "contract_only") return null;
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
  snapshot: unknown;
  runId: string;
  ownerId: string;
  projectId: string;
  inputHash: string;
  revision: number;
  registryRoot?: string;
}): Promise<{ mounts: ResolvedReferenceMount[] }> {
  // The verifier is an untrusted-data boundary. TypeScript types do not
  // survive JSON decoding, so never trust callers to have gone through the
  // parser (or accept an isolation label supplied by a worker caller).
  const s = parseApprovedReferenceMounts(input.snapshot);
  if (!s) fail("Reference-mount snapshot is invalid", "snapshot_invalid");
  // The approving context must match the snapshot exactly — a snapshot replayed
  // against another run/owner/project/revision/input cannot be trusted.
  if (
    s.runId !== input.runId || s.ownerId !== input.ownerId || s.projectId !== input.projectId ||
    s.inputHash !== input.inputHash || s.revision !== input.revision
  ) {
    fail("Reference-mount snapshot does not match the approving run/owner/project/revision/input", "snapshot_scope_mismatch");
  }
  const resolved: ResolvedReferenceMount[] = [];
  const registryRoot = input.registryRoot ?? referenceRoots().registry;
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
 * Fail-closed approval gate (V3.7 WB5R counterexample 2)
 * ------------------------------------------------------------------ */

/**
 * Production approval gate for reference mounts. There is NO real Linux
 * readonly consumer today, so EVERY non-empty mount snapshot is refused with
 * the historical `reference_mount_adapter_unavailable` — unconditionally.
 * There is deliberately no registrable executor here anymore: a contract-test
 * recording double (or a no-op prepare) is not isolation evidence and must
 * never be able to unlock the production approval path. `readOnly: true` in a
 * snapshot is a contract claim, not OS-isolation proof.
 */
export async function approveReferenceMountsOrThrow(
  snapshot: ApprovedReferenceMountsSnapshot,
): Promise<void> {
  if (snapshot.mounts.length === 0) return;
  fail(
    "reference_mount_adapter_unavailable",
    "reference_mount_adapter_unavailable",
  );
}

/* ------------------------------------------------------------------ *
 * Worker-side evidence reconciliation
 * ------------------------------------------------------------------ */

/**
 * A plan that references referenceBindings MUST carry a matching mount
 * snapshot in its approval evidence — otherwise the approval was tampered
 * with (or predates the contract) and the worker refuses to execute.
 *
 * V3.7 WB5R counterexample 1: the comparison is a STRICT SET EQUALITY over
 * (resourceId, version, manifestSha256) identity triples — duplicates,
 * missing entries, extra entries and version-or-hash swaps are all refused
 * even when owner/project/run/inputHash/revision all match. A non-empty
 * length check alone cannot see a swapped version behind the same count.
 */
export function requireMountsForPlan(params: Record<string, unknown>, evidencePayload: unknown): {
  mounts: ApprovedReferenceMountEntry[];
  evidence: { runId: string; ownerId: string; projectId: string; inputHash: string; revision: number };
} {
  const rawBindings = params.referenceBindings;
  const wantsReferences = Array.isArray(rawBindings) && (rawBindings as unknown[]).length > 0;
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

  // Strict identity-set equality (only reached when both sides are non-empty).
  const bindingKey = (binding: unknown): string | null => {
    if (!binding || typeof binding !== "object" || Array.isArray(binding)) return null;
    const b = binding as Record<string, unknown>;
    if (typeof b.resourceId !== "string" || typeof b.version !== "string" || typeof b.manifestSha256 !== "string") return null;
    return `${b.resourceId}|${b.version}|${b.manifestSha256}`;
  };
  const bindingKeys = (rawBindings as unknown[]).map(bindingKey);
  if (bindingKeys.some((key) => key === null)) {
    fail("Plan reference binding is missing its identity fields", "reference_binding_invalid");
  }
  const bindingSet = new Set(bindingKeys as string[]);
  if (bindingSet.size !== bindingKeys.length) {
    fail("Plan pins the same reference resource twice", "reference_binding_duplicate");
  }
  const mountKeys = parsed.mounts.map((m) => `${m.resourceId}|${m.version}|${m.manifestSha256}`);
  const mountSet = new Set(mountKeys);
  if (mountSet.size !== mountKeys.length) {
    fail("Approval snapshot pins the same reference resource twice", "reference_mount_duplicate");
  }
  const missing = [...bindingSet].filter((key) => !mountSet.has(key));
  const extra = [...mountSet].filter((key) => !bindingSet.has(key));
  if (missing.length || extra.length) {
    fail(
      `Approval snapshot does not match the plan's reference bindings`
        + `${missing.length ? `; missing: ${missing.join(", ")}` : ""}`
        + `${extra.length ? `; unexpected: ${extra.join(", ")}` : ""}`
        + ` (version or manifest-hash substitution is rejected)`,
      "reference_mount_snapshot_mismatch",
    );
  }
  return { mounts: parsed.mounts, evidence: parsed };
}
