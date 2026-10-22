# plot-pro-v1 on Tianhe: validation record

Validated 2026-10-11 and 2026-10-12 by submitting real `yhbatch` jobs to the `ft_test`
queue (and `mt_test` for probes) from login node `ln2`, and from `ln3` once `ln2` stopped
answering (SSH alias `csns-th`, user `hnyy_lc`). This replaces the
earlier set of root-level deployment documents, which described an unverified
setup (see "Corrections" below).

## What the cluster actually looks like

| Item | Reality |
| --- | --- |
| Login node | `ln2` (unreachable from 2026-10-12) and `ln3` (`25.8.100.23`), aarch64, shared `/vol8`. System Python 3.8, no R, no conda on `PATH`, no `pip`. `ln2` has `yhq`; `ln3` and compute nodes have `yhqueue` only. A JDK with `javac` and `jni.h` is installed on the login nodes (`/usr/lib/jvm/java-11-openjdk-arm64`) but not on compute nodes |
| Internet | None, on login or compute nodes. Nothing can be downloaded or `pip`/`mamba` installed there |
| Environments | micromamba at `~/biomni-e1/bin/micromamba`, envs under `~/biomni-e1/mamba-root/envs/` |
| Figure engine | `zs_viz`: R 4.5.3, Python 3.11, ggplot2, ComplexHeatmap, EnhancedVolcano, survminer |
| edgeR / limma | In `r_bio` (R 4.5.3, same as `zs_viz`), **not** in `zs_viz` |
| Scratch | `/scratch` does not exist. Use a directory under `/vol8/home/hnyy_lc/` |
| Pipeline install | `/vol8/home/hnyy_lc/biogenius-agent/pipelines/tianhe/` |

`pipelines/tianhe/plots/env-zs_viz.yml` is a record of the engine's packages.
It cannot be applied on the cluster, because there is no network.

## Deploying

`scripts/sync-tianhe-pipelines.sh` assumes an EasyConnect SOCKS proxy. From a
machine with a working `ssh csns-th`, copy the same files with `scp`:

- `analysis.py reference.py run_task.sh env.sh` to `.../pipelines/tianhe/`
- `plots/render.py` to `.../pipelines/tianhe/plots/`
- `plots/r/*.R` and `plots/py/*.py` to the matching subfolders

Files must be LF. `.gitattributes` enforces this; `yhbatch` rejects CRLF scripts.
Back up the existing `pipelines/tianhe` first (this run used `tianhe.bak.20261011`).

## Defects found by running it, and fixed

| Symptom on the cluster | Cause | Fix |
| --- | --- | --- |
| `Batch script contains DOS line breaks` | Windows checkout gave CRLF | `.gitattributes` forces LF |
| `env.sh: No such file or directory` | yhbatch runs a copy in `/tmp/slurmd/job<ID>/` | `run_task.sh` resolves the install dir explicitly |
| `Cannot activate, prefix does not exist` | `MAMBA_ROOT_PREFIX` one level too high | `env.sh` roots at `<root>/mamba-root` |
| `target_platform: unbound variable` | conda hooks vs `set -u` | `set +u` around activation |
| `kind=volcano needs ['deg.tsv', ...]` | `plot_pro` passed task root, inputs are in `in/` | pass `<task>/in` |
| `--norm cpm/voom` unreachable | `plot_pro` never forwarded it | read `norm` from `task.json` / `ZS_PLOT_NORM` |
| voom would fail to load edgeR | edgeR is in `r_bio` | `heatmap.R` appends `r_bio`'s library (`ZS_EXTRA_RLIB` overrides) |
| PCA output differed run to run | font picked per node (Liberation vs DejaVu) | default fixed to DejaVu Sans (`ZS_FONT_FAMILY` overrides) |

## Results

Synthetic bulk RNA-seq (1200 genes, 6 vs 6 samples, seeded). Real data was not
used: the cluster has no internet and no GEO matrix was staged.

| Case | Job state | Notes |
| --- | --- | --- |
| volcano | COMPLETED 0:0, 36 s | QA pass; figure inspected by eye |
| heatmap `--norm log2` / `cpm` / `voom` | COMPLETED 0:0 | provenance records each method; top genes and z-scores differ between methods; voom ran edgeR from `r_bio` |
| pca, box | COMPLETED 0:0 | QA pass |
| survival (job 6086088) | COMPLETED 0:0 | QA pass; MANIFEST 9/9 hashes OK; log-rank p = 0.0144 (n = 80); figure inspected by eye |
| bar (job 6086089) | COMPLETED 0:0 | QA pass; MANIFEST 9/9 hashes OK; values pass through `abs()` and the report says `value_transform: absolute value` |
| invalid `--norm`, unsupported kind, missing input | FAILED 1:0 | clear message; no `REPORT.md`, no `MANIFEST.tsv` |
| infercnv, hic, scatac-multiome (other pipelines) | COMPLETED 0:0 | still work through the changed `run_task.sh`/`env.sh` |

Integrity: every file in `MANIFEST.tsv` re-hashes to its recorded SHA-256. A
stage-out replica (`sha256sum` on the cluster, `scp -r`, re-hash locally) matched
13 of 13 files.

Reproducibility, same inputs and seed, including two runs pinned to different
nodes (`cn6161`, `cn6175`): result tables, PNGs, provenance and R-generated SVGs
are byte-identical. PDFs, and matplotlib SVGs (PCA), differ in embedded
timestamps and element ids only.

## Platform adapter, driven for real

The real `TianheYhAdapter` (no stubs, over SSH to the login node) was run in
sequence: `writeGenomeBundle` + `figureTaskParams` (voom, top 25) → `stageIn` →
`submit` → `status` → `stageOut` → `writeAnalysisBundle` + `publishAnalysisCode`.
Job 6086080 COMPLETED 0:0 in 22 s.

- `stageIn` uploaded and SHA-checked every input; `submit` returned a numeric
  cluster id; `status` mapped the finished job to `completed`.
- `stageOut` verified 13 of 13 files, wrote `out/SHA256SUMS`, archived `out/`
  under `job-logs/`, and reclaimed the scratch tree.
- `--norm voom --top-n 25` reached the render command; the result has 25 genes.
- `code/tianhe/` shipped 14 files; all 14 re-hash to its `SHA256SUMS`.
- `REPRODUCE.md` names `code/tianhe/`, carries the code digest and says the
  results were computed on Tianhe.

Defect found this way, and fixed: `publishAnalysisCode` appends sections to
`REPORT.md` after `stageOut` has written `SHA256SUMS`, so the delivered checksum
list no longer matched `REPORT.md` and `sha256sum -c SHA256SUMS` failed on every
Tianhe delivery. Rows for files the publish step changes are now refreshed;
every other row keeps the cluster's digest, so a file damaged after the verified
download still fails. Covered by a test that fails without the fix.

Caveat for operators: the default scratch root `/scratch/zhisheng` does not
exist on this account. Set `TIANHE_SCRATCH_ROOT` to a writable path (this run
used `/vol8/home/hnyy_lc/zhisheng-test/adapter-scratch`).

## The platform's own `jobs.ts` flow, run for real

`createDraftPlan` → `confirmAndSubmit` → `syncJob` (polling) → stage-out →
finalize → billing, with `HPC_ADAPTER=tianhe-yh`, the real `TianheYhAdapter`
over SSH and a fresh SQLite database (no stubs). Jobs `yh-6086118` and
`yh-6086119` (plot-pro-v1, volcano) both reached `completed`; the bill settled
(97 fen frozen, 81 fen charged); `out/` had 44 files; `SHA256SUMS` 13/13 rows
re-hash; `PROVENANCE.json` was written by the platform and its
`outputChecksums.sha256` equals the digest of the delivered `SHA256SUMS`.

Defect found this way, and fixed: `PROVENANCE.json` had `scheduler: null` on
every Tianhe delivery. `confirmAndSubmit` stored the yhbatch command digest in
`out/.command-digest`, and `stageOut` deletes `out/` before downloading the
cluster copy, so the digest was gone when provenance was written. It now lives
at `<workDir>/.command-digest` (`commandDigestPath`). The mock adapter never
runs stage-out, which is why no existing test saw it. A new test in
`tests/tianhe.test.ts` runs the real `stageOut` and fails if the path goes back
under `out/` (mutation-checked). After the fix, run `yh-6086119` records
`scheduler.submitCommandSha256`.

## `npm test` on Tianhe

Latest full run, after the GATK, volcano, parallelism and figure-QA changes
(job 6086403, one `ft_test` node, 16 cpus, 11 min 23 s): **859 tests, 857 pass,
0 fail, 2 skipped, exit 0**. Earlier run (job 6086122): 844 tests, 842 pass.

Node is not installed on the cluster and there is no internet. A Node v24
linux-arm64 toolchain, the matching `node_modules` (`npm ci --os=linux
--cpu=arm64 --libc=glibc --ignore-scripts`) and the Prisma arm64 schema engine
were built off-cluster, uploaded with SHA-256 checks, and the suite runs on a
compute node through `yhbatch` (`nodetest/run_suite.sh`). Prisma needs
`PRISMA_SCHEMA_ENGINE_BINARY`, `PRISMA_QUERY_ENGINE_LIBRARY` and
`PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING=1`. The source must be exported with
`core.autocrlf=false` (a Windows `git archive` exported CRLF and broke the
SQLite and HeroUI tests). The run puts `zs_viz/bin` (Python 3.11 + matplotlib)
and `biomni_e1/bin` (`sqlite3`) on `PATH`; the compute node's own `python3` is
3.7 and has neither.

| Run | Tests | Pass | Fail |
| --- | --- | --- | --- |
| first (job 6086090) | 841 | 812 | 28 |
| second (job 6086094) | 843 | 830 | 12 |
| third (job 6086111) | 843 | 837 | 5 |
| final (job 6086122, all fixes, `exit=0`) | 844 | 842 | 0 (2 skipped) |

The two skips are the tests' own rule for `biogenius-v1`, which needs the
BioGenius gateway on :43128; it is not running on the cluster.

Real defects this found, all fixed:

- `bwa mem -R` was built with literal TAB bytes, which real bwa rejects. It is
  now `@RG\tID:...` (escaped); the test's mock bwa now refuses literal TABs.
- `code.propose` path validation on POSIX accepted `C:/abs/evil.ts`, backslash
  and UNC paths.
- A strong lexical pipeline match dropped the intent parameters (`mode=deconv`
  and similar); they are now merged when the pipeline is the same.
- The liquid-handler syntax check used `ast.unparse` (Python 3.9+), so on
  Python 3.7 hardware calls such as `lh.aspirate` were silently not detected.
- `/api/auth/login` with `BIOGENIUS_CONTROL_PROXY=1` forwarded an empty body to
  biogeniusd (`body: undefined` made `callControl` skip reading the request).
- Demo runs added three generic `biomni-*` files next to a real runner's own
  demo input, so the strict runners refused with "does not accept
  biomni-genes.txt" (16 pipelines). They are now added only when no runner
  staged its own demo.
- Plus the SHA256SUMS/REPORT.md defect above.

Test-side fixes (stale or environment-bound, not product bugs): the literature
tools resolved a real DNS name before the injected `fetchImpl` (a resolver is
now injectable through `BioAgentContext.resolveHost`; every returned address still
goes through the private-IP check, and a new test covers a hostname that
resolves to `10.0.0.5`); gzipped demo FASTQ fixtures; the plot-pro local-adapter
refusal; the HeroUI login test expected `Typography.Heading`; the WGS/WES tests
now skip micromamba activation and pin `SAMTOOLS` to the mock so the real
samtools on Tianhe does not shadow it; the control-proxy test now issues a real
SMS code and owns its SQLite file; the flow test lists three honest fail-closed
refusals (`literature-search-v1`, `database-query-v1`,
`bioimaging-seg-v1`) that need outbound network or GPU
weights, and matches each message so a placeholder success still fails.

## GATK and a real WGS run

GATK 4.3.0.0 (bioconda `gatk4`, noarch, 294 MB, SHA-256 checked) was downloaded
off-cluster and uploaded with `scp` (245 s), which also proves the
web-download-to-Tianhe path. The wrapper is
`~/zhisheng-test/tools/gatk/gatk`; with `biomni_e1` on `PATH` (Java 8) it runs on
aarch64. The jar bundles `libgkl_pairhmm.so`, `libgkl_compression.so` and the
other Intel GKL libraries as x86 builds only, so on aarch64 GATK printed "can't
load AMD 64-bit .so" and ran the Java PairHMM.

### Where the time goes, and the native PairHMM

Measured on a compute node with a sampling profile (`jstack` of the main thread)
and GATK's own timers:

| Input | Wall | PairHMM | Smith-Waterman | Main-thread samples in assembly |
| --- | --- | --- | --- | --- |
| E. coli, 6.7x, 4.6 Mb (110 s) | 110 s | 0.95 s (1%) | 1.6 s | 81% |
| E. coli simulated at 60x (`wgsim`, `bwa`), 286 s | 286 s | 53.1 s (19%) | 32.3 s (11%) | 46% |

So at the low coverage of the first real run the Java PairHMM is irrelevant, and
at whole-genome depth it is about a fifth of the run. A drop-in aarch64
replacement for `libgkl_pairhmm.so` and `libgkl_utils.so` is in
`pipelines/tianhe/native/gkl_aarch64/` (C++, built on the login node with
`build.sh`; no download needed). It implements the three JNI functions GATK calls
(`initNative`, `computeLikelihoodsNative`, `doneNative`) and the capability probes
in `libgkl_utils`, using the same transition and prior tables as GATK's
`PairHMMModel`, `QualityUtils` and `MathUtils`.

- **Correctness**: `PairHmmOracle.java` runs the same random reads and haplotypes
  through GATK's own Java `LoglessPairHMM` and the native library in one JVM. Four
  seeds, about 37 million DP cells each: worst absolute difference 5.7e-14 log10
  units.
- **End to end** at 60x on Tianhe: PairHMM 53.1 s -> 21.9 s, wall 285.7 s ->
  255.3 s (-10.6%), 4,554 variants, VCF identical (chrom, pos, ref, alt and genotype
  fields). GATK logs "Using the AVX-accelerated native PairHMM implementation".
- **Loading**: GKL's loader only honours `-Djava.library.path` when the
  environment variable `USE_LIBRARY_PATH` is set. `env.sh` exports it and
  `ZS_GKL_NATIVE_DIR` when both libraries exist under
  `~/zhisheng-test/tools/gkl_aarch64/lib` on an aarch64 host; `analysis.py`
  (`_hc_command`) then adds `--java-options -Djava.library.path=...` and
  `-pairHMM AVX_LOGLESS_CACHING` to every HaplotypeCaller call, including shards
  and helper nodes (`--export=ALL` carries the variables). Selecting it explicitly
  means a library that fails to load stops the job ("Machine does not support AVX
  PairHMM") instead of quietly running Java. `ZS_GKL_NATIVE=0` turns it off.
  Tests cover the flags with both libraries, with one missing, with no directory
  and with the switch off; each of four mutations makes exactly the matching test
  fail.

Smith-Waterman: `pipelines/tianhe/native/gkl_aarch64/gkl_smithwaterman.cpp` is a
scalar port of GATK's `SmithWatermanJavaAligner` (same scoring, backtrack priority
and CIGAR tie-breaks). `SmithWatermanOracle` compared native vs that Java logic on
2,000 random cases (four overhang strategies, three parameter sets): **0 CIGAR or
offset mismatches**. When `libgkl_smithwaterman.so` sits next to PairHMM,
`_hc_command` selects `--smith-waterman AVX_ENABLED` (fails closed if the library
does not load). Wall-time gain on Tianhe is still unmeasured.

PairHMM threading: `_hc_command` now passes `--native-pair-hmm-threads` (all
allocated CPUs for a lone process, `_SHARD_THREADS` per concurrent shard) so
OpenMP is not stuck at GATK's default of 4.

Still Java: `libgkl_compression.so` has no aarch64 replacement. After PairHMM,
the remaining time at 60x is mostly assembly (graph building and hashing, Java in
every GATK build) and Smith-Waterman. The PairHMM-only throughput gain was about
11% at 60x, none measurable at 7x where PairHMM is only 1% of the run.

Data: E. coli K-12 `SRR2556972` from ENA (mate 1 in full; mate 2 stalled at
15 MB, so both mates were cut to the 174,082 read pairs that exist in both,
about 5.6x coverage) and NCBI `GCF_000005845.2`. The reference bundle
(`bwa index`, `faidx`, `CreateSequenceDictionary`) was built on a compute node.
The real entrypoint `run_task.sh` ran through `yhbatch` (job 6086187, 16 cpus):
exit 0 in 2 m 22 s, `bwa mem` 19.8 s, `HaplotypeCaller` 106 s, 199 variants
(50 SNV, 149 indel). That run used the Java PairHMM; see below for the native one.

Defects this found, fixed, and covered by tests (each test fails when its fix is
removed):

- `run_task.sh` set `ZS_CPUS` and the other `ZS_*` variables without `export`,
  so `analysis.py` always saw one CPU and ran `bwa -t 1`. They are exported now.
- `env.sh` did not know where the installed GATK is. It now defaults `GATK` to
  `TIANHE_GATK` or `~/zhisheng-test/tools/gatk/gatk` when that file is
  executable and `GATK` is unset.
- `figure_qa.py` parsed zero text boxes from svglite SVG (it reads single-quoted
  attributes), so the "labels overlap" check could never fire. It now reads both
  quote styles and uses `textLength`; the overlap tolerance went from 25% to 5%
  because a 24.5% overlap was visibly illegible.

## Volcano labels at the p-value cap

Four stress tables (60 genes at the cap with clustered fold changes; 40 at
identical coordinates; 40 with 30-character names; 60 significant genes in one
dense cloud) were rendered through `render.py` with `--top-n` 10, 30 and 60 on a
compute node, and the figures were inspected, not only the QA result.

- Before: all capped genes stacked at one row (121 to 130 overlapping label
  pairs), and the figure's QA passed anyway (see the parser defect above).
- A second problem showed up while fixing it: `ggrepel(max.overlaps = 10)` drops
  every label it cannot place, and in the dense case it dropped all of them
  while the provenance still said 60 were drawn.

`volcano.R` now caps labelled genes (6 at the cap line, 10 elsewhere), draws the
capped ones in a row-per-label stack in headroom above the cap line (so they
never cross data or the repelled labels), shortens long names to 12 characters on
the figure only, and records `n_labels_requested`, `n_labels_drawn`,
`n_labels_dropped` and `n_capped_labels_dropped` in the provenance. Every gene
stays in `volcano.result.tsv`. `tests/volcano-capped-labels.test.ts` renders the
four tables with the real `render.py`, asserts zero overlapping pairs, that the
SVG text was actually parsed, that the provenance counts are consistent, and that
every listed label is in the SVG. On Tianhe: 4/4 pass; with the capped-label
budget removed, 3 of 4 fail.

## The `mt_test` partition

`mt_test` is the DSP accelerator partition. Probed on a compute node (`cn131`,
jobs 6089271, 6089274, 6089284, 6089289; 16 cores, kernel `5.4.0-65-mt+`):

- Hardware: the module is `mt.ko` (author `os605`, alias `mt3000`, so the MT-3000
  many-core DSP chip), with 4 clusters (`cn=4`) and devices `/dev/mt0-3`,
  `/dev/mtecc0-3` and `/dev/mt_debug`. `/dev/mt0-3` are mode 0777 and **this
  account can open them read-write** (all four, tested from Python).
- What the driver does: its strings show `mmap` of reserved DSP memory
  (`dspmem`), an ioctl set (`MT_GET_SIZE`, `MT_PROTECT`, physical-address lookup),
  cluster reset (`reset_cluster`, `autoreset=1`: a cluster is reset when the owning
  process exits), register read/write, an interrupt, and an exception dump. It does
  not load or start programs by itself.
- What is missing: the DSP cross-compiler and the user-space runtime that places an
  image in `dspmem`, programs the boot registers and waits for completion. Nothing
  like it is on the node or on the shared file system readable by this account:
  searches for `*mt3000*`, `libmt*`, `*hthread*`, `mt-gcc*`, `*dsp*sdk*` found
  nothing; `/vol8/appsoftware` is permission-denied; `/vol8/software/spack` holds
  only a generic CPU toolchain (gcc 9.4/10.3, mpich, boost, openjdk 11); there is no
  `module` command. The only file whose name looked related, `/usr/bin/mt-gnu`, is
  GNU `mt`, a magnetic tape controller.
- Why it was not worked around: writing a loader against undocumented ioctls and
  register maps would run unverified code on shared hardware, and the DSP needs a
  toolchain that produces its own instruction set, which cannot be made from the
  driver surface. No DSP job was run and none is claimed.

So `mt_test` stays in use as 16-core CPU nodes whose per-core speed is about 23%
lower than `ft_test` (35.2 s against 28.6 s on a fixed CPU microbenchmark). Using
the DSPs needs the MT-3000 SDK (compiler, runtime library, headers) from the
center. Once it exists, the place to wire it in is a new kernel behind the same
`analysis.py` entry points, with a CPU-result comparison like the oracle used for
the PairHMM.

## Parallelism: how many nodes, how many threads

All numbers are real jobs on Tianhe.

Scheduler limits (`yhacctmgr`, hit for real): `ft_test` and `mt_test` share the
`nor8_part` QOS, so one user can have at most **20 submitted jobs, 8 running jobs
and 8 nodes**. Job-array tasks count as jobs: submitting 31 array tasks failed
with `QOSMaxSubmitJobPerUserLimit`. So 8 is a hard ceiling on node-level
parallelism, and the submit limit is lower than it looks.

Python multiprocessing, one node (seconds): `ft_test` 1 process 28.6, 2 13.8,
4 7.3, 8 3.7, 16 1.9, 32 1.1 (82% efficient), 64 0.89 (50%); `mt_test` 1 35.2,
2 17.5, 4 8.8, 8 4.5, 16 2.8.

`bwa mem`, 1.39 M read pairs, one `ft_test` node:

| threads | wall (s) | speedup | efficiency |
| --- | --- | --- | --- |
| 1 | 156.0 | 1.0 | 100% |
| 2 | 82.6 | 1.9 | 94% |
| 4 | 43.6 | 3.6 | 89% |
| 8 | 23.3 | 6.7 | 84% |
| 16 | 15.9 | 9.8 | 61% |
| 32 | 17.0 | 9.2 | 29% |
| 64 | 23.2 | 6.7 | 10% |

`bwa` stops scaling at about 16 threads and gets slower after that. One task
should not ask for more than 16 threads.

`HaplotypeCaller`, E. coli BAM, interval shards of 4 cpus as separate jobs:
1 shard 115.7 s, 2 about 70 s, 4 about 41.5 s, 8 about 28 s (about 51% efficient at 8).
Every shard pays a fixed start-up of roughly 25 s (JVM, reference, index), so the
efficiency of K shards on W seconds of work is about `W / (W + K * 25 s)`.

Policy, implemented in `src/lib/hpc/parallelism.ts` and mirrored in `analysis.py`:

- **Threads per task**: at most 16 (`effectiveThreads`), applied when the plan is
  created and again in `buildYhbatchSpec`, so the plan, the bill and `-n` agree.
  The catalog defaults are already 16 or lower, so this is a guard.
- **Nodes per job**: one (`-N 1`). Scatter happens inside the allocation, as
  concurrent shards, so it costs no extra submitted jobs against the limit of 20
  and does not queue behind other jobs.
- **Scatter** (germline `HaplotypeCaller`, no capture BED): contigs are packed
  into `K` balanced shards (longest first, then moves and swaps; the human
  chromosomes split four ways within 0.5%). `K = min(cpus / 4, 8, contigs)`, and
  extra shards are added only while predicted efficiency stays at or above 60%.
  Small genomes (bacteria, mitochondria) stay at one shard; 16 cpus on a human
  genome gives 4 shards, 32 gives 8. `ZS_HC_SHARDS` forces a count and
  `ZS_HC_SCATTER=0` turns it off. A failed shard fails the job; the merge is
  never run on a partial set.
- **Beyond one node** (germline `HaplotypeCaller`, no capture BED): the leader
  job, which the platform already submitted, may spread contigs over extra nodes.
  `_node_fanout` in `analysis.py` adds a node only while predicted efficiency
  `W / (W + (n - 1) * cost)` stays at or above **75%** (stricter than the 60%
  in-node floor, because a helper can wait in the queue while the leader waits
  for it, and each helper spends one of the 20 submit slots). Default `cost` is
  **180 s** = measured idle start-up **30 s** + unmeasured busy-queue buffer
  **150 s** (`ZS_HC_NODE_QUEUE_SEC` / `ZS_HC_NODE_COST_SEC` override). The count
  is also capped by 8 nodes and by the submit slots left, read from `yhqueue`
  (or `yhq`) (`20 - queued - 2`). Result: a 50 Mb genome stays on one node; a
  human genome (3.1 Gb, about 2.3 h of work on one node by the model) uses 8.
  Each node still scatters its own contigs inside its allocation.
  The leader submits one single-node `yhbatch` per extra node (the helper script
  is a real file, written by Python), runs its own share, polls `yhacct`, and
  cancels every helper on exit. A refused submit, a failed helper, or a failed
  leader shard fails the job; `MergeVcfs` never runs on a partial set.
  `ZS_HC_NODES` forces a count, `ZS_HC_FANOUT=0` turns it off.
  This replaces the earlier plan to use job arrays: an array's tasks count against
  the 20-job submit limit and the platform would have to track many external ids,
  while helpers started by the leader are invisible to the billing and status
  code and are bounded by the leader's own wall time.
- **Queue**: `ft_test` for everything that needs more than 16 cores of wall-time
  headroom or the faster cores; `mt_test` is an equal-QOS overflow queue at 16
  cores per node and 23% lower per-core speed.

Real run of the scatter: the E. coli reads were remapped to a 4-contig version of
the K-12 genome so there was something to split. Default policy gave one shard
(4.6 Mb is too little work), a forced 4-way scatter with real `MergeVcfs`
finished in 56 s wall (shards 0.34 to 0.66 min each), and **all 199 variants are
identical (position, ref, alt) to the unsplit run**.

Real cross-node runs (job 6089348, the real `run_task.sh`, native PairHMM on every
call, same 4-contig reference). Every case matched the single-node Java-PairHMM
result site for site (chrom, pos, id, ref, alt; 199 variants):

| Case | Wall | Variants | Helper jobs |
| --- | --- | --- | --- |
| 1 node, 1 shard | 126 s | 199 | none |
| 1 node, 4 shards | 54 s | 199 | none |
| 2 nodes (`ZS_HC_NODES=2`) | 55 s | 199 | 1 (`zs-hc-1`, 39 s, COMPLETED) |
| 4 nodes (`ZS_HC_NODES=4`) | 56 s | 199 | 3 (`zs-hc-1..3`, 28 to 37 s, COMPLETED, three different nodes) |
| 1 node, 1 shard, Java PairHMM (reference) | 117 s | 199 | none |

What this does and does not show. It shows the mechanism works on the real
scheduler: the leader's `yhbatch` calls are accepted, the helpers start at once on
an idle cluster (queue wait 0 s, all within one second), `yhacct` reports
`COMPLETED`, the polling loop sees it, and `MergeVcfs` gives the right result. It
does not show a speed-up: at 4.6 Mb the job is too small to pay the cost of extra
nodes (the 4-node case is not faster than the 4-shard single node), which is the
planner's answer too (1 node). The 180 s per extra node estimate is **not**
confirmed by this run: the measured helper start-up was about 30 s with no queue
wait, so 180 s covers queue waits that were not exercised. Queue waits under load
were not measured. The single-node case with the native PairHMM took 126 s against
117 s for Java. Each was run once, so a 9 s difference is not interpreted; PairHMM
is 1% of a 7x run, so no gain is expected at this size.

Defect found on the way: the shard plan reads contig lengths from the `.fai`,
which does not exist on a first run, so scatter would silently never happen on a
fresh reference. `faidx` now runs before planning when the index is missing.
New tests (`tests/parallelism.test.ts`, `tests/wgs-wes-call.test.ts`) cover the
policy, the balance, the thread cap in the `yhbatch` line, the 4-shard command
set, no scatter for small genomes or one cpu, and a failed shard failing the
job; removing the failure propagation or the scatter makes exactly the matching
test fail.

## Real public data through the Tianhe runners

Data was downloaded, hash-checked, uploaded and run with `run_task.sh` inside one
`ft_test` job (`skureal/`). Inputs: GEO **GSE60450** (mouse mammary gene counts,
27,179 genes x 12 samples; basal virgin vs basal lactating), the R `survival::cancer`
lung table (228 rows), and ENCODE **ENCFF001VWM** peaks (first 5,000).
The DE table was computed locally with a normal-approximation Welch test and BH
(16,115 genes tested, 9,389 with padj < 0.05); it is an input, not a DESeq2 result.
That local test is the one that overstated significance at small n (see "A defect this
found" below); the enrichment ranking above is a plausibility check, not a calibrated p-value.

| SKU | Result |
| --- | --- |
| enrichment-v1 | rc 0. First run gave 0 terms (2,255 hits) because the table held mouse Entrez IDs and the curated sets are upper-case human symbols. After mapping IDs with NCBI `Mus_musculus.gene_info` (15,788 of 16,115 mapped): cell cycle 14/15 genes, padj 3.3e-10, plus Reactome and KEGG cell cycle. This is the expected lactation / proliferation signal |
| atac-bulk-v1, mirna-seq-v1 | rc 0; 0 features with padj < 0.05 because the input had 2 samples per group (re-run later at 4 vs 4, see "More real public data") |
| proteomics-v1, scrna-seq-v1, chipseq-v1 | rc 0 |
| multiomics-grn-v1 | rc 0, 56,400 edges |
| plot-pro-v1 volcano, heatmap, pca, box | rc 0, figure QA pass |
| plot-pro-v1 survival | first run rc 1: `figure_qa` flagged 71 overlapping "+" text items, which are Kaplan-Meier censor ticks, not labels. Fixed by skipping single-glyph text; new test in `tests/figure-qa-layout.test.ts`; on Tianhe the QA suite is 9/9, and with the fix removed exactly that test fails |
| bulk-rnaseq-v1 | no Tianhe script by design (local only); the cluster run correctly reports it |

Not every SKU ran on real public data. WGS (E. coli K-12, SRR2556972) is in the
GATK section; the other families are listed in `docs/tianhe-sku-data-and-parallelism.md`
with their input contracts, and have only synthetic or bundled demo runs.

## External dependencies

Checked from the development host, because the app calls these in-process, not on
the cluster (which is offline).

- **PubMed E-utilities** through the `literature-search-v1` runner: real PMIDs
  returned. Gate off fails closed; zero hits fails closed; a non-PubMed database
  is refused.
- **`database-query-v1`**: UniProt (P04637, P38398), GEO (UID 200109025 =
  GSE109025) and ClinVar (17661, BRCA1) returned data. A GEO UID without a
  summary was refused; KEGG is refused; a bad accession fails closed (HTTP 400).
- **BioGenius gateway** (real uvicorn): `/health` ok with 4 agents; no or wrong
  token gives 401; unknown job gives 404; the client returned a real DESeq2 plan;
  `biogenius-demo-flow` and `biogenius-client` tests pass 7/7 with the gateway up
  (they were skipped before).
- **nnU-Net**: no weights and no GPU on the cluster, so it fails closed by design
  (`BIOGENIUS_NNUNET_WEIGHTS`). `protein-design` and `sc-foundation` always refuse.

## Load test

20 accepted jobs (4 cpus, fixed 20 s CPU work each) on `ft_test`, submitted
back to back in 24 attempts:

- 20 accepted, **4 rejected immediately** with `QOSMaxSubmitJobPerUserLimit`
  (the limit of 20 submitted jobs).
- 8 jobs ran at the same time, on 8 different nodes, which is the running and node
  limit. Start times: 8 at +0 s, 8 at +21 s, 4 at +42 s. All 20 `COMPLETED`, each
  ran 20.0 s, so queue wait is the only cost and it matches 20 / 8 waves.
- Consequence for the platform: more than 8 concurrent user jobs queue; more than
  20 are refused at submit. `TianheYhAdapter.submit` now recognises that refusal
  (`isQosSubmitRejection`, using the exact text the cluster printed), waits and
  resubmits with backoff (5, 10, 20, 30 s ...) within `TIANHE_QOS_RETRY_BUDGET_MS`
  (default 2 min), and then throws `SchedulerBusyError`. Resending is safe because
  the scheduler accepted nothing and printed no job id; an output that does contain
  a job id is never treated as a refusal. `SchedulerBusyError` extends
  `HisGatewayNotConnectedError`, so existing handlers still match; the confirm route
  answers it with **429**, `Retry-After: 60` and `code: "scheduler_busy"`. The job
  is failed, the bill unfrozen and the plan returned to draft by the existing
  failure path, so the user can approve again. It does not hold a queue of waiting
  requests: after the budget the user is told to retry.
  Tests (`tests/tianhe-qos-submit.test.ts`): message classification, success after
  two refusals, give-up inside the budget, no retry for other errors; with the
  classifier disabled 3 of the 4 fail.

## More real public data (run on Tianhe)

The inputs were downloaded and hash-checked off-cluster, packaged as `sets2.tar`
(sha256 `25f1a9ab855d95269c5dec5cb00fad7effd98776ee87c308d569d9606c22dada`, verified again
after upload) and run with the real `run_task.sh` inside `ft_test` jobs (6089228, then 6089379).
The login node `ln2` stopped answering during this round, so the cluster was reached through
`ln3` (`25.8.100.23`, same shared `/vol8`); `ln3` has `yhqueue` but no `yhq`.

| SKU | Real data | Result on Tianhe |
| --- | --- | --- |
| methylation-v1 | GEO GSE32393, Illumina 450k, breast tissue, 20 healthy vs 20 cancer, first 6,000 complete CpGs | 1,573 of 6,000 CpGs at padj < 0.05 (29 s). Top hit cg02254461 (0.41 to 0.75, hypermethylated in cancer, the expected direction), padj 8.78e-11. `dmr.tsv` is empty: regions are built from `chr:start-end` ids and Illumina `cg...` ids carry no coordinates |
| gwas-v1 | Saxena 2007 type 2 diabetes scan (GCST000028), 20,000 SNPs: the top 500 plus a random 19,500 | 0 hits at 5e-8, min p 2.3e-7 (3 s). The file only has empirical permutation p-values, which cannot reach 5e-8. lambda GC 1.64 is inflated by the deliberately included top 500 SNPs and is not a population-structure finding |
| spatial-tx-v1 | 10x Visium mouse brain sagittal posterior, 3,355 in-tissue spots, 300 most expressed genes | 16 s. Most spatially variable: Nrgn (Moran I 0.90), Camk2a, Ttr, Pcp2, Basp1, which are known region-specific brain markers |
| atac-bulk-v1, mirna-seq-v1 | GSE60450 RNA counts reused as a numeric matrix, 4 vs 4 (virgin vs lactating, two cell types) | 204 of 2,000 features at padj < 0.05 (0 at 2 vs 2, so the earlier null was low power). These two runs test the table format only: the data is RNA, not chromatin accessibility or miRNA, and the two output tables are identical |

GSE60450 has only two replicates per cell type and stage, so 4 vs 4 is the most
the real design allows without mixing cell types.

**A defect this found.** The same inputs were first run on the development host (Python 3.14, no
scipy) and gave 1,776 methylation hits and 798 ATAC/miRNA hits; Tianhe gave 1,573 and 204 from
byte-identical inputs. The cause was `welch()` in `analysis.py`: without scipy it used the normal
tail instead of Student's t, so a 4 vs 4 comparison with a true p of 5.9e-4 was reported as 4.9e-11.
Anything run without scipy had p-values that were far too small at small sample sizes. The
fallback now computes Welch-Satterthwaite degrees of freedom and the exact t tail (a continued
fraction for the incomplete beta function, `student_two_sided_p`). Checked against scipy on 420
random cases (worst relative error 1.1e-13) and on nine fixed cases in
`tests/welch-fallback.test.ts`. Re-run on Tianhe with scipy present and with scipy blocked by a
stub (`scipy=False` in the run log): both gave 1,573 methylation hits, the same top CpG, and
byte-identical output tables for methylation, ATAC and miRNA. With the fix reverted to the normal
tail, 2 of the 3 tests fail. The earlier figures of 1,776 and 798 are withdrawn.

## Not verified

### `mt_test` DSP not used

Nodes have the `mt.ko` driver (alias `mt3000`) and `/dev/mt0-3` (this account can
open all four read-write). There is no SDK, cross-compiler or user-space runtime
on any path this account can read: `/vol8/appsoftware` is permission denied;
searches for `*mt3000*`, `libmt*`, `*hthread*`, `mt-gcc*`, `*dsp*sdk*` found
nothing. The driver only exposes DSP memory `mmap`, register read/write, cluster
reset and related ioctls; it does not load or start programs. No loader was
written against undocumented ioctls, and no DSP job was run. `mt_test` is used as
16-core CPU nodes whose per-core speed is about **23% lower** than `ft_test`
(35.2 s vs 28.6 s on a fixed microbenchmark). Using the DSPs needs the MT-3000
SDK (compiler, runtime, headers) from the center.

### GATK native stack: compression and Tianhe SW wall time still open

`PairHMM` and `Smith-Waterman` both have aarch64 drop-ins under
`pipelines/tianhe/native/gkl_aarch64/` (PairHMM oracle 5.7e-14; SW oracle 0/2000
CIGAR mismatches). `--native-pair-hmm-threads` is wired to allocated CPUs /
shard width. Still open: `libgkl_compression.so` (no replacement), human-genome
WGS timings with the full native stack, and SW wall-time gain on Tianhe (oracle
only so far).

### Cross-node fan-out: correct, speed-up not shown

Job 6089348 (real `run_task.sh`, 4.6 Mb / 4 contigs): 1 node 1 shard 126 s,
4 shards on one node 54 s, 2 nodes 55 s, 4 nodes 56 s; every case matched the
199-site Java reference. Helpers started within 1 s with no queue wait. At this
size the planner predicts no gain from extra nodes and the measurement agrees.

Not measured:

- helper queue wait when the queue is busy
- human-genome-scale cross-node sharding
- repeats (each timing was a single run)

The planner default remains **180 s** per extra node (= **30 s** measured idle
start-up + **150 s** busy-queue buffer). Idle operators can set
`ZS_HC_NODE_QUEUE_SEC=0`. Busy-queue wait itself was not exercised.

### Other gaps

- Real public data for most SKUs; only the runs in the tables above and WGS.
  Every SKU in those tables has now run on Tianhe; the rest have only synthetic
  or bundled demo runs.
- `yhbatch` flags other than `-N -n -p -t --mem --export=ALL --job-name`.
- **GPU paths and nnU-Net weights** (no GPU and no weights on the cluster; those
  SKUs fail closed by design).
- The Windows host still fails some tests (no `python3`, no bash). Per the
  project decision only the Tianhe result counts.

### Latest Tianhe `npm test`

Job 6089415 (compute node, Node 24 arm64, 651 s): **882 tests, 880 pass, 0 fail,
2 skipped**. The 2 skips need the BioGenius gateway (`:43128`, python venv and
token), which is not set up on the cluster; they are the "catalog confirm with
useDemoData" and "drafts, confirms, and completes every live id" tests. The
gateway itself was checked separately (see External dependencies). An earlier
run of the same suite had one failure, a test assertion that treated the
harmless queue probe (`yhqueue`) as a scheduler call; the assertion now checks
for `yhbatch`.

## Corrections to earlier documents

The earlier documents said or implied: `ssh tianhe`, `mamba env create -f
env-zs_viz.yml`, `~/miniconda3`, R 4.3, a `/scratch` working directory, a local
`http://local:3000` gateway, and that cluster validation was complete. None of
that matched the cluster, and no cluster job had been run when it was written.
