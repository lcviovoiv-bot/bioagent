# Offline Biomni tools: 13 standard-library mirrors (2026-11-05)

Status: **offline capability, not parity.** This change moves 13 pure upstream
functions from "documented gap" to "implemented and tested offline" without
claiming full Biomni parity, and without touching the chat loop, the sandbox
mount set, or any production deployment.

## Where the code lives

| Item | Path |
|---|---|
| Module (Python 3.11+, stdlib only) | `services/biomni-worker/offline_tools.py` |
| Known-value tests (40, stdlib `unittest`) | `services/biomni-worker/test_offline_tools.py` |
| Upstream oracle vectors (28 cases, 12 tools) | `services/biomni-worker/offline_tools_vectors.json` |
| Capability boundary entry | `src/lib/agent/biomni/a1-capabilities.ts` (`usable.offlineToolkit`) |
| Upstream source of truth | `upstream/biomni/biomni/tool/*.py` (runtime 0.0.8) |

The module imports with:

```python
import offline_tools as ot
ot.find_restriction_enzymes("AAAAGAATTCAAAAGGATCCAAAA")
ot.digest_sequence("AAAAGAATTCAAAAGGATCCAAAA", ["EcoRI", "BamHI"], is_circular=True)
ot.annotate_open_reading_frames("ATGAAACCCGGGTTTAAACATATGGCCTAG", 12)
```

## Tool list and source mapping

"matrix" is the row coverage in `docs/biomni-parity/matrix.csv` before this
change. Eight rows were already `partial`; five upstream functions were
`missing` from BioAgent. Nothing is re-labelled `full`.

| Offline function | Upstream module / function | Parity | matrix | SKU |
|---|---|---|---|---|
| `annotate_open_reading_frames` | `biomni.tool.molecular_biology` | mirrored | partial | molbio-clone-v1 |
| `align_sequences` | `biomni.tool.molecular_biology` | mirrored | missing | - |
| `pcr_simple` | `biomni.tool.molecular_biology` | mirrored | missing | - |
| `digest_sequence` | `biomni.tool.molecular_biology` | subset | partial | molbio-clone-v1 |
| `find_restriction_sites` | `biomni.tool.molecular_biology` | subset | partial | molbio-clone-v1 |
| `find_restriction_enzymes` | `biomni.tool.molecular_biology` | subset | partial | molbio-clone-v1 |
| `find_sequence_mutations` | `biomni.tool.molecular_biology` | mirrored | partial | crispr-edit-v1 |
| `design_primer` | `biomni.tool.molecular_biology` | mirrored | partial | molbio-clone-v1 |
| `find_n_glycosylation_motifs` | `biomni.tool.glycoengineering` | mirrored | partial | glycoengineering-v1 |
| `predict_o_glycosylation_hotspots` | `biomni.tool.glycoengineering` | mirrored | partial | glycoengineering-v1 |
| `get_oligo_annealing_protocol` | `biomni.tool.molecular_biology` | mirrored | missing | - |
| `get_golden_gate_assembly_protocol` | `biomni.tool.molecular_biology` | mirrored | missing | - |
| `get_bacterial_transformation_protocol` | `biomni.tool.molecular_biology` | mirrored | missing | - |

Four local helpers are exposed (upstream keeps them private or in Biopython):
`reverse_complement`, `gc_content`, `melting_temperature` (Wallace, the
formula behind `design_primer`), and `translate_dna_to_stop`.

### Why these are offline

* No GPU, no model weights, no data lake, no network, no external binary.
* Standard library only; nothing imports pandas, requests, Biopython, numpy or
  scipy. The pinned `requirements-reviewed.txt` only guarantees
  biopython/numpy, and the domain modules need pandas/requests/bs4 at import
  time, which is why `import biomni.tool.molecular_biology` is the first
  failure inside the sandbox.
* Sequence semantics mirrored from the pinned upstream source, including its
  quirks (see below).

## Fidelity notes (read before trusting a number)

* Cut coordinates reproduce Biopython 1.88 `enzyme.search`: the value is
  `match_start + fst5 + 1` (a 1-based "first base after the 5' cut" that upstream
  consumes as a 0-based fragment boundary). The off-by-one is deliberate.
* Circular templates wrap a cut once when it exceeds the length, but keep
  `cut == length` as `length`; a linear template needs the base after the
  3' cut (`len(site) + max(0, fst3 + 1)` bases) or the site is not reported.
  This reproduces Biopython's Type IIS behaviour, e.g. `BsaI` on
  `GGTCTCAAAAA`: no cut when linear, cut 8 when circular.
* Matching is case-insensitive, like `Bio.Restriction`.
* Enzymes are 34 curated, unambiguous recognition sites from Biopython 1.88.
  `find_restriction_enzymes` scans a 17-enzyme "common cloning" batch, so it
  reports far fewer isoschizomers than Biopython's `CommOnly`.
* ORF records are dicts (upstream returns a namedtuple). Translation uses the
  standard code with `N` -> `X`, stopping before the first stop codon.
* `get_golden_gate_assembly_protocol` raises `ValueError` for a missing
  `vector_length` (upstream raises `TypeError` from arithmetic) and for an
  unsupported enzyme (same message as upstream).
* Every function was differentially checked against the upstream code path
  (extracted function bodies executed with Biopython 1.88) over multiple
  templates, topologies and parameter sets: ORFs (6 frames, subset filter),
  alignments, PCR products, digests, restriction sites, primer design,
  glycosylation logs and all three protocols. The committed tests pin the
  resulting known values.

## Availability boundary

The module ships with the worker service. It is importable from the host worker
(`services/biomni-worker` on `sys.path`), but it is **not** mounted into
the A1 sandbox today: `a1_sandbox_session.py` binds only
`upstream/biomni`, the python runtime and `a1_sandbox_payload.py`, with
`PYTHONPATH=/upstream`. The capability boundary therefore records:

```json
"availability": {"hostWorkerImportable": true, "a1SandboxImportable": false}
```

Inside `<execute>` the model must still import only `biomni.tool.*` modules
whose import probe succeeds, and must not claim a sandbox import of
`offline_tools`. Mounting it read-only (one `--ro-bind` in
`_mount_command` plus `PYTHONPATH=/upstream:/opt/offline_tools`) is the next
step; it was intentionally left out of this change to avoid touching the
sandbox/runtime surface.

## Remaining tools (not implemented here)

Already `partial` in the matrix and still out of scope: `design_verification_primers`
(343 LOC), `design_golden_gate_oligos` (147 LOC), `golden_gate_assembly`
(373 LOC), `design_knockout_sgrna` (needs the sgRNA library in the data lake),
`annotate_plasmid` (pLannotate binary), `get_plasmid_sequence` /
`get_gene_coding_sequence` (NCBI Entrez, network), `perform_cosinor_analysis`
(numpy/scipy plus a timestamped log), `analyze_enzyme_kinetics_assay`,
`analyze_protease_kinetics`, `analyze_itc_binding_thermodynamics` and
`analyze_circular_dichroism_spectra` (numpy/scipy/matplotlib),
`analyze_rna_secondary_structure_features`, `predict_rna_secondary_structure`
(ViennaRNA), `annotate_bacterial_genome` (external annotator),
`model_bacterial_growth_dynamics` and the systems-biology ODE models
(numpy/scipy).

Permanently fail-closed by product contract: every `database`/`literature`
network query, GPU/weights tools (Cellpose, nnU-Net, scVI, scGPT, State, UCE,
ESM, Transcriptformer, ChatNT, TxGNN, DeepPurpose, DiffDock/Vina), data-lake
readers (IMA, Synapse, ARCHS4, DDInter, CellTypist weights) and external
binaries (MACS2, HOMER, pLannotate, Prokka, MUSCLE/IQTree, Nextflow, ...).

## Verification

```powershell
py -3 -m unittest discover -s services/biomni-worker -p "test_offline_tools.py"
# Ran 40 tests ... OK
```

The Python module is deliberately dependency-free, so the tests run on any
Python 3.11+ interpreter without installing the reviewed runtime.
