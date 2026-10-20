# Batch L — GPU 推理

`protein-design-v1` 和 `sc-foundation-v1` 在 GPU 与权重都到位、并且推理程序真的写出文件时，才交付结果。缺任何一项就失败。不写占位序列，也不写 Foundation-lite 标签。

客户端目录只引用 `src/lib/pipelines/real/gpu-weight-ids.ts`。文件系统检查在 `gpu-weights.ts`，不要把它引进 Workbench。

## 什么时候真的跑

生产机大约 2 核 / 1.9 GB，默认不在 Next.js 进程里加载 CUDA。

1. `BIOGENIUS_GPU_IN_PROCESS=1`，并且 `BIOGENIUS_GPU_PRESENT=1`，并且 `CUDA_VISIBLE_DEVICES`（或 `BIOGENIUS_GPU_DEVICES`）是具体设备：本机子进程调用推理程序。
2. 否则，若设置了 `BIOGENIUS_TIANHE_GPU_QUEUE` 且 HIS 网关已接通：批准时改走 `tianhe-yh`，`yhbatch` 使用该分区和 `pipelines/tianhe/run_task.sh`。计算节点跑 `pipelines/tianhe/gpu_infer.py`。
3. 两者都没有：作业失败。

`ft_test` 是 CPU 分区。`mt_test` 是 DSP 分区，不是 CUDA。把它们写进 `BIOGENIUS_TIANHE_GPU_QUEUE` 会被拒绝，不会改投过去。不要编造分区名。

`mock` 和 `tianhe-stub` 适配器不会被改成 `tianhe-yh`。

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `BIOGENIUS_GPU_PRESENT=1` | 声明这次作业有 GPU 目标 |
| `CUDA_VISIBLE_DEVICES` / `BIOGENIUS_GPU_DEVICES` | 具体设备。`cpu`、`none`、`-1` 不算 |
| `BIOGENIUS_GPU_IN_PROCESS=1` | 允许本机子进程加载 CUDA。生产机不要开 |
| `BIOGENIUS_PROTEIN_DESIGN_WEIGHTS` | LigandMPNN / BindCraft / ProteinMPNN 权重文件或非空目录 |
| `BIOGENIUS_SC_FOUNDATION_WEIGHTS` | scGPT / scFoundation / Geneformer 权重文件或非空目录 |
| `BIOGENIUS_TIANHE_GPU_QUEUE` | 天河 GPU 分区名。不要填 `ft_test` |
| `BIOGENIUS_TIANHE_GPU_GRES` | 传给 `yhbatch --gres`。默认 `gpu:1`。设为 `none` 则不加该参数 |
| `BIOGENIUS_LIGANDMPNN` | LigandMPNN `run.py` |
| `BIOGENIUS_BINDCRAFT` | `bindcraft.py` |
| `BIOGENIUS_BINDCRAFT_SETTINGS` / `_FILTERS` / `_ADVANCED` | 官方 JSON 入口 |
| `BIOGENIUS_BINDCRAFT_CLI=skill` | 使用技能文档里的 `--target` 参数形式 |
| `BIOGENIUS_PROTEIN_MPNN` | ProteinMPNN `protein_mpnn_run.py`（LigandMPNN / BindCraft 之外的已记载等价程序） |
| `BIOGENIUS_PROTEIN_DESIGN_TOOL` | `ligandmpnn`、`bindcraft` 或 `proteinmpnn`。不填则按上面三个入口依次找 |
| `BIOGENIUS_LIGANDMPNN_BATCHES` | 序列批次数，默认 1 |
| `BIOGENIUS_SC_FOUNDATION` | 接受 `--weights --input --out --task` 的脚本 |
| `BIOGENIUS_SC_FOUNDATION_TASK` | `embed`（默认）或 `annotate` |
| `BIOGENIUS_GPU_INFER_TIMEOUT_SEC` | 子进程超时，默认 3600 |

`yhbatch` 不一定把提交环境带到计算节点。批准时会把这些变量写进 `code/gpu.json`，节点上只填当时还是空的键。节点上的 `CUDA_VISIBLE_DEVICES` 优先于提交机记下的值。

权重目录里如果已经有 `run.py`、`bindcraft.py`、`protein_mpnn_run.py`、`foundation_predict.py` 或 `embed.py`，可以不另设程序路径。

## 程序实际怎么被调用

蛋白设计需要 `in/*.pdb`（不在这里解压 `.pdb.gz`）。

- LigandMPNN：`python run.py --model_type ligand_mpnn --checkpoint_ligand_mpnn <权重> --pdb_path <pdb> --out_folder <目录> --batch_size 1 --number_of_batches <N>`
- ProteinMPNN：`python protein_mpnn_run.py --pdb_path <pdb> --out_folder <目录> --path_to_model_weights <目录> --num_seq_per_target <N> --sampling_temp 0.1 --batch_size 1`
- BindCraft：官方 `--settings/--filters/--advanced`。`BIOGENIUS_BINDCRAFT_CLI=skill` 时才用 `--target/--target_chains/--binder_lengths/--num_designs`

只有程序写出带序列的 FASTA，才会复制成 `designs.fa`。标准输出里的序列不算。BindCraft 还可以交付它自己的 `summary.csv` 和 PDB。没有这些文件就失败。

单细胞：

- 若设置了 `BIOGENIUS_SC_FOUNDATION`（或权重目录里的 `foundation_predict.py` / `embed.py`），按 `--task embed|annotate` 调用。`embed` 必须留下 `embeddings.tsv`。`annotate` 必须留下 `cell_types.tsv`。
- 否则，仅当权重目录像 scGPT（`vocab.json` 加 `*.pt`）且输入是 h5ad 时，调用 `scgpt.tasks.embed_data(..., device="cuda")`，把返回的 `X_scGPT` 写成 `embeddings.tsv`。`torch.cuda.is_available()` 为假则失败，不改走 CPU。
- 注释任务不会用 marker 均值或对嵌入做聚类来编造标签。

`formalUse` 仍是 `needs_env`：权重不在仓库里。完成的真实运行按目录标价；失败不按该标价结算。

## 上机前运维清单

真实 GPU 作业在下面三项都由运维填好之前会失败。代码不猜测分区名，也不把作业改投 `ft_test`。

1. **GPU 分区名。** 向天河要一个 NVIDIA CUDA 分区，写入 `BIOGENIUS_TIANHE_GPU_QUEUE`。当前账号已知分区只有 `ft_test`（CPU）和 `mt_test`（DSP，不是 CUDA）。这两个名字会被拒绝。分区名未公布之前，不要填占位名。
2. **权重路径。** `BIOGENIUS_PROTEIN_DESIGN_WEIGHTS` 指向 LigandMPNN / BindCraft / ProteinMPNN 的非空文件或目录。`BIOGENIUS_SC_FOUNDATION_WEIGHTS` 指向 scGPT / scFoundation / Geneformer 的非空文件或目录。仓库不附带这些权重。
3. **程序安装。** 蛋白设计需要 `BIOGENIUS_LIGANDMPNN`（`run.py`）、`BIOGENIUS_BINDCRAFT`（`bindcraft.py`）或 `BIOGENIUS_PROTEIN_MPNN`（`protein_mpnn_run.py`），也可以放在权重目录旁边。单细胞需要 `BIOGENIUS_SC_FOUNDATION`（`--weights --input --out --task`），或权重目录里的 `foundation_predict.py` / `embed.py`。只有 scGPT 的 `vocab.json` + `*.pt` 且输入是 h5ad 时，才走进程内 `scgpt.tasks.embed_data(..., device="cuda")`。

另外：

- Geneformer 和 scFoundation 没有进程内 API。注释任务必须由脚本写出 `cell_types.tsv`。scGPT 的细胞类型微调头没有接，`embed_data` 只产嵌入。
- `BIOGENIUS_TIANHE_GPU_GRES` 默认 `gpu:1`。分区不认 `--gres` 时 `yhbatch` 会失败，不会伪造作业号。设 `BIOGENIUS_TIANHE_GPU_GRES=none` 可去掉这个参数。
- 本机进程内单文件上限约 32 MB。更大的 PDB 或 h5ad 要走天河 GPU 节点。
- BioAgent 计划步骤里 `sc-foundation-v1` 仍可能被标成需要语言模型密钥。目录作业走上面的权重入口，不靠语言模型编造嵌入。
- 未部署，也未打开 `LIVE_PAYMENTS`。
