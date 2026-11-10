# ADR 0001: One product path, upstream Biomni A1

- Status: accepted
- Date: 2026-11-10
- Deciders: repository owner

## Context

The tree currently contains more than one way to describe the product:

- Upstream Biomni, checked in at `upstream/biomni`. The worker lock file names the public entry `biomni.agent.A1` (`services/biomni-worker/UPSTREAM.lock.json`).
- A SKU / capability-matrix track. `scripts/check-sku-matrix.mjs` renders `docs/sku-capability-matrix.md`, and `.github/workflows/sku-matrix.yml` runs that check.
- A multi-agent gateway. `integrations/biogenius/gateway.py` is an HTTP service over Plan / Execute / Debug / Check agents. `deploy/tencent-cloud/biogenius-gateway.service` runs it on the host. `vendor/biogenius/` is the vendored agent tree that gateway wraps.

Those paths are still in the repository on the date of this decision. This record does not delete them.

## Decision

The single product path is upstream Biomni with A1 semantics.

The SKU track and the BioGenius multi-agent gateway are removed. That includes the gateway unit, `integrations/biogenius`, and `vendor/biogenius`. Removal is a separate change. Until that change lands, the files above are still the code.

## Consequences

- New product behavior follows `upstream/biomni` and the A1 runtime (`services/biomni-worker`, `src/lib/agent/biomni`).
- The SKU matrix and the Plan/Execute gateway are not the path to extend.
- Names: the product brand is BioAgent / 智生云算 (`src/lib/brand.ts`). BioGenius remains the Git repository name. See `GLOSSARY.md`.
