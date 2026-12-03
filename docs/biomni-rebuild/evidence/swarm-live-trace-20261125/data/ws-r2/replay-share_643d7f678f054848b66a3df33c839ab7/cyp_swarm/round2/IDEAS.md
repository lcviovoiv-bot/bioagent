# Round 2 Idea Briefs — building on the Round-1 winner

## Round-1 outcome (frozen scaffold val, macro-RMSE)
- **Winner: 01-chemprop-multitask (D-MPNN, 4-task) = 0.7425** (baseline 0.7838)
- 08-fingerprint-stack-ensemble = 0.7595; 10-3d-conformer (2D+3D GBM) = 0.7635
- Learnings: descriptors concatenated to D-MPNN add nothing (0.7853); public ChEMBL mixing with LightGBM was a wash (0.7888, but curated data exists and is reusable); multi-fidelity transfer with an MLP backbone didn't help (0.8123); MoLFormer fine-tune 0.832; from-scratch SSL GNN failed (0.921); heteroscedastic NLL diverged (1.273) — needs variance clamping/warm-start.

## Shared conventions (identical to Round 1)
- Data: `/mnt/swarm-workspace/sess_de9f24635723/cyp_swarm/data/` (train_smiles.csv, val_smiles.csv, train_with_split.csv, single_conc_log2fc.csv, tdi_emax_train.csv). NEVER touch official test files.
- Harness: `{ROOT}/harness/eval_harness.py` (load_split, evaluate_predictions, write_result, LABEL_COLS, ENZYMES). Ranking metric macro_rmse.
- Output: `{ROOT}/round2/<idea-slug>/` with result.json, predictions_val.csv, model artifact/code, methods.md. Seed 42. Train split only.
- Reusable R1 artifacts: `{ROOT}/round1/05-public-data-mixing/chembl_public_curated.csv` (curated public CYP pIC50), `{ROOT}/round1/01-chemprop-multitask/` (winning model + train script), `{ROOT}/round1/08-fingerprint-stack-ensemble/` and `{ROOT}/round1/10-3d-conformer-features/` (predictions_val.csv of top models for blending).

## Ideas

### R2 Idea: 01-dmpnn-deep-ensemble (ensembling)
Train 5 independent Chemprop D-MPNN multitask models (seeds 42-46), average predictions. Deep ensembles are the most reliable gain over a single D-MPNN; also report per-model spread as uncertainty.

### R2 Idea: 02-dmpnn-chembl-pretrain (data mixing + transfer)
Two-stage: pretrain the D-MPNN on the curated public ChEMBL CYP pIC50 data (round1/05 artifact, ~same 4 enzymes), then fine-tune on the challenge train split. Tests public-data mixing with the winning architecture (R1 tested it only with LightGBM).

### R2 Idea: 03-dmpnn-singleconc-pretrain (multi-fidelity transfer)
Stage 1: D-MPNN multitask on single-concentration log2fc (45k measurements). Stage 2: fine-tune on pIC50. R1's multi-fidelity test used an MLP backbone; retest with the winning D-MPNN.

### R2 Idea: 04-graphormer-finetune (architecture, GPU)
Fine-tune a pretrained Graphormer (PCQM4M checkpoint, e.g. via 'graphormer' HF checkpoint or microsoft/graphormer) with a 4-task regression head on the train split. CREATE ONE GPU MACHINE via ManageMachine, delete when done. Rationale: pretrained graph transformers with degree/path encodings [@43].

### R2 Idea: 05-unimol-finetune (3D foundation model, GPU)
Fine-tune Uni-Mol (dptech/Uni-Mol, 3D pretrained transformer over conformer atom coordinates) with a 4-task regression head; generate ETKDG conformers for train/val. CREATE ONE GPU MACHINE via ManageMachine, delete when done. Rationale: 3D features helped in R1 (idea 10); Uni-Mol learns 3D representations at scale [@41, @38].

### R2 Idea: 06-top3-oof-fusion (model fusion)
Fuse the R1 top-3 models (01 D-MPNN, 08 stack ensemble, 10 2D+3D GBM): generate out-of-fold predictions of each base model on the train split (refit or reuse artifacts), then fit a non-negative ridge/NNLS meta-learner per enzyme on OOF preds, apply to val. Also report the simple mean of the three val prediction sets as a sanity check. Rationale: heterogeneous model fusion [@33].

### R2 Idea: 07-dmpnn-evidential (uncertainty, fixed)
Evidential regression head (NIG loss) on the D-MPNN, warm-started from the R1 winner's checkpoint, variance clamped to a sane floor, small evidential weight annealed in. Compare vs plain MSE D-MPNN. R1's heteroscedastic NLL diverged; this is the disciplined retry.

### R2 Idea: 08-dmpnn-scaffold-cv (resampling)
5-fold scaffold-clustered CV within the train split: train 5 D-MPNN fold models, average their val predictions. Uses 100% of train data across folds and reduces seed variance; compare vs single-split winner.

### R2 Idea: 09-dmpnn-aux-assay-tasks (multitask expansion)
Extend the D-MPNN to 12 targets: 4 direct pIC50 + 4 TDI-condition pIC50 + 4 Emax values (from tdi_emax_train.csv), masked per label. Tests whether auxiliary assay-condition labels regularize the direct-inhibition heads.

### R2 Idea: 10-dmpnn-cls-reg (joint classification-regression)
Two-headed D-MPNN: per enzyme, a binary head (active vs inactive at pIC50 >= 6, DDI-relevant potency region) plus the regression head; joint loss. Tests whether classification supervision sharpens the potent-inhibitor region that matters most.
