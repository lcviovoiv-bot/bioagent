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
