# Round 4 Idea Briefs — building on the Round-3 winner (4-member fusion, 0.7214)

## State after Round 3 (frozen scaffold val, macro-RMSE)
- **Winner: 04-chemberta-mtr-fusion-member = 0.7214** (top-3 + fine-tuned ChemBERTa, OOF non-negative ridge per enzyme)
- 08-huber-dmpnn fusion variant = 0.7221; expanded 8-model pool = 0.7236; greedy selection = 0.7237; meta-feature stacking = 0.7243 (tied with R2 top-3 fusion)
- Learnings: (a) diverse fusion members help even when weak alone (ChemBERTa 0.852 standalone -> fusion gain); (b) Huber-loss D-MPNN is a good member (0.7411 standalone); (c) bigger pools are NOT monotonically better (8-model pool 0.7236 < 4-member 0.7214) — member quality/diversity balance matters; (d) bagging the pipeline (0.7537) and pseudo-labeling (0.7535) hurt; (e) gating/stacking variants tie but don't beat plain ridge.

## Shared conventions (identical to rounds 1-3)
- Data: `{ROOT}/data/` (train_smiles.csv, val_smiles.csv, train_with_split.csv, single_conc_log2fc.csv, tdi_emax_train.csv). NEVER touch official test files.
- Harness: `{ROOT}/harness/eval_harness.py`. Ranking metric macro_rmse. Seed 42. Train split only.
- Output: `{ROOT}/round4/<idea-slug>/` with result.json, predictions_val.csv, artifacts/code, methods.md.
- Reusable artifacts: all prior rounds under `{ROOT}/round1..3/`; OOF machinery in `{ROOT}/round2/06-top3-oof-fusion/oof/` and `{ROOT}/round3/04-chemberta-mtr-fusion-member/`; ChemBERTa fine-tune code in `{ROOT}/round3/04-chemberta-mtr-fusion-member/`; Huber D-MPNN in `{ROOT}/round3/08-huber-dmpnn/`.

## Ideas

### R4 Idea: 01-union-fusion-5member (fusion of winners)
Fuse the union of the two best R3 pools: top-3 + ChemBERTa + Huber D-MPNN (5 members). OOF non-negative ridge per enzyme (5-fold, seed 42). Tests whether the two independently-positive R3 additions stack.

### R4 Idea: 02-chemberta-seed-ensemble (transformer seed diversity)
Fine-tune ChemBERTa-2-77M-MTR with 3 seeds (42-44), average the 3, use the averaged model as the fusion's 4th member. Tests whether transformer seed-averaging (unlike D-MPNN seed-averaging, which was flat) adds fusion value. GPU machine allowed (create via ManageMachine, delete when done).

### R4 Idea: 03-molformer-retry-meanpool (GPU, diversity member)
Retry MoLFormer-XL with an improved recipe: mean-pooling over token embeddings (not CLS), single linear head, lower LR (2e-5), 30 epochs, early stopping. R1's CLS-pooled version scored 0.832; a better recipe may yield a stronger diversity member. Evaluate alone + fused into the R3-winning 4-member pool. GPU machine allowed.

### R4 Idea: 04-kpgt-graph-pretrain (GPU, pretrained graph member)
Fine-tune a KPGT-class pretrained graph model (guided graph pretraining, 'kpgt' weights on GitHub/HF mirror; fallback: GROVER-base) with a 4-task regression head. Evaluate alone + as a fusion member. Rationale: KPGT's knowledge-guided pretraining is among the strongest graph pretraining families [@40]. GPU machine allowed.

### R4 Idea: 05-per-enzyme-subset-fusion (OOF-guarded selection)
Per enzyme, select the best fusion subset from the candidate member pool (top-3, ChemBERTa, Huber, embedding-GBM, snapshot model) via OOF forward selection with early stopping; fit non-negative ridge per selected subset. Different enzymes may favor different pools. Guard with nested OOF.

### R4 Idea: 06-rank-average-fusion (rank blending)
Blend base-model predictions by rank-averaging (Borda): convert each member's per-enzyme predictions to ranks across train+val, weight-average ranks (weights from OOF ridge on rank-transformed preds), invert to pIC50 scale via per-enzyme isotonic mapping fitted on OOF. Robustness to scale/miscalibration; compare vs ridge fusion 0.7214.

### R4 Idea: 07-chemprop-arch-variants (architecture diversity)
Train 3 D-MPNN variants for diversity: depth 5 + hidden 600, depth 3 + V2 featurization (chemprop features_v2), and depth 2 + hidden 150. Evaluate each alone; fuse the best-per-enzyme subset with the R3-winning pool. Tests whether within-family architecture diversity adds fusion value.

### R4 Idea: 08-noise-pruned-retrain (label curation)
Label curation: downweight/exclude training labels with assay std > 0.8 log units (top ~10% noisiest), refit the top-3 base families + Huber D-MPNN on pruned data, fuse. Tests whether noisy-label handling at the data level beats loss-level fixes.

### R4 Idea: 09-potent-weighted-fusion (region-weighted)
Refit the fusion meta-learner with sample weights emphasizing the potent region (weight = 1 + 2*sigmoid((pIC50-5.5)/0.5) on OOF rows with labels), using Huber meta-loss. Goal: cut error where DDI risk concentrates without hurting global RMSE. Report global AND pIC50>=5.5 RMSE.

### R4 Idea: 10-stacking-with-diversity-regularizer (diversity-aware fusion)
Fit the fusion meta-learner with an explicit diversity term: penalize member weights proportional to pairwise prediction correlation (encourage decorrelated members), tuned on OOF only. Compare vs plain non-negative ridge on the same 5-member pool as idea 01.
