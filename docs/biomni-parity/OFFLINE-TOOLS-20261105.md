# Offline Biomni tools: 27 standard-library mirrors + 11 exact fail-closed entries (2026-11-05)

Status: **offline capability, not parity.** Batch 1 shipped 13 pure mirrors;
batch 2 added five local algorithms (verification-primer design, Golden Gate
oligo design and assembly simulation, dot-bracket RNA features, codon
optimisation); batch 3 adds seven stdlib-only tools plus five exact fail-closed
entries and records all 25 mirrors in `matrix.csv` (the earlier batches were
implemented but never flipped their matrix rows); batch 4 adds the HPO name
mapper, the static PyLabRobot liquid-handling notes and six more exact
fail-closed entries (bioimaging's nibabel import, the Synapse pre-flight and the
material-handling docs fetch), bringing the surface to 27 mirrors + 11
exact fail-closed entries. The chat loop, sandbox policy and deployments are
untouched.

## Where the code lives

| Item | Path |
|---|---|
| Module (Python 3.11+, stdlib only) | `services/biomni-worker/offline_tools.py` |
| Known-value + vector + mount tests (79, stdlib `unittest`) | `services/biomni-worker/test_offline_tools.py` |
| Upstream oracle vectors (59 cases, 33 tools) | `services/biomni-worker/offline_tools_vectors.json` |
| Capability boundary entry | `src/lib/agent/biomni/a1-capabilities.ts` (`usable.offlineToolkit`, 27 tools) |
| Upstream source of truth | `upstream/biomni/biomni/tool/*.py` (runtime 0.0.8) |

Inside the A1 sandbox the file is bind-mounted read-only at
`/upstream/offline_tools.py` (`a1_sandbox_session._mount_command`) under the
existing `PYTHONPATH=/upstream`, so `import offline_tools` works in
`<execute>` without exposing the service tree. `SandboxMountTests` asserts
that contract, that the module imports only standard-library modules (and only
`__future__` / `typing` at module scope), and that a copied file imports under
`python -I` in an empty directory.

```python
import offline_tools as ot
ot.design_verification_primers(plasmid, (100, 500), coverage_length=300)
ot.perform_crispr_cas9_genome_editing(["ATGCGTACGTAGCTAGCTAG"], target, "HEK293")
ot.run_3d_chondrogenic_aggregate_assay(cells, compounds, culture_duration_days=14)
ot.list_glycoengineering_resources()
ot._format_query_results(api_response, {"max_items": 3})
ot.get_hpo_names(["HP:0001250"], "/data-lake")
ot.get_pylabrobot_documentation_liquid()
```

## Batch 1 tools (13)

| Offline function | Upstream module | Parity | matrix now |
|---|---|---|---|
| `annotate_open_reading_frames` | `molecular_biology` | mirrored | full |
| `align_sequences` | `molecular_biology` | mirrored | full |
| `pcr_simple` | `molecular_biology` | mirrored | full |
| `digest_sequence` | `molecular_biology` | subset | partial |
| `find_restriction_sites` | `molecular_biology` | subset | partial |
| `find_restriction_enzymes` | `molecular_biology` | subset | partial |
| `find_sequence_mutations` | `molecular_biology` | mirrored | full |
| `design_primer` | `molecular_biology` | mirrored | full |
| `find_n_glycosylation_motifs` | `glycoengineering` | mirrored | full |
| `predict_o_glycosylation_hotspots` | `glycoengineering` | mirrored | full |
| `get_oligo_annealing_protocol` | `molecular_biology` | mirrored | full |
| `get_golden_gate_assembly_protocol` | `molecular_biology` | mirrored | full |
| `get_bacterial_transformation_protocol` | `molecular_biology` | mirrored | full |

## Batch 2 tools (5)

| Offline function | Upstream module | Parity | matrix now |
|---|---|---|---|
| `design_verification_primers` | `molecular_biology` | mirrored | full |
| `design_golden_gate_oligos` | `molecular_biology` | mirrored | full |
| `golden_gate_assembly` | `molecular_biology` | mirrored | full |
| `analyze_rna_secondary_structure_features` | `biochemistry` | mirrored | full |
| `optimize_codons_for_heterologous_expression` | `synthetic_biology` | mirrored | partial |

## Batch 3 tools (7, new)

| Offline function | Upstream module | Parity | matrix before → now |
|---|---|---|---|
| `list_glycoengineering_resources` | `glycoengineering` | mirrored | missing → full |
| `perform_crispr_cas9_genome_editing` | `bioengineering` | mirrored | partial → full |
| `run_3d_chondrogenic_aggregate_assay` | `pharmacology` | mirrored | missing → full |
| `read_function_source_code` | `support_tools` | mirrored | missing → full |
| `get_captured_plots` | `support_tools` | mirrored | (no matrix row) |
| `clear_captured_plots` | `support_tools` | mirrored | (no matrix row) |
| `_format_query_results` | `database` | mirrored | (no matrix row; internal helper) |

### Batch 3 fidelity notes

* `list_glycoengineering_resources` returns the upstream string verbatim
  (including the upstream curly quotes).
* `perform_crispr_cas9_genome_editing` reproduces every log line and the two
  `crispr_results/` FASTA files. The log timestamp comes from `datetime.now()`
  and the indel size from `random.randint(1, 5)`, exactly as upstream; the
  oracle vectors freeze the clock at 2026-11-05T12:00:00 and seed the stdlib
  RNG so the comparison is exact.
* `run_3d_chondrogenic_aggregate_assay` is protocol text with a timestamped
  experiment id; same freeze applies.
* `read_function_source_code` is `importlib` + `inspect` over a dotted name and
  returns the same `Error: Could not find function ...` string on failure.
* `get_captured_plots` / `clear_captured_plots` mirror the upstream list pair.
  The offline toolkit has no matplotlib capture hook, so the list stays empty
  unless a caller feeds it; the getter returns a copy like upstream.
* `_format_query_results` is the recursive condenser the database tools use;
  it is pure dict/list formatting, so the oracle vectors are exact.

## Batch 4 tools (2, new)

| Offline function | Upstream module | Parity | matrix before → now |
|---|---|---|---|
| `get_hpo_names` | `database` | mirrored | (no matrix row; pure OBO reader, raises FileNotFoundError when the data lake is absent) |
| `get_pylabrobot_documentation_liquid` | `lab_automation` | subset | missing → partial |

### Batch 4 fidelity notes

* `get_hpo_names` uses the embedded `parse_hpo_obo` helper (upstream keeps it in
  `biomni.utils`); with a real `hp.obo` it is a pure mirror, and with the data
  lake absent it raises the same `FileNotFoundError` as upstream.
* `get_pylabrobot_documentation_liquid` returns the static liquid-handling notes
  byte-for-byte; the GitHub tutorial zip needs network, and upstream returns the
  same static notes when that fetch fails, so the offline output equals the
  sandbox-upstream output. The material-handling variant has no static text, so
  it is fail-closed rather than an empty placeholder.

## Exact fail-closed entries (11)

These carry the upstream signature and the upstream *failure* for a dependency
this runtime lacks. They never return a fabricated annotation, count or guide.

| Function | Missing dependency | Behaviour (matches upstream here) | matrix before → now |
|---|---|---|---|
| `predict_rna_secondary_structure` | ViennaRNA (`RNA`) | returns "ERROR: ViennaRNA Python package not installed..." | missing → fail-closed |
| `design_knockout_sgrna` | data lake `sgRNA_KO_SP_<species>.txt` | raises `FileNotFoundError` with the library path | partial → fail-closed |
| `annotate_plasmid` | `plannotate` binary | prints the OS error and returns `None` | missing → fail-closed |
| `count_bacterial_colonies` | `cv2` | raises `ModuleNotFoundError: No module named 'cv2'` | partial → fail-closed |
| `annotate_bacterial_genome` | `prokka` binary | returns "ERROR: Prokka is not installed or not in PATH..." | fail-closed (unchanged) |
| `get_pylabrobot_documentation_material` | GitHub tutorial zip (network) | returns the empty string when the fetch fails | missing → fail-closed |
| `download_synapse_data` | `SYNAPSE_AUTH_TOKEN` + synapse CLI | returns its own auth-required dict | missing → fail-closed |
| `split_modalities` | `nibabel` (bioimaging module import) | `ModuleNotFoundError: No module named 'nibabel'` | fail-closed (unchanged) |
| `prepare_input_for_nnunet` | `nibabel` (bioimaging module import) | `ModuleNotFoundError: No module named 'nibabel'` | fail-closed (unchanged) |
| `create_segmentation_visualization` | `nibabel` (bioimaging module import) | `ModuleNotFoundError: No module named 'nibabel'` | missing → fail-closed |
| `calculate_similarity_metrics` | `nibabel` (bioimaging module import) | `ModuleNotFoundError: No module named 'nibabel'` | missing → fail-closed |

## Fidelity notes (all tools)

* Cut coordinates reproduce Biopython 1.88 `enzyme.search`:
  `match_start + fst5 + 1` (a 1-based "first base after the 5' cut" that upstream
  consumes as a 0-based fragment boundary). The off-by-one is deliberate.
* Circular templates wrap a cut once when it exceeds the length but keep
  `cut == length`; a linear template needs the base after the 3' cut
  (`len(site) + max(0, fst3 + 1)` bases) or the site is not reported
  (BsaI on `GGTCTCAAAAA`: no cut linear, cut 8 circular).
* Matching is case-insensitive, like `Bio.Restriction`.
* Enzymes are 34 curated, unambiguous sites; `find_restriction_enzymes`
  scans a 17-enzyme common batch, not the ~600-enzyme catalogue.
* ORF records are dicts (upstream returns a namedtuple); translation uses the
  standard code with `N` -> `X`, stopping before the first stop.

## Verification

```powershell
py -3 -m unittest discover -s services/biomni-worker -p "test_offline_tools.py"
# Ran 79 tests ... OK
```

Every mirrored function was differentially checked against the pinned upstream
code path (function bodies executed from `upstream/biomni`): ORFs, alignments,
PCR, digests, restriction sites, primer design, verification primers, Golden
Gate oligos/assembly (success and failure paths), glycosylation logs, RNA
features, codon optimisation (including written files), the three protocols,
the seven batch-3 functions, the HPO mapper and the PyLabRobot doc loaders. The
committed vectors are the upstream return values (or exact upstream
exceptions), not this module's output; the bioimaging `expected_error` is the
live sandbox import probe recorded in
tests/fixtures/a1-sandbox-probe-20261105.json.

## Remaining tools (not implemented here)

* `design_knockout_sgrna`, `get_hpo_names`, data-lake readers: absent data lake.
* Bioimaging (`nibabel`) and Synapse (`SYNAPSE_AUTH_TOKEN`) now have exact
  fail-closed entries in this module; they still cannot run.
* `annotate_plasmid` (pLannotate), `annotate_bacterial_genome` (Prokka),
  `perform_chipseq_peak_calling_with_macs2` (MACS2),
  `find_enriched_motifs_with_homer` (HOMER),
  `analyze_atac_seq_differential_accessibility` (external tools):
  external binaries; fail-closed.
* `get_plasmid_sequence` / `get_gene_coding_sequence` (NCBI Entrez/Addgene) and
  every `query_*` database/literature function: no network.
* `predict_rna_secondary_structure` (ViennaRNA) and `count_bacterial_colonies`
  / imaging tools (cv2, numpy, scipy, skimage): missing Python packages.
* `perform_cosinor_analysis`, `analyze_enzyme_kinetics_assay`,
  `analyze_protease_kinetics`, `analyze_itc_binding_thermodynamics`,
  `analyze_circular_dichroism_spectra` and the systems-biology ODE models need
  numpy/scipy; a stdlib port would have to match scipy numerics and is out of
  scope for this batch (the CD row stays missing on purpose).
* Permanently fail-closed by product contract: GPU/weights tools (Cellpose,
  nnU-Net, scVI, scGPT, State, UCE, ESM, Transcriptformer, ChatNT, TxGNN,
  DeepPurpose, DiffDock/Vina) and external services.
