# Offline Biomni tools: 18 standard-library mirrors (2026-11-05)

Status: **offline capability, not parity.** Batch 1 shipped 13 pure mirrors;
batch 2 adds five local algorithms (verification-primer design, Golden Gate
oligo design and assembly simulation, dot-bracket RNA features, codon
optimisation). The chat loop, sandbox policy and deployments are untouched.

## Where the code lives

| Item | Path |
|---|---|
| Module (Python 3.11+, stdlib only) | `services/biomni-worker/offline_tools.py` |
| Known-value + vector + mount tests (54, stdlib `unittest`) | `services/biomni-worker/test_offline_tools.py` |
| Upstream oracle vectors (36 cases, 16 tools) | `services/biomni-worker/offline_tools_vectors.json` |
| Capability boundary entry | `src/lib/agent/biomni/a1-capabilities.ts` (`usable.offlineToolkit`) |
| Upstream source of truth | `upstream/biomni/biomni/tool/*.py` (runtime 0.0.8) |

Inside the A1 sandbox the file is bind-mounted read-only at
`/upstream/offline_tools.py` (`a1_sandbox_session._mount_command`) under the
existing `PYTHONPATH=/upstream`, so `import offline_tools` works in
`<execute>` without exposing the service tree. `SandboxMountTests` asserts
that contract, that the module imports only `__future__` / `typing`, and
that a copied file imports under `python -I` in an empty directory.

```python
import offline_tools as ot
ot.design_verification_primers(plasmid, (100, 500), coverage_length=300)
ot.design_golden_gate_oligos(backbone, insert, "BsaI")
ot.golden_gate_assembly(backbone, "BsaI", [{"name": "f1", "fwd_oligo": ..., "rev_oligo": ...}])
ot.optimize_codons_for_heterologous_expression("ATGGCC...", {"GCC": 0.7, ...})
```

## Batch 1 tools (13)

| Offline function | Upstream module / function | Parity | matrix |
|---|---|---|---|
| `annotate_open_reading_frames` | `molecular_biology` | mirrored | partial |
| `align_sequences` | `molecular_biology` | mirrored | missing |
| `pcr_simple` | `molecular_biology` | mirrored | missing |
| `digest_sequence` | `molecular_biology` | subset | partial |
| `find_restriction_sites` | `molecular_biology` | subset | partial |
| `find_restriction_enzymes` | `molecular_biology` | subset | partial |
| `find_sequence_mutations` | `molecular_biology` | mirrored | partial |
| `design_primer` | `molecular_biology` | mirrored | partial |
| `find_n_glycosylation_motifs` | `glycoengineering` | mirrored | partial |
| `predict_o_glycosylation_hotspots` | `glycoengineering` | mirrored | partial |
| `get_oligo_annealing_protocol` | `molecular_biology` | mirrored | missing |
| `get_golden_gate_assembly_protocol` | `molecular_biology` | mirrored | missing |
| `get_bacterial_transformation_protocol` | `molecular_biology` | mirrored | missing |

## Batch 2 tools (5, new)

| Offline function | Upstream module / function | Parity | matrix before |
|---|---|---|---|
| `design_verification_primers` | `biomni.tool.molecular_biology` | mirrored | missing |
| `design_golden_gate_oligos` | `biomni.tool.molecular_biology` | mirrored | missing |
| `golden_gate_assembly` | `biomni.tool.molecular_biology` | mirrored | missing |
| `analyze_rna_secondary_structure_features` | `biomni.tool.biochemistry` | mirrored | missing |
| `optimize_codons_for_heterologous_expression` | `biomni.tool.synthetic_biology` | mirrored | fail-closed (synbio-circuit-v1) |

Local helpers: `reverse_complement`, `gc_content`, `melting_temperature`
(Wallace, the formula behind `design_primer`), `translate_dna_to_stop`.

### Batch 2 fidelity notes

* `design_verification_primers` reuses the mirrored
  `align_sequences` / `design_primer` and keeps the upstream greedy
  coverage loop, default 29-primer lab pool, circular-extension rule and
  `ValueError` for a non-positive target region.
* `design_golden_gate_oligos` and `golden_gate_assembly` share the
  upstream Type IIS offset table (BsaI/BsmBI/BbsI/Esp3I/BtgZI/SapI) and the
  local reverse-complement that maps unknown bases to `N`.
* `golden_gate_assembly` omits upstream's two debug `print()` calls; the
  returned payload is identical (verified by differential test).
* `optimize_codons_for_heterologous_expression` mirrors the upstream file
  side effects (`original_sequence.txt`, `optimized_sequence.txt`) and replaces
  `Bio.Data.CodonTable` with the embedded standard table. Codon order is
  identical, so equal-frequency ties resolve the same way.
* `analyze_rna_secondary_structure_features` is pure string analysis; no
  ViennaRNA or numpy is involved.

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
# Ran 54 tests ... OK
```

Every mirrored function was differentially checked against the pinned upstream
code path (function bodies executed with Biopython 1.88): ORFs, alignments, PCR,
digests, restriction sites, primer design, verification primers, Golden Gate
oligos/assembly (success and failure paths), glycosylation logs, RNA features,
codon optimisation (including written files) and the three protocols. The
committed vectors are the upstream return values, not this module's output.

## Remaining tools (not implemented here)

* `design_knockout_sgrna` needs the sgRNA library in the data lake.
* `annotate_plasmid` needs the external pLannotate binary;
  `annotate_bacterial_genome` needs an external annotator.
* `get_plasmid_sequence` / `get_gene_coding_sequence` need NCBI Entrez
  (network).
* `perform_cosinor_analysis`, `analyze_enzyme_kinetics_assay`,
  `analyze_protease_kinetics`, `analyze_itc_binding_thermodynamics`,
  `analyze_circular_dichroism_spectra` and the systems-biology ODE models
  need numpy/scipy (a stdlib cosinor is possible but upstream returns a
  timestamped log, so it needs a separate contract decision).
* `predict_rna_secondary_structure` needs ViennaRNA.
* `model_bacterial_growth_dynamics`, `count_bacterial_colonies` and the
  imaging tools need numpy/scipy/cv2.
* Permanently fail-closed by product contract: every `database` /
  `literature` network query, GPU/weights tools (Cellpose, nnU-Net, scVI,
  scGPT, State, UCE, ESM, Transcriptformer, ChatNT, TxGNN, DeepPurpose,
  DiffDock/Vina), data-lake readers (IMA, Synapse, ARCHS4, DDInter, CellTypist)
  and external binaries (MACS2, HOMER, pLannotate, Prokka, MUSCLE/IQTree,
  Nextflow, ...).
