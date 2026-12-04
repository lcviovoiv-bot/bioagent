# biomni-deepdive-2026-12-04

深挖「A1 为什么只跑到 demo 级」的可复算证据包。主报告在上一级目录：
[`../biomni-deepdive-2026-12-04-a1-demo-gap.md`](../biomni-deepdive-2026-12-04-a1-demo-gap.md)。

- **基线**：本仓库 `align/a05-flags-models-v1` @ `78b7b428`；vendored Biomni = `400c1f36`；上游 main = `77488682`。
  **报告里的全部 `path:line` 锚定这个 commit**，代码再往前走行号会漂，届时以函数名 + grep 重定位。
- **性质**：只读取证。没有改代码，没有跑 LLM，没有改 `upstream/**`，没有动巡检 `patrol.py` 的 16 面结构。
- **版本**：主报告 **rev.2**（2026-12-04 13:20）已合并前一轮（`E:/bioagent-gap-20261130/` 5 份 + `docs/biomni-parity/` 2 份）的勘误，共 4 处结构性改动：①§0 补 4 条事实（生产 R 已通、默认执行体单轮 + 12 次上限、数据湖 76 条空承诺、工具 `validated=0`）、并把「823 对应哪个包」降级为待复核；②§6 补第 5 层「契约」，重排修复顺序；③§7 拆成「天河侧 / 生产镜像侧」，推翻 rev.1 的「R 影响半径几乎没有」；④§10 补双 oracle 复算口径（823 与 790 不能混用）。
- **勘误原文**：`ERRATA-vs-prior.md` 是 rev.1 与时序对照的完整留痕，逐条列了 11 条遗漏、前一轮原话、当前 HEAD 复核结果。放进来的目的是**保留推导过程**，便于别人判断 rev.2 的改动是否成立；其中 §2.9(b) 在入库前被本仓库模板证伪，§2.8 与 §2.10 于 13:35 按系统扫描与 `wc -l` 实测更正（SKU 2→6+1 例外、两份 R 文件行数 66→60 / 206→211），均已就地标注。
- **主报告 rev.3**（13:35）：仅订 §8-6（同上 SKU 更正），其余不动。

## 目录

```
ERRATA-vs-prior.md          勘误：rev.1 相对前一轮 5 份记录的 11 条遗漏（§3 的 7 条建议已落进 rev.2）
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
4. **rev.2 新增坐标（报告 §9 第二张表）都在当前 HEAD 上现查过**，其中三处与原勘误初稿不同，以报告为准：
   `a1-proposal.ts` 的 goal 上限在 `:47`（`A1_GOAL_MAX_CHARS`），抛错在 `:80` 与 `:89`；
   `BIOMNI_SOURCE_ROOT` **在模板里是有的**（`biomni-worker.service.example:11`），真正缺失的是两行 R env；
   `preserve_r_prefix` 是代码（`a1_control_main.py:104,112`），不是机器上的手工补丁。
