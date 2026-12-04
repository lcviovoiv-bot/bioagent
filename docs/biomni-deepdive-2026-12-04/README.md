# biomni-deepdive-2026-12-04

深挖「A1 为什么只跑到 demo 级」的可复算证据包。主报告在上一级目录：
[`../biomni-deepdive-2026-12-04-a1-demo-gap.md`](../biomni-deepdive-2026-12-04-a1-demo-gap.md)。

- **基线**：本仓库 `align/a05-flags-models-v1` @ `78b7b428`；vendored Biomni = `400c1f36`；上游 main = `77488682`。
  **报告里的全部 `path:line` 锚定这个 commit**，代码再往前走行号会漂，届时以函数名 + grep 重定位。
- **性质**：只读取证。没有改代码，没有跑 LLM，没有改 `upstream/**`，没有动巡检 `patrol.py` 的 16 面结构。

## 目录

```
evidence/
  upstream-drift.json       vendored 树 vs 400c1f36 vs main：4 commit、逐文件 blob、台账覆盖集合
  skills-summary.json       101 个技能包的分项计数（executable / text-only / R / 默认 stage）
  skills-executability.tsv  101 行逐包明细：run_skill.py / contract.json / SKILL.md / .py 数 / .R 数
  open-pr-a1.tsv            18 个触碰 biomni/agent/a1.py 的 open PR
  open-pr-hits.tsv          78 个 open PR 的新增行在 vendored 副本里的命中率
  tianhe-refusals.json      pipelines/tianhe/analysis.py 的 BLOCKED_METHODS 普查（18 SKU / 74 拒绝 / 38 runner）
  _cache/                   11:31–11:33 的 GitHub API 原始快照（compare + 两棵树），供配额耗尽后复核
scripts/
  dd_20261204_probe.py      生成上述全部文件的只读探针
```

## 复算

```bash
# 全部探针（drift 需联网，prs 需 E:/biomni-prs 归档）
python docs/biomni-deepdive-2026-12-04/scripts/dd_20261204_probe.py drift skills prs refusals

# 只需本仓库就能跑的那两项
python docs/biomni-deepdive-2026-12-04/scripts/dd_20261204_probe.py skills refusals
```

默认输出目录就是 `evidence/`，所以**重跑之后 `git diff` 为空本身就是可复现性证明**。

环境变量：

| 变量 | 作用 | 缺省 |
|---|---|---|
| `BIOAGENT_REPO` | 仓库根 | 由脚本位置推导（`parents[3]`），失败回落 `E:/_repos/bioagent` |
| `BIOMNI_PRS_DIR` | 225 个 PR diff 归档目录 | `E:/biomni-prs`（`prs` 探针需要，其余探针不需要） |

`drift` 探针会调 GitHub 匿名 API（compare + 两个 tree）。配额耗尽时它会失败；
`evidence/_cache/` 里的快照就是为此留的，`upstream-drift.json` 的结论基于那些快照。

## 读这份证据时要注意

1. **`official-source.json` 只锁 24/231 个文件**，不覆盖任何 `biomni/tool/*.py` 实现，
   所以工具实现漂移对 `sync-official-biomni-source.py --check` 天然不可见。
2. **`--check` 在 Windows CRLF 检出下始终失败**，而每个文件的 sha256 其实一致。
   `upstream-drift.json` 的 `ledger_check_note` 记了这一点，别把它当成漂移。
3. `open-pr-hits.tsv` 的命中率只说明「这行文本在副本里已存在」，
   不等于「这个 PR 的能力已经具备」。判据要落到函数级，见报告 §3。
