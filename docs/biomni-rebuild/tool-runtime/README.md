# Biomni 224-tool runtime layers

Static, reproducible **environment declaration** for the 224 upstream Biomni tools.

> This is an environment map, not an execution claim. No upstream tool is imported or
> executed by the generator. A tool becomes `runnable` only after an execution receipt.

## Inputs

```text
upstream/biomni/biomni/tool/*.py
data/biomni-tools/inventory.json             224 schemas
data/biomni-tools/tool-runtime-matrix.json   generated per-tool map
data/biomni-tools/tool-runtime-matrix.csv    same, for review
data/biomni-tools/tool-runtime-blockers.json per-tool blocked reasons
data/biomni-tools/tool-runtime-blockers.csv  same, for review
```

## Result

```text
tools                         224
with Python packages          181
with external binaries          5
with unknown local imports      2
network-dependent              57
with API hosts                 52
with data sources              29
GPU-tagged                      7
R-tagged                        0
```

Package counts are **static upper bounds** from AST use; optional branches may not run.
External binaries are only those passed to a process/which call in the tool or one helper.

## Layers

| Layer | File | Meaning |
|---|---|---|
| core | `requirements/core.txt` | numpy/pandas/scipy/matplotlib/biopython/requests and other broad packages |
| bio | `requirements/bio.txt` | scanpy, anndata, scvi-tools, FlowKit, pybedtools, etc. |
| imaging | `requirements/imaging.txt` | SimpleITK, nibabel, cellpose, trackpy, etc. |
| chem | `requirements/chem.txt` | RDKit, DeepPurpose, cobra, PyTDC |
| ml / gpu | `requirements/ml.txt`, `requirements/gpu.txt` | torch, transformers, accelerate, fair-esm |
| network | `requirements/network.txt` | gget, pybiomart, pymed, scholarly, etc. |
| binaries | `requirements/binaries.txt` | samtools, bcftools, bwa, macs2, docker, python |
| unknown | `requirements/unknown-imports.txt` | local upstream imports that are not PyPI packages |

## Blocked matrix

`data/biomni-tools/tool-runtime-blockers.json` joins the static matrix, the local
import/binary probe and the registry gate.

`data/biomni-tools/tool-runtime-remediation.json` adds per-tool install hints:

```text
with pip install        57
with apt install         3
GPU-blocked              7
```

Commands are remediation hints, never execution evidence.

```text
importableTools                 167
missingUniquePackages            28
module import smoke          22/23
```

```text
tools                         224
blocked                       213
environment_ready_not_executed  8
runnable                        3
validated                       0
```

Reasons:

```text
not_registered             195
python_package_missing      57
network_unverified          57
module_import_failed        10
gpu_unverified               7
binary_missing               3
unknown_local_import         2
receipt_failed               1
```

## Build

From the repository root:

```bash
docker build \
  -f docs/biomni-rebuild/tool-runtime/Dockerfile.tools \
  -t biogenius/biomni-tools:20261106 .
```

Optional GPU layers (still not a validation):

```bash
docker build --build-arg INSTALL_GPU=1 ...
```

Fast core-only smoke image (no apt/bioconda/GPU):

```bash
docker build \
  -f docs/biomni-rebuild/tool-runtime/Dockerfile.core \
  -t biogenius/biomni-tools:core-20261106 .
```

Actual core image built on GCP `biomni-a1` (2026-11-06):

```text
image     biogenius/biomni-tools:core-20261106
image ID  sha256:07f2c33e57c47edc46acbcf3960b6fae2802889bda7cb54b5d1f6dab4f99bd70
size      249,829,798 bytes
smoke     core-import-smoke-ok 3.12.16
```

Evidence:

```text
docs/biomni-rebuild/tool-runtime/evidence/core-image.json
docs/biomni-rebuild/tool-runtime/evidence/core-build.log
```

Actual CPU-only tools image built on GCP `biomni-a1` (2026-11-07):

```text
image     biogenius/biomni-tools:cpu-20261107
image ID  sha256:76527c9f16eb8ec493ef1894f368196d533d1f168c41965fbf006c5d8726369e
size      1,158,416,019 bytes
smoke     22/23 module imports
failed    bioimaging -> nnunet
```

Evidence:

```text
docs/biomni-rebuild/tool-runtime/evidence/cpu-image.json
docs/biomni-rebuild/tool-runtime/evidence/cpu-tools-build.log
docs/biomni-rebuild/tool-runtime/evidence/cpu-module-smoke.json
```

## Execution receipts

`receipt.py` records a real command, exit code, input/output hashes and timing.
A tool becomes `runnable` only when the command exits 0 and the declared output
exists; `validated` is never inferred by the script.

```bash
python docs/biomni-rebuild/tool-runtime/receipt.py \
  --tool <module>.<name> \
  --image <image-id> \
  --input in.json --output out.txt \
  -- python /work/run_tool.py
```

Current receipt ledger:

```text
data/biomni-tools/tool-execution-receipts.json
total 4 / runnable 3 / validated 0
```

The three runnable receipts are synthetic-smoke calls, not scientific validation:

```text
biochemistry.analyze_rna_secondary_structure_features
bioengineering.analyze_in_vitro_drug_release_kinetics
genetics.analyze_crispr_genome_editing
```

## Per-tool lookup

```bash
python docs/biomni-rebuild/tool-runtime/verify.py
```

This checks:
- whether every declared Python package is importable;
- whether every declared binary is on `PATH`;
- per-tool missing packages/binaries.

It still does **not** execute the tools. Default result is:

```text
declared_not_installed
validation=not_executed
```

## Known limits

- Import use is resolved by local binding, not by runtime control flow.
- One helper hop only; deeper helper chains can miss an import.
- `eval_single_anndata` and `RNA` are local upstream imports, not PyPI.
- Dockerfile is a reference build, not a tested image.
- No licensed data, API keys, model weights, R/Bioconductor packages, or HPC scheduler are included.
- Tools that need network, GPU, Docker-in-Docker, a license, or external data remain blocked until separately provisioned.

## Validation vocabulary

```text
declared         dependency appears in this map
importable       interpreter can resolve the package
binary_present   executable is on PATH
runnable         execution receipt exists
validated        scientific output checks passed
blocked          missing dependency/license/data/network/GPU
```
