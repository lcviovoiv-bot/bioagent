# Round 1 Idea Briefs — OpenADMET CYP Direct Inhibition Swarm

Ranking metric: macro-averaged RMSE across CYP1A2/2C9/2D6/3A4 on the frozen validation split.
Seed baseline (round 0): RDKit descriptors + LightGBM, macro-RMSE **0.784** (per-enzyme: 1A2 0.863, 2C9 0.627, 2D6 0.897, 3A4 0.749).

## Shared conventions (every child)
- Data: `/mnt/swarm-workspace/sess_de9f24635723/cyp_swarm/data/train_smiles.csv` (3,924 rows) and `val_smiles.csv` (981 rows). Columns: Molecule_Name, SMILES, and 4 label cols `CYP{1A2,2C9,2D6,3A4}_pIC50_direct_inhibition` (sparse — train only on non-NaN labels per enzyme).
- Extra data allowed: `train_with_split.csv` (adds per-label assay std), `single_conc_log2fc.csv` (45,428 single-concentration measurements, log2fc per enzyme), `tdi_emax_train.csv` (TDI/Emax auxiliary labels). All in the same data dir.
- Harness: `/mnt/swarm-workspace/sess_de9f24635723/cyp_swarm/harness/eval_harness.py` — use `load_split`, `evaluate_predictions(val_df, pred_df)`, `write_result(out_dir, idea_name, 1, metrics, methods_note)`.
- Output dir: `/mnt/swarm-workspace/sess_de9f24635723/cyp_swarm/round1/<idea-slug>/` with `result.json`, `predictions_val.csv` (Molecule_Name + 4 pred cols), model artifact, `methods.md`.
- NEVER read or use any official test-set file. Train on train split only.
- Environment: install what you need with `uv pip install` (rdkit, chemprop, lightgbm, xgboost, torch are preinstalled in the base image; check first).
- Fixed random seed 42. Report honest metrics; do not tune on validation beyond architecture-level choices.

## Ideas

### R1 Idea: 01-chemprop-multitask (architecture)
Chemprop D-MPNN, single model with 4 enzyme regression heads (multitask, masked labels), 60 epochs, default hyperparams. Rationale: learned graph representations beat descriptors on activity cliffs [@21, @6].

### R1 Idea: 02-chemprop-desc-hybrid (architecture/featurization)
Chemprop D-MPNN with `--features RDKitDescriptors` (or features_generator='rdkit_desc') concatenating 200 descriptors onto the learned MPNN representation, multitask 4 enzymes. Tests whether graph+descriptor hybrid beats either alone.

### R1 Idea: 03-molformer-finetune (foundation model, GPU)
Fine-tune a pretrained SMILES transformer (ibm-research/MoLFormer-XL-both-10pct or ChemBERTa-77M-MTR) with 4 regression heads on the train split. Use one GPU machine (ManageMachine, delete when done). Rationale: foundation models improve low-data ADMET [@8, @10, @11, @15].

### R1 Idea: 04-ssl-graph-pretrain (learning paradigm, GPU)
Self-supervised GNN pretraining (node/edge attr masking + contrastive, e.g. GraphMVP/InfoGraph-style or `torch_geometric.nn` implementations) on ALL 4,905 challenge structures + 11,358 single-conc compounds (unlabeled), then fine-tune 4-task heads on pIC50. GPU machine allowed. Rationale: SSL pretraining helps small labeled sets [@8, @10].

### R1 Idea: 05-public-data-mixing (data mixing)
Pull public human CYP1A2/2C9/2D6/3A4 inhibition pIC50/IC50 data from ChEMBL (via the ChEMBL webclient/REST), curate (pIC50 = -log10(IC50 M)), dedupe against challenge compounds, then multitask-train (Chemprop or LightGBM on descriptors) on public+challenge combined with challenge upweighted, evaluate on the frozen val split. Rationale: industrial multitask data mixing improves ADME models [@19, @20].

### R1 Idea: 06-multifidelity-singleconc (learning paradigm/data mixing)
Multi-fidelity transfer: first pretrain/multitask a model on the single-concentration log2fc measurements (4 enzyme targets, 45k measurements), then fine-tune on pIC50. Compare vs direct training. Rationale: low-fidelity screening data is an auxiliary signal for the same endpoints.

### R1 Idea: 07-imputation-model (learning paradigm)
Imputation model per [@1, @18]: train 4 per-enzyme models, impute the missing labels in the 4,905 x 4 matrix, then retrain a multitask model on the completed matrix (imputed values downweighted or flagged). Evaluate on frozen val.

### R1 Idea: 08-fingerprint-stack-ensemble (featurization/ensemble)
Diverse base learners per enzyme — RF, XGBoost, SVR, kNN on ECFP6 (1024-bit) + RDKit descriptors + avalon fingerprints — combined via ridge stacking (out-of-fold). Rationale: heterogeneous ensembles are strong on small QSAR sets [@9].

### R1 Idea: 09-heteroscedastic-noise-aware (learning paradigm)
Neural model (Chemprop or descriptor MLP) with heteroscedastic Gaussian loss where each label's variance floor is set by the assay std column — teaches the model to discount noisy measurements. Compare vs same model without noise weighting.

### R1 Idea: 10-3d-conformer-features (featurization)
Generate up to 10 MMFF conformers per compound (RDKit ETKDG), compute 3D descriptors (WHIM, GETAWAY, USR/shape, PMI moments), aggregate over conformers, train LightGBM/XGBoost per enzyme; also test concatenating 3D features with the 2D descriptor baseline. Tests whether 3D shape adds signal over 2D.
