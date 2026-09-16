# scRNA → Spatial → TME deploy scaffolding

Docker / conda / R / OpenClaw skill install for the BioGenius analysis path:

**scRNA → single-cell multi-omics → Spatial Transcriptomics → TME/immune**

This folder is **operator scaffolding** (images + env pins + selected skills). It does not claim Tianhe or other HPC capacity. Human WGS/WES remain hard-blocked in the BioGenius product layer even if NGS CLIs are present.

## Layout

| Path | Role |
| --- | --- |
| `docker-compose.yml` | Services: `sc-base`, `sc-r`, `spatial-r`, `ngs-cli`; profiles `biomni`, `gpu` |
| `environment-sc-base.yml` | Python 3.11 micromamba env (Scanpy/Squidpy CPU) |
| `r-packages.txt` | R package inventory + optional Phase 3 notes |
| `install-r-packages.R` | Installer for `sc-r` / `spatial-r` (`TARGET=…`) |
| `install_skills.sh` | Sparse-checkout FI skills + selected copy (aliases remapped) |
| `openclaw/README.md` | Skills mount points, Phase order, CellTypist, egress |
| `dockerfiles/` | Per-service Dockerfiles |

## Bring up

```bash
cd deploy/sc-spatial-tme
mkdir -p scratch

# 1) Selected OpenClaw skills (Phase 1 first)
PHASE=1 ./install_skills.sh
export OPENCLAW_SKILLS_HOST="${HOME}/openclaw-bio/skills"

# 2) Validate compose
docker compose config >/dev/null

# 3) Build + start CPU stack (default services)
docker compose build sc-base ngs-cli
docker compose up -d sc-base ngs-cli

# Phase 3 R images (heavier; optional Azimuth/RCTD still gated in script)
docker compose build sc-r spatial-r
docker compose up -d sc-r spatial-r

# Optional isolated Biomni
docker compose --profile biomni up -d biomni

# Optional GPU foundation models only
docker compose --profile gpu build sc-gpu
docker compose --profile gpu up -d sc-gpu
```

Shell into an environment:

```bash
docker compose run --rm sc-base bash
docker compose run --rm sc-r R
docker compose run --rm ngs-cli bash -lc 'fastp --version && STAR --version'
```

## Hardware guidance (suggested, not a vendor minimum)

| Resource | Guidance |
| --- | --- |
| CPU | 12–16 cores |
| RAM | ~64 GB |
| Disk | 1–2 TB SSD (fastq + models + scratch) |
| GPU | NVIDIA ~24 GB **only** for foundation models (scFoundation/scGPT) |
| OS | Ubuntu 22.04/24.04 + Docker |

**Scanpy / Squidpy do not need a GPU.** Keep the default `sc-base` image CPU-only; enable `--profile gpu` only when running Phase 4 foundation skills.

## What not to install yet

| Hold back | Until | Why |
| --- | --- | --- |
| Full FI skill tree (~869) | never by default | Sparse + selected list only |
| Azimuth / scPred | known Seurat version lock | Cold one-shot installs often fail |
| RCTD (spacexr) / SPOTlight | version pin in `spatial-r` | Separate R env; optional Phase 3 |
| Foundation model Python wheels | Phase 4 + license review | Use `sc-gpu` profile |
| `biomni` NC data lakes | explicit ops decision | Prefer Apache/MIT code paths |
| **`tme-immune-profiling-agent`** | **Phase 6 last** | Topic-level; depends on sc + spatial stack |
| Proprietary BioMaster `openclaw-*` | never | Replicate via FI public skills only |
| Human WGS/WES workflows | never via this stack | Platform hard-block |

## Isolation rules

- `sc-base` — Python 3.11; numpy≥1.26, pandas≥2.2, scanpy≥1.10, scipy≥1.12, squidpy≥1.3
- `sc-r` — R 4.3 + Seurat/Bioconductor; **not** merged with biomni
- `spatial-r` — RCTD/SPOTlight only; **not** merged into `sc-base`
- `biomni` — stricter (`read_only`, dropped caps, profile-gated)
- `ngs-cli` — fastp, FastQC, MultiQC, STAR, samtools (RNA/scRNA helpers)

## CellTypist + network

After `sc-base` is up, models still need a one-time download (egress):

```bash
docker compose run --rm sc-base python -c \
  "import celltypist; celltypist.models.download_models()"
```

See [`openclaw/README.md`](./openclaw/README.md) for skill mounts, Phase 1→6 order, and egress table.

## License preference

Prefer Apache/MIT (and similarly permissive) public dependencies. Document heavy R packages as **optional Phase 3**. Review foundation-model package licenses before enabling `sc-gpu`.
