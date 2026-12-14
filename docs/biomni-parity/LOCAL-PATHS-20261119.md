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
| 退役品牌名 | 21 | 10 | 2026-11-19 的扫描计数。旧目录、旧单元和旧仓库 slug 已从正文示例删除；2026-12-14 该名字已从仓库与品牌门禁中整体清除，现为 0 |

`upstream/` 是第三方源码树，里面 16 处 `C:/Users/…` 来自上游自己的测试夹具，不属本仓库口径。

复核方式：对 tracked 文本文件逐行匹配 `E:[\\/]`、`C:[\\/]Users[\\/]`、`/(?:e|E)/<字母>`、
`ResDomain`、`biomni-dive`、`patch-w0`、`patch-atlas`、`work[\\/]patches`、`_evidence`（退役品牌名已于 2026-12-14 清除，不再列入复核项）。

## 三、保留，但在这里说明它们是历史记录

1. `docs/biomni-parity/CANONICAL.md` §一 表格中的
   `E:/ResDomain/_evidence/review/pr546-MANIFEST-20261110.json`：
   这一行证明「1747 行那份清单是外部本地副本、不产于本仓库」。路径不能删——删了就没有
   排除依据；也不该改——改了就不是那份文件的原位。
2. `docs/biomni-parity/SURFACE-MODEL-20261118.md` 的取证来源是仓库内
   `_ui_capture/pages/ui__pricing.html`（账本里 27 条 pricing 控件没有记域）。
   采集时的本机绝对路径已从正文删除；入库前做过脱敏，因此比采集时少 60 B（69,727 vs 69,787）。
3. `docs/biomni-rebuild/**`、`outputs/**` 下的全部 `.log`：原始测试输出，逐字保留。
   其中的 `C:\Users\…\AppData\Local\Temp\…` 是当次 SQLite 夹具的临时库路径，
   复核者据此能确认「每次测试用的是独立库」。

## 四、看着像路径、其实不该动的地方

- `tests/data-core.test.ts` 的 `E:/biomni/blobs/object-store`、`E:\\bio\\store\\`：
  盘符根的测试夹具，断言的是 `resolveDataRef` 对 Windows 盘符的归一化，不含用户名或机器目录。
- `tests/test_airway_scientific_acceptance.py` 的 `E:/nonexistent/c.csv`：
  显式不存在的路径，用来测 fail-closed 分支。
- `scripts/check-public-brand.mjs` 里的退役产品名：那是门禁正则自身，删了门禁就失效。
  仓库现在的 GitHub 名是 `lcviovoiv-bot/bioagent`。单元文件里不再写旧仓库 URL。

## 五、退役名

2026-11-19 扫描时，退役产品名还出现在旧检出目录、发版记录和一份已经过时的仓库 URL 说明里。这些旧路径和旧 slug 后来已从正文去掉。仍保留的只有两件事：公开品牌门禁用它做拦截词，以及营销页记录「页面不得出现该退役名」的自检。现行产品名是 BioAgent / 智生云算。

`docs/biomni-parity/evidence/surface/mk_surface_ev.py` 与 `surface-model-20261118.json` 在 2026-11-19 那轮已经去掉写死的本机路径。
