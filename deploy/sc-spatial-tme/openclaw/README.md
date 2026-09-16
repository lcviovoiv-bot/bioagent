# OpenClaw skills layout (scRNA → Spatial → TME)

This directory documents how FreedomIntelligence **OpenClaw-Medical-Skills**
are installed and mounted for BioGenius. It does **not** vendor BioMaster
proprietary `openclaw-*` wrappers.

Upstream: [FreedomIntelligence/OpenClaw-Medical-Skills](https://github.com/FreedomIntelligence/OpenClaw-Medical-Skills)  
Alias map: project store `docs/openclaw-fi-map.md` (alias ≠ directory name).

## Directory layout

After `../install_skills.sh`:

```text
~/openclaw-bio/skills/          # preferred (or ~/.openclaw/skills/)
├── single-cell-rna-qc/
├── single-preprocessing/
├── single-clustering/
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
# Preferred
./install_skills.sh
export OPENCLAW_SKILLS_HOST="$HOME/openclaw-bio/skills"

# OpenClaw default path
DEST="$HOME/.openclaw/skills" ./install_skills.sh
export OPENCLAW_SKILLS_HOST="$HOME/.openclaw/skills"
```

## Phase 1 → 6 install order

| Phase | What | Skills / packages |
| ---: | --- | --- |
| 1 | Must-have Python + spatial IO chain | `single-cell-rna-qc`, `single-preprocessing`, `single-clustering`; spatial `data-io` → `preprocessing` → `neighbors` → `statistics` → `visualization` |
| 2 | Single-cell enhancement | `bio-single-cell-cell-annotation` (alias `single-annotation`), `single-downstream-analysis`, `rna-velocity-agent`, `single-multiomics`, `single-to-spatial-mapping`, remaining spatial experts |
| 3 | R (images `sc-r` / `spatial-r`) | Seurat, SingleR, celldex, SCE; optional Azimuth/scPred; RCTD/SPOTlight **only** in `spatial-r` |
| 4 | Foundation models | `scfoundation-model-agent`, `universal-single-cell-annotator` — use `--profile gpu` |
| 5 | Agents / ToolUniverse | `biomni`, `compbioagent-explorer`, `spatial-agent`, `spatial-transcriptomics-agent`, `tooluniverse-*` |
| 6 | Topic-level TME | `tme-immune-profiling-agent` — **install last** |

```bash
PHASE=1 ./install_skills.sh    # start here
PHASE=2 ./install_skills.sh
# Phase 3 = R images (docker compose build sc-r spatial-r), not FI skills
PHASE=5 ./install_skills.sh
PHASE=6 ./install_skills.sh    # TME last
```

Spatial source chain (Related Skills):

```text
spatial-data-io → spatial-preprocessing → spatial-neighbors
  → spatial-statistics → spatial-domains → spatial-visualization
```

## CellTypist model download

`celltypist` is in `environment-sc-base.yml`, but **models are not baked into the image**.
First use needs network egress:

```bash
docker compose run --rm sc-base python -c \
  "import celltypist; celltypist.models.download_models()"
# Models land under CELLTYPIST_FOLDER (/data/celltypist-models by default)
```

Offline / air-gapped hosts: pre-download on a networked machine, then copy into
`SCRATCH_HOST/celltypist-models` before starting `sc-base`.

## Network egress

| Need | Why |
| --- | --- |
| GitHub (FI skills clone) | `install_skills.sh` sparse-checkout |
| PyPI / conda-forge / bioconda | Image builds |
| Bioconductor / CRAN | `sc-r` / `spatial-r` package installs |
| CellTypist model CDN | First `download_models()` |
| LLM API endpoints | `biomni` profile only (keys via env, not image) |

Do **not** default-pull Biomni NC data lakes in production. Prefer Apache/MIT public deps.

## Constraints

- No proprietary BioMaster `openclaw-*` sources in this tree.
- Human WGS/WES stay hard-blocked at the BioGenius platform layer.
- Do not claim Tianhe / dedicated HPC capacity from this layout.
- Annotation layers (CellTypist / SingleR·Azimuth / CellAgent / Foundation) are separate install units — do not collapse into one skill.
