# Biomni 上游补丁回填记录（2026-11-28）

> **2026-11-29 更新**：上游 `main` 已前进到 `77488682`，vendored 快照随之重同步，本文的 `treeSha256`
> 锚点（`7cddddea…` @400c1f36）与 §四 的哈希值已被 `INCREMENT-20261129.md` 取代；**两条回填本身仍在**
> （`localPatches` 仍记 #379/#385，只是 `upstream` 指向改成了 77488682），§六 的移除条件不变。

状态：**生效**。范围仅限 `upstream/biomni/biomni/tool/database.py` 的两个函数。
本文行号均为**当前 vendored 文件**行号；重新同步上游后会漂移，以函数名 + `localPatches` 为准。

---

## 一、上游基线

| 项 | 值 |
|---|---|
| 仓库 | `https://github.com/snap-stanford/Biomni`（branch `main`） |
| 提交 | `400c1f366b96a35ca253e13c9b06c5076af41d65`（2026-01-15T04:23:42Z） |
| 版本 | `biomni/version.py` = `0.0.8` |
| 落地副本 | `upstream/biomni/`，来源记录见 `upstream/biomni/UPSTREAM-SOURCE.txt` |
| 锁文件 | `services/biomni-worker/SOURCE.lock.json` |

`SOURCE.lock.json` 的 `treeSha256`（`7cddddea…`）**只描述未打补丁的上游树**，不含下文任何本地改动。

---

## 二、两个未合并的上游 PR

| PR | 作者 | 标题 | 状态（2026-11-28 核验） | 上游 `database.py` 改动 | 本仓库落地位置 |
|---|---|---|---|---|---|
| [#379](https://github.com/snap-stanford/Biomni/pull/379) | `supmo668` | FIX: query_gnomad raised UnboundLocalError on both paths | `open`，`merged=false` | +6 / −5（PR 合计 +57/−5，含新增 `tests/test_gnomad_query.py`） | `database.py:2786-2789`、`:2836` |
| [#385](https://github.com/snap-stanford/Biomni/pull/385) | `chenyangsu` | query_monarch: send the query parameters the model returns | `open`，`merged=false` | +9 / −6（PR 合计 +70/−6，含新增 `tests/test_monarch_llm_params.py`） | `database.py:2499`、`:2513`、`:2517-2522`、`:2524` |

### 2.1 #379 — `query_gnomad`

原缺陷，两条文档化路径**都**在发出请求前失败：

- 直连路径 `query_gnomad(gene_symbol="BRCA1")`：`gnomad_schema` 只在 prompt 分支内加载，`else` 分支
  `gnomad_schema.replace(...)` 抛 `UnboundLocalError: cannot access local variable 'gnomad_schema'`。
- prompt 路径：该分支从未给 `description` 赋值，`_query_rest_api(..., description=description)` 抛
  `UnboundLocalError: cannot access local variable 'description'`。

本地落地：

- `database.py:2786-2789` 把 `schema_db/gnomad.pkl` 的加载提到两个分支之前（两条路径共用模板）；
- `database.py:2836` 在 prompt 分支补 `description = f"Query gnomAD: {prompt}"`；
- 直连分支的 `description`（`:2838`）与 `BRCA1` → `gene_symbol` 替换（`:2840`）为上游原有逻辑，未改。

### 2.2 #385 — `query_monarch`

`query_monarch` 的 system prompt 要求模型返回 `{endpoint, url, params}` 三段，但代码只读 `url`，
模型给的 `params` 全部被丢弃。缺陷来自上游 `019f99a`（把旧 `full_url` 拆成 `url` + `params` 却仍只读 `url`）。

后果是**静默错误**：`q=marfan&category=biolink:Disease` 被发成 `/search?limit=2`，线上返回 1,982,520 个实体中的
前 2 条，HTTP 200、`success=True`，agent 会拿无关结果继续推理（PR #385 描述里实测返回 Ehlers-Danlos / Fanconi，
修复后才返回 MONDO:0017310 / MONDO:0007947）。

本地落地（仅 prompt 路径生效）：

- `database.py:2499` `params = query_info.get("params") or {}`（模型参数透传）；
- `database.py:2513` 直连 endpoint 路径显式 `params = {}`；
- `database.py:2517-2522` 仅当 `"limit" not in params` 时才往 URL 追加 `max_results`；
- `database.py:2524` `_query_rest_api(..., params=params, ...)`。

直连 endpoint 路径的 URL 拼接行为与上游一致（仍补 `?limit=2`）。

---

## 三、为什么不能等上游

1. **main 至今仍坏**。2026-11-28 直接拉取 `raw.githubusercontent.com/snap-stanford/Biomni/main/biomni/tool/database.py`：
   `query_monarch` 的调用仍为 `_query_rest_api(endpoint=endpoint, method="GET", description=description)`（无 `params=`）；
   `query_gnomad` 仍在 `if prompt and not gene_symbol:` **分支内**加载 `gnomad.pkl`。两个 PR 均 `open` / `merged=false`。
2. **失败形态不同，严重性都够**：gnomAD 是硬崩溃（两个入口全不可用）；Monarch 是静默返回错误结果
   （HTTP 200 + `success=True`），后者不会触发任何告警，也不会被 agent 的重试逻辑发现。
3. **vendored 树就是运行时真源**。worker 从 `upstream/biomni/` 取代码（`SOURCE.lock.json` 锁 hash、
   `reviewed_tool.py` 按名提取执行），不是只读参考副本。上游不修，这里就是坏的。

---

## 四、provenance 影响

- 打补丁后 `biomni/tool/database.py` 的 sha256 变为
  `4a05812c37f92df3beb30a2c4c892e70b7f206a18e96fafd7c3a13332128cbbc`，已写入 `files` 表。
- `treeSha256` **故意保持**上游 `400c1f36` 未打补丁的值：它是"与上游对齐"的锚点，重算成含补丁的树会让
  对齐关系不可判定。真正的偏移记录是 `localPatches`（两条，各带 `backport` PR 号、`sha256`、`summary`），
  外加 `treeSha256Scope` 一行说明。
- 因此：**文件 hash 与 upstream/main 不同是预期**。审计/同步时先读 `localPatches` 再比 hash，
  只比 `treeSha256` 会误判为"漂移"。
- 语义即 `上游树(treeSha256) + 已知偏移(localPatches)`。任何新补丁都必须同时追加 `localPatches` 条目并更新
  `files` 表 hash，否则 `test_database_backports.py` 的 lock 用例会红。

---

## 五、验证方式

测试：`services/biomni-worker/test_database_backports.py`（6 个用例，**仅标准库**）。

不 `import biomni.tool.database`（本机无 `requests`/`Bio`/`langchain_core`），而是用 `ast` 从上游源码按名提取
`query_gnomad`/`query_monarch` 两个顶层函数，注入最小命名空间（真实 `os`/`pickle`、`__file__` 指向真实文件以解析
`schema_db/*.pkl`，并 stub `_query_rest_api`/`_query_llm_for_api`/`_format_query_results`）。命名空间里没有
`requests`，所以直连用例跑通本身就证明没有旁路网络。

```bash
python -m unittest discover -s services/biomni-worker -p "test_database_backports.py" -v
```

覆盖：gnomAD 直连（POST、URL、`gene_symbol: "TP53"`、无 `BRCA1`、description）、gnomAD prompt 的 description；
Monarch 模型 `params` 透传 + `limit` 追加、模型自带 `limit` 不重复追加、直连 endpoint 补默认 limit；
以及 lock sha256（LF 归一化）+ `localPatches` 的 PR 号/同 hash 一致性。

**反向验证（2026-11-28 实测，随后完整恢复）**

| 注入的回归 | 红的表现 |
|---|---|
| 把 gnomAD 的 pkl 加载挪回 prompt 分支内 | gnomAD 直连用例 `ERROR`：`UnboundLocalError: cannot access local variable 'gnomad_schema'`；lock 用例 `FAIL`（hash 变为 `f53979eb…`） |
| 去掉 monarch 调用的 `params=params` | 3 条 monarch 用例 `FAIL`：`AssertionError: 'params' not found in {…}`；lock 用例 `FAIL`（hash 变为 `d22d5c04…`） |

恢复后：`git diff --stat -- upstream/biomni/biomni/tool/database.py` = `1 file changed, 15 insertions(+), 11 deletions(-)`，
文件 sha256 回到 `4a05812c…`，6/6 用例 `OK`。

---

## 六、移除条件

当 #379 或 #385 被合入上游 `main` 后，按 PR 逐条移除，**不要整块清空**：

1. 重跑 vendored 同步，把新 commit 作为基线（更新 `UPSTREAM-SOURCE.txt`、`treeSha256`、`files` 表）。
2. 若新基线已含**等价修复**：从 `localPatches` 删除该 PR 对应条目，不再单独打补丁。
3. 若上游用**不同实现**修同一缺陷：先跑本测试文件确认 6 条行为断言全绿（断言的是行为，不是实现），
   通过后再删该条目。
4. 两条都合并后：`localPatches` 应为空数组（或删除该字段），`treeSha256` 与 `main` 一致，
   此时 `database.py` 不应有任何本地改动。

触发信号：重新同步后本测试全绿、且 `git diff` 对 `upstream/biomni/biomni/tool/database.py` 为空 → 可安全清空
`localPatches`。反之，若同步后测试红、或 `localPatches` 与文件 hash 不一致，说明补丁在同步中丢失，必须补回。
