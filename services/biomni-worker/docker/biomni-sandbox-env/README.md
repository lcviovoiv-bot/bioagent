# biomni-sandbox-env

Optional host-side Python package tree for the A1 bubblewrap sandbox.

Production `a1_sandbox_session.py` prepends `/runtime/bin` and
`/sandbox-env/bin` to `PATH`, and will `--ro-bind` `BIOGENIUS_A1_SANDBOX_ENV`
or `/opt/biomni-sandbox-env` when that directory exists. Without those
packages the agent sees `pip: command not found` and `ModuleNotFoundError: pandas`.

This directory is **not deployed** by opening the pull request. An operator
must run `install.sh` on the biomni-a1 host (or rebuild the runtime image)
and restart the kernel.

The package list matches the scientific core of official Biomni
(`biomni_env/environment.yml` and `biomni_env/bio_env.yml`): numpy, pandas,
matplotlib, scipy, statsmodels, scikit-learn, seaborn, scanpy, gseapy,
biopython, biopandas, networkx.

R and Bioconductor tools such as DESeq2 are installed separately with
upstream `biomni_env/install_r_packages.R`. The sandbox PATH also includes
`/r-runtime/bin` when R code runs.

## Additions beyond the original PR package list

The original `requirements.txt` still installs the scientific Python core
(numpy, pandas, matplotlib, scipy, statsmodels, scikit-learn, seaborn,
scanpy, gseapy, biopython, biopandas, networkx).

The following were added to cover upstream Biomni `biomni_env` gaps:

- `requirements-bio-env.txt` — remaining pip packages from
  `snap-stanford/Biomni` `biomni_env/bio_env.yml`. `host-install.sh`
  installs these best-effort after the core set.
- `install_r_packages.R` — upstream R/Bioconductor installer
  (DESeq2, limma, edgeR, clusterProfiler, WGCNA, dada2, xcms,
  flowCore, ggplot2/dplyr/tidyr/readr/stringr, harmony, ...).
  Run with `sudo` so libraries land in the system site-library,
  which the A1 sandbox sees via its `/usr` bind.
- CLI tools from `bio_env.yml` (blast, samtools, bowtie2, bwa,
  bedtools, fastqc, trimmomatic, mafft) are installed with apt on
  Ubuntu 22.04. They become visible because the sandbox ro-binds `/usr`.
- `host-install.sh` also installs R compile-time system libraries
  (cmake, libuv1-dev, libnlopt-dev, harfbuzz/fribidi/cairo/git2,
  libudunits2-dev, libgeos-dev, libproj-dev) and sets
  `USE_BUNDLED_LIBUV=1` so the `fs` package can build without a
  preinstalled libuv. `install_r_packages.R` upgrades `Matrix` when
  the distro copy is older than 1.6.0 (needed by MatrixModels).

`environment.yml` agent-side packages (langchain, jupyter, transformers,
mcp, tooluniverse, …) are intentionally not installed into the sandbox
target tree; they belong to the worker/agent process, not analysis code.

