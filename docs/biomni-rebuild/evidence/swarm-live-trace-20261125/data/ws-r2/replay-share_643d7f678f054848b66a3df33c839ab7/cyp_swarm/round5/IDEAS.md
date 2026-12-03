# Round 5 Idea Briefs (FINAL ROUND) — building on the Round-4 winner (5-member fusion + KPGT, 0.7060)

## State after Round 4 (frozen scaffold val, macro-RMSE)
- **Winner: 04-kpgt-graph-pretrain = 0.7060** — KPGT (LiGhT-base, 111.8M, guided-pretrained on ChEMBL) fine-tuned standalone 0.7300 (best single model of the swarm), then added as 6th member to the union pool -> 5-member+KPGT fusion 0.7060. Per-enzyme: 1A2 0.773, 2C9 0.571, 2D6 0.831, 3A4 0.650.
- Other R4: union 5-member fusion 0.7195; MoLFormer-meanpool fusion 0.7200; arch-variant fusion 0.7204; ChemBERTa seed ensemble 0.7209. Negatives: rank blending 0.7710, potent-weighted 0.7514 (potent-region improved though), noise-pruned 0.7852.
- Learnings: (a) KPGT's guided pretraining (fp + descriptor virtual nodes) transfers far better than SMILES transformers or from-scratch SSL; (b) fusion gains compress near 0.72 with the old pool — KPGT broke through; (c) data-level interventions (pruning, rank blending, region weighting) all failed.

## Shared conventions (identical to rounds 1-4)
- Data: `{ROOT}/data/` (train_smiles.csv, val_smiles.csv, train_with_split.csv, single_conc_log2fc.csv, tdi_emax_train.csv). NEVER touch official test files.
- Harness: `{ROOT}/harness/eval_harness.py`. Ranking metric macro_rmse. Seed 42. Train split only.
- Output: `{ROOT}/round5/<idea-slug>/` with result.json, predictions_val.csv, artifacts/code, methods.md.
- Key artifacts: KPGT fine-tune code + checkpoint `{ROOT}/round4/04-kpgt-graph-pretrain/`; 5-member fusion OOF `{ROOT}/round4/01-union-fusion-5member/`; MoLFormer-meanpool `{ROOT}/round4/03-molformer-retry-meanpool/`; ChemBERTa seed ensemble `{ROOT}/round4/02-chemberta-seed-ensemble/`; Huber D-MPNN `{ROOT}/round3/08-huber-dmpnn/`.

## Ideas

### R5 Idea: 01-kpgt-seed-ensemble (GPU)
Fine-tune KPGT (exact R4-winning recipe) with 3 seeds (42-44), average predictions, use the averaged model in the 6-member fusion. KPGT is the strongest member; its seed-averaging may add more than flat D-MPNN seed-averaging did. GPU machine allowed (ManageMachine, delete when done).

### R5 Idea: 02-grand-union-7member (CPU)
Grand union fusion: top-3 + Huber D-MPNN + ChemBERTa + KPGT + MoLFormer-meanpool = 7 members, OOF non-negative ridge per enzyme (5-fold, seed 42). Reuse all existing OOF/val artifacts. Compare vs 0.7060.

### R5 Idea: 03-kpgt-large-checkpoint (GPU)
If a LiGhT-large KPGT checkpoint exists in the official release, fine-tune it with the R4 recipe; otherwise fine-tune LiGhT-base with a deeper predictor head and 80 epochs (documented fallback). Evaluate standalone + fused into the 6-member pool. GPU machine allowed.

### R5 Idea: 04-kpgt-embedding-gbm (CPU)
Extract KPGT penultimate embeddings (256-dim predictor input or the 2304-dim concat readout) for all compounds; train per-enzyme LightGBM on embeddings (+ RDKit descriptors); evaluate standalone + as an additional fusion member. Mirrors the D-MPNN embedding idea but on the strongest encoder.

### R5 Idea: 05-fusion-post-calibration (CPU)
Post-hoc calibration of the R4-winning fusion: per enzyme, fit isotonic regression and affine (a*x+b) corrections on OOF fusion predictions, apply to val. Calibration can recover RMSE if fusion outputs are systematically shrunk. Report both calibrations vs uncalibrated 0.7060.

### R5 Idea: 06-greedy-full-pool (CPU)
Caruana greedy forward selection with replacement over the FULL 8-member OOF pool (top-3, Huber, ChemBERTa, KPGT, MoLFormer-meanpool, snapshot model, embedding-GBM), up to 40 steps, per enzyme. Report selected composition and val macro-RMSE vs 0.7060.

### R5 Idea: 07-distill-fusion-to-dmpnn (CPU)
Knowledge distillation: train a fresh D-MPNN student on the train split with soft targets = R4 fusion OOF predictions (blended with true labels, e.g. 0.7*true + 0.3*soft where labels exist; pure soft targets on unlabeled train compounds). Evaluate standalone + as fusion member. Tests whether distillation compresses ensemble knowledge into a single model.

### R5 Idea: 08-kpgt-tta (CPU)
Test-time augmentation on the existing KPGT checkpoint: average predictions over K augmented graph views per compound (e.g. randomized atom ordering / dropout-active inference x8). Inference-only. Report TTA standalone and TTA-in-fusion vs 0.7060.

### R5 Idea: 09-fusion-variant-stacking (CPU)
Meta-fusion: treat the R4 fusion variants (5-member union, +MoLFormer, +arch-variants, +ChemBERTa-seed, +KPGT) as base predictors; stack them with OOF non-negative ridge per enzyme. Tests whether combining differently-fused predictors adds anything beyond the best single fusion.

### R5 Idea: 10-kpgt-huber-finetune (GPU)
Fine-tune KPGT with Huber loss (delta=1.0, on z-scored labels) instead of MSE — robustness to the noisy-label tail that helped the D-MPNN family. Evaluate standalone + as fusion member (replacing or joining the MSE KPGT). GPU machine allowed.
