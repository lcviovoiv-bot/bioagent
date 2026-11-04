import path from "node:path";

/**
 * The reference library is **one** physical tree, but two variable names grew
 * around it: `TIANHE_REF_ROOT` (the mount the data service reads) and
 * `BIOMNI_REFERENCE_REGISTRY_ROOT` (the root the registry validator checks).
 *
 * Two different values are not "two configuration styles" — they silently split
 * the deployment: the data service would serve bytes from one tree while the
 * validator certified manifests from another, and both calls would report
 * success. That is the failure this module exists to stop.
 *
 * Resolution order (both names stay honoured, no rename required):
 *   - both set to the same path → fine;
 *   - only one set             → the other falls back to it;
 *   - both set, different paths → `reference_root_ambiguous`, fail closed.
 */
export const REFERENCE_ROOT_AMBIGUOUS = "reference_root_ambiguous";

export type ReferenceRoots = {
  /** Root the data service reads `data://reference/...` from. */
  reference: string;
  /** Root the registry validator checks manifests against. */
  registry: string;
  /** True when the two names point at different trees. */
  ambiguous: boolean;
};

export function referenceRoots(env: Record<string, string | undefined> = process.env): ReferenceRoots {
  const tianhe = (env.TIANHE_REF_ROOT ?? "").trim();
  const registry = (env.BIOMNI_REFERENCE_REGISTRY_ROOT ?? "").trim();
  const bothSet = Boolean(tianhe && registry);
  const ambiguous = bothSet && path.resolve(tianhe) !== path.resolve(registry);
  return {
    reference: tianhe || registry,
    registry: registry || tianhe,
    ambiguous,
  };
}

export class ReferenceRootError extends Error {
  constructor(readonly code: typeof REFERENCE_ROOT_AMBIGUOUS) {
    super(code);
    this.name = "ReferenceRootError";
  }
}

/** Throws before any read so an ambiguous deployment cannot half-work. */
export function assertReferenceRootsAgree(env: Record<string, string | undefined> = process.env): ReferenceRoots {
  const roots = referenceRoots(env);
  if (roots.ambiguous) throw new ReferenceRootError(REFERENCE_ROOT_AMBIGUOUS);
  return roots;
}
