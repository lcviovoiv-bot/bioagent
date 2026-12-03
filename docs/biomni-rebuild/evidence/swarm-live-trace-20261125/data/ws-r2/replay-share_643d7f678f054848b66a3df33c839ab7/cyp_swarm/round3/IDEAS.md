# Round 3 Idea Briefs — building on the Round-2 winner (top-3 OOF fusion, 0.7243)

## State after Round 2 (frozen scaffold val, macro-RMSE)
- **Winner: 06-top3-oof-fusion = 0.7243** (non-negative ridge per enzyme on OOF preds of D-MPNN + fingerprint stack + 2D/3D GBM)
- 07-dmpnn-evidential = 0.7421 (tied with single D-MPNN 0.7425; deep ensemble of 5 seeds 0.7426 — same-architecture ensembling adds nothing)
- Learnings: heterogeneous fusion > single models; same-seed-family ensembling flat; public ChEMBL and single-conc transfer both fail; large pretrained models (MoLFormer/Graphormer/Uni-Mol) all 0.80+ alone.

## Shared conventions (identical to rounds 1-2)
- Data: `{ROOT}/data/` (train_smiles.csv, val_smiles.csv, train_with_split.csv, single_conc_log2fc.csv, tdi_emax_train.csv). NEVER touch official test files.
- Harness: `{ROOT}/harness/eval_harness.py`. Ranking metric macro_rmse. Seed 42. Train split only.
- Output: `{ROOT}/round3/<idea-slug>/` with result.json, predictions_val.csv, artifacts/code, methods.md.
- Reusable artifacts: R1/R2 model dirs under `{ROOT}/round1/` and `{ROOT}/round2/` (each has predictions_val.csv + training code; 06-top3-oof-fusion has its OOF machinery in `{ROOT}/round2/06-top3-oof-fusion/oof/`).

## Ideas

### R3 Idea: 01-expanded-fusion-pool (fusion scaling)
Expand the fusion pool to ~8 diverse base models: the R2 top-3 plus evidential D-MPNN (round2/07), 12-target aux-assay D-MPNN (round2/09), scaffold-CV ensemble (round2/08), deep-ensemble members (round2/01), and the 2D-only descriptor GBM control (round1/10). Generate/refit OOF predictions per base model, fit per-enzyme non-negative ridge on the full pool. Tests whether more diversity keeps helping.

### R3 Idea: 02-greedy-ensemble-selection (Caruana selection)
Greedy forward stepwise ensemble selection with replacement (Caruana et al.): collect OOF (or train-refit) predictions of ALL existing R1/R2 models, iteratively add the model that most reduces OOF macro-RMSE (models can repeat), 5-fold OOF to avoid selection overfitting. No new training needed — reuse/refit existing code. Compare vs the R2 ridge fusion.

### R3 Idea: 03-dmpnn-embedding-gbm (representation transfer)
Extract penultimate-layer D-MPNN embeddings (300-dim) from the round-1 winner for all train/val compounds; train per-enzyme LightGBM on embeddings (+ RDKit descriptors) with masked labels; evaluate alone and add to the top-3 fusion pool. Tests whether learned representations feed stronger shallow models.

### R3 Idea: 04-chemberta-mtr-fusion-member (GPU, diversity member)
Fine-tune 'DeepChem/ChemBERTa-2-77M-MTR' (or seyonec ChemBERTa MTR variant) with a 4-task regression head. Evaluate alone AND as a 4th member fused into the R2 top-3 pool (OOF NNLS). Hypothesis: a weak-alone transformer (cf. MoLFormer 0.832) can still add fusion diversity. CREATE ONE GPU MACHINE via ManageMachine, delete when done.

### R3 Idea: 05-pseudo-label-consensus (semi-supervised)
Ensemble-consensus pseudo-labeling: use the R2 fusion winner to predict pIC50 for the ~6,978 single-conc compounds absent from train; keep compounds where the 3 base models agree (pairwise |delta| < 0.5 log units); retrain the D-MPNN on train + pseudo-labels (weight 0.3). Evaluate on frozen val. Rationale: ensemble-consensus semi-supervised learning [@44].

### R3 Idea: 06-swa-snapshot-ensemble (cheap diversity)
Train ONE D-MPNN with stochastic weight averaging (SWA) and/or snapshot ensembles (cyclic LR, collect 5 checkpoints), average predictions. Cheaper than 5 independent seeds and may decorrelate errors differently. Evaluate alone and fused with the R2 top-3.

### R3 Idea: 07-similarity-gated-fusion (mixture of experts)
Per-compound gated fusion: for each val/train compound compute Tanimoto similarity (ECFP6) to each base model's training subset; train a per-enzyme gating model (softmax weights from OOF) that blends base-model predictions as a function of local similarity profile. Compare vs global ridge fusion (0.7243).

### R3 Idea: 08-huber-dmpnn (robust loss)
Retrain the winning D-MPNN with Huber loss (delta=1.0) instead of MSE — robust to outlier pIC50s and assay noise (assay std up to ~1 log unit). Evaluate alone and as an added fusion member.

### R3 Idea: 09-meta-feature-stacking (stacked generalization+)
Meta-learner with meta-features: per enzyme, fit a gradient-boosting meta-model on [base-model OOF predictions + RDKit descriptors + Tanimoto-to-train-nearest-neighbor] so blending weights vary per compound. Compare vs ridge-only fusion; guard against overfitting with nested OOF.

### R3 Idea: 10-bootstrap-bagged-fusion (bagging)
Bag the whole pipeline: draw B=8 bootstrap resamples of the train split, refit the 3 base model families per bootstrap (or train-level resampling where refitting is too costly — document honestly), average fused predictions across bootstraps. Rationale: bootstrapping is a top uncertainty/accuracy method for molecular property prediction [@46].
