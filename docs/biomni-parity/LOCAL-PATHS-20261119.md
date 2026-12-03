# 仓库里的本机绝对路径：哪些是历史记录，哪些必须改

日期：2026-11-19　扫描基线：`e63ed0afc06f`　本 PR 提交在 `eeb659c3` 之上（两者之间的三个
main 提交没有动到本轮涉及的文件；新增的 `a1-native-tool-call` 等文件已复扫，无命中）。

范围：`git ls-files` 中的文本文件 12,395 个（12,301 个 ≤300 KB + 94 个 >300 KB；
`public/bioagent-apps/` 与 `upstream/` 的超大文件按门禁口径跳过，图片等二进制不在内）。

## 一、这些路径为什么存在

`docs/**` 与 `outputs/**` 下的目录是按日期归档的一次性采集记录（`.log` / `.md` / `.json`），
记的是「当时在哪台机器上跑出了这个结果」。里面的 `E:/…`、`C:/Users/…` 是那台构建机的真实位置，
**属于记录内容本身**，不是本仓库的目录结构说明。

所以本仓库的约定是：

- 活代码、可执行脚本、仍在被执行的运行手册 —— **不许**把某一台机器的路径写死。
- 归档记录 —— 原样保留。把历史日志里的路径替换成占位符等于改记录，最坏的结果是后人
  无法判断这份记录对应哪一次运行。
- 确有对账价值的归档路径 —— 保留，但要在正文说明它是历史记录。本文件就是那份说明。

## 二、2026-11-19 的全仓统计

| 模式 | 命中行 | 涉及文件 | 落点（前几位） |
|---|---|---|---|
| `E:/`、`E:\` | 840 | 288 | docs 774、outputs 38、tests 17、skills 10、scripts 1 |
| `ResDomain` | 422 | 169 | 与上行的大半重叠（同一路径的不同片段） |
| `C:/Users/` | 143 | 83 | docs 94、outputs 17、upstream 16、scripts 8、tests 7 |
| `biomni-dive` | 133 | 29 | docs（匿名采集副本的根目录） |
| `/e/…`（MSYS 写法） | 44 | 15 | docs 40、tests 3、scripts 1 |
| `_evidence` | 1100 | 200 | 绝大多数是 `patient_evidence` / `approval_evidence` / SQL 列名，**不是路径** |
| `work/patches`、`patch-w0`、`patch-atlas` | 0 | 0 | 上一轮已清干净 |
| `BioGenius` | 21 | 10 | 见 §四 |

`upstream/` 是第三方源码树，里面 16 处 `C:/Users/…` 来自上游自己的测试夹具，不属本仓库口径。

复核方式：对 tracked 文本文件逐行匹配 `E:[\\/]`、`C:[\\/]Users[\\/]`、`/(?:e|E)/<字母>`、
`ResDomain`、`biomni-dive`、`patch-w0`、`patch-atlas`、`work[\\/]patches`、`_evidence`、`BioGenius`。

## 三、保留，但在这里说明它们是历史记录

1. `docs/biomni-parity/CANONICAL.md` §一 表格中的
   `E:/ResDomain/_evidence/review/pr546-MANIFEST-20261110.json`：
   这一行证明「1747 行那份清单是外部本地副本、不产于本仓库」。路径不能删——删了就没有
   排除依据；也不该改——改了就不是那份文件的原位。
2. `docs/biomni-parity/SURFACE-MODEL-20261118.md` 中引用的
   `E:\BioGenius-a1-e2e-20261105\_ui_capture\pages\ui__pricing.html`：
   同一条结论（账本里 27 条 pricing 控件没有记域）的取证来源。仓库内同一页面在
   `_ui_capture/pages/ui__pricing.html`，提交前做过脱敏，因此比采集时少 60 B（69,727 vs 69,787）。
3. `docs/biomni-rebuild/**`、`outputs/**` 下的全部 `.log`：原始测试输出，逐字保留。
   其中的 `C:\Users\…\AppData\Local\Temp\…` 是当次 SQLite 夹具的临时库路径，
   复核者据此能确认「每次测试用的是独立库」。

## 四、看着像路径、其实不该动的地方

- `tests/data-core.test.ts` 的 `E:/biomni/blobs/object-store`、`E:\\bio\\store\\`：
  盘符根的测试夹具，断言的是 `resolveDataRef` 对 Windows 盘符的归一化，不含用户名或机器目录。
- `tests/test_airway_scientific_acceptance.py` 的 `E:/nonexistent/c.csv`：
  显式不存在的路径，用来测 fail-closed 分支。
- `deploy/tencent-cloud/biomni.service` 与 `biomni-scheduled-tasks.service` 的
  `Documentation=https://github.com/lcviovoiv-bot/BioGenius/…`：仓库在 GitHub 上的名字目前
  仍是 `BioGenius`，这是真实 URL 而不是品牌指代。仓库改名是仓库级决定，不在本文件范围内——
  记在这里是为了避免下一个人把它当残留「修」掉、改出一个 404。
- `scripts/check-public-brand.mjs` 里的 `BioGenius`：那是门禁正则自身，删了门禁就失效。

## 五、其余 `BioGenius` 命中（10 个文件）的定性

| 文件 | 定性 |
|---|---|
| `deploy/tencent-cloud/biomni.service`、`biomni-scheduled-tasks.service` | 保留：真实仓库 URL（见 §四） |
| `docs/biomni-parity/MARKETING-4PAGES-20261118.md`（7 处） | 保留：其中两处正是「本页不出现 BioGenius」的品牌自检记录；其余五处是构建机路径与本地副本名 |
| `docs/biomni-parity/PATCH-F12-20261118.md`（3 处） | 保留：那一轮的补丁与验证记录 |
| `docs/biomni-parity/ROUND4-20261118.md`（1 处） | 保留：「品牌门禁 grep 零命中 Phylo / BioGenius」的实测记录 |
| `docs/biomni-parity/SURFACE-MODEL-20261118.md`（2 处） | 保留：取证来源（见 §三.2） |
| `docs/biomni-parity/evidence/surface/mk_surface_ev.py`、`surface-model-20261118.json` | **本轮已改**：生成器与产物里的写死路径 |
| `docs/biomni-rebuild/i18n-20261109/evidence/task13-ssr-test.log`（3 处） | 保留：Node 栈里出现的旧检出目录名，属原始输出 |
| `scripts/check-public-brand.mjs`（1 处） | 保留：门禁正则自身 |

判据只有一条：它会不会让今天的读者以为产品还叫 `BioGenius`。上面标「保留」的没有一处是
以 `BioGenius` 自称——它们要么是 URL，要么在说「不许出现 BioGenius」，要么是日志里的旧目录名。
