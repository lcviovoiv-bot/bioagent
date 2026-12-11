# biomni 增量同步核验 — 代码增量已在位，站点增量待建

- 核验日期：2026-12-10
- 目标：`upstream/biomni`（vendored）
- 上游基线：`snap-stanford/Biomni@77488682d7f687486742a19f5177a1ea37cfb698`（2026-11-16）
- 外部输入：`reverse-engineering/deep-dives/2026-12-10/biomni-deep-dive-20261210/`（以下简称"深挖"）
- 证据副本：`docs/biomni-parity/evidence-20261210/`（含可复算脚本与原始件）

---

## 1. 一句话结论

**0.0.8 → main 那份代码增量已经 100% 在 `upstream/biomni` 里，一个文件都不缺；上游 main 自 11-16 起没有前进，所以没有新增量可搬。** 直接覆盖反而会打掉 32 个本地补丁。

站点产品面（深挖 `07` / `08`）逐项核实后，**四项里两项本仓早已完整实现**（know-how 技能包 19 个路由、四档定价含学术席位与年付两月免费），**两项是真实缺口并已在本次补齐**（模型降级四触发、8 个产品域目录）。详见 §5。

---

## 2. 三方基线

| | 标识 | 工具条目 | 模块 |
|---|---|---|---|
| 发行版 | PyPI `biomni==0.0.8` / tag `v0.0.8` | 218 | 21 |
| 上游主线 | `77488682`（2026-11-16） | **224** | **22** |
| bioagent `upstream/biomni` | `77488682` + 32 处本地补丁 | **224** | **22** |

工具条目由 `tool_description/*.py` 的 `description = [...]` 列表逐项数出，22 个模块 224 条，与深挖 §1 的记载一致。

---

## 3. 代码增量逐项核验

`diff -rq` 对照 `Biomni-main@77488682` 与 `upstream/biomni`，**没有出现任何 `Only in Biomni-main`** —— 即上游有的文件，bioagent 都有。

| 增量项 | 上游 main | `upstream/biomni` | 结论 |
|---|---|---|---|
| `biomni/know_how/loader.py` | 348 行 | 在位（含 2 处本地修复） | ✅ |
| `biomni/know_how/*.md` | 2 篇 | 在位 | ✅ |
| `biomni/know_how/resource/` | csv + txt | 在位 | ✅ |
| `biomni/tool/protocols.py` | 305 行 | 在位 | ✅ |
| `biomni/tool/tool_description/protocols.py` | 68 行 | 在位 | ✅ |
| 协议语料 `tool/protocols/**/*.txt` | 82 份 | **82 份** | ✅ |
| 工具条目 | 224 | **224** | ✅ |
| `tests/` | 含 `test_openfda_direct_parameters.py` | **逐字节相同** | ✅ |
| `docs/` `tutorials/` `pyproject.toml` `MANIFEST.in` | — | **逐字节相同** | ✅ |

两处 parity 关键修复（深挖 §3）也已在位：

- `analyze_fda_outcome_statistics` 的严重性标记取顶层 `seriousnessdeath`，不再取 `patient.patientdeath`
- `query_openfda` 的 `search_params / sort_params / count_params / skip_results` 真的拼进请求

### 运行时确实用的是这份源码

`services/biomni-worker/a1_chat_server.py:78` 读 `BIOMNI_SOURCE_ROOT`，默认 `upstream/biomni`；`a1_kernel_adapter.py` 把它插进 `sys.path`。`deploy/biomni-env/fixed_env.yml:279` 的 `biomni==0.0.8` 是**注释掉的**。所以不存在"源码有增量、运行时装的是 0.0.8"这种落差。

---

## 4. 不能覆盖的 32 个本地补丁

`services/biomni-worker/SOURCE.lock.json` 记录 32 处，分布在 17 个文件。**覆盖 `upstream/biomni` 会全部丢失。**

| # | 文件 | 修复内容 |
|---|---|---|
| 1 | `agent/a1.py` | 环境转储对 `api_key` 与含 key 的 `base_url` 做掩码，live 凭据不会被打印 |
| 2 | `tool/database.py` | `query_gnomad`：两个分支前先加载 `gnomad.pkl`；prompt 路径补 `description` |
| 3 | `tool/database.py` | `query_monarch`：把模型给的 params 透传给 `_query_rest_api`；模型已给 limit 就不再补 |
| 4 | `tool/database.py` | `query_paleobiology`：加载包内 `paleobiology.pkl`（`pbdb.pkl` 从未随包发布）；修直连端点使 `data1.2` 不被重复 |
| 5 | `agent/a1.py` | `recursion_limit` 可配；每次调用新建 thread（不泄漏 checkpointer）；`GraphRecursionError` 转成用户可读消息 |
| 6 | `agent/a1.py` | execute 节点：同一代码块连续两次相同失败即拦下，要求模型换策略 |
| 7 | `agent/a1.py` | `add_mcp`：每服务器一条长活 MCP 会话（stdio / Streamable HTTP），工具结果归一为文本 |
| 8 | `tool/database.py` | `_query_rest_api`：每次 REST 调用 `(5,30)` 超时；GET 对 429/5xx/连接错误重试 3 次，遵守 `Retry-After ≤ 10s` |
| 9 | `tool/pharmacology.py` | `query_drug_recalls`：真正应用签名里已声明的 `classification` 过滤 |
| 10 | `tool/pharmacology.py` | `query_fda_adverse_events`：请求失败时报错，不再伪装成"空结果成功" |
| 11 | `tool/pharmacology.py` | OpenFDA 检索词给药名加引号，多词药名按词组匹配 |
| 12 | `tool/pharmacology.py` | `_apply_fda_filters`：outcome/severity 列表按 OR 匹配，不再只认第一个 |
| 13 | `tool/genomics.py` | `esm/gseapy/pybiomart/tqdm` 改为函数内导入，模块可在无重依赖时 import |
| 14 | `agent/execution_guard.py` | **新增模块**：基于签名的连续相同失败跟踪（纯 stdlib） |
| 15 | `mcp_client.py` | **新增模块**：进程级 MCP 客户端管理器，后台事件循环上每服务器一条活会话 |
| 16 | `agent/a1.py` | 一条回复里出现多个顶层 action block 时要求纠正，而不是静默结束回合 |
| 17 | `agent/a1.py` | 系统提示词里改成 `<observation>`（execute 节点实际发的是这个，原为 `<observe>`） |
| 18 | `know_how/loader.py` | 只有 `---` 后面跟 `## Metadata` 才当元数据分隔符，正文分隔线不再被吃掉 |
| 19 | `know_how/loader.py` | 读 markdown 显式 `encoding='utf-8'`，非 ASCII 的 know-how 在 Windows 上不再崩 |
| 20 | `llm.py` | 模型名取自 `BiomniConfig.llm`（`llm_model` 从不存在），配置驱动的 `get_llm` 不再抛错 |
| 21 | `model/retriever.py` | 忽略负索引与越界索引；畸形 token 旁边的合法 token 保留 |
| 22 | `tool/database.py` | `_query_llm_for_api` 只替换字面量 `{schema}`，模板里的 JSON 示例不再触发 `format` 异常 |
| 23 | `tool/database.py` | `query_clinicaltrials`：教模型用 `query.intr` 与 `filter.advanced=AREA[Phase]...`；HTTP 400 时转换旧 `filter.phase` |
| 24 | `tool/schema_db/clinicaltrials.pkl` | schema 去掉 `filter.phase`（API v2 没有），补 `filter.advanced` 示例与六个官方 phase |
| 25 | `tool/literature.py` | `query_pubmed`：报告实际生效的放宽查询；不再重复发送同一查询 |
| 26 | `tool/microbiology.py` | `segment_cells_with_deep_learning` 适配 Cellpose 4 API（`cpsam`、`channel_axis`、3 元组 eval、mask 形状校验） |
| 27 | `tool_description/database.py` | 文档说明 `query_openfda` 如何编码 `search_params`/`sort_params` |
| 28 | `tool_description/literature.py` | 文档说明 `query_pubmed` 的查询放宽与 `max_retries=0` |
| 29 | `tool_description/microbiology.py` | `segment_cells_with_deep_learning` 增加 `use_gpu/channel_axis/flow_threshold/cellprob_threshold/min_size` |
| 30 | `tool/molecular_biology.py` | Golden Gate：ds 片段 overhang 长度取 `offset_rev - offset_fwd`（SapI 是 3 nt 不是 4） |
| 31 | `utils.py` | `function_to_api_schema`：`api` 在重试循环外初始化，首次失败不再 `UnboundLocalError` |
| 32 | `utils.py` | `api_schema_to_langchain_tool`：暴露 `optional_parameters` 的真实默认值，wrapper 保留签名 |

### 举三个"覆盖即坏"的例子

```python
# 19 —— 覆盖后，中文 know-how 在 Windows/非 UTF-8 locale 直接 UnicodeDecodeError
-  with open(filepath) as f:
+  with open(filepath, encoding="utf-8") as f:

# 11 —— 覆盖后，"valproic acid" 被拆成两个词匹配，召回噪声暴涨
-  fda_params["search"] = f"patient.drug.medicinalproduct:{drug_name}"
+  fda_params["search"] = f'patient.drug.medicinalproduct:"{drug_name}"'

# 14/15 —— 覆盖后这两个文件直接消失，a1.py 的 import 会断
  biomni/agent/execution_guard.py
  biomni/mcp_client.py
```

另外第 9 条正是深挖 §3.3 点名的"两版都有、未修"的存量坑（`query_drug_recalls(classification)`）——**bioagent 已经修了，上游没有**。

---

## 5. 站点产品增量：逐项核实后的真实状态

> **本节已修订（2026-12-10 21:40）。** 初版凭 Prisma schema 与部分目录就断言"四档定价缺失""know-how 只有退化形态"，**两条都是错的**。逐文件核实后修正如下。

深挖 `07` / `08` 从 `biomni.phylo.bio` 客户端产物读出六项产品能力。逐项比对本仓实现：

| 能力 | 站点证据 | 本仓实现 | 结论 |
|---|---|---|---|
| know-how 技能包 | `SKILL.md` 入口 + 文件树 + `projection=published/user` + 状态机 + 产出回写 | `src/app/api/know-how/` **19 个路由**：`all-skills`、`imports/folder`、`imports/result-folder`、`skills/[id]/{entrypoint,files,files/[...path],files/rename,fork,make-private,request-publication,request-republication,status,unpublish,cancel-publication-request,apply-result-folder,share-org,share-org-users}`；`src/lib/skills/know-how-{store,permissions,http,import,result,actor}.ts` | ✅ **已完整实现** |
| 四档定价 | Free / Pro `$100/mo` / Team 按席位（标准+学术混算）/ Enterprise | `src/lib/billing/subscription-policy.ts`：`free` 40 额度 → `pro` ¥100/月、年付 ¥1,000（10 个月＝2 个月免费）、学术 ¥50（50%）、400 额度（**正好 10×** free）→ `team` 按席位 ¥100/席位/月、学术席位 ¥50、`selfServeCheckout: false`；`pro-plans.ts` `PRO_HPC_PRIORITY = 10` | ✅ **已完整实现，且口径与站点一致** |
| 模型自动降级 | `modelSwitch` 四触发：`capacity` / `context` / `safety` / `unusableResponse`，按 task 会话生效 | 原先只有 `resolveProfileRoute()` 选模；`model-tier.ts` 注释明写 "the engine never applies a fallback"，失败即失败 | ❌ **本次补齐** → `src/lib/models/fallback.ts` |
| 8 个产品域 | Omics / Molecular Design / Genome Engineering / Human Genetics / Small Molecule / Literature / Explore / **BMS Demo** | 原先无域目录；`scientific-dialogue.ts` 刻意做成 domain-independent | ❌ **本次补齐目录** → `src/lib/domains/catalog.ts` |
| 预付余额双上限 | 超出日额度转预付，预付另有日/月上限 | `OrganizationUsageWindow` + `OrganizationUsageReservation`（日窗口 + 预冻结 + 资源快照） | ✅ 已有，形态不同（窗口制 vs 双上限） |
| 数据用途同意 | 任务会话可用于训练 Phylo AI 模型，团队版覆盖全体成员 | 未检索到对应开关 | ⚠️ 待确认是否属合规缺口 |

### 本次实际新增的两个模块

**`src/lib/models/fallback.ts`**（四类归因 + 候选选择 + 提示文案）

- `classifySwitchReason()`：从具体到笼统判定 —— 安全拒答 → 上下文超限 → 容量不足 → 返回不可用；归不进四类返回 `null`，调用方走原有失败路径（凭据错、模型不存在换谁都修不好，不能降级）
- `pickFallbackModel()`：永远排除当前模型，避免"降级"退化成"原地重试"
- `switchNotice()`：四类各有各的说法，`session` 档写"本次任务的余下部分"，对齐站点 `modelSwitch` 措辞
- `decideFallback()`：`fallbacksDisabled` 时一律不降级，与 `FallbackDisabledError` 的 fail-closed 一致

接线：`engine.ts` 新增 `runDialogueWithFallback()`，只在四类可归因时换模重试一次；`modelConfig` 与 `modelSnapshot` 一起更新（否则落库快照会写着实际没在跑的模型）；提示既拼进正文也以 `modelSwitch` 结构化字段进 payload。
配套：`AgentModelHttpError` 增补 `status` / `bodyText`（原先只留 `code`，429 与 400 无法区分）。

**`src/lib/domains/catalog.ts`**（8 个域，映射 22 个工具模块）

- 22 个 biomni 工具模块全部**显式收录**，无靠兜底才出现的
- `explore` 是兜底域但也显式收录 11 个模块；`bms_demo` 是策展域，不承接任何模块
- 跨域模块返回多个域（`genetics` 同时属组学 / 人类遗传学 / 基因组工程）
- 明确不参与对话：`scientific-dialogue.ts` 的 domain-independent 设计不动

测试：`tests/model-fallback.test.ts`（14 例）、`tests/domain-catalog.test.ts`（10 例）。

---

## 6. 复算方式

证据副本自带原始件与脚本，在 bioagent 内即可复算：

```bash
cd docs/biomni-parity/evidence-20261210
python scripts/recompute_surface.py --check   # 六项数字 + 与已提交 JSON 逐项比对
```

实测输出：`CHECK OK: committed JSON matches recomputation`（53 静态路由 / 28 条 `/admin/*` / 9 动态 / 88 `/v2` / 18 特性位 / 38 模型 / 55 分类 / Next 15.5.28）。

代码侧核验：

```bash
# 上游是否有新增量
git ls-remote https://github.com/snap-stanford/Biomni.git refs/heads/main
# 期望 77488682...；若变了，先看 SOURCE.lock.json 的 localPatches 再决定怎么合

# 本地补丁是否还在
python -c "import json;d=json.load(open('services/biomni-worker/SOURCE.lock.json'));print(len(d['localPatches']))"
# 期望 32
```

---

## 7. 建议行动

| # | 行动 | 优先级 | 说明 |
|---|---|---|---|
| 1 | **不要覆盖 `upstream/biomni`** | P0 | 上游未前进，覆盖无收益且丢 32 个补丁 |
| 2 | 把 32 个补丁整理成上游 PR | P1 | 其中 #11 #12 #19 #22 #31 #32 是通用 bug，上游大概率会收 |
| 3 | 上游前进时按补丁逐条 rebase | P1 | 用 `SOURCE.lock.json` 的 `treeSha256` 做三方对照 |
| 4 | 站点产品面按 §5 结论收口 | P2 | 两项已在位无需动；本次新增的两个模块需接入 UI（模型降级提示卡片、域导航） |
| 5 | 补一条 CI 检查 | P2 | 断言 `upstream/biomni` 的 22 模块 224 工具，掉数即红 |

---

## 8. 局限

1. 只核验了"上游有的 bioagent 是否都有"，没有逐行审 32 个补丁的正确性。
2. 深挖的站点数据抓取于 `2026-12-10T06:19:55Z`，产物自那时起未变；若站点重新部署，§5 的证据需重取。
3. 未在 bioagent 运行时实测 224 个工具的可执行性（那是 `data/biomni-tools/` 与 oracle 收据的职责，不在本文范围）。

---

## 9. 追加（2026-12-11）：登录态取证后的三处修正

上一轮（匿名）只能看到 `/new` 的 39 个 chunk，据此写的"前端只能照抄契约、
不能照抄代码"以及"自建域目录"两条，登录后都被推翻。逐字证据见
`evidence-20261210/09-model-switch-client.md`。

### 9.1 模型降级提示：位置、DOM、关闭语义全部照抄站点

| 维度 | 上一轮（错） | 站点实际（已改齐） |
| --- | --- | --- |
| 位置 | 消息行内，跟在本轮回答后面 | composer 上方**单槽横幅**（`composer-stack-region`） |
| 状态 | 组件内 `useState` + **localStorage** | 会话级 reducer：`latest / dismissed / currentRun`，`latest !== dismissed` 才显示 |
| 关闭 | 写 localStorage，刷新后不再出现 | 只把 `dismissed` 指向当前对象，**不持久化**，刷新后重新出现 |
| 图标 | `ArrowRightLeft` | `ArrowLeftRight`（`lucide-arrow-left-right`） |
| DOM | 自拟（`data-model-switch`） | `role="status"` + `data-testid="model-switch-notice"` + 站点类名原文 |
| 优先级 | 无 | `model-switch` 压过 `low-balance` / `product-nps`；模型选择器打开时置空 |
| scope 校验 | 缺省按 `session` | 严格白名单，非 `turn`/`session` **整条丢弃** |

代码落点：

- `src/lib/models/model-switch-notice.ts` —— reducer 六条迁移逐条移植（含 `rereadFinished`）
- `src/components/workbench/biomni/task/ModelSwitchBanner.tsx` —— 组件 DOM 逐属性照抄
- `src/components/workbench/biomni/task/TaskShell.tsx` —— 会话级 `useReducer` + 单槽压制 + 换模型时 `cleared`
- `src/lib/agent/chat-message-view.ts` —— `toModelSwitchInfo()` 严格白名单收窄

### 9.2 域目录：站点只有字典、没有界面 → 删除自造代码

`domains` 命名空间在 82 个 chunk 里出现 **0 次**，在三处页面文本里也取不到任何一个标签，
唯一出现位置是 RSC 里整份序列化的字典。站点真正的"按域浏览"是
`Browse all capabilities` 弹层里的能力分类，与这 8 个键不是同一套。

因此：**删除** `src/lib/domains/catalog.ts` 与 `tests/domain-catalog.test.ts`（上一轮自造的
"22 模块 → 8 域"映射，站点没有这个东西）；**保留** `messages.ts` 的 8 条 `domain.*` 词条
（字典对齐），并注明"不据此自造选择器"。

### 9.3 §7 第 4 条作废

原写"本次新增的两个模块需接入 UI（模型降级提示卡片、域导航）"。现修正为：
模型降级提示**已按站点实现**；域导航**站点没有，不做**。
