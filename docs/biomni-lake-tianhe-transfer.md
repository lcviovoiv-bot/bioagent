# 数据湖搬天河：通道实测、选路与分批搬运

对象：GCP `/opt/biomni/data-lake`（76 文件 / **15,050,945,988 B** / 15.05 GB）→
天河 `/vol8/home/hnyy_lc/biomni-data-lake/`。
脚本：`scripts/tianhe-lake-transfer.sh`（搬运）、`scripts/backfill-lake-vol8-hashes.py`（回填台账）。

## 1. 通道探测（2026-12-05 11:05–11:50 UTC，全部实测，sink 为 `/dev/null`，不落盘）

| 路径 | 协议 | 并发 | 载荷 | 实测 | 结论 |
|---|---|---|---|---|---|
| GCP → 天河 直连 | TCP/22 | — | — | **0 B/s** | `/dev/tcp/25.8.100.23/22` 失败，`ping` 100% 丢包 |
| 天河 → GCP 直连 | TCP/22 | — | — | **0 B/s** | 反向同样失败，100% 丢包 |
| GCP → 本机 | ssh | 1 | 8 MiB | **0.049 MB/s** | RTT 250 ms（15 包均值）、丢包 6%，单流被窗口锁死 |
| GCP → 本机 | ssh | 3 | 8 MiB×3 | **0.185 MB/s** | 多流有效，但远低于线路上限 |
| GCP → 本机 | ssh | 4 | 8 MiB×4 | 0.166–0.322 MB/s | 再往上收益递减 |
| GCP → 本机 | ssh | 8 | 4 MiB×8 | 0.218 MB/s | 8 路反而劣化（GCP load 19–22，8 核） |
| GCP → 本机 **经 HTTP 代理 CONNECT** | ssh | 1 | 4 MiB | **0.025 MB/s** | 代理可 CONNECT:22，但更慢，不采用 |
| 本机 → 天河 | ssh（VPN 25.8.100.23） | 1 | 8 MiB | 0.915 MB/s | VPN 单流 |
| 本机 → 天河 | ssh | 4 | 8 MiB×4 | **1.667 MB/s** | VPN 上限 ~1.7 MB/s |
| 本机 → 天河 | ssh | 8 | 2 MiB×8 | 1.298 MB/s | 4 路已够 |
| 本机 ↔ 公网（Cloudflare，绕过代理） | https | 1 | 20 MB | 0.566 MB/s | 本机国际下行是硬顶 |
| GCP ↔ 公网（Cloudflare） | https | 1 | 20 MB | 134 MB/s | GCP 本身网络无问题 |

推论：

1. **没有 DTN、没有快通道**。两台机器互相不可达，天河完全不出网（只监听 22，`eth0` 25.8.100.23/16，
   `eth1–3` DOWN），所以 GCP→天河的任意"直传"方案（`rsync -e ssh`、`scp -3`、`rclone`）都不成立。
2. 唯一链路是 **GCP → 本机 → 天河**，本机是瓶颈，但瓶颈不在网卡而在**国际线路 + 250 ms RTT + 6% 丢包**：
   本机国际下行约 0.57 MB/s，单条 TCP 只能跑 0.05 MB/s，靠 3 路并发才拉到 0.185 MB/s。
3. 因此不落盘式中继（边下边推）优于"先落本机再上传"：省 15 GB 本地副本、省一次 15 GB 的往返，
   吞吐完全一样（下推管道里两腿串行，端到端 = min(两腿)）。
4. GCP 当前在跑 CI，`load average` 19–22（8 核）。并发按纪律压到 3，并且 GCP 侧读文件一律
   `nice -n 19 ionice -c3`。

## 2. 为什么不是 `rsync -a --partial --inplace`

rsync 要求 A→B 有 TCP 通道；GCP→天河没有。折中到"本机中转 + rsync"要么落 15 GB 副本、要么
rsync 两次都走同一条慢腿。`scripts/tianhe-lake-transfer.sh` 用
`ssh gcp "tail -c +N <file>" | ssh tianhe "cat >> <file>"`
达到与之等价的效果：**在远端同一 inode 上从已有字节偏移续写**（= `--partial --inplace`），
不建临时文件、不整文件重传，并且续传后一定重算 sha256 才算完成。

## 3. 分批

| 批次 | 文件数 | 字节 | 实测/估算 | 说明 |
|---|---|---|---|---|
| `--phase small` | 72 | 3,958,767,901 B（3.96 GB） | 按 0.185 MB/s ≈ **6.0 h** | 先跑，先把 76 条里的 72 条变绿 |
| `--phase big` | 4 | 11,092,678,087 B（11.09 GB） | ≈ **16.6 h**（按同一吞吐） | BindingDB 6.25 GB + genebass 3×~1.6 GB；**待 small 跑完再放**，避免占满带宽拖垮 GCP 上并跑的 CI |
| 合计 | 76 | 15,050,945,988 B | **≈ 22.6 h** | 单条链路，全量 |

大件长尾的估算与 team 给的 15–25 h 区间一致。大件风险：单文件长时间占用 ssh 流，任一腿抖动都要从头
`tail -c +N` 续，不会重传已完成字节；但 GCP 若被 CI 压垮（load 继续上升），4 路以上并发会反噬。

## 4. 断点续跑

- 每个文件开工前 `stat -c %s` 问天河已有多少字节，只补缺口；远端字节数 > 台账则**只截断这一个文件**。
- `journal.jsonl`（本机 `.tmp/tianhe-lake/`，天河 `$REMOTE_ROOT/transfer-journal.jsonl`）记录
  `id / bytes / sha256Expected / sha256AtVol8 / elapsedS / mbPerS / attempts / outcome`。
  重跑时 journal 里 `outcome=verified` 且 sha 相符的 id 直接跳过（不复算 sha）。
- 失败重试 3 次，退避 30/60/90 s；每轮结束重新取远端字节数，绝不"接着传完就认为传对了"——
  sha 只在远端实算且相等时才算完成。
- 严禁 `--delete`、严禁通配符删除。

## 5. 台账回填

`scripts/backfill-lake-vol8-hashes.py` 把 journal 的 **两个 key** —— `sha256AtVol8` / `vol8VerifiedAt` ——
写进 `data/biomni-data-lake/manifest.json`（**只加字段，不动 `sha256` / `sizeBytes`**），
并在 `data/biomni-data-lake/evidence/lake-vol8-hashes-<ts>.jsonl` 留证据（无新增行时不落空文件）。

口径（与台账线对齐，QA 按此验）：`resources[].sha256` 是**源侧（S3/GCP）**哈希，
`sha256AtVol8` 是**落地侧（天河 /vol8）**哈希，两者独立记录、互不覆盖，**相等**才是"搬运无损"的证据；
`sha256AtVol8 = null` 表示"尚未在天河侧实测"（分批回填、可续跑），**不是校验失败**。
顶层 `vol8Backfill = {backfilled, total, updatedAt, source, note}` 给出进度（当前 51/76），下游不必自己数 null。
校验规则：sha 必须 64 位小写十六进制；journal 字节数必须等于 manifest `sizeBytes`；
journal 记录的 expected sha 必须等于 manifest `sha256`。任一不符即拒绝写入并报冲突。
`--require N` 可做门（例如全量搬完要求 76）。

## 6. 实测退化（搬运进行中，2026-12-05 11:57–12:10 UTC）

探测器测的 0.185 MB/s 是**空载**（只有探测流）时的数字；真跑起来之后聚合吞吐明显退化：

| 时间(UTC) | 现场 | 聚合吞吐 | 单流 |
|---|---|---|---|
| 11:20–11:50 | 仅探测流 | 0.185 MB/s（3 流） | 0.05–0.06 MB/s |
| 11:57 | 3 路生产流 | 0.052 MB/s（`du -sb` 60 s 实测） | 0.018–0.026 MB/s |
| 12:03 | 3 路生产 + 3 路探针 | 0.066 MB/s | 同上 |

同一时刻 `curl` 直连 Cloudflare 测得本机国际下行 **1.3 MB/s**（线路本身没坏），
GCP `load average` **18.6–22.3（8 核）**，`%Cpu 9.5 id`。也就是说：
**吞吐被 GCP 上并跑的 CI 抢 CPU 拖死**（sshd 被调度延迟 → TCP 窗口停住），叠加 250 ms RTT / 6% 丢包。
再加并发收益很小（3→6 路只 +27%），说明不是"流不够"，是 GCP 侧算不动。

对时间窗的影响（按 0.06 MB/s）：

| 批次 | 字节 | 空载 0.185 | 现场 0.06 |
|---|---|---|---|
| 72 小件 | 3.96 GB | ≈6 h | ≈18 h |
| 4 大件 | 11.09 GB | ≈16.6 h | ≈51 h |

结论：**先把 GCP 的 CI 负载降下来，再放大件**。否则大件会长尾到 50 h 以上。

## 7. 第二次退化：分段定位到 GCP 读端（2026-12-05 12:53–13:12 UTC）

上一轮的子代理会话结束把前台搬运进程带走了（现场停在 51/72），12:53Z 用原命令重启后重新实测，
比第 6 节又慢了 2.5×。这次把链路拆开分段测，确认瓶颈在哪一条腿：

| 段 | 测法 | 实测 | 上一轮基线 |
|---|---|---|---|
| GCP → 本机（单流） | `nice -n 19 cat kg.csv`，60 s | **0.0086 MB/s**（只到 512 KiB） | 0.049 MB/s |
| GCP → 本机（单流，**缓存内**小件） | `cat gene_info.parquet` / `miRTarBase_*.parquet` | **0.0086 / 0.0085 MB/s** | — |
| 本机 → 天河（单流） | 50 MB / `/dev/null` | **1.5294 MB/s** | 0.915–1.667 MB/s |
| 3 路聚合（真实落盘） | 天河侧字节差分，120 s 与 183 s 两窗 | **0.0247 / 0.0228 MB/s** | 0.047–0.066 MB/s |

排除项：
- **不是磁盘冷读**：已缓存的小件（分钟前刚读过）一样是 0.0086 MB/s。
- **不是本机→天河**：那一段 1.53 MB/s，比 3 路聚合高 65 倍，完全不是瓶颈。
- **不是代理**：本地 HTTP 代理 `127.0.0.1:52118` 在裸 socket 层能 `200 Connection Established`
  并回 SSH banner，但 `ssh -o ProxyCommand=` 在本机被执行环境 SIGTERM 掉，走不通，放弃。
- **不是并发不够**：单流 0.0086 × 3 ≈ 0.026，聚合 0.023，三条流基本各拿各的，加流只会更差。

GCP 侧现场：`load average 20.00`（8 核）、`top` 里 `wa 24.8%`、`/proc/pressure/io` 的
`full avg10 = 8.54%`，同时有他人 `python`（nice 19，200% CPU）与 `npm ci`（150% CPU）。
**读请求排在队尾 → 数据进不来 → TCP 窗口推不动**，`nice -n 19` 救不了 IO 排队。

对时间窗的影响（按 0.0235 MB/s）：

| 批次 | 字节 | 空载 0.185 | 现场 0.06 | 现在 0.0235 |
|---|---|---|---|---|
| 72 小件（剩余） | 3.88 GB | ≈6 h | ≈18 h | **≈46 h** |
| 4 大件 | 11.09 GB | ≈16.6 h | ≈51 h | **≈131 h** |

### 大件决策（本轮：不放行）

放行门槛：GCP `load < 10` 且 72 小件全部 verified。
实测 load **20.00**，是门槛的 2 倍；且 GCP 腿单流已塌到 0.0086 MB/s。
大件 11.09 GB 按 2 路 0.016 MB/s 推 ≈ **192 h**，并且会继续抢 GCP 磁盘、连带拖慢 CI。
**故本轮不启动 `--phase big`**；门槛满足后再发，且先只搬 BindingDB 一个、盯 20 min 看 load 有无反弹 > 15。
