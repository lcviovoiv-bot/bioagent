# deploy/biomni-assets —— 33 条运行时资产的锁与门

本目录只放**台账与判据**，不放字节。字节在资产根下（见 `ASSETS.lock.json#localPath`）。

| 文件 | 作用 |
|---|---|
| `ASSETS.lock.json` | 33 条资产的锁：`sha256` / `sizeBytes` / `localPath` / `placement` / `status` |
| `GATES.json` | 门（`gateId`）+ 判据（`probe` / `expectFailClosedCode`）+ 本轮观测值（`lastObserved`） |
| `verify-assets.sh` | `verifyCmd` 的落点：`--require image|volume` + `--id <id>`，透传给 `scripts/verify-biomni-assets.py` |
| `probes/*.sh` | 每条门一个探针；无凭证/无配额时**精确**输出该门的 `expectFailClosedCode` |

## 33 条资产分类（artifactKind 细类 / artifactClass 粗类，条数 + 主 artifact 字节和）

`group=gpu_weights` 的 10 条**不都是权重**。为避免「10 个权重都复制完了」的误读，每条都标了
`artifactKind`（落盘的字节到底是什么）与 `artifactClass`（收敛到「是不是真权重」的粗类）。
逐条映射见 `ASSETS.lock.json#artifactKindIds` / `#artifactClassIds`，下表由生成器现算、不手填。

| 粗类 `artifactClass` | 条数 | 主 artifact 字节和 | 包含的 id |
|---|---:|---:|---|
| `real_weights`（真权重） | 4 | 9.8 GiB | state, esm, chatnt, celltypist |
| `source_snapshot`（源码归档，非权重） | 5 | 36.7 MiB | uce, nnunet, diffdock, juicer, ascat |
| `metadata_snapshot`（PyPI 元数据 + 端点契约） | 8 | 607.8 KiB | transcriptformer, scgpt, txgnn, ima, synapse, addgene, archs4, biomart |
| `program_distribution`（conda 包 / CLI 二进制 / 外部程序） | 15 | 87.4 MiB | vina, macs2, homer, cell_ranger, bismark, cnvkit, lumpy, snpeff, cli_plink2, cli_iqtree, cli_gcta, cli_bwa, cli_fasttree, cli_muscle, cli_homer |
| `dataset`（可直接加载的数据本体） | 1 | 3.7 MiB | ddinter |
| `sidecar_only`（附属文件单独成条） | 0 | 0 | —（sidecar 永远挂在主 artifact 下、由 `sidecarIncomplete` 单列） |

细类 `artifactKind` 分布：model-weights 4 / source-archive 5 / pypi-metadata 3 /
api-contract-snapshot 5 / package 6 / cli-binary 7 / external-program 2 / dataset 1。

**关键口径**：`group=gpu_weights` 的 10 条里只有 **3 条是真权重**（state / esm / chatnt）。
本表 `real_weights` 是 4 条，多出的 `celltypist` 属 `external_service` 组（小模型，2.8 MB）。
字节和按各条**主 artifact** 的 `sizeBytes` 计（chatnt 取主 artifact 第 1 片 4.998 GB；
四片全量 16.1 GB 记在 `chatnt.bytesBreakdown`，两者口径不同，故本表不把 16.1 GB 混进类内字节和）。

## 本轮收口要点（2026-12-05）

- **esm 判据**：主 artifact `esm/model.safetensors`（2,609,506,392 B，sha256 `a08adabb…f4db0`）实测完整 → `status=copied`。
  6 个附属文件本轮也已全部落盘并校验（`.gitattributes` 1438 B，sha256 `20cb01c2…` 匹配），`sidecarIncomplete=[]`。
  判据只认主 artifact：以后某个 sidecar 再失败，只进 `sidecarIncomplete`，**不把主权重降级为 blocked**。
- **chatnt**：4 片权重 + 16 个 sidecar 全部落盘并逐字节校验（合计 16,089,866,448 B）→ `status=copied`。
  逐片实测 sha256 与上游 LFS oid（hf-mirror `X-Linked-Etag`）四片全相符：
  shard1 4,998,275,134 B `08ad2c4d…c6988`、shard2 4,890,784,808 B `187615f3…27343`、
  shard3 4,985,672,264 B `916b8653…62ebe`、shard4 1,212,565,848 B `85246702…aebe6`。
  sidecar 亦全 verified（如 `english_tokenizer/tokenizer.model` 499,723 B `9e556afd…8d347` 与上游记录一致）。
- **两栏字节口径**：`chatnt.bytesBreakdown` 把 `shardsBytesExpected`（4 片 = 16,087,298,054）与
  `assetBytesExpected`（全部 20 个 artifact = 16,089,866,448，多出 16 个 sidecar 的 2,568,394 B）分开记。
  只把四片当分母时 100% 才等于"权重齐"；混入 sidecar 会让四片下完也只显示 99.98%。
- **nnU-Net 口径**：33 条里的 `nnunet` 只是 4,171,411 B 的 GitHub 源码 tar（`artifactKind=source-archive`），
  **不是预训练权重**。真权重（`Task*.zip`，几十 GB）仅在 Zenodo `record/4003545` 分发，属独立门
  `gpu-nnunet-weights`，**不在这 33 条内**——否则会被读成「33 条已齐 = nnU-Net 可跑」。
- **门数**：本轮**没有新增门**。`gpu-nnunet-weights` 已在 #832 登记为第 6 门；GATES 仍 6 门（不是 6→7）。
- **status 单一事实源**：status 只在 `ASSETS.lock.json` 定义（copied/blocked/delegated/pending）。`asset-manifest.json` 的 `status` 是 lock 的**派生视图**，由 `build-assets-lock.py --sync-manifest` 回写，**禁止手改**。`--check` 会断言两者逐条相同（`manifest.status == lock.status`），否则不通过。

## 字段出处（不许自创字段名）

| 字段 | 出处 |
|---|---|
| `id` `kind` `role` `placement` `forTools` `upstreamUrl` `sha256` `sizeBytes` `localPath` `stagedVia` `license` `verifyCmd` `stagedAt` `stagedBy` | ACCEPTANCE §3.3（**唯一权威字段清单**） |
| `kind` ∈ `weights|dataset|external-program|cli|package` | DESIGN §9.2 |
| `placement` ∈ `image|volume|object-store|object-store+volume|oci` | DESIGN §12.1(3) + ACCEPTANCE §3.3 |
| `role` ∈ `tool|oracle|runtime` | ACCEPTANCE §3.3 + §12.1(1) |
| `localPath` = 计算节点/staging 视角的绝对路径；`stagedVia` 三站校验点 | DESIGN §9.6 |
| `gates[]` 全部字段（`gateId` `kind` `requires` `probe` `expectFailClosedCode` `gateJob` `evidence` `slurmJobId` `returnedArtifact` `lastGreenAt` `firstGreenPending` `owner` `unblockTicket`） | ACCEPTANCE §3.5 + DESIGN §9.6 |
| `firstGreenPending` 缺失即 FAIL；`kind=infrastructure ⇒ gateJob == "tianhe/yhbatch"` | ACCEPTANCE L6-7a |

本实现**额外**加的字段（理由写在 `ASSETS.lock.json#extraFieldsRationale` 里）：

- `status` ∈ `copied|blocked|delegated|pending` + `statusBasis`（一句话原因，不许为空）；
- `evidence`（证据文件路径列表，DESIGN §9.6 的同名概念）；
- `artifactKind`（8 值细类）+ `artifactClass`（6 值粗类）+ `artifactKindBasis`（这条字节到底是什么、真权重由谁分发）；
- `sidecarIncomplete`（附属文件失败清单；主判定成立也保留可见）、`sha256Basis`（哈希是上游发布值还是本机实测）、`downloadProgress`（pending 条目的可复算进度）、`bytesBreakdown`（多分片权重的两栏字节：`shards*` = `.safetensors` 四片、`asset*` = 含 sidecar 的整目录，复制完成后仍保留供复核）；
- 顶层 `totalBytesCopied_definition` / `totalBytesOnDisk_definition`：两个总数各自一句口径。
  `totalBytesCopied` 只算 copied 条目的**主 artifact**（台账口径）；`totalBytesOnDisk` 算**全部** verified artifact（占用口径），
  两者差 = sidecar + 非主分片，**不可互相替代**；
- `deliveryPath` + `localPathHop`（`staging|delivery`）：DESIGN §9.6 要求 `localPath` 直接写
  计算节点路径，但那以"第 2 跳已完成"为前提。第 2 跳没做完就把 `/vol8/...` 写进 `localPath`
  会让"没落盘"看起来像"已落盘"（ACCEPTANCE §2 硬规则 7）。所以 `localPath` 只写**实测发生处**，
  交付落点单列 `deliveryPath`，当前处在哪一跳由 `localPathHop` 明示。

`§12.1` 要求的两条镜像记录（`env-biomni-image` / `env-oracle-image`，`role=product|oracle`）
**故意不在本文件里**：ACCEPTANCE §3.3 的判据是 `条目数 == 33`，放进来会变成 35、
直接撞掉条数判据。它们属镜像线的 `deploy/biomni-env/image.lock.json`。

## 怎么重新生成（不要手改 JSON）

```bash
# 1) 实测：下载/校验，把实测 sha256/sizeBytes 写回 manifest（只接受实跑结果）
python scripts/fetch-biomni-assets.py --verify --json-report .tmp/verify.json   # 只校验不下载
python scripts/fetch-biomni-assets.py --fetch all --dest /opt/biomni-assets --json-report .tmp/fetch.json

# 2) 投影：manifest → lock + gates（本脚本不推断任何哈希）
#    --sync-manifest 会把 artifactKind / artifactClass 回写进 manifest（映射唯一来源在本脚本）
python scripts/build-assets-lock.py --sync-manifest --verified-at "$(python -c 'import json;print(json.load(open(".tmp/verify.json"))["generatedAt"])')"

# 3) 判定：离线算哈希（ACCEPTANCE §3.3 的判定器）
python scripts/verify-biomni-assets.py --all      # staging 主机
python scripts/verify-biomni-assets.py --require image    # 镜像内
python scripts/verify-biomni-assets.py --require volume   # 天河计算节点
```

退出码（三个脚本一致）：

| 码 | 含义 |
|---|---|
| 0 | 全部通过 |
| 1 | 有 failed / 哈希不符 / 形状判据不通过 |
| 2 | 输入错误（文件缺失、id 不存在） |
| 3 | 有 blocked（字节不完整 → 属**未完成**，不是失败） |

## 口径纪律

1. **不许编造** `sha256` / `sizeBytes` / `license`。没实测就写 `null` + `status: "blocked"` + `evidence`。
   存在性不是证据，跑出来的哈希才算（ACCEPTANCE §2 硬规则 7）。
2. **HOMER 两条不许按名去重**：`homer`（发行包，`findMotifsGenome.pl` 侧）与
   `cli_homer`（`findMotifs.pl` 侧）共享同一个发行包 sha256，但 `localPath` 必须是两个文件
   （ACCEPTANCE §3.4 #19/#33）。
3. **`blocked` 不等于 PASS**：`--all` 在存在 blocked 时必然非零退出。这是故意的，
   M2 的"33 条全部 vendored"只有在 blocked 归零后才可能绿。
4. 本轮数字是**快照**，不要当应达值引用；读 `ASSETS.lock.json#counts` /
   `#totalBytesOnDisk` 与 `GATES.json#green/red`，并带上生成时间 `generatedAt`。
