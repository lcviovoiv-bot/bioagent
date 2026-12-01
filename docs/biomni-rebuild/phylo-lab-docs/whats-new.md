# What's new

> Latest BioAgent product, compute, and workflow updates, newest first

You can also open the **What's New** changelog bell in the workbench to review recent releases and track unread updates across devices.

## Dec 1, 2026 · Chemistry HPC catalog expansion and Help Center refresh

- **68-tool HPC catalog**: `gromacs-gpu` and `gromacs-cpu` graduated from `dev` to `ga`; added `gnina` (CNN-scored small-molecule docking, `dev`) and `opengerminal` (epitope-targeted nanobody and scFv design, `dev`).
- **Ketcher preview gating and chemistry formats**: added build feature flag `enableKetcherPreviews` (default `false`) and upload/format support for `.ket`, `.rxn`, `.cdxml`, `.cml`, and `.xyz`.
- **Help Center guides**: added end-to-end walkthroughs for medicinal chemistry hit triage, DMPK non-compartmental PK analysis, and sourced target safety assessment, plus built-in genomics and imaging viewer docs.

## Nov 23, 2026 · Chemistry workflows and Adaptive mode

- **Inline 2D chemical structures**: `.sdf`, `.csv`, `.tsv`, and `.smi` files detect SMILES columns and render 2D structures in place, with Ketcher V2000 `.mol` editing roundtrips. See [Work with molecules](/docs/features/chemical-structures).
- **Chemistry compute tools**: OpenFold3, OpenFE Plan / Run, REINVENT4, Chemprop, OpenMM, and GROMACS are registered in the BioAgent HPC tool catalog.
- **Adaptive model profile**: choose **Adaptive** to let BioAgent route turns automatically between faster and higher-reasoning models based on turn complexity. See [Models and compute](/docs/features/models-and-compute).

## Oct 28, 2026 · Slide and figure review

- Inspect generated slide decks and SVG scientific figures alongside the chat and download deliverables directly. See [Review and check results](/docs/tasks/review-results).
