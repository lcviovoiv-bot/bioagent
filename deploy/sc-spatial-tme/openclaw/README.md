# OpenClaw skills layout (scRNA → Spatial → TME)

This directory documents how FreedomIntelligence **OpenClaw-Medical-Skills**
are installed and mounted for BioAgent. It does **not** vendor BioMaster
proprietary `openclaw-*` wrappers.

Upstream: [FreedomIntelligence/OpenClaw-Medical-Skills](https://github.com/FreedomIntelligence/OpenClaw-Medical-Skills)  
Alias map: project store `docs/openclaw-fi-map.md` (alias ≠ directory name).

## Unique install entry (freeze)

**Only** `../install_skills.sh` installs FI skills for this stack.

| Allowed | Forbidden |
| --- | --- |
| `PHASE=n ./install_skills.sh` (sparse + selected) | `cp -a …/skills/* DEST/` |
| Copy listed Phase dirs only | Full FI tree (~869 skill directories) |
| Alias → real FI dir via `resolve_skill` | Treating proprietary `openclaw-*` as install sources |

## Directory layout

After `../install_skills.sh`:

```text
~/openclaw-bio/skills/          # preferred (or ~/.openclaw/skills/)
├── bioinformatics-singlecell/
├── single-cell-rna-qc/
├── single-preprocessing/
├── single-clustering/
├── fastq-analysis/
├── ngs-analysis/
├── data-visualization-biomedical/
├── bio-single-cell-cell-annotation/   # alias: single-annotation
├── bio-spatial-transcriptomics-spatial-data-io/
├── bio-spatial-transcriptomics-spatial-preprocessing/
├── … (selected subset only — never the full ~869 skill tree)
├── spatial-agent/
├── spatial-transcriptomics-agent/
├── biomni/
└── tme-immune-profiling-agent/        # Phase 6 — last
```

Compose bind-mounts the host skills tree read-only:

| Host | Container |
| --- | --- |
| `$OPENCLAW_SKILLS_HOST` (default `~/openclaw-bio/skills`) | `/skills` |
| Alternate: `~/.openclaw/skills` | `/skills` |

```bash
# Preferred — unique entry
./install_skills.sh
export OPENCLAW_SKILLS_HOST="$HOME/openclaw-bio/skills"

# OpenClaw default path
DEST="$HOME/.openclaw/skills" ./install_skills.sh
export OPENCLAW_SKILLS_HOST="$HOME/.openclaw/skills"
```

## Phase 1 → 6 install order

| Phase | What | Skills / packages |
| ---: | --- | --- |
| 1 | Must-have Python + NGS + viz + spatial IO chain | `bioinformatics-singlecell`, `single-cell-rna-qc`, `single-preprocessing`, `single-clustering`, `fastq-analysis`, `ngs-analysis`, `data-visualization-biomedical`; spatial `data-io` → `preprocessing` → `neighbors` → `statistics` → `visualization` |
| 2 | Single-cell enhancement + **CellTypist models** | Skills: `bio-single-cell-cell-annotation` (alias `single-annotation`), `cellagent-annotation`, downstream / multiomics / remaining spatial; **required script:** `../post-install-sc-base.sh` |
| 3 | R (images `sc-r` / `spatial-r`) | Seurat, SingleR, celldex, SCE; optional Azimuth/scPred; RCTD/SPOTlight **only** in `spatial-r` |
| 4 | Foundation models | `scfoundation-model-agent`, `universal-single-cell-annotator` — use `--profile gpu` |
| 5 | Agents / ToolUniverse | `biomni`, `compbioagent-explorer`, `spatial-agent`, `spatial-transcriptomics-agent`, `tooluniverse-*` |
| 6 | Topic-level TME | `tme-immune-profiling-agent` — **install last** |

```bash
PHASE=1 ./install_skills.sh    # start here (selected only)
PHASE=2 ./install_skills.sh
../post-install-sc-base.sh     # Phase 2 required — CellTypist download_models
# Phase 3 = R images (docker compose build sc-r spatial-r), not FI skills
PHASE=5 ./install_skills.sh
PHASE=6 ./install_skills.sh    # TME last
```

Spatial source chain (Related Skills):

```text
spatial-data-io → spatial-preprocessing → spatial-neighbors
  → spatial-statistics → spatial-domains → spatial-visualization
```

## Annotation triad (never merge)

Three **separate** install units — do not collapse into one skill:

| Layer | SKU | Phase |
| --- | --- | --- |
| Reference (CellTypist / SingleR / …) | `sc-annotation-v1` | Phase 2 skill + `post-install-sc-base.sh` |
| CellAgent | `sc-cellagent-v1` | Phase 2 `cellagent-annotation` |
| Foundation (scFoundation / scGPT) | `sc-foundation-v1` | Phase 4 + GPU profile |

## CellTypist model download (Phase 2 required)

`celltypist` is in `environment-sc-base.yml`, but **models are not baked into the image**.
This is an install step, not a README tip:

```bash
../post-install-sc-base.sh
# or:
docker compose run --rm sc-base python -c \
  "import celltypist; celltypist.models.download_models()"
# Models land under CELLTYPIST_FOLDER (/data/celltypist-models by default)
```

Needs network egress. Offline / air-gapped hosts: pre-download on a networked machine, then copy into `SCRATCH_HOST/celltypist-models` before starting `sc-base`.

**Do not** auto-download Biomni NC data lakes (~15.05 GB) as part of this step.

Optional compose note: after `docker compose up -d sc-base`, operators must run `post-install-sc-base.sh` once before Phase 2 annotation jobs. Catalog `externalDeps.model_download` on `sc-annotation-v1` surfaces the same requirement in the product plan.

## Network egress

| Need | Why |
| --- | --- |
| GitHub (FI skills clone) | `install_skills.sh` sparse-checkout |
| PyPI / conda-forge / bioconda | Image builds |
| Bioconductor / CRAN | `sc-r` / `spatial-r` package installs |
| CellTypist model CDN | **Required** `post-install-sc-base.sh` / `download_models()` |
| LLM API endpoints | `biomni` profile only (keys via env, not image) |

Do **not** default-pull Biomni NC data lakes in production. Prefer Apache/MIT public deps.

## Constraints

- No proprietary BioMaster `openclaw-*` sources in this tree.
- Human WGS/WES stay hard-blocked at the BioAgent platform layer.
- Do not claim Tianhe / dedicated HPC capacity from this layout.
- Annotation layers (CellTypist / SingleR·Azimuth / CellAgent / Foundation) are separate install units — do not collapse into one skill.
- Never install the full ~869 FI skill tree; sparse + selected only via `install_skills.sh`.
