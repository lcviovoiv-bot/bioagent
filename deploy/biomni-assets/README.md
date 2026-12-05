# deploy/biomni-assets —— 33 条运行时资产的锁与门

本目录只放**台账与判据**，不放字节。字节在资产根下（见 `ASSETS.lock.json#localPath`）。

| 文件 | 作用 |
|---|---|
| `ASSETS.lock.json` | 33 条资产的锁：`sha256` / `sizeBytes` / `localPath` / `placement` / `status` |
| `GATES.json` | 门（`gateId`）+ 判据（`probe` / `expectFailClosedCode`）+ 本轮观测值（`lastObserved`） |
| `verify-assets.sh` | `verifyCmd` 的落点：`--require image|volume` + `--id <id>`，透传给 `scripts/verify-biomni-assets.py` |
| `probes/*.sh` | 每条门一个探针；无凭证/无配额时**精确**输出该门的 `expectFailClosedCode` |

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

本实现**额外**只加 4 个字段，理由写在 `ASSETS.lock.json#extraFieldsRationale` 里：

- `status` ∈ `copied|blocked|delegated` + `statusBasis`（一句话原因，不许为空）；
- `evidence`（证据文件路径列表，DESIGN §9.6 的同名概念）；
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
python scripts/build-assets-lock.py --verified-at "$(python -c 'import json;print(json.load(open(".tmp/verify.json"))["generatedAt"])')"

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
