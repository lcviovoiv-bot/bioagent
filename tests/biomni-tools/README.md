# A 批 oracle 测试脚手架（WP4）

目标：同输入下，**上游原生函数**与 **BioAgent 侧实现**输出一致；不打真实服务、不产生费用。

```
tests/biomni-tools/
├─ upstream_loader.py            按文件路径 import 上游源码（降级路径）+ 网络/时钟/随机数守卫
├─ replay_http.py                B 批「录制响应回放」传输层（requests 兼容 shim）
├─ oracle_cases.py               用例清单（record 与 test 共用同一份）
├─ record_a_batch_oracles.py     从上游源码录制 fixture
├─ test_a_batch_oracle.py        A 批 oracle（unittest）+ 回放机制自测
├─ tool-batches.test.mjs         批次清单/报告一致性（node:test）
└─ fixtures/
   ├─ a-batch-oracles-20261109.json     上游返回值（录制于 2026-11-09）
   └─ http-replay-example-20261109.json 合成样例，只验证回放机制，**不是**真实响应
```

## 运行

```powershell
# A 批 oracle（7 个纯 Python 工具 / 9 个用例）
python tests/biomni-tools/test_a_batch_oracle.py

# 批次清单 + 报告一致性（Node）
node --test tests/biomni-tools/tool-batches.test.mjs

# 上游快照变更后重新录制 fixture（会改写 fixtures/a-batch-oracles-20261109.json）
python tests/biomni-tools/record_a_batch_oracles.py
```

## 降级路径（dependency downgrade）

`import biomni.tool.<module>` 会先执行 `biomni/tool/__init__.py`（它 import `biomni.utils`），
多个上游模块还在模块顶层 import `pandas` / `requests` / `bs4` / `torch` / `nnunet`。
worker 沙箱里没有 `biomni` 包，因此脚手架**按文件路径**加载单个模块：

```python
spec = importlib.util.spec_from_file_location("biomni_upstream_<module>", path)
spec.loader.exec_module(module)   # 不执行 biomni/__init__.py
```

- 模块顶层依赖齐 → 直接加载，用例真跑上游函数。
- 模块顶层依赖缺（例如 `bioimaging` 缺 `nnunet`）→ 抛 `UpstreamImportUnavailable("... needs 'nnunet' at import time")`，
  测试只跳过该模块并打印真实原因，不伪造结果；`test_downgrade_path_reports_missing_dependency`
  把这条降级行为固化成断言。

## 本轮真跑通的工具（7 个，9 个用例，exit 0）

| 工具 | 用例数 | 上游源码 | 说明 |
|---|---|---|---|
| `glycoengineering.find_n_glycosylation_motifs` | 2 | `glycoengineering.py:9-46` | 默认 + `allow_overlap=True` |
| `glycoengineering.predict_o_glycosylation_hotspots` | 2 | `glycoengineering.py:49-112` | 默认窗口 + 显式 window/threshold |
| `glycoengineering.list_glycoengineering_resources` | 1 | `glycoengineering.py:115-146` | 静态文本，含上游弯引号 |
| `molecular_biology.pcr_simple` | 1 | `molecular_biology.py:496-599` | Biopython pairwise align 路径 |
| `molecular_biology.align_sequences` | 1 | `molecular_biology.py:422-493` | 正向/反向互补、单错配容忍 |
| `molecular_biology.digest_sequence` | 1 | `molecular_biology.py:602-722` | EcoRI 线性双位点，切点坐标按 Biopython 1.88 |
| `bioengineering.perform_crispr_cas9_genome_editing` | 1 | `bioengineering.py:234-399` | 冻结 `datetime.now()`、seed stdlib RNG、临时 cwd |

对应上游函数行号与批次见 `docs/biomni-tools/tool-batches-20261109.json`。

## 为什么 fixture 不是自证

`fixtures/a-batch-oracles-20261109.json` 里存的是**上游函数**的返回值（由
`record_a_batch_oracles.py` 执行上游源码录制），并记录上游模块 SHA-256。测试同时断言：

1. 上游函数重跑 == fixture（上游漂移检测）；
2. `services/biomni-worker/offline_tools.py` 的同名镜像 == fixture（**upstream vs BioAgent 一致性**，这才是复刻断言）；
3. 每个用例的工具在 `tool-batches-20261109.json` 里必须是 A 批且 `apiHosts`/`lakeFiles`/`binaries` 为空；
4. 所有调用都包在 `network_disabled()` 里，任何 socket 尝试都会让测试硬失败。

## B 批回放（脚手架已自测，尚无真实录制）

`replay_http.py` 提供 `ReplayTransport`：按 `METHOD URL?params` 匹配录制响应，未录制则抛
`ReplayMiss`，**不会**回退到网络。`install_requests_replay(requests_module, transport)` 可把
上游 `database.query_*` 的 `requests.get(url, params=...)` 接到录制层。

当前只有 `fixtures/http-replay-example-20261109.json`（`"synthetic": true`），它只证明回放机制可用。
B 批真实工具的录制响应需要出网节点录制后再补，**本次没有**：
在补上之前，B 批标记为 `source-insufficient`，不写 oracle 断言。

## 已知限制

- 只覆盖 A 批中的 4 个工具；其余 A 批工具的 oracle 用同一模式扩用例即可（改 `oracle_cases.py` 后重跑 record）。
- fixture 与上游模块哈希绑定；上游快照升级会让 `test_upstream_module_sha256_matches_fixture` 失败，这是有意的。
- `pcr_simple` 的输出含上游解释文本，长度约 6.6 KB；fixture 保留原文以便逐字节比较。
