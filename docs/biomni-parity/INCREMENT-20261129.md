# 上游源码增量对齐 400c1f36 → 77488682（2026-11-29）

状态：**已落地**。本文只描述"上游仓库新增了什么、本仓库怎么原样接进来、账本动了哪些数"。
判定标准沿用 `CANONICAL.md` 与 `BACKPORTS-20261128.md`：**源码优先、逐字节对齐**，本地偏离必须登记在
`services/biomni-worker/SOURCE.lock.json` 的 `localPatches`。

---

## 一、上游新增了什么

`git ls-remote` 实测 `snap-stanford/Biomni` 的 `main` = `77488682d7f687486742a19f5177a1ea37cfb698`
（2026-11-16T15:20:25Z）。上一份 vendored 快照停在 `400c1f36`，中间 **4 个提交、2 个真改动的代码文件**：

| 提交 | 类型 | 标题 | 文件 |
|---|---|---|---|
| `54db2751` | fix | FIX: count FDA serious outcomes from report-level seriousness flags | `biomni/tool/pharmacology.py` +3/−3 |
| `768a136b` | fix | FIX: query_openfda sends search, sort, count and skip parameters | `biomni/tool/database.py` +19/−1 |
| `a8b5f348` | merge | Merge PR #372 (fix-fda-outcome-flags) | — |
| `77488682` | merge | Merge PR #373 (fix-openfda-direct-params) | — |

同时上游**新建了 `tests/` 目录**（上一份快照里根本没有这个目录），新增
`tests/test_fda_outcome_statistics.py`（60 行）与 `tests/test_openfda_direct_parameters.py`（60 行）。

tag / PyPI 未动：`v0.0.8` 仍指向 `b5d1f34`，PyPI 仍 `0.0.8`。所以这批增量只能靠 `main` 同步，不能靠升包。

### 两处修复各自修的是什么

1. **FDA 结局数恒为 0**（`_generate_fda_statistics`）。旧代码读 `result["patient"]["patientdeath"]` /
   `patientlifethreatening` / `patienthospitalization`；OpenFDA `/drug/event.json` 的载荷里**没有**这三把键，
   文档口径是报告级 `seriousnessdeath` / `seriousnesslifethreatening` / `seriousnesshospitalization`，
   取值 `"1"`/`"2"`。于是摘要里的 Deaths / Life-threatening / Hospitalizations 三行永远是 0，
   而 `_format_adverse_event_summary` 又用 `> 0` 决定打不打印——这三行根本不出现，调用方看不出异常。
2. **`query_openfda` 的直连参数被吞**（`query_openfda`）。函数签名收 `search_params` / `sort_params` /
   `count_params` / `skip_results`，解析后却直接
   `_query_rest_api(endpoint=..., method="GET", description=...)`，一个参数都没往下传——
   只有 `limit` 真的进了 URL。修复把四类参数编码成 request `params`（`search` 做引号 + AND/OR 分组），
   顺带统一 URL 编码。

---

## 二、怎么接进来的（1:1，不重写）

| 文件 | 做法 | 结果 |
|---|---|---|
| `upstream/biomni/biomni/tool/pharmacology.py` | 直接取 `77488682` 的 blob，LF 归一后写入 | 与上游**逐字节一致**；`localPatches` 里**没有**它的条目 |
| `upstream/biomni/biomni/tool/database.py` | 先取 `77488682` 的 blob，再把本仓既有的 #379/#385 回填补丁原样重放（4 个 hunk，`git apply` 全部命中，偏移 +18 行）；随后 #381（并行线 PR #764 带回、原基于 400c1f36）也按同样方式重放到新基线 | 相对上游 = 恰好 3 条回补（#379/#385/#381）；相对旧 vendored 文件 = 恰好上游这次 +19/−1 |
| `upstream/biomni/tests/`（新增目录） | 两个上游测试文件原样放入 | 快照与上游仓库结构一致 |

覆盖面对账（逐文件比，2026-11-29）：上游 `77488682` 共 233 个文件，快照含 230 个上游文件
（+ 本仓自己的 `UPSTREAM-SOURCE.txt`）。**故意不取**的只有 3 个 dotfile：`.env.example`、
`.gitignore`、`.pre-commit-config.yaml`——把上游 `.gitignore` 放进 `upstream/biomni/` 会让 vendored 目录
按上游规则忽略文件（`*.pkl`、`data/` 一类），那是副作用而不是对齐。除此之外零缺口，`inventory.json`
的 `inventoryInputs` 也仍是 49（工具源码 + schema 数没变）。

重建后的三方校验（可复跑）：

```bash
# 与上游 77488682 的差 = 只剩 3 条回补的 hunk（#379/#385/#381）
diff -u upstream-77488682/biomni/tool/database.py upstream/biomni/biomni/tool/database.py
# 与旧 vendored 文件的差 = 只剩上游这次的 openfda 改动
git diff HEAD -- upstream/biomni/biomni/tool/database.py   # 20+/1-
```

> 关键约束：**先把上游新版落地，再重放本地补丁**，不要反向（在旧文件上打上游补丁）。
> 反向做过一次就分不清"补丁丢了"和"上游改了同一处"。

---

## 三、账本动了哪些数

| 位置 | 字段 | 旧 | 新 |
|---|---|---|---|
| `services/biomni-worker/SOURCE.lock.json` | `treeSha256` | `7cddddea…`（@400c1f36） | `77d041f2b936e550b4c515945dd3a18cca2093cd76a4f11fd9165377b6c6d0d8`（@77488682） |
| 同上 | `files["biomni/tool/database.py"]` | `4a05812c…` | `cd6794a71bfaf35d545ea625c5c555465d3400c9568c338cde7035498a7687ee`（含 #381） |
| 同上 | `files["biomni/tool/pharmacology.py"]` | `2fcbb502…` | `ebae8fc3dad79aa35e902938592f51eace2bb96a4fb7d038bc3461103b6fe437` |
| 同上 | `localPatches` | 2 条（#379/#385，`upstream` 指向 400c1f36） | 4 条：`a1.py` 凭据脱敏补丁 + 三条回补（#379/#385/#381），`upstream` 全部改指 77488682 |
| `services/biomni-worker/UPSTREAM.lock.json` | `gitlinkCommit` | `400c1f36…` | `77488682…`（note 同步改写） |
| `upstream/biomni/UPSTREAM-SOURCE.txt` | Commit SHA / date | 400c1f36 / 2026-01-15 | 77488682 / 2026-11-16，并追加 `Re-synced on: 2026-11-29` 段 |
| `data/biomni-runtime/official-source.json` | `lockSha256` | — | 重算（`python scripts/sync-official-biomni-source.py`） |
| `data/biomni-tools/inventory.json` | `sources[0].commit` / `versionHash` | 400c1f36 / `7d860b03…` | 77488682 / `a11cac2d…` |

三处需要说清楚的：

- **`treeSha256` 的配方第一次写进文件**。它 = `sha256(json.dumps({路径: 文件sha256}, sort_keys=True, separators=(',',':')))`，
  取值范围是 `files` 表 194 个路径，文件内容一律 CRLF→LF。用 `400c1f36` 的**未打补丁**内容代回，
  算出的正是旧值 `7cddddea…`——配方因此是被验证过的，不是新编的（`treeSha256Scope` 里已写明）。
- **`a1.py` 补丁此前是"隐性漂移"**：vendored 的 `a1.py` 与上游 `400c1f36` 不同（多一段 `api_key` 脱敏打印），
  但 `localPatches` 里没有它。这次一并补登，`files` 表保持实际字节哈希不变。
  语义即：`treeSha256`（上游原样）+ `localPatches`（三处已知偏移）。
- **`inventory.json` 的 `comparison.sourceVersionHashesMatch` 由 `true` 变 `false`**。这不是回归：
  `sources[1]` 是 2026-10 抓的离线证据副本（`D:\Bioserver\Biomni_REA逆向抓证_20261020\…`，本机已不存在），
  它的指纹当然对不上新 pin。`statusCounts` 仍是 224/224 `matched_static_schema`，工具面（签名、schema）
  这次没有变化——变的只有 3 个函数的 `implementationAstHash`（`query_openfda` 改实现，
  `query_gnomad`/`query_monarch` 的哈希也随之更新，因为旧 inventory 是在 11-28 回填**之前**生成的）。

---

## 四、对运行时的影响面

- A1 worker 以 `BIOMNI_SOURCE_ROOT`（默认 `upstream/biomni`）加载源码（`services/biomni-worker/a1_chat_server.py:78`），
  这两处修复落在工具实现本身上，worker 代码一行不用改。
- **能不能真发出去，取决于出口**：`services/biomni-worker/biomni_egress_policy.py` 的 `ALLOWED_HOSTS` 里有
  `api.fda.gov`，走 GCP 出口代理的部署可以真调；`--unshare-net` 的沙箱里则必然失败。
  这与 #379/#385 的处境相同——**源码正确性是确定的，线上能否观测到是部署侧的变量**，不要拿"线上没变化"当没修。
- Web/TS 侧**没有**这两个函数的镜像实现：`src/lib/pipelines/real/runners/batch-i.ts` 的
  `pharmacologyQueryUrl` 只拼 `search=patient.drug.medicinalproduct:"名"` + `count=…exact` + `limit`，
  不产出结局统计，且编码形式（精确短语加引号、`count` 走 request 参数）**本来就与修复后的口径一致**；
  `src/lib/pipelines/upstream-map.ts` 只是工具 id 登记表。所以这次不动 TS，动了反而不对齐。
- 修复生效后的对外表现：`query_fda_adverse_events` 的摘要开始出现 Deaths / Life-threatening /
  Hospitalizations 三行（此前这三行恒为 0、因而根本不打印）；`query_openfda` 的 `search_params` 等参数
  开始真正作用于请求（此前解析完即被丢弃）。

---

## 五、验证

| 命令 | 结果 |
|---|---|
| `python -m unittest discover -s services/biomni-worker -p "test_upstream_source_sync.py" -v` | **14/14 ok**（新增） |
| `python -m unittest discover -s services/biomni-worker -p "test_database_backports.py" -v` | **6/6 ok**（回归） |
| `python tests/test_official_source_projection.py` | **6/6 ok** |
| `python scripts/sync-official-biomni-source.py --check` | `Official source projection verified` |
| `python scripts/biomni-tool-inventory.py`（`--archive` 已失，只重算 source[0]） | counts 224/224 不变 |

新增测试 `services/biomni-worker/test_upstream_source_sync.py` 刻意不 `import biomni.tool.*`
（本机无 `requests`/`Bio`/`numpy`/`pandas`）：用 `ast` 按名取出 `query_openfda` 与 `_generate_fda_statistics`，
注入记录式 `_query_rest_api` stub 后执行。断言的是**行为**（报告级标志才算数、嵌套 `patient.patientdeath` 不算数、
`params` 必须非空），不是实现文本，所以上游换写法也能过。CI 由 `ci.yml` 的
`Upstream source sync (FDA outcome flags, OpenFDA direct params)` 一步执行。

---

## 六、边界与未做

- **`database.py` 现在带三条未合并上游 PR 的回填**：#379（gnomAD schema 先加载）、#385（Monarch params 透传）、
  #381（`query_paleobiology` 打开真实存在的 `paleobiology.pkl`、文档里的直连 endpoint 不再重复 `data1.2`）。
  #381 是并行线（PR #764，2026-11-29 合入 main）先落在 `400c1f36` 基线上的，本次合并时**重放到 77488682 基线**，
  不是文本合并。三条上游一旦各自合并，按 `BACKPORTS-20261128.md` §六逐条移除。
- **#383（`execute` + `solution` 并存静默终止）** 属 A1 协议层，已在 TS 侧（`a1-protocol.ts` / `a1-loop.ts`）落地，
  与本次 Python 增量无关，不动。
- **`melting_temperature` 简并碱基**等既有静默错**上游未修**，本次不发明补丁；记在
  `docs/biomni-parity/UPSTREAM-GA-FOLLOWUPS-20261128.md` 一类的跟进清单里。
- 开放 PR 共 **78 个**（2026-11-29 用 `state=open&per_page=100` 全量核对；此前文档里的「7 个」是
  `per_page=8` 的取样偏差），除 #379/#385 外本轮一个都不碰。
- **两份"跑过"的证据文件故意不改**，手改就等于伪造：
  - `config/biomni/controller-probe/source-files.json` + `wheel-manifest.json` 仍描述 `400c1f36` 的
    controller probe（`scripts/a1_run_controller_probe.py` 会拿 `files.json` 与它逐字节比对）。重抓需要
    docker + 对应 wheel，属发布侧动作。
  - `data/biomni-tools/tool-oracle-receipts.json` 的 `upstreamModuleSha256` 仍记旧值 → 按现行判定，
    55 条 receipt 全部变 stale（生成器的 `oracleReceiptsStale` 会从 0 变 55）。需要在 oracle 运行时上
    重录，本次不动。
- 因此 `data/biomni-tools/tool-matrix.json` **只同步了 `inventoryVersionHash`**（`tests/biomni-tool-matrix.test.ts:209`
  锁定的那一项），没有整份重生成：本机重生成会把 `runnable 55→0`、`validated 28→0`、
  `oracleReceiptsStale 0→55`、`testReferenced 6→10` 一起写进去，那是"本机没有 receipt 环境"的生成漂移，
  不是上游变化。矩阵里的 `validated` 到重录 receipt 之前属于**过期声明**，别拿它当执行证据。

---

## 七、下次同步的固定动作（照抄即可）

1. `git ls-remote https://github.com/snap-stanford/Biomni refs/heads/main` 对 pin。
2. 拉两个 tarball（`codeload.github.com/.../tar.gz/<sha>`），按 `files` 表逐文件比 sha256，**只信哈希不信文件名**。
3. 新 pin 的 blob 落地 → 重放 `localPatches` → `git diff` 确认"相对上游只剩 localPatches、相对旧文件只剩上游增量"。
4. 重算 `treeSha256`（配方见 §三），更新 `UPSTREAM.lock.json`、`UPSTREAM-SOURCE.txt`、`inventory.json`。
5. `python scripts/sync-official-biomni-source.py`（**必须**，否则 `test_official_source_projection` 红）。
6. 跑 §五 四条命令 + `test_upstream_source_sync.py`。
