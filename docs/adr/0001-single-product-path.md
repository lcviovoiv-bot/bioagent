# ADR 0001: One product path, upstream Biomni A1

- Status: accepted
- Date: 2026-11-10
- Deciders: repository owner

## Context

At `main` commit `3ccb7053`, the repository still contains several product paths.

- Upstream Biomni, checked in at `upstream/biomni`. The worker lock file names the public entry `biomni.agent.A1` (`services/biomni-worker/UPSTREAM.lock.json`).
- A SKU / capability-matrix track. `scripts/check-sku-matrix.mjs` renders `docs/sku-capability-matrix.md`, and `.github/workflows/sku-matrix.yml` runs that check.
- A multi-agent gateway. `integrations/biomni/gateway.py` is an HTTP service over Plan / Execute / Debug / Check agents. `deploy/tencent-cloud/biomni-gateway.service` defines its host unit. `vendor/biomni/` is the vendored agent tree that gateway wraps.
- The existing approval path. `src/app/api/agent-runs/[id]/plans/[revision]/approve/route.ts` still handled approval at the time of this observation. *(Retired 2026-11-23: submission and dispatch are now one request. The route, `/api/runs` and the `autoStart` flow are gone; the transaction it wrapped lives in `src/lib/agent/runtime/approve-and-dispatch.ts`.)*

The worker lock and the observed production kernel report Biomni `0.0.8`. The deployed upstream commit is unrecorded, and the effective configuration differs from upstream. The version observation alone cannot establish source or configuration parity.

## Decision

Adopt upstream Biomni with A1 semantics as the single product direction.

Retire the SKU track and the BioAgent multi-agent gateway through separate implementation and release changes.

## Consequences

- New product behavior follows `upstream/biomni` and the A1 runtime (`services/biomni-worker`, `src/lib/agent/biomni`).
- Keep existing approvals, cancellation, and settlement supported during the transition. Verify the deployed A1 source and effective configuration separately before claiming upstream parity.
- Names: the product brand is BioAgent / 智生云算 (`src/lib/brand.ts`). BioAgent remains the Git repository name. See `GLOSSARY.md`.
