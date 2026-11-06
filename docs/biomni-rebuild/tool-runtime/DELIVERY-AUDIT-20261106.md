# Tool runtime delivery audit — 2026-11-06

User claims main `d62c9423c79074340aea25ea4fd744face750f64` contains:
matrix JSON/CSV, Dockerfile.tools, verify.py, tool-runtime-verify.json, 9 requirements layers,
and a report.

## Actual remote main

```text
c28d7e49 feat(biomni): add per-tool remediation hints
778e21fc feat(biomni): add module import smoke and blocked matrix
cd24e115 fix(biomni): cover every declared runtime package
9d19afd3 docs: record upstream bundle data bridge blocker
```

`git ls-remote origin` has no `d62c9423` and no `3e312eb9`.

## Actual files on main

```text
data/biomni-tools/tool-runtime-blockers.json
data/biomni-tools/tool-runtime-blockers.csv
data/biomni-tools/tool-runtime-module-imports.json
data/biomni-tools/tool-runtime-remediation.json
docs/biomni-rebuild/tool-runtime/README.md
docs/biomni-rebuild/tool-runtime/requirements/bio.txt
docs/biomni-rebuild/tool-runtime/requirements/chem.txt
docs/biomni-rebuild/tool-runtime/requirements/network.txt
docs/biomni-rebuild/rea-20261102/01_报告/深挖报告_20261106工具运行环境_20261106.md
```

## Missing files referenced by README

```text
data/biomni-tools/tool-runtime-matrix.json
data/biomni-tools/tool-runtime-matrix.csv
docs/biomni-rebuild/tool-runtime/Dockerfile.tools
docs/biomni-rebuild/tool-runtime/Dockerfile.core
docs/biomni-rebuild/tool-runtime/verify.py
docs/biomni-rebuild/tool-runtime/tool-runtime-verify.json
docs/biomni-rebuild/tool-runtime/requirements/core.txt
docs/biomni-rebuild/tool-runtime/requirements/imaging.txt
docs/biomni-rebuild/tool-runtime/requirements/ml.txt
docs/biomni-rebuild/tool-runtime/requirements/gpu.txt
docs/biomni-rebuild/tool-runtime/requirements/binaries.txt
docs/biomni-rebuild/tool-runtime/requirements/unknown-imports.txt
```

## What blockers.json actually says

```text
tools                         224
blocked                       224
environmentReadyNotExecuted     0
runnable                        0
validated                       0
reasons:
  module_import_failed        224
  not_registered              198
  python_package_missing      169
  network_unverified           57
  gpu_unverified                7
  binary_missing                3
  unknown_local_import           2
```

## Consequence

Without Dockerfile/verify/matrix, cannot run the claimed:

```text
docker build
verify.py
per-layer import smoke
execution receipts
```

The README itself references files that are not in the repository.

## Required

Push the complete commit or provide a tar of:

```text
data/biomni-tools/tool-runtime-matrix.json
data/biomni-tools/tool-runtime-matrix.csv
docs/biomni-rebuild/tool-runtime/
docs/biomni-rebuild/rea-20261102/01_报告/
```
