# 源码复用逐函数映射（2026-11-27）

- 目标：给出「哪里能直接复用 Stanford Biomni 上游、哪里必须适配」的**逐 commit、逐文件、逐函数**对照。
- 基线：本工作树 `E:/Temp/bioagent-ledger`（`origin/main = 17806d66`），只读操作，未改 `src/`、未改代码。
- 上游：`snap-stanford/Biomni`，两份本地快照都是 `400c1f36`，公开上游现为 `77488682`。
- 本文不报任何单一百分比，只报四类计数（直接复用 / 需适配 / 我们已有等价 / 我们缺失）。

---

## 一、手上有什么（取证）

### 1.1 快照 A：`upstream/biomni/`（**不是 git 仓库**）

`upstream/biomni/UPSTREAM-SOURCE.txt` 明文：

```
Canonical repository: https://github.com/snap-stanford/Biomni
Default branch (copied): main
Commit SHA (copied): 400c1f366b96a35ca253e13c9b06c5076af41d65
Commit date: 2026-01-15T04:23:42Z
Copied on: 2026-09-14
```

因此 **`git -C upstream/biomni log` 读到的是外层 BioAgent 仓库**，不是上游。实测：

```
$ git -C upstream/biomni rev-parse --show-toplevel
E:/Temp/bioagent-ledger
$ ls -d upstream/biomni/.git
ls: cannot access 'upstream/biomni/.git': No such file or directory
$ git log --oneline -1        # 在 upstream/biomni 目录内执行
17806d66 Merge pull request #744 from lcviovoiv-bot/feat/swarm-fifth-panel
```

结论：**无法在本地 `git fetch`/`git diff` 上游**。`upstream/biomni` 只是 vendored 目录，没有上游历史与对象。

### 1.2 快照 B：`docs/biomni-rebuild/rea-20261020/05_源码与平台内容/01_开源Biomni源码/Biomni-main/`

同名文件的哈希与快照 A 完全一致，说明**不是更新的版本**，而是同一份 `400c1f36` 的另一份拷贝：

```
$ sha256sum upstream/biomni/biomni/tool/database.py \
            docs/biomni-rebuild/rea-20261020/05_源码与平台内容/01_开源Biomni源码/Biomni-main/biomni/tool/database.py
7c0f8f000176e0d6f8b9ec956b01f8e8012a6079077e793eff6543106517f8e8  (两份相同)
$ cat .../Biomni-main/biomni/version.py
__version__ = "0.0.8"
```

### 1.3 本地也没有上游 git 对象（已实测）

```
$ git cat-file -e 400c1f366b96a35ca253e13c9b06c5076af41d65
fatal: remote error: upload-pack: not our ref 400c1f366b96a35ca253e13c9b06c5076af41d65
$ git cat-file -e 77488682
fatal: Not a valid object name 77488682
```

原因：本仓库是对 `lcviovoiv-bot/bioagent` 的 partial clone（`blob:none`），不包含 `snap-stanford/Biomni` 的对象。

### 1.4 拿到 `77488682` 的路径：GitHub compare API（成功）

```
$ gh api repos/snap-stanford/Biomni/compare/400c1f366b96a35ca253e13c9b06c5076af41d65...77488682 \
    --jq '{status:.status,ahead_by:.ahead_by,total_commits:.total_commits,files:[.files[]|{filename,status,additions,deletions}]}'
{"ahead_by":4,"total_commits":4,"status":"ahead","files":[
  {"additions":19,"changes":20,"deletions":1,"filename":"biomni/tool/database.py","status":"modified"},
  {"additions":3,"changes":6,"deletions":3,"filename":"biomni/tool/pharmacology.py","status":"modified"},
  {"additions":60,"changes":60,"deletions":0,"filename":"tests/test_fda_outcome_statistics.py","status":"added"},
  {"additions":60,"changes":60,"deletions":0,"filename":"tests/test_openfda_direct_parameters.py","status":"added"}]}
```

即 lead 转述的「4 commit / 4 文件」**核实为真**。完整 patch 已取（`gh api ...compare/...`，37,360 字节），下文逐 hunk 引用。

---

## 二、上游 4 个 commit（逐 commit 取证）

| # | SHA | 日期 | 标题 | 触及文件 | parent |
|---:|---|---|---|---|---|
| 1 | `54db2751` | 2026-11-14T03:17:39Z | FIX: count FDA serious outcomes from report-level seriousness flags | `biomni/tool/pharmacology.py` (+3/-3)、`tests/test_fda_outcome_statistics.py` (新增 60) | `400c1f36` |
| 2 | `768a136b` | 2026-11-14T03:17:40Z | FIX: query_openfda sends search, sort, count and skip parameters | `biomni/tool/database.py` (+19/-1)、`tests/test_openfda_direct_parameters.py` (新增 60) | `400c1f36` |
| 3 | `a8b5f348` | 2026-11-16T15:20:16Z | Merge PR #372 `rpinho/fix-fda-outcome-flags` | 同 #1 | `400c1f36` + `54db2751` |
| 4 | `77488682` | 2026-11-16T15:20:25Z | Merge PR #373 `rpinho/fix-openfda-direct-params` | 同 #2 | `a8b5f348` + `768a136b` |

取证命令（逐 commit）：

```bash
for s in 54db2751 768a136b a8b5f348 77488682; do
  gh api repos/snap-stanford/Biomni/commits/$s \
    --jq '{msg:(.commit.message|split("\n")[0]), files:[.files[]|{filename,status,additions,deletions}], parents:[.parents[].sha[0:8]]}'
done
```

`a8b5f348`/`77488682` 是合并提交，文件集与各自的分支提交一致，无额外改动。

---

## 三、逐文件、逐函数映射

判定四类：

- **直接复用**：上游该函数可直接拷入，无需改调用约定
- **需适配**：逻辑可照搬，但入参/依赖/错误契约要改
- **我们已有等价**：我方已有同语义实现（无论写法是否相同）
- **我们缺失**：我方没有该实现

### 3.1 `biomni/tool/database.py` → `query_openfda`（commit `768a136b`）

| 项 | 内容 |
|---|---|
| 上游改动点 | `query_openfda()` 末尾，`400c1f36` 的 `api_result = _query_rest_api(endpoint=endpoint, method="GET", description=description)`（快照行 `upstream/biomni/biomni/tool/database.py:2643`）改为先构造 `params` 字典，再把 `params=params` 传给 `_query_rest_api` |
| 上游函数 | `query_openfda(prompt=None, endpoint=None, max_results=100, verbose=True, search_params=None, sort_params=None, count_params=None, skip_results=0)`（`database.py:2530-2539`） |
| 上游 helper | `_query_rest_api(endpoint, method="GET", params=None, ...)`（`database.py:111`）——**`params` 形参早就存在**，缺的只是 `query_openfda` 没把值传下去 |
| 映射到 BioAgent | **无对应实现**。`services/biomni-worker/offline_tools.py` 里没有 `query_openfda`（`grep -n query_openfda services/biomni-worker/offline_tools.py` 无输出）；运行时登记表把它标成不可运行：`data/biomni-tools/tool-runtime-matrix.json:1454` → `"blocked": true, "reasons": ["network_unverified","not_registered"], "registered": false` |
| 判定 | **我们缺失**（上游已修） |
| 依赖 | `requests`、`os`、`pickle`（`prompt` 分支读 `schema_db/openfda.pkl`）；`json`（新代码用于 `json.dumps` 转义，模块已 import） |
| 上游测试 | `tests/test_openfda_direct_parameters.py`（新增 60 行）：`test_documented_drug_search`、`test_list_terms_and_multiple_fields`、`test_documented_count_query`、`test_sort_and_pagination`、`test_no_options_preserves_default_query`、`test_full_url_with_existing_search_is_preserved`。全部 mock `requests.sessions.Session.request`，不联网 |
| 若复用要适配什么 | ① 我们的 worker 走离线 fail-closed 模型（`services/biomni-worker/offline_tools.py:717` `_make_module_import_fail_closed`），联网工具默认拒绝；② 工具面登记 `src/lib/pipelines/upstream-map.ts:215` 写的是 `shipped: true`，与运行时 `blocked` **矛盾**（见第六节）；③ 直接搬函数必须同时搬 `_query_rest_api` 或改成本仓的 HTTP 封装 |

### 3.2 `biomni/tool/pharmacology.py` → `_generate_fda_statistics`（commit `54db2751`）

| 项 | 内容 |
|---|---|
| 上游改动点 | `_generate_fda_statistics()` 内三处判断：`result.get("patient",{}).get("patientdeath")` → `result.get("seriousnessdeath") == "1"`；`patientlifethreatening` → `seriousnesslifethreatening`；`patienthospitalization` → `seriousnesshospitalization`（快照行 `upstream/biomni/biomni/tool/pharmacology.py:3843,3846,3849`） |
| 上游函数 | `_generate_fda_statistics(response_data: dict) -> dict`（`pharmacology.py:3812-3867`），被 `query_fda_adverse_events()`（`pharmacology.py:4061`）在 `:3877` 调用 |
| 映射到 BioAgent | **无对应实现**。`offline_tools.py` 无 `query_fda_adverse_events`、无 `_generate_fda_statistics`；运行时登记表：`data/biomni-tools/tool-runtime-matrix.json:4521` → `"blocked": true, "reasons": ["not_registered"], "network": false, "registered": false` |
| 判定 | **我们缺失**（上游已修） |
| 依赖 | 纯 Python 字典/列表处理，无第三方依赖（`query_fda_adverse_events` 外层用 `requests`，但 `_generate_fda_statistics` 本身不联网） |
| 上游测试 | `tests/test_fda_outcome_statistics.py`（新增 60 行）：`test_public_summary_includes_all_three_outcomes`（3 条报告各带一个 report-level 标志，断言 `- Deaths: 1 (33.3%)` 等三行）、`test_missing_flags_do_not_count`（空报告/`serious:"2"` 时三项均为 0）、`test_counts_reports_rather_than_reactions`（一条报告多个 reaction 仍只计 1） |
| 静默错的性质 | 这是**统计口径错**，不是崩溃：`patientdeath` 等病人级字段 openFDA 报告里几乎不出现，导致「严重结局」被系统性低估；上游测试用 `seriousness*` 字段直接锁死口径 |
| 若复用要适配什么 | 该函数是纯函数，**可直接复用**（含其 3 个测试）；但 `query_fda_adverse_events` 外层要拉 `https://api.fda.gov`，与我们的离线 fail-closed 策略冲突，需先决定「这类联网工具在 worker 里是否允许」 |

### 3.3 两个新增测试文件的映射

| 上游文件 | 我方对应 | 判定 | 说明 |
|---|---|---|---|
| `tests/test_fda_outcome_statistics.py` | 无对应用例。`services/biomni-worker/test_offline_tools.py` 里出现 `fda` 的地方只有两条**别的**工具的 fail-closed 断言：`analyze_fda_safety_signals`、`check_fda_drug_recalls`（`test_offline_tools.py:1386` 的 `NETWORK_NAMES`、`:1441-1442` 的 `test_network_entries_refuse_before_any_request`）；**没有** `query_fda_adverse_events` / `_generate_fda_statistics` 的任何断言 | **我们缺失** | 这两个名字连「联网工具 fail-closed 名单」都没进，说明不是「实现了但没测」，而是**根本没登记** |
| `tests/test_openfda_direct_parameters.py` | 无对应用例（同上，`query_openfda` 不在 `NETWORK_NAMES`） | **我们缺失** | 同上 |

### 3.4 三处静默错之外：`melting_temperature` 的简并碱基差异（**不在 4 commit 内**，属既有差异）

lead 转述的第三处「`melting_temperature` 遇简并碱基上游抛 `ValueError` 而我方静默返回」，本轮**独立复核为真**，但它**不属于** `400c1f36→77488682` 的 diff（那两个 commit 只动 FDA/openFDA），是本仓移植时的语义漂移：

| 项 | 上游 | 我方 |
|---|---|---|
| 位置 | `biomni/tool/molecular_biology.py:1326` `tm = mt.Tm_Wallace(candidate)`（在 `design_primer` 内） | `services/biomni-worker/offline_tools.py:1589` `tm = melting_temperature(candidate)`；helper 在 `:1055-1057` |
| 实现 | Biopython `MeltingTemp.Tm_Wallace(seq, check=True, strict=True)`：遇到 `B,D,H,K,M,N,R,V,Y` 抛 `ValueError("ambiguous bases ... not allowed when strict=True")` | `2*(A+T) + 4*(G+C)`，只数四个明确碱基，其余字符**静默忽略** |
| 实测 | `python -c` 调 `mt.Tm_Wallace("ACGTNNNACGTACGTACGTAC")` → `ValueError: ambiguous bases B, D, H, K, M, N, R, V, Y not allowed when strict=True` | 同序列 → `54.0` |
| 影响 | 用户传含 `N` 的序列时，上游 `design_primer` 直接报错（可见失败）；我方返回一个「看起来正常」的 Tm，可能选出含简并碱基的引物 | 同上 |
| 客观条件 | 本机 Biopython `1.88`（`python -c "import Bio;print(Bio.__version__)"` → `1.88`）；上游环境显式钉 `biopython=1.85`（`upstream/biomni/biomni_env/fixed_env.yml:29`），`bio_env.yml:20` 只写 `biopython` 不锁版本。`pyproject.toml` 的 dependencies 里**没有** biopython（`grep -i biopython upstream/biomni/pyproject.toml` 无命中），版本约束来自 conda env 文件 | 同左 |
| 建议判定 | **需适配**：要么在 `offline_tools.melting_temperature` 加 `strict` 语义（含简并碱基抛错），要么在 `design_primer` 入口显式拒绝简并输入并给出可读错误。**不要**保持静默 |

---

## 四、复用判定汇总（四类计数，不给单一总分）

| 判定 | 条数 | 明细 |
|---|---:|---|
| 直接复用 | 1 | `_generate_fda_statistics` 纯函数（`pharmacology.py:3812`） |
| 需适配 | 2 | `query_openfda`（要接 HTTP 封装 + 联网策略）、`melting_temperature` 简并语义（`offline_tools.py:1055`） |
| 我们已有等价 | 0 | 本轮 4 commit 触及的函数，我方均无同语义实现 |
| 我们缺失 | 3 | `query_openfda`、`query_fda_adverse_events`、两个上游测试文件对应的验证面（合并计 1 条：无 FDA/openFDA 测试） |

> 两类判定不是两把互斥的尺子：**「直接复用 / 需适配」说的是「若要搬，怎么搬」**，**「我们已有等价 / 我们缺失」说的是「现在有没有」**。
> 所以 `_generate_fda_statistics` 同时属于「可直接复用」与「我们缺失」——函数本身纯、可整段搬，但我方当前没有它（`tool-runtime-matrix.json:4521` `registered:false`）。

> 说明：这 4 类只覆盖「本轮 diff 触及的函数 + 已复核的 melting_temperature」，**不是**整个 Biomni 工具面的对齐度。

---

## 五、复用时会踩到的三个具体坑（均有据）

1. **`_query_rest_api` 已支持 `params`，但只有 `query_openfda` 没传**（`database.py:111` 形参 vs `:2643` 调用）。若照抄旧版 `query_openfda`，`search_params/sort_params/count_params/skip_results` 会被**静默丢弃**，搜一个药返回全部药——上游 commit message 原话：「a search for one drug returned reports about all drugs」。
2. **full URL 端点不能被 `params` 覆盖**：上游测试 `test_full_url_with_existing_search_is_preserved` 断言传入 `https://api.fda.gov/drug/event.json?search=serious:1&limit=5` 时，`params` 必须为空且 URL 原样。搬代码时若在 URL 拼接上「顺手统一」，会破坏这条契约。
3. **统计口径按「报告」不按「反应」**：`test_counts_reports_rather_than_reactions` 明确一条报告里两条 reaction 仍只 +1。我方若自己实现，容易按 reaction 累加。

---

## 六、顺带发现的内部矛盾（与复用直接相关）

`src/lib/pipelines/upstream-map.ts:163` 与 `:215` 把 `query_fda_adverse_events`、`query_openfda` 标为 `shipped: true`，
但运行时登记表 `data/biomni-tools/tool-runtime-matrix.json:1454,4521` 对两者都是 `blocked: true / registered: false`，
`services/biomni-worker/offline_tools.py` 里也没有实现。

这两处口径不一致会让人误以为「工具已上线、只是上游有 bug 要修」。实际是**我方没有这两个工具**，
上游的修复对我方当前行为**没有影响**；一旦决定落地这两个工具，应直接以 `77488682` 为基线，而不是先移植 `400c1f36` 再打补丁。

---

## 七、下一轮要跑的具体命令

```bash
# 1) 若要让本地能真正 git diff（需网络 + 独立 clone，勿污染本工作树）
git clone --filter=blob:none https://github.com/snap-stanford/Biomni E:/Temp/biomni-upstream
git -C E:/Temp/biomni-upstream fetch origin 400c1f366b96a35ca253e13c9b06c5076af41d65 77488682
git -C E:/Temp/biomni-upstream diff --stat 400c1f36..77488682
git -C E:/Temp/biomni-upstream show 54db2751 -- biomni/tool/pharmacology.py
git -C E:/Temp/biomni-upstream show 768a136b -- biomni/tool/database.py

# 2) 若网络不可用，继续用 API（本轮已验证可用）
gh api repos/snap-stanford/Biomni/compare/400c1f36...77488682 > /tmp/compare.json

# 3) 复核我方是否仍无这两个工具
grep -rn "def query_openfda\|def query_fda_adverse_events\|def _generate_fda_statistics" services/biomni-worker/

# 4) 复核简并碱基行为
python -c "import sys;sys.path.insert(0,'services/biomni-worker');import offline_tools as o;print(o.melting_temperature('ACGTNNNACGT'))"
```

---

## 八、本轮未取证

1. **上游 `77488682` 之后是否还有新提交**：只取到 `77488682` 这一个终点，未查 `main` 最新 HEAD。`gh api repos/snap-stanford/Biomni/commits?per_page=1` 未跑。
2. **上游 `query_openfda` 的 `prompt` 分支（LLM 生成 URL）是否也受本次修复影响**：diff 只改 `api_result` 调用点，`prompt` 分支的 `full_url` 拼接未逐一走查。
3. **Biopython `Tm_Wallace` 在其它版本下的行为**：只实测本机 `1.88`；上游钉的是 `biopython=1.85`（`biomni_env/fixed_env.yml:29`），未在 1.85 下复跑该断言（`strict=True` 抛 ValueError 的代码在 1.85 已存在，但未实测）。
4. **`query_fda_adverse_events` 完整函数体**：只读了 `_generate_fda_statistics` 与被调用点 `:3877`，未逐行读 `:4061-…` 的全部实现，因此「除统计外是否还有其它 bug」未取证。
5. **我方 worker 是否允许联网工具**：只看到 `blocked/network_unverified` 的登记事实，未读完整的网络策略代码路径（`services/biomni-worker/a1_control_adapter.py` 等未逐行读）。
