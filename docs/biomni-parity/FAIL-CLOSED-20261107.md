# 224 fail-closed decision — 2026-11-07

User decision: **E. accept fail-closed**.

## Recorded state

```text
tools                         224
importableTools               167
binaryCompleteTools           221
blocked                       216
environmentReadyNotExecuted     8
runnable                        0
validated                       0
execution receipts              0
```

Core images built:

```text
core       sha256:08ce890c...
core-plus  sha256:d645714a...
core-torch sha256:564a3769...
```

Module import smoke in core-torch: 19/23; 19/20 real upstream modules.
The only real failure is the legacy `nnunet.inference.predict` import.

Full `Dockerfile.tools` did not complete because the torch 539 MB wheel stalled.
No tool is marked runnable or validated.

## 2026-11-07 addendum: real CPU image and 3 receipts

```text
image     biogenius/biomni-tools:cpu-20261107
image ID  sha256:76527c9f16eb8ec493ef1894f368196d533d1f168c41965fbf006c5d8726369e
modules   23, ok 22, failed 1 (bioimaging / nnunet)
```

Three synthetic smoke calls produced non-empty outputs:

```text
biochemistry.analyze_rna_secondary_structure_features
bioengineering.analyze_in_vitro_drug_release_kinetics
genetics.analyze_crispr_genome_editing
```

Ledger:

```text
total      4
runnable   3
validated  0
blocked  213
```

The 4th call failed on the same `nnunet` import. These are `synthetic_smoke_only`,
not scientific validation. E still applies to the remaining 213 blocked tools.

## Consequence

224 remains fail-closed: missing package, binary, network, GPU, registration or legacy
API is reported as blocked, never silently downgraded or claimed as executed.
