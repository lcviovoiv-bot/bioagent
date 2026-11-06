# Offline Biomni tools: 52 standard-library mirrors + 114 exact fail-closed entries (2026-11-06)

Status: **offline capability, not parity.** Batch 1 shipped 13 pure mirrors;
batch 2 added five local algorithms (verification-primer design, Golden Gate
oligo design and assembly simulation, dot-bracket RNA features, codon
optimisation); batch 3 adds seven stdlib-only tools plus five exact fail-closed
entries and records all 25 mirrors in `matrix.csv` (the earlier batches were
implemented but never flipped their matrix rows); batch 4 adds the HPO name
mapper, the static PyLabRobot liquid-handling notes and six more exact
fail-closed entries (bioimaging's nibabel import, the Synapse pre-flight and the
material-handling docs fetch); batch 5 adds six numeric tools (CD spectra, ABR
P1 metrics, cosinor, biofilm biomass, GC fatty-acid composition, arsenic
speciation); batch 6 adds the persistent Python REPL, the two local protocol
readers and the remaining bioimaging/genetics/genomics/literature,
protocols.io, rdkit and DeepPurpose fail-closed entries. Batch 7 closes the
last 88 `tool.matrix` rows that were still `missing`: 54 new exact
fail-closed entries (image/statistics/GPU/data-lake/network tools) and 16 new
offline mirrors (stability, dosimetry, ATP, ITC, biodistribution, CFU, cell
cycle, gVLV/thyroid/microbial simulation, VCOG grading, structure comparison,
conservation, haemodynamics and endo-lysosomal calcium). The surface is now
**52 mirrors + 114 exact fail-closed entries**; 13 of the 16 batch-7 mirrors
are recorded as `subset` and keep their matrix row at `partial`.
The chat loop, sandbox policy and deployments are untouched.

## Where the code lives

| Item | Path |
|---|---|
| Module (Python 3.11+, stdlib only) | `services/biomni-worker/offline_tools.py` |
| Known-value + vector + mount + batch-7 tests (110, stdlib `unittest`) | `services/biomni-worker/test_offline_tools.py` |
| Upstream oracle vectors (78 cases, 43 tools; batch-7 subset mirrors are known-value tested, not oracle-verified) | `services/biomni-worker/offline_tools_vectors.json` |
| Capability boundary entry | `src/lib/agent/biomni/a1-capabilities.ts` (`usable.offlineToolkit`, 52 tools) |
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

## Batch 5 tools (6, new)

| Offline function | Upstream module | Parity | matrix before -> now |
|---|---|---|---|
| `analyze_circular_dichroism_spectra` | `biochemistry` | mirrored | missing -> full |
| `analyze_abr_waveform_p1_metrics` | `physiology` | mirrored | missing -> full |
| `perform_cosinor_analysis` | `physiology` | subset | partial -> partial (offline mirror recorded) |
| `quantify_biofilm_biomass_crystal_violet` | `microbiology` | mirrored | missing -> full |
| `analyze_fatty_acid_composition_by_gc` | `physiology` | mirrored | missing -> full |
| `analyze_arsenic_speciation_hplc_icpms` | `microbiology` | subset | missing -> partial |

### Batch 5 fidelity notes

* The oracle is the live upstream function on the pinned conda runtime
  (`biomni_e1`: Python 3.11.18, numpy 2.1.0, scipy 1.17.1, pandas 3.1.0) with
  `datetime` frozen at 2026-11-05T12:00:00. All 15 batch-5 cases match exactly,
  including formatted floats, the nan p-value and the file paths in the log.
* `analyze_circular_dichroism_spectra` replaces numpy boolean masks with linear
  scans and the argmin-with-first-tie rule; the unknown-sample-type branch keeps
  upstream's `UnboundLocalError`, which is vectorised as an expected error.
* `analyze_abr_waveform_p1_metrics` reproduces `scipy.signal.find_peaks(height=0)`
  for smooth data (strict local maxima, height >= 0) plus the 1-3 ms P1 window.
* `perform_cosinor_analysis` solves the linear-in-parameters cosinor model in
  closed form (same least-squares optimum as `curve_fit`) and rebuilds the
  covariance from the analytic Jacobian, so the standard errors match. It
  converts array-likes, so plain lists fit where upstream raises - hence subset.
* `quantify_biofilm_biomass_crystal_violet` keeps upstream's single-sample
  t-test behaviour (nan p-value, not significant); CSV writing replaces the
  pandas frame.
* `analyze_fatty_acid_composition_by_gc` and
  `analyze_arsenic_speciation_hplc_icpms` do CSV parsing with `csv`; the return
  logs match byte for byte, while the written CSV files use plain stdlib
  formatting instead of pandas float rendering (documented, not part of the
  return value). Arsenic accepts JSON string keys, which is why it is subset.

## Batch 7 tools (16, new)

| Offline function | Upstream module | Parity | matrix now |
|---|---|---|---|
| `analyze_accelerated_stability_of_pharmaceutical_formulations` | `pharmacology` | mirrored | full |
| `estimate_alpha_particle_radiotherapy_dosimetry` | `pharmacology` | mirrored | full |
| `analyze_atp_luminescence_assay` | `pathology` | mirrored | full |
| `isolate_purify_immune_cells` | `immunology` | subset | partial |
| `analyze_hemodynamic_data` | `physiology` | subset | partial |
| `analyze_endolysosomal_calcium_dynamics` | `physiology` | subset | partial |
| `analyze_itc_binding_thermodynamics` | `biochemistry` | subset | partial |
| `analyze_radiolabeled_antibody_biodistribution` | `pharmacology` | subset | partial |
| `enumerate_bacterial_cfu_by_serial_dilution` | `microbiology` | subset | partial |
| `estimate_cell_cycle_phase_durations` | `immunology` | subset | partial |
| `simulate_generalized_lotka_volterra_dynamics` | `microbiology` | subset | partial |
| `simulate_thyroid_hormone_pharmacokinetics` | `physiology` | subset | partial |
| `simulate_microbial_population_dynamics` | `microbiology` | subset | partial |
| `grade_adverse_events_using_vcog_ctcae` | `pharmacology` | subset | partial |
| `compare_protein_structures` | `systems_biology` | subset | partial |
| `analyze_protein_conservation` | `biochemistry` | subset | partial |

### Batch 7 fidelity notes

* The three `mirrored` entries reproduce their upstream arithmetic with
  `math`/csv: Arrhenius acceleration and first-order decay, MIRD decay
  correction plus trapezoid integration, and the least-squares ATP standard
  curve. Known-value tests assert the stable value and the CSV artifacts.
* The thirteen `subset` entries keep the upstream signature, control flow and
  return log, but replace a numeric library: moving-average/peak detection for
  scipy signal, grid/coordinate search for curve_fit/L-BFGS-B, fixed-step RK4
  for odeint/solve_ivp, seeded stdlib RNG for numpy random, Kabsch for
  Bio.PDB Superimposer, and a padding MSA for MUSCLE. They are recorded as
  `partial` in `matrix.csv`; bit-for-bit float parity is not claimed.
* The 54 new exact fail-closed entries cover the remaining image stack
  (cv2/skimage/nibabel/SimpleITK), statistics/GPU (networkx, statsmodels,
  matplotlib, transformers), the DDInter/TxGNN data lakes, openFDA/NCBI/HMMER/
  IUPred2A/ENCODE, and the twenty-eight `query_*` REST/GraphQL tools. Each
  raises the exact missing-module error or a deterministic
  `ConnectionError`/`FileNotFoundError` before any fabricated result.

## Exact fail-closed entries (114)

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
| `liftover_coordinates` | `torch` (genetics module import) | `ModuleNotFoundError: No module named 'torch'` | missing → fail-closed |
| `map_to_ima_interpret_scRNA` | `esm` (genomics module import) | `ModuleNotFoundError: No module named 'esm'` | missing → fail-closed |
| `generate_gene_embeddings_with_ESM_models` | `esm` (genomics module import) | `ModuleNotFoundError: No module named 'esm'` | missing → fail-closed |
| `create_biochemical_network_sbml_model` | `libsbml` | `ModuleNotFoundError: No module named 'libsbml'` | missing → fail-closed |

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
# Ran 110 tests ... OK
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
tests/fixtures/a1-sandbox-probe-20261105.json, and the batch-5 numeric cases were
captured by executing the pinned bodies on the biomni_e1 conda runtime.

## Remaining tools (not implemented here)

Batch 7 closes every `tool.matrix` row that was still `missing` in the
strict manifest at `e9e257a1`; the tool matrix now has **0 missing / 69
partial / 30 full / 125 fail-closed**. The 69 partial rows are the pre-existing
subset implementations plus the thirteen batch-7 subset mirrors above. They are
not silently upgraded to `full`.

* The 13 batch-7 subset mirrors keep a `partial` row because their numeric
  routine is a stdlib equivalent of scipy/numpy/pandas; the contract and log
  are reproduced but bit-exact float parity is not claimed.
* The pre-existing subset mirrors (`digest_sequence`,
  `find_restriction_sites`, `find_restriction_enzymes`,
  `optimize_codons_for_heterologous_expression`,
  `perform_cosinor_analysis`, `analyze_arsenic_speciation_hplc_icpms`,
  `get_pylabrobot_documentation_liquid`) remain `partial`.
* Permanently fail-closed by product contract: GPU/weights tools (Cellpose,
  nnU-Net, scVI, scGPT, State, UCE, ESM, Transcriptformer, ChatNT, TxGNN,
  DeepPurpose, DiffDock/Vina), data lakes (DDInter, TxGNN) and external
  services/binaries. Batch 7 added the exact entries for the functions that
  were still missing; it did not fabricate any output.
* The remaining `partial` runner rows (FCS parsing, image decoding, external
  tools and live REST enrichments) keep their existing SKU limitation; they
  are not blocked from later closure, but closing them needs the corresponding
  data/imagery/network path.
