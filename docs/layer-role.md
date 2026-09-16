# layerRole + gpuTier catalog metadata

Orthogonal axes on top of **`CHAIN_LAYERS`** (8 modal install phases). Do not replace `CHAIN_LAYERS`.

| Field | Values | Purpose |
| --- | --- | --- |
| `chainLayer` | agent, ngs, bulk, single_cell, … | Install Phase / env isolation |
| `layerRole` | orchestrator, workflow, atomic, specialist | Routing / plan primary / UI tier |
| `gpuTier` | cpu_ok, gpu_helpful, gpu_required | Resource honesty (not routing gate) |

Code: `src/lib/pipelines/analysis-chain.ts` — `FI_ALIAS_TO_SKU`, `SKU_LAYER_ROLE`, `SKU_GPU_TIER`.

## layerRole baseline (39 OpenClaw slots)

| Role | Count | Examples |
| ---: | ---: | --- |
| orchestrator | 8 | biomni, compbio, lobster, spatialagent, stagent, tme-immune, TU-sc, TU-spatial |
| workflow | 8 | bioinformatics-singlecell, ngs, bulk-bridge×2, single-preprocessing, single-multiomics, single-to-spatial-mapping, spatial-multiomics |
| atomic | 20 | scrna QC/cluster/downstream, spatial experts, TCR (#36), … |
| specialist | 3 | scfoundation, universal-annotator, deep-visual-proteomics |

Corrections enforced:
- **#36** `tooluniverse-immune-repertoire` → **atomic** `tcr-bcr-v1` (NOT bus orchestrator)
- **#37/#38** ToolUniverse sc/spatial → **orchestrator** `tooluniverse-bus-v1`
- **#3/#4** bulk-bridge → **workflow** (NOT spatial)

## Retrieve rules

- **L1 orchestrator / L2 workflow** only as `primarySku` for complex chains
- **L3 atomic** never sole primary for multi-domain queries (e.g. lung TME)
- Clearly atomic intents (e.g. “算 Moran's I”) may still single-hub to atomic SKU
- If orchestrator + atomic both match → prefer orchestrator + chain expand

Implemented in: `retrieve.ts`, `decompose-query.ts`, `intents.ts`, `routing-hints.ts`.

## Annotation triad (three install units)

| Layer | SKU | layerRole | runtimeEnv |
| --- | --- | --- | --- |
| Reference | `sc-annotation-v1` | atomic | sc-base + sc-r |
| CellAgent | `sc-cellagent-v1` | orchestrator | env-biomni |
| Foundation | `sc-foundation-v1` | specialist | sc-base (+ GPU) |

Annotation = reference mapping + confidence + multi-method consensus — **not** marker lookup.

## TME Agent (top-level orchestrator)

`tme-immune-v1` is **L1 research workflow**, not peer of `spatial-domains`.

```
TME Agent (primarySku on lung-cancer-tme-demo)
  ├─ Bulk → deconvolution (bulk-bridge)
  ├─ scRNA → immune state
  └─ Spatial → neighborhoods
       → integration → biomarker
```

`CHAIN_LAYERS.tme` remains Phase 6 install hub.

## Deconvolution fork

**Never merge** bulk-to-single and spatial-deconvolution.

| | #3 bulk-to-single | #25 spatial-deconv |
| --- | --- | --- |
| Input | Bulk RNA | Spatial spot |
| Tool | Bulk2Single / Beta-VAE | RCTD / SPOTlight |
| SKU | `bulk-bridge-v1` mode=deconv | `spatial-deconv-v1` mode=deconv |
| Env | sc-base | spatial-r |
| layerRole | workflow | atomic |

Also: #4 trajblend → `bulk-bridge-v1` mode=trajblend; #22 mapping → `spatial-deconv-v1` mode=mapping.

## Spatial DAG

**Runtime order kept** (`SPATIAL_PIPELINE_ORDER`): io → prep → **neighbors → statistics → domains** → viz → comm  
Rationale: Moran/Geary/nhood enrichment need neighbor graph first.

User narrative (document only): prep → domains (+ deconv parallel) → neighbors → stats/comm → viz → multiomics → spatialagent.

Chain templates: deconv as **parallel branch**; viz last on main Python path before multiomics stub.

## GPU tiers

| Tier | Meaning |
| --- | --- |
| cpu_ok | Scanpy/Squidpy plotting, QC, clustering, spatial stats |
| gpu_helpful | multiomics, bulk-bridge, TME agent, mapping, agents |
| gpu_required | scFoundation / universal annotator FM weights |

`biogenius-v1` → gpu_helpful (heavy Biomni paths optional GPU).

Plan drafts include `gpuTier` / `gpuHint` in params when available.

## External dependencies (`externalDeps`)

Orthogonal flags: `none` | `model_download` | `public_api` | `api_key` | `external_db` | `sandbox`

Code: `src/lib/pipelines/external-deps.ts` + `FI_ALIAS_TO_SKU.externalDeps`

| Example | Flags |
| --- | --- |
| biomni / biogenius-v1 | api_key, sandbox, model_download (11GB lake **NOT** default) |
| sc-annotation-v1 | model_download (CellTypist first run) |
| ToolUniverse | api_key, external_db, sandbox |
| literature-search-v1 | public_api |
| tme-immune-v1 | api_key, external_db, sandbox (CIBERSORTx stub without creds) |
| spatial atomic experts | none |

Plan draft: `externalDepBadges` (🔑 API / 📥 model / 🌐 network / 🗄 DB / 🧪 sandbox).  
Confirm gate: blocks if `api_key` required and `DEEPSEEK_API_KEY`/`LLM_API_KEY` missing.

## 假依赖 (false dependencies)

Rule: **SKILL.md mention ≠ runtime requirement.**

```
SKILL.md → requirements/scripts → actual import → model weights → device
```

- PyTorch on card → check if CPU torch suffices
- R on card → only SKUs routed to `sc-r` / `spatial-r`
- `sc-annotation-v1`: CellTypist→sc-base; SingleR/Azimuth/scPred→sc-r — **never pip install the world**

Deploy by **runtime profile** (sc-base, sc-r, spatial-r, env-biomni, ngs-cli, local, gpu/sc-gpu) — do not merge compose services.

See also: `deploy/sc-spatial-tme/` sibling compose, Project store `openclaw-39-install-plan.md`.
