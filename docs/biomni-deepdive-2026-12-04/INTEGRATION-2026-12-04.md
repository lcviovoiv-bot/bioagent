# 增量整合记录 · 2026-12-04

> 对应主报告：[`../biomni-deepdive-2026-12-04-a1-demo-gap.md`](../biomni-deepdive-2026-12-04-a1-demo-gap.md)（rev.3）
> 原则：只改**能从 `upstream/biomni` 源码直接抄到**的部分。凡 biomni 没有对应实现、
> 或抄过来会改变产品语义的，一律不动，在 §3 列明原因，不用「应该这样」填空。

## 0. 一句话

这一轮把 A1 **执行体**（RPC 默认路径 `a1_executor.py`）三处「我们自己钉死、上游没有」的值
改回上游语义，并把 11-30 只在机器上的 R 运行时固化成仓库里的构建脚本与环境变量模板。
**契约层、模型路由、近似 DE、技能包默认集合这四层没有动**——它们不是 biomni 里存在的东西，
抄不过来（见 §3）。

## 1. 已整合（每处都有上游坐标）

| # | 增量 | 改前 | 改后 | 上游依据 |
|---|---|---|---|---|
| 1 | 工具调用上限被 12 卡死 | `rpc_server.py:181` 默认 `BIOMNI_MAX_TOOL_CALLS=12`，会把应用冻结的 500 预算判成 `preflight_tool_call_budget_invalid` | 默认 **500** | `a1.py:1782` `config = {"recursion_limit": 500, ...}`；上游无产品级工具上限。同一仓库里 `src/lib/agent/loop-budget.ts:36` 的 `BIOMNI_EXECUTOR_MAX_TOOL_CALLS` 与 `a1_chat_server.py:91` 的 `BIOMNI_CHAT_A1_MAX_CALLS` 早就是 500，只有 RPC 这一处是 12 |
| 2 | 数据湖被硬编码置空 | `a1_executor.py:271` `expected_data_lake_files=[]` 写死 | `data_lake_selection()`：默认仍为 `[]`（沙箱无出网），`BIOMNI_A1_DATA_LAKE_DOWNLOAD=1` 时返回 `None` = 上游默认语义 | `a1.py:171-197`：`None` → 检查并下载 76 条数据湖 + benchmark；**任何 list 都跳过**。kernel 路径早有同名开关（`a1_kernel_adapter.py` `download_data_lake`），RPC 路径缺 |
| 3 | 自评开关在默认执行体里不可达 | RPC 路径从不调 `configure()`，`BIOMNI_A1_KERNEL_SELF_CRITIC` 只在 kernel 路径生效 | `self_critic_options()` + 仅非默认时调 `agent.configure(self_critic=..., test_time_scale_round=...)`；两个变量同时加进 `A1_CHILD_ENV_ALLOWLIST`，否则子进程读不到、开关是死代码 | `a1.py:231` `__init__` 自己调 `configure()`，`:1297` 签名 `configure(self, self_critic=False, test_time_scale_round=0)`。重调是上游文档路径，kernel adapter 也是这么做的 |
| 4 | R 运行时只在机器上，重装即丢 | `deploy/` 与 `services/*/*.example` 对两行 env **零命中**；`/opt/biomni/r-runtime` 仓库无副本 | 新增 `deploy/tencent-cloud/install-biomni-r-runtime.sh`（命令逐字来自 11-30 的 `EXECUTION-PLAN-v1.md` §A.1/A.2）；两行 env 落进 `biomni.env.example`、`a1-chat.service.example`（文档位）；worker 模板加 `PATH=/opt/biomni/r-runtime/bin:…` | 上游 `utils.py:42` 直接 `subprocess.run(["Rscript", ...])`，**按名字解析 PATH**；沙箱路径则由 `a1_sandbox_session.py:277` `--ro-bind <rroot> /r-runtime` 提供 |

### 为什么第 1 条是「照抄」而不是「放开」

12 不是上游值，也不是本仓库其他层的值：`a1_approval_snapshot.py:87`、`a1_control_runner.py:138`、
`a1_docker_session.py:44`、`a1_chat_sessions.py:75` 的合法区间上界全是 **500**，
只有 `rpc_server.py` 的默认值停在 12。改默认值不放松任何校验，只是让默认值与同一条链上
其余五处一致。

### 为什么第 2 条默认仍是「关」

上游默认会去 `https://biomni-release.s3.amazonaws.com` 拉 76 条数据湖（数十 GB）+ benchmark zip。
worker 沙箱没有到该桶的出网，照抄默认值会让每次运行先失败 76 次下载。因此默认保持 `[]`
（与 kernel 路径的 `download_data_lake=False` 同口径），上游语义用显式开关打开。
这是一处**有意的偏差**，写进了函数 docstring，不再是隐式硬编码。

### 为什么第 4 条 worker 写 `PATH` 而不是写两行 env

`rpc_server._configured_r_runtime()` 对两行 env 是 `fail closed`：设了但路径不存在 → 每个请求 503
`a1_r_runtime_configuration_invalid`；没设 → 回落 `/usr/bin/Rscript`（R 4.1.2，无 DESeq2）。
worker 进程内执行 A1，R 由 `run_r_code` 按 PATH 找，所以给它 PATH 是唯一既不 503、
又能在装上 runtime 后自动生效的写法；目录不存在时 PATH 自然落到下一项，不引入新故障面。
chat 沙箱走的是 `--ro-bind`，那边必须用两行 env，已写进 `a1-chat.service.example` 的必填清单。

## 2. 测试

| 断言 | 位置 |
|---|---|
| 默认工具上限 = 500 | `tests/test_a1_execution_limits.py::A1RuntimeParityTests` |
| 数据湖默认 `[]`，`=1` 时为 `None` | 同上 |
| 自评默认 `(False, 0)`，非法值抛错 | 同上 |
| 三个开关都在子进程 env 白名单里（不是死代码） | 同上 |

实际运行：

```
cd tests && python -B -m unittest test_a1_execution_limits -v   → Ran 27 tests, OK (skipped=2)
cd services/biomni-worker && python -B -m unittest test_rpc -v  → Ran 25 tests, OK
cd services/biomni-worker && python -B -m unittest test_worker_image_pins -v → Ran 7 tests, OK
python -m py_compile rpc_server.py a1_executor.py               → OK
bash -n deploy/tencent-cloud/install-biomni-r-runtime.sh        → OK
```

## 3. 没整合的增量与原因（不许用「应该」填空）

| 增量 | 为什么这轮不动 |
|---|---|
| **契约层**（`a1-proposal.ts:47` 10k + 无方法段 + 无必交付清单） | biomni 里没有对应实现：上游 `go(prompt)` 把 prompt 原样塞进 `HumanMessage`，无长度校验、无方法学护栏、无交付判定。这一层要写就是新产品代码，不是「照抄」 |
| **50 条模型目录 0 可路由**（`router.ts:91`、`model-route.ts:279`） | 上游只有一个 `default_config.llm` 字符串（`config.py:41` `claude-sonnet-4-5`），没有多 provider 路由。把默认值抄成 `claude-sonnet-4-5` 会把该串 POST 到 `api.deepseek.com`（provider 400），抄了就是坏 |
| **近似 DE**（`deseq.ts:103` Welch t + BH） | 上游没有 TypeScript DE 实现可抄；它的 DE 就是 DESeq2 本身（R）。要「还原」只能改成「调 Rscript 或拒绝」，属产品决策，牵动 `jobs.ts:757` mock 分支与 38 个 SKU 的兜底 runner |
| **技能包默认只 stage 1 个**（`kernel_skills.py:48`） | `public/skill-files/*.json` 是本站产物，`upstream/biomni` 里 **0 个 SKILL.md**（实测 `find -name SKILL.md` = 0）。不存在可抄的「biomni 默认集合」 |
| **富集被拆成收费 SKU** | 上游 `genomics.py` 有 `gene_set_enrichment_analysis()`，但接进哪个 SKU、怎么计费是产品决策；本轮只读核对，不改计费面 |
| **6 个 SKU 文案与 `requiresTianhe:"local"` 相反** | 该改文案还是改声明，取决于这些 SKU 有没有天河 runner，本轮未逐个查 `pipelines/tianhe` 与 `real/*-ids.ts`。按声明改文案是 6 行，按实现改声明会改路由，风险不同，需要你定 |
| **10k goal 上限** | 上游无此校验（10k 是**工具输出**截断，`a1.py:1529`），但它同时是 `rpc_server.py:610` 的防线。删掉属于放宽协议，不属于还原 |

## 4. 残留（改完之后仍然存在的）

1. `a1-exec-admission.ts:12` 的 `EXEC_SEQUENCE_CEILING=100` 仍会把 500 夹到 100。它不是 12 那种
   硬拒绝（100 次远够 airway 的 46 条），但「100% 等于上游 500」这句话现在还不成立。
2. `install-biomni-r-runtime.sh` 是**建目录**的脚本，没有接进 `deploy/tencent-cloud/install.sh`。
   要不要让它成为安装必跑步骤（失败即中止部署）是运维决策；现在需要手动执行一次。
3. R 运行时本体（数 GB）仍不入仓库，脚本解决「怎么重建」，不解决「离线机器没有 conda」。
4. 生产机当前是否已设那两行 env，本轮只读仓库，未 SSH 复核。
