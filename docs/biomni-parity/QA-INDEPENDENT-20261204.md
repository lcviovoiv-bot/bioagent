# QA 独立回归：BIOMNI_COMMERCIAL_MODE 软件库 parity 缺口

**结论：PASS-WITH-NITS** —— 缺口已真实闭合（不是只改摘要数字），上游差集逐条复核通过；发现 4 条 NIT，无阻断缺陷。

> 本文由 QA（严过关）独立执行：只读源码、只跑测试、只写报告。**未修改任何 `src/`、`tests/` 文件**，
> 未触碰 `toolchain-integrations.ts` / `registry.ts` / `tool-matrix.json` / `upstream_bridge.py` /
> `biomni-upstream-probe.py`，未执行 `git commit/checkout/stash`。验证用的两个临时脚本
> （`scripts/tmp-qa-retrieval.ts`、`scripts/tmp-qa-bool.ts`）跑完已删除（`ls scripts/tmp-qa*` 无残留）。
> 工程师自述仅作对照，所有数字均为本人重算。

---

## 1. 基线

| 项 | 值 |
| --- | --- |
| 仓库 | `D:/bioagent-ops/repo`（bioagent） |
| git HEAD | `2f25e609433b21362594b2f6e2ff69c2d48b3a1b`（2026-12-04 21:37:42 +0800，Merge PR #823 feat/flag-truth） |
| 检查时刻 | 2026-12-04 16:24 UTC / 2026-12-05 00:24 +0800 |
| 工作树状态 | **脏**：16 个已改文件 + 11 个未跟踪文件（另一进程同时在写本仓库）——见 §6「基线稳定性」 |
| Node / 运行器 | Node v22.23.4；`node_modules/.bin` 不存在，改用 `node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1`（等价于 `package.json` 的 `test` 脚本去掉 `cross-env`，环境变量用 shell 前缀给） |
| 前置 | 已执行 `node node_modules/tsx/dist/cli.mjs scripts/prisma-generate-windows.ts` → 成功生成 Prisma Client v5.22.0 |

### 被测文件 sha256

| 文件 | sha256 |
| --- | --- |
| `src/lib/agent/biomni/software-commercial-exclusions.json` | `7d7e985b0bc6f2ecac41d3ea57a2774329cef5ab7470f892f18d99286e90c253` |
| `src/lib/agent/biomni/data-lake-commercial-exclusions.json` | `1e447e2de911aaa36d64b6590d9bd74ccce52ca1ae2eb13075d2b5b9da3943ca` |
| `src/lib/agent/biomni/resource-retriever.ts` | `ee739cfbaef05b90d7c0372b1dd84830a7e5011b2fc03a2e30d79a41d43540fb` |
| `src/lib/agent/biomni/data-lake.ts` | `bc6604fbd29b329a03692a29310831479d863312d7d2273f487fee345d84339f` |
| `src/lib/agent/biomni/upstream-config.ts` | `a1fd9b63c1fbd56ff85d8f8eba6776d591e90979499445a66a677a2e5c874345` |
| `data/biomni-retrieval/software.json` | `30cd67eb8bc3e54f6899ca6c860e1ee8e62684f5b24c0f6204e1d3a0bf532ff5` |
| `src/lib/agent/biomni/data-lake-catalog.json` | `e458bc8aeb39f5cdc83d61d6e140cdac2205ec6f017acdd16382c34c1c9e2584` |
| `upstream/biomni/biomni/env_desc.py` | `5e1ff01780eaa936088d4c149fa9eba4df5206aec9183f8c974127c0cbefa6b2` |
| `upstream/biomni/biomni/env_desc_cm.py` | `3d64e48e5c164ff1c634d3255018993f570fc92c62928233d87edc5cc3333f71` |
| `tests/biomni-commercial-software.test.ts` | `4548566efca799b0d3aabc4bd1a2788790f658c5512dc266e742e03411618bba` |
| `tests/biomni-data-lake.test.ts` | `ae8b4f76af0c79aacbf36810a9b6c64d7573884a48e784fb5bc2d829037de260` |
| `tests/biomni-upstream-config.test.ts` | `81842dddfeb2a640926ec415174a03fab5b563b834af0da343a7cb828099dc42` |
| `tests/biomni-upstream-config-wiring.test.ts` | `9f29fad07993f5bd370e43e48fbced124edade09aa41034e110070132e359b23` |

交叉印证：`upstream/biomni/biomni/env_desc.py` / `env_desc_cm.py` 的 sha256 与
`services/biomni-worker/SOURCE.lock.json` 第 19/20 行登记的哈希**逐字一致**，说明本次复核读到的
上游文本就是被锁定的那一份，不存在"读错副本"。

---

## 2. 逐项结论表（自述值 vs 实测值）

运行方式与 `package.json#test` 等价，单进程串行（`--test-concurrency=1`）。

| 断言组 | 测试文件 | 自述 | 实测 | 判定 |
| --- | --- | --- | --- | --- |
| 软件库开关（新增） | `tests/biomni-commercial-software.test.ts` | 10/10 | **10 pass / 0 fail**（3 suites，1.45s） | ✔ 一致 |
| wiring（数据湖 76/41 + 生效 81/45） | `tests/biomni-upstream-config-wiring.test.ts` | 7/7 | **7 pass / 0 fail**（3 suites，2.20s） | ✔ 一致 |
| 数据湖 | `tests/biomni-data-lake.test.ts` | 7/7 | **8 pass / 0 fail**（1 suite，6.12s） | ⚠ 数字不符（多 1，见 NIT-1） |
| 上游配置 | `tests/biomni-upstream-config.test.ts` | 9/9 | **9 pass / 0 fail**（2 suites，1.44s） | ✔ 一致 |
| 追加回归（非任务要求，retriever 相邻面） | `tests/biomni-toolchain.test.ts` + `tests/resource-retriever-toolchain.test.ts` | — | **24 pass / 0 fail**（3 suites，3.02s） | ✔ 无回归 |

**四组合计实测 34 pass / 0 fail。** 第 3 组实测 8 而非 7：该文件当前多一条
`registers the toolchain data/service assets as honest platform supplement entries`
（`git diff` 显示该文件 +23 行、由并行的另一进程加入，属数据湖平台补充项，与本缺口无关且通过）。
自述的 7/7 是加入这条之前的旧数，属汇报陈旧，不是测试失败。

### 关键断言逐条复核（软件库组）

| 断言 | 实测 |
| --- | --- |
| 关：`biomniSoftwareCatalog({}).length === 113` | 113 ✔ |
| 关：清单中仍含 `PyLabRobot`、`nnunet` | 两条均在 ✔ |
| 开：`length === 111` | 111 ✔ |
| 开：两条均被排除；`DESeq2`、`scanpy` 存活 | ✔ |
| 大小写敏感：开启后无 `pylabrobot` | ✔（过滤用精确 `Set.has`，未小写化） |
| 不把全量固化成模块常量：同进程内 OFF→ON→OFF 得 113→111→113 | ✔（`biomniSoftwareCatalog` 每次按传入 env 现算） |
| 摘要跟随开关：`软件 113` / `软件 111` | ✔ |

---

## 3. "接到检索而不只是摘要数字" 独立验证（本人脚本，已删除）

命令（两次运行，一次 `process.env` 不带开关、一次带 `BIOMNI_COMMERCIAL_MODE=true`）：

```bash
NODE_ENV=test BIOMNI_TEST_MODE=1 node node_modules/tsx/dist/cli.mjs \
  --import ./scripts/test-env.ts scripts/tmp-qa-retrieval.ts
```

直接调 `retrieveResources(query, { env, limit: 50 })`（`limit: 50` 为避开默认 8 条截断），
不经过 `resourceIndexSummary`：

| query | 关（env=`{}`）software 命中 | 开（env=ON）software 命中 | 候选数变化 |
| --- | --- | --- | --- |
| `nnunet` | `[nnunet]` (1) | `[]` (0) | −1 |
| `PyLabRobot` | `[PyLabRobot]` (1) | `[]` (0) | −1 |
| `robot` | `[PyLabRobot]` (1) | `[]` (0) | −1 |
| `liquid handling robot` | `[PyLabRobot, tskit, anndata]` (3) | `[tskit, anndata]` (2) | −1 |
| `medical image segmentation` | `[nnunet, cellpose, scikit-image, lazyslide, opencv-python, trackpy]` (6) | 同上去掉 `nnunet` (5) | −1 |
| `nnunet PyLabRobot` | `[nnunet, PyLabRobot]` (2) | `[]` (0) | **−2** |
| `robot segmentation` | `[PyLabRobot, cellpose, nnunet]` (3) | `[cellpose]` (1) | **−2** |

结论：
1. **开关真的改检索输出**，不是只改摘要里的一个数：同一 query 在关时命中、开时不命中，
   且 `liquid handling robot` / `medical image segmentation` 说明"不是把整个 software 源掐掉"
   （其余合规软件仍在）。
2. **候选数正好下降 2**：单 token 查询只命中被排除项中的一个（delta 1），
   同时喂两个被排除项的 id（`nnunet PyLabRobot`）得到 delta **2**，与差集大小一致。
3. 排序/顺序未受扰动：过滤是 `filter`，余下 111 条保持原有相对顺序。

### 数据湖侧（`retrieveResources` 是否覆盖数据湖）

| 场景 | `msigdb` | `ddinter` | `omim` | `BindingDB` | 结论 |
| --- | --- | --- | --- | --- | --- |
| 通过 `env` 注入开（`process.env` 不带开关） | 10（全保留） | 9（含补充项） | 1 | 1 | **delta 0**：`env` 注入对数据湖无效 |
| `process.env` 在进程启动前设为 `true` | 0 | 0 | 0 | 0 | 正确排除 |
| 目录计数（同一次运行） | `biomniUpstreamDataLakeCatalog` 76 → **41**；`biomniDataLakeCatalog`（含平台补充 5 条）81 → **45**；模块快照 `BIOMNI_DATA_LAKE_CATALOG` = 81（关）/ 45（开） | | | | 数字与上游一致 |

即：**生产路径（进程启动即读 `process.env`）数据湖 76→41 / 生效 81→45 正确且检索生效**；
但 `retrieveResources(q, {env})` / `resourceIndexSummary(env)` 的 `env` 形参**只作用于软件库**，
数据湖取的是 `data-lake.ts` 的模块级快照 → 见 NIT-2。这不构成本缺口（软件库）的缺陷。

---

## 4. 上游差集复核（判据的根本来源，本人重算）

方法：对两份上游文件做 Python `ast.parse` + `ast.literal_eval`（不 import、不依赖 biomni 运行时），
取 `library_content_dict` / `data_lake_dict` 的**键集合**做差集，再逐一比对 bioagent 侧 JSON。

```
== library_content_dict ==
 env_desc    : 113
 env_desc_cm : 111
 A-B count   : 2
 A-B sorted  : ['PyLabRobot', 'nnunet']
 B-A (extra) : []

== data_lake_dict ==
 env_desc    : 76
 env_desc_cm : 41
 A-B count   : 35
 B-A (extra) : []
```

逐条吻合性复核：

| 复核项 | 结果 |
| --- | --- |
| `data/biomni-retrieval/software.json` 条数 | **113**，无重复 id |
| software.json id 集合 == 上游 `library_content_dict` 键集合 | **True**（`only_sw=[]`，`only_up=[]`，逐字相同，含大小写） |
| `software-commercial-exclusions.json#excluded` == 上游差集 | **True**，恰为 `['PyLabRobot','nnunet']` |
| 两条 excluded 是否真实存在于 113 中、大小写一致 | 是（`ids.includes("PyLabRobot")`、`ids.includes("nnunet")` 均 true；无 `pylabrobot`/`NNUNet` 变体） |
| `data-lake-catalog.json` 条数 | **76**，id 集合 == 上游 `data_lake_dict` 键集合（**True**） |
| `data-lake-commercial-exclusions.json` 条数 | **36** |
| 36 − 上游差集 35 = ? | 恰 1 条：`ddinter_2.0_all_interactions.csv`（`data-lake-platform-supplement.json` 登记的平台归并项，理由为同属 DDInter 非商用许可） |
| 上游差集是否有遗漏（`updiff - dlexc`） | **空**，无遗漏 |
| 76 − 35 | **41**（与 `env_desc_cm.py` 实点数一致）；生效目录 81 − 36 = **45**（与 wiring 断言一致） |
| 差集是否只差"成员"、共同项内容有无改写 | 软件库 111 个共同键**值全同**（changed=0）；数据湖 41 个共同键**值全同**（changed=0）→ 上游只是"换一份成员清单"，用「排除集合」建模是忠实的，不存在同一 id 描述被改写却仍保留的隐藏差异 |

布尔口径复核（对上游 `biomni/config.py:67-68` 的 `os.getenv(...).lower() == "true"`）：

| 取值 | bioagent 计数 | 上游应否过滤 | 一致 |
| --- | --- | --- | --- |
| `true` / `TRUE` / `True` | 111 / 111 / 111 | 是 | ✔ |
| `1` / `yes` / `false` / `FALSE` / `""` | 113 | 否 | ✔ |
| `" true "`（两侧带空格） | **111** | **否**（上游不 trim，判定为 False） | ✘ 见 NIT-4 |

---

## 5. 缺陷 / NIT 清单

无阻断缺陷（无 "BUG"，无 FAIL 断言）。以下 4 条为 NIT，**均不影响本缺口的验收结论**。

### NIT-1｜测试条数自述陈旧（7/7 实为 8/8）

- **现象**：`tests/biomni-data-lake.test.ts` 实测 8 条通过，自述 7/7。多出的是
  `registers the toolchain data/service assets as honest platform supplement entries`。
- **复现**：见 §2 命令，输出 `# tests 8 / # pass 8 / # fail 0`；`git diff tests/biomni-data-lake.test.ts` 显示 +23 行。
- **影响**：仅汇报精度问题。若以自述数字做验收台账，会出现"期望 7、实得 8"的对不上账。
- **建议修法**：汇报里改为"数据湖组 8/8（本次并行改动追加了 supplement 断言）"，或在台账登记测试条数随文件变化。

### NIT-2｜`env` 形参只对软件库生效，数据湖走模块级快照 → 注入 env 时两源分裂

- **现象**：`retrieveResources(q, { env: { BIOMNI_COMMERCIAL_MODE: "true" } })` 在 `process.env`
  不带开关时，software 被过滤（111）而 dataLake 未过滤（仍 81，`msigdb` 10 条、`ddinter` 9 条全返回）；
  `resourceIndexSummary(env)` 同理会输出自相矛盾的一行：`数据湖 81、软件 111`。
- **复现**（本次已实测，脚本已删，可按下述最小复现重建）：
  ```bash
  # process.env 不带开关；显式注入 ON
  NODE_ENV=test BIOMNI_TEST_MODE=1 node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts \
    -e 'const m=require("./src/lib/agent/biomni/resource-retriever.ts");console.log(m.resourceIndexSummary({BIOMNI_COMMERCIAL_MODE:"true"}))'
  # 期望 数据湖 45、软件 111；实测 数据湖 81、软件 111
  ```
- **影响**：
  - 生产不受影响：两个真实调用点 `src/lib/agent/engine.ts:1860`、`src/lib/agent/research-resources.ts:34`
    **都不传 `env`**，software 与 dataLake 同取 `process.env`/启动时快照，口径一致；
    `resourceIndexSummary` 目前无生产调用点（仅测试用）。
  - 风险在于**语义与注释背离**：`data-lake.ts:70-72` 明确写"工具、检索、状态三处必须看到同一份结果，
    否则会出现检索推荐了被排除的数据集、工具却读不到的分裂"，而 `env` 注入路径恰好能造出这个分裂；
    另外快照在模块 import 时定死，任何"先 import、后 hydrate `.env`"的启动顺序（`scripts/test-env.ts`
    第 12 行注释描述的 Prisma 重新 hydrate `.env` 就是这种情形）都会让数据湖读到旧值。
- **建议修法**：`dataLakeEntries()` 改为 `biomniDataLakeCatalog(options?.env)`（去掉模块常量，
  与 `softwareEntries()` 对称）；`resourceIndexSummary` 的数据湖计数同样走该函数。
  仓库内已有同构实现（`biomniUpstreamDataLakeCatalog(env)` / `biomniDataLakeCatalog(env)`），改动是 2 行。

### NIT-3｜`source.sha` 记的是旧 pin（400c1f36），vendored 快照实为 77488682

- **现象**：`software-commercial-exclusions.json#source.sha`（及数据湖那份）= `400c1f366b96a35ca253e13c9b06c5076af41d65`；
  而 `upstream/biomni/UPSTREAM-SOURCE.txt` 写明快照已于 2026-11-29 重新同步到
  `77488682d7f687486742a19f5177a1ea37cfb698`，`services/biomni-worker/SOURCE.lock.json` 也以 `77488682` 为 pin。
- **影响**：溯源字段与"当前 vendored 快照"不对应；若有人拿 400c1f36 去 GitHub 复核，会拿到另一棵树。
  **实质数字不受影响**：本地两份文件的 sha256 与 `SOURCE.lock.json` 逐字一致，且本人从**本地快照**重算的差集
  就是 2 / 35（§4），说明结论对快照成立。另 `400c1f36` 是仓库多处沿用的既有记录
  （`a1-tool-catalog.ts`、`env-cli-tools.json`、`tool-oracle-receipts.json` 等 6 个文件），非本补丁独有。
- **建议修法**：`source` 增补 `snapshotSha: "77488682..."`（或把 `sha` 改为快照 pin，并在 note 里注明
  "`env_desc*.py` 在 400c1f36→77488682 之间无改动，差集相同"），与全仓同步时一并处理。

### NIT-4｜布尔解析比上游宽松（多了一次 trim）

- **现象**：`BIOMNI_COMMERCIAL_MODE=" true "` 时 bioagent 过滤（111），上游 `os.getenv().lower()=="true"`
  判 False（113）。`upstream-config.ts:93-104` 先 `trimmed()` 再 `upstreamBool()`。
- **影响**：实际部署几乎不可能出现带空格的值；且方向是"更宽容"，不会把商用模式误判为关（合规侧安全）。
  这是 `upstream-config` 的既有口径，非本次补丁引入（`tests/biomni-upstream-config.test.ts` 标题声称
  "follows upstream `lower() == \"true\"`"，严格讲差一个 trim）。
- **建议修法**：记录为已知偏差即可；若要严格 parity，`commercialMode` 单独用未 trim 的原值比较。

---

## 6. 基线稳定性说明

检查期间工作树处于**中间状态**（另一进程并行写同一仓库）：`git status --porcelain` 有 16 个已修改文件
（含 `resource-retriever.ts`、`data-lake.ts`、`upstream-config.ts`、`registry.ts`、`tool-matrix.json` 等）
与 11 个未跟踪文件（含本次被验的 `software-commercial-exclusions.json`、
`tests/biomni-commercial-software.test.ts`、`docs/biomni-parity/CONFIG-PARITY-20261204.md` 等）。

处理方式：以 §1 登记的 sha256 为**本次被测基线**；四组测试 + 追加回归共 5 次运行**全部一次通过、无编译失败**，
因此未触发"基线不稳定需重试"的情形。若并行进程在本文之后继续改动上述文件，请以 sha256 为准判断本文是否仍适用。
（注意：`tests/biomni-data-lake.test.ts` 的 +23 行就是并行改动，已体现在 §2 的 8/8 中。）

---

## 7. 最终判定

**PASS-WITH-NITS**

- 缺口（软件库恒 113）**已闭合**：`BIOMNI_COMMERCIAL_MODE=true` 时 113 → **111**，排除项恰为上游差集
  `{PyLabRobot, nnunet}`，且**真的作用在检索结果上**（同 query 关时命中/开时不命中，`nnunet PyLabRobot`
  候选数 −2），不只是摘要数字。
- 判据来源（上游 `env_desc.py` vs `env_desc_cm.py`）**本人回上游重算**：软件库 113→111 差 2、
  数据湖 76→41 差 35，均与 bioagent 侧 JSON 逐条吻合，且共同项内容零改写 —— 用"排除集合"建模忠实。
- 四组测试实测 **34/34 通过**（10 + 7 + 8 + 9；相对自述仅数据湖组条数陈旧），另加 24/24 相邻面无回归。
- 无阻断缺陷；4 条 NIT 中仅 NIT-2（`env` 形参不达数据湖）有代码层面改进价值，建议下一轮顺手改成
  `biomniDataLakeCatalog(options?.env)`，与软件库对称。
