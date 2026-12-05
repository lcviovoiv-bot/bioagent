# Biomni data lake — 76 files, 15.05 GB, hashes measured

上游 Biomni 的受控参考数据湖，源站 `https://biomni-release.s3.amazonaws.com/data_lake`，
在 `upstream/biomni/biomni/env_desc.py::data_lake_dict` 里登记为 76 条。
本目录的 `manifest.json` 是这份清单在 BioAgent 侧的锁定版本。

## 体积口径（唯一权威数字）

| 口径 | 值 |
|---|---|
| 字节 | **15,050,945,988 B** |
| 十进制 | **15.05 GB** |
| 二进制 | **14.02 GiB** |
| 文件数 | 76 |
| 商业模式子集（41 条，见 `data-lake-commercial-exclusions.json`） | 8,434,326,046 B ≈ **8.43 GB** |

> 「11GB」是早期估算，已作废。它不是凭空来的：**仅 4 个对象就占 11.09 GB**
> （`BindingDB_All_202409.tsv` 6.25 GB、`genebass_missense_LC_filtered.pkl` 1.66 GB、
> `genebass_synonymous_filtered.pkl` 1.66 GB、`genebass_pLoF_filtered.pkl` 1.52 GB），
> 当初大概是照这几个大件估的。

## 哈希怎么来的

`scripts/verify-biomni-lake.py --fill` 从 S3 **流式 GET 边下边算**（`urllib` + 增量
`hashlib.sha256`，1 MiB chunk 读完即丢），**全程零磁盘占用** —— 目标机根分区只有 17 G，
15 GB 落盘会撑爆，而且落盘再算等于把文件和校验值绑在同一块临时盘上。

- 结果：**76/76 全部成功，0 失败**，耗时 13.1 分钟（4 路并发 + 单连接限速 8 MB/s）
- 证据：`evidence/lake-hashes-20261205T084803Z.jsonl`，每行
  `{id,url,httpStatus,bytes,sha256,etag,elapsedMs,ts}`
- 方法先用 3 个小对象 dry-run 验证，再用 `curl | sha256sum` 独立复核逐位一致后才开全量
- 尺寸探测用 `Range: bytes=0-0` 的 `Content-Range` 取 total（顺带绕开 S3 禁 ListBucket
  导致的 HEAD/根路径 403）

## GCP `/opt/biomni/data-lake` 与上游 S3 是同一份字节（2026-12-05 核验）

GCP 上已存在一份数据湖。**三重核验全部通过**：

| 核验 | 方法 | 结果 |
|---|---|---|
| 清单完整性 | 逐文件 `stat().st_size` 对比 manifest | 76/76 存在，**76/76 尺寸相等**，合计 15,050,945,988 B（与 S3 完全一致） |
| 全量哈希 | 该目录自带的 `.manifest.sha256`（76 行，2026-12-01 落盘时生成）对比 S3 实测 evidence | **76/76 相等，0 差异** |
| 抽样重算（ground truth） | 对 3 个代表性文件重新 `sha256sum` | **3/3 相等** |

抽样重算的三个文件（覆盖最大件 / 1.5 GB 级 pickle / 小 CSV）：

```
3afad2aa92f72704f375d4c6ca11c58ecb66f457721356d8950356c02c954a95  BindingDB_All_202409.tsv        (6,245,551,822 B)
a0e8d0eb9931d42731591fd379d8566d83e4fb89b3dc2c705528293d5039ee64  genebass_pLoF_filtered.pkl      (1,524,965,298 B)
9e299115cfdd86a7ed10e2085bed689f25804bbe99182bcdfebdafd0f6bbe3de  evebio_bundle_table.csv         (8,211 B)
```

三个值均与 `evidence/lake-hashes-20261205T084803Z.jsonl` 里对应条目的 `sha256` 逐位相同。

**结论：数据湖在 GCP 已就位，M0 的「哈希可校验」已达成 —— 缺的只是把这份字节搬到
`/vol8`，不需要重新下载、不需要重新生成。** 搬迁后可直接用 `--verify` 交叉核对
（`verifyLakeManifest()` 在挂载时比对 size + sha256，不一致就 blocked/unverified）。

> 搬迁容量依据（HPC 线实测）：`/vol8` 写入账号 `hnyy_lc`，`lfs quota` = 900 G soft /
> 1000 G hard，已用 349.9 G → 可用约 550 G；15.05 GB 占用 <3%。

## license

`manifest.json` 里 76 条的 `license` **全部为 null**，这是有意的：上游 release bucket
发布字节但**不发布逐数据集 license**，项目铁律是不猜。逐条待定清单见
[`LICENSE-PENDING.md`](./LICENSE-PENDING.md)（一文件一行，可 grep/可 join），由
`--fill` 从 manifest 生成，不手写。

## 复现 / 校验

```bash
python scripts/verify-biomni-lake.py --verify --json          # 离线：合同 + 证据交叉核对，0 网络
python scripts/verify-biomni-lake.py --probe  --json          # 只探尺寸，不下载
python scripts/verify-biomni-lake.py --fill   --jobs 4 --json # 重新实测（凭 evidence 跳过已完成）
python scripts/verify-biomni-lake.py --fill --only hp.obo,kg.csv
```

`--fill` 失败非零退出；`--verify` 在合同违规、证据对不上、`verified` 标志与覆盖率不一致
时非零退出，可直接进 CI。
