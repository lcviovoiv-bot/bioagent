# biomni 的配置面与 bioagent 的照抄对照（2026-12-04）

上游事实取自本地树 `D:/work/Biomni`（`git rev-parse HEAD` → `400c1f366b96a35ca253e13c9b06c5076af41d65`，
与 `data/biomni-tools/inventory.json` 的 pin 一致）与仓库内 `upstream/biomni`（`__version__ = 0.0.8`）。
本文所有数量都由脚本从源码 AST / JSON 实测，不引用二手文档。

## 一、上游「配置」由五层构成

| 层 | 上游文件 | 上游事实 | 生效方式 |
|---|---|---|---|
| 1 运行时参数 | `biomni/config.py` | `BiomniConfig` 10 字段：`path=./data`、`timeout_seconds=600`、`llm=claude-sonnet-4-5`、`temperature=0.7`、`use_tool_retriever=True`、`commercial_mode=False`、`base_url`、`api_key`、`source`、`protocols_io_access_token` | `__post_init__` 读 `BIOMNI_PATH/BIOMNI_DATA_PATH/BIOMNI_TIMEOUT_SECONDS/BIOMNI_LLM(_MODEL)/BIOMNI_USE_TOOL_RETRIEVER/BIOMNI_COMMERCIAL_MODE/BIOMNI_TEMPERATURE/BIOMNI_CUSTOM_BASE_URL/BIOMNI_CUSTOM_API_KEY/BIOMNI_SOURCE`，**存在才覆盖**；优先级：构造参数 > `default_config` 运行时赋值 > 环境变量 > 内置默认 |
| 2 资源目录 | `biomni/env_desc.py` | `data_lake_dict` **76** 条（文件名 → 一句描述）、`library_content_dict` **113** 条（包名 → `[Python Package]` / `[R Package]` / `[CLI Tool]` 前缀 + 描述） | 直接拼进系统提示 |
| 2' 商业模式 | `biomni/env_desc_cm.py` | 同一结构但 **41 / 111** 条 | `commercial_mode=True` 时整份换掉 |
| 3 工具目录 | `biomni/tool/tool_description/*.py`、`tool/tool_registry.py`、`model/retriever.py` | **22 模块 / 224 函数**，每条含 `name`、`description`、`required_parameters`、`optional_parameters`（每参数带 `name/type/default/description`）；`ToolRegistry` 只校验 `name/description/required_parameters` 三键；检索器用 LLM 从 `tools/data_lake/libraries/know_how` 四源里挑 | 全量铺进「Function Dictionary」，检索命中后二次注入 |
| 4 系统提示 | `biomni/agent/a1.py::_generate_system_prompt` | `Environment Resources` 三段：Function Dictionary（`textify_api_dict` 铺开）、Biological data lake（路径 `{path}/data_lake` + 逐条描述）、Software Library（逐条描述）；检索后把引导语换成「based on your query」并追加 `from [module] import [function]`；know-how 全文内联 | `configure()` 每次重建 `system_prompt` |
| 5 环境 | `biomni_env/` | `fixed_env.yml` **239** 条 pin；`environment.yml`（py3.11 + langchain/langgraph 0.3.18）、`bio_env.yml`（blast/samtools/bowtie2/bwa/bedtools/fastqc/trimmomatic/mafft/gseapy/mageck/plannotate）、`bio_env_py310.yml`（cnvkit）；`cli_tools_config.json` **7** 个 CLI（PLINK 2.0 / IQ-TREE / GCTA / BWA / FastTree / MUSCLE / HOMER，含下载 URL 与 version 命令）；`r_packages.yml`（`r-essentials` + `r-base>=4.4`）；`setup.sh` 自述 >10h、≥30GB | `conda env create` / `setup.sh` |

关键点是第 3+5 层的关系：上游 `pyproject.toml` 只声明 `pydantic`、`langchain`、`python-dotenv`，
**重活的依赖全在 `biomni_env/` 的 conda/R/CLI 脚本里**，不在 Python 包依赖里。
这正好对上本项目「重活走 SKU / pipeline 层，不走工具层」的分层。

## 二、bioagent 的对应物（实测）

| 层 | bioagent 文件 | 实测结果 |
|---|---|---|
| 1 运行时参数 | `src/lib/agent/biomni/upstream-config.ts` | 同名同默认值；保留上游布尔口径（`os.getenv(..).lower()=="true"`：大小写不敏感，`1`/`yes` 一律为假，所以 `BIOMNI_USE_TOOL_RETRIEVER=1` 等价 false）；非法值抛 `UpstreamConfigError`，不静默回落；`max_tokens=8192` 按 `source` 字面量区分 |
| 2 数据湖 | `data/biomni-data-lake/manifest.json`、`src/lib/agent/biomni/data-lake-catalog.json` | **76/76**；id 集合相等，描述逐字一致（0 处 drift）。体积实测 **15,050,945,988 B / 14.02 GiB**（76 个对象逐个流式 GET + sha256，76/76 全绿；实测来源：PR #835 的 `data/biomni-data-lake/evidence/lake-hashes-*.jsonl`）。原「11GB」为过时估算，已按实测更正。 |
| 2 软件库 | `data/biomni-retrieval/software.json` | **113/113**；id 集合相等；描述去掉了 `[Python Package]` 前缀，改存 `type` 字段：python 72 / cli 18 / r 12 / other 11，与上游前缀分布 72/18/12/11 一一对应 → 等价改写，无信息丢失 |
| 2' 商业模式 | `data-lake-commercial-exclusions.json` 35 条 | 数据湖 76→41 已接；**软件库 113→111 未接**（见第三节） |
| 3 工具目录 | `data/biomni-tools/inventory.json`、`src/lib/agent/biomni/a1-tool-catalog.ts` | **22 模块 / 224 函数**；与 `tool_description` 逐条比对：(module,name) 集合相等，required/optional 参数名 **0 处不一致** |
| 4 检索 | `src/lib/agent/biomni/resource-retriever.ts` | 四源分源索引，词法打分（非 LLM 选择），结果只作「入口建议」，每条记 `source`+`matchedTokens` |
| 4 提示 | `src/lib/agent/biomni/registry.ts::biomniCatalogDigest` | 不逐字套模板：按产品口径给「原生工具 + 上游 224 在册 + 数据湖三件套」，避免把 224 个函数全塞进 function list |
| 5 环境 | `services/biomni-worker/requirements-*.txt`、`deploy/sc-spatial-tme/*`、`catalog.ts::runtimeEnv` | **不整抄**：worker 只钉 A1 内核与离线工具所需，pin 跟随 `fixed_env.yml`（`mcp==1.12.3`、`pydantic==2.11.7`、`anyio==4.9.0`）；重活环境在镜像/SKU 层（`sc-base`/`sc-r`/`spatial-r`/`ngs-cli`/`env-biomni`） |

## 三、差集与处置

| # | 差集 | 上游口径 | bioagent 现状 | 处置 |
|---|---|---|---|---|
| P0 | 商业模式软件库过滤 | 113 → 111，排除 `PyLabRobot`、`nnunet` | 恒 113，`resourceIndexSummary` 与检索都会给出这两项 | **本轮修**（见第四节） |
| P2 | 软件描述前缀 | 类型写在描述里 `[R Package] ...` | 类型拆成 `type` 字段，检索摘要渲染为 `[software:r]` | 不改，记为等价改写 |
| P2 | 检索器实现 | LLM 选择四源 | 词法打分 | 不改：产品已声明「入口建议，非强制」，词法可复现、可测、零 token |
| P1 | 环境层 7 个 CLI 工具归属 | `biomni_env/cli_tools_config.json` 7 个 | SKU 目录里没有显式归属（HOMER 只出现在 nf-core motif 注释里；PLINK/GCTA 只在文案里被否定） | 需产品决策：要么补成 SKU 的 `runtimeEnv` 工具清单，要么在 `matrix.csv` 里逐条标 `missing` |

结论：上游「配置」的前四层（参数、资源目录、工具目录、提示注入）bioagent 已 1:1 对住，
可逐字段复核；第五层按设计不从工具层照抄，而是落到 worker 镜像与 SKU runtimeEnv。
唯一实质缺口是 P0 一处，属于「照抄漏了一半」。

## 四、P0 修复与验收

修复点：新增 `src/lib/agent/biomni/software-commercial-exclusions.json`（2 条差集，与数据湖那份同构、同 sha 溯源），
`resource-retriever.ts` 增加 `biomniSoftwareCatalog(env)` 生效目录函数，`retrieveResources` / `resourceIndexSummary` 走它，
使 `BIOMNI_COMMERCIAL_MODE` 对软件库和数据湖**同一个开关、同一种语义**。

验收命令（在 `D:/bioagent-ops/repo` 下；本 checkout 没有 `node_modules/.bin`，`npx tsx` 不可用，必须直调 CLI）：

```bash
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test tests/biomni-commercial-software.test.ts
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test tests/biomni-upstream-config-wiring.test.ts
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test tests/biomni-data-lake.test.ts
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test tests/biomni-upstream-config.test.ts
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test tests/resource-retriever.test.ts
```

判据：商业模式关 → 软件 113（含 `PyLabRobot`、`nnunet`）；开 → 111 且两项消失，检索 `nnunet` 不再把它作为 software 命中。

实测（2026-12-04，需先 `node node_modules/tsx/dist/cli.mjs scripts/prisma-generate-windows.ts` 生成 Prisma 客户端）：

| 用例 | 结果 |
|---|---|
| `tests/biomni-commercial-software.test.ts`（新增） | 10/10 pass |
| `tests/biomni-upstream-config-wiring.test.ts` | 7/7 pass（数据湖 76→41 不受影响） |
| `tests/biomni-data-lake.test.ts` | 7/7 pass |
| `tests/biomni-upstream-config.test.ts` | 9/9 pass |
| `tests/resource-retriever.test.ts` | 9/9 pass（默认 env 下 113/76 不变） |

QA 独立复核（不依赖上述用例）：直接从 vendored `upstream/biomni/biomni/env_desc{,_cm}.py` 括号配对切键，
`113 / 111`、差集恰为 `["nnunet","PyLabRobot"]`、cm 为纯子集；`software.json` 的 113 个 id 与上游 113 键双向零差；
8 种 env 写法（未设 / `true` / `True` / `TRUE` / `  true  ` / `1` / `yes` / `false`）下软件与数据湖两列**逐行同步**（113-76 或 111-41）；
生产口径（不传 `env`，走 `process.env`）实测：开时 `retrieveResources("nnunet")` software 命中 `[]`、`"liquid handling robot"` 命中
`["tskit","anndata"]`（PyLabRobot 消失但源未被掐掉），关时分别命中 `["nnunet"]` / `["PyLabRobot","tskit","anndata"]`。

已知限制（不影响生产，写在这里免得下次误判）：
`data-lake.ts` 的目录是**模块级快照**（`BIOMNI_DATA_LAKE_CATALOG`，进程启动定一次），
而软件库目录按调用传入的 `env` 求值。生产里 `process.env` 启动即固定，两者一致；
只有在**同一进程内切换 env** 的测试里，数据湖那半不会跟着变——这也是新增测试只注入
软件库那半的原因。
