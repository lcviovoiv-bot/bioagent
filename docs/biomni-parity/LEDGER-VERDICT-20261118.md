# 账本口径裁决 · 1616 与 1758 之争（2026-11-18）

## 一、结论先说

仓库里"目前没有可信的整站复刻百分比"这句话是对的，但**根因不是统计时点不同，而是两份权威文件在回答两个不同的问题却抢同一个答案**。

| 问题 | 正确答案 |
|---|---|
| 我们要覆盖多少能力点？ | **1758**（`MANIFEST-20261110.json`）。它是 1616 的**严格超集**，多出的 142 条落在 1105 完全没建的域上 |
| 这些能力点里有多少已证明可用？ | **不能是单一百分比**。必须四数分列：已验证 615 (35.0%) / 行为正确拒绝 131 (7.5%) / 确认缺失 36 (2.0%) / 未验证 956 (54.4%) / 不适用 20 (1.1%) |

`CANONICAL.md` 用 1616 作分母，效果等于**把 142 个能力点从账本里删掉**——这也是一种"靠缩小分母抬分"。
它要求回到的旧口径，正是 `SCORING-20261113.md` 明确判定为"高估"并已修正掉的那一套。

**而且这不只是文档问题。** Phase 0 的行动派发表 `LEDGER-20261113.json` 就是用 1105 生成的，它把 **495 条控件**列为"只差同环境像素比对"；用 1110 的运行时证据复核，其中 **477 条（96.4%）是页面上从未测到过的控件**。照它干活会做错事（§6.4）。

**因此裁决：覆盖面与通过率分母均以 `MANIFEST-20261110.json` 为准；`CANONICAL.md` §一、§二、§五 需要修正，其 §3.1/§3.2 两条修正应保留；`LEDGER-20261113.json` 需要用 1110 重新派发。**

---

## 二、两份文件各自的主张（原文）

`CANONICAL.md`（11-14，自称"**生效**。以下口径与本文件冲突时，以本文件为准"）：

> **只有 `docs/biomni-parity/MANIFEST-20261105.json`（1616 行）作准。**
> 生成器 `scripts/biomni-parity-manifest.mjs` 只认 4 个状态：`full | partial | missing | fail-closed`
> **`unverified` 和 `n/a` 会被静默降级为 `missing`。**
> §五 重生成检查清单：总行数仍为 1616；状态值只出现 4 种（无 `unverified`/`n/a`）

`docs/biomni-parity/README.md`（11-10）：

> ## 验收清单（L1-L5 的唯一来源）
> `MANIFEST-20261110.json` 是 L1-L5 验收的行级清单
> `MANIFEST-20261105.json` / `MANIFEST-20261109.json` **保留为只读基线**，脚本不会重写它们。

两者不可能同时成立。

---

## 三、事实对账：1105 与 1110 的真实关系

对账脚本 `scripts/ledger_reconcile.mjs`，产物 `evidence/ledger-reconcile-20261118.json`。

```
1105 = 1616 行   full 121 / partial 851 / missing 513 / fail-closed 131
1109 = 1710 行   full 122 / partial 897 / missing 554 / fail-closed 131 / n/a 6
1110 = 1758 行   full 149 / partial 466 / unverified 956 / missing 36 / fail-closed 131 / n/a 20

id 并集 1758 | 共有 1616 | 仅 1105 有 0 | 仅 1110 有 142
```

**关键：`仅 1105 有 = 0`。** 1105 的每一行 id 都在 1110 里。没有任何能力点因为换清单而消失——1110 是超集，不是替代品。

### 3.1 多出的 142 条是什么

| 域 | 条数 | 性质 |
|---|---:|---|
| `api.route` | 61 | 11-09 之后合入 main 的 API 路由 |
| `api.public` | 24 | openapi 的 24 个公开操作（1105 完全没有这个域） |
| `flags.*`（6 子域合计） | 35 | **正好等于 `FLAGS-35-MAP.md` 的 35 个开关** |
| `apps.query` | 6 | Atlas/MJFF 查询模板 |
| `billing.trigger` | 4 | 计费触发点 |
| `trace` | 4 | 追踪 |
| `followups` | 4 | 追问 |
| `science-review` | 2 | 科学审阅 |
| `kernel.a1` / `api.sse` | 1 + 1 | — |

35 个开关在 1105 里**一行都没有**。用 1616 作分母，等于宣称"上游这 35 个开关我们不需要验收"——这与项目目标直接冲突。

### 3.2 状态迁移 1128 条

```
479  missing   -> unverified
477  partial   -> unverified
360  partial   -> partial
131  fail-closed -> fail-closed
121  full      -> full
 18  missing   -> missing
 10  missing   -> n/a
  8  partial   -> missing
  6  missing   -> partial
  4  partial   -> n/a
  2  partial   -> full
```

`479 + 477 = 956`，即 1110 全部 `unverified` 的来源。**没有一条是从 `full` 掉下来的**（121 条 `full→full` 全数保留），说明这不是"成绩被改差"，而是"没测过的从'部分通过'里拿出来"。

---

## 四、时间线：矛盾怎么产生的

| 日期 | 事件 |
|---|---|
| 11-05 | `MANIFEST-20261105.json` 生成（1616 行，4 态） |
| 11-09 | 新增 9 个域 → `MANIFEST-20261109.json`（1710 行） |
| **11-10** | `d031b649 feat(parity): score ui.control from a runtime DOM capture, not from strings` → 1110（1758 行，6 态） |
| 11-10 | README #587 声明 1110 为 L1-L5 唯一来源 |
| **11-13** | `060f76da` 给 956 条未测逐条写明原因；新增 `SCORING-20261113.md` |
| **11-14** | `3c2908df` 新增 `CANONICAL.md`，判定只有 1616 作准 |
| 11-17 | `6db43b39` 品牌清除（对 1110 仅 +5/-5） |

`CANONICAL.md` 写于口径修正**之后**，却要求回到修正之前。而它给出的两条论据都不成立：

1. **"生成器只认 4 个状态"** — 源码第 54 行：`const STATUSES = ["full","partial","unverified","missing","fail-closed","n/a"]`，六态。
2. **"1764 那份不产于本仓库"** — 本仓库确有 `docs/biomni-parity/MANIFEST-20261110.json`，**1758 行**，`generator` 字段同样是 `scripts/biomni-parity-manifest.mjs`。CANONICAL 的候选表列了 1616 / 1747 / 1764，**漏掉了唯一真实存在的第三份**；其中 1747 它标注为外部路径 `E:/ResDomain/_evidence/review/pr546-…`，说明当时对账用的是本地副本，不是仓库文件。

`SCORING-20261113.md` 早已预告了这场冲突：

> 改完之后通过率会下降，那是之前被高估的部分被扣掉，不是功能退化。

---

## 五、CANONICAL §五 六项检查的形式化验证

拿 `MANIFEST-20261110.json` 逐条验：

| # | 检查项 | 要求 | 实际 | 结果 |
|---|---|---|---|---|
| 1 | 总行数 | 1616 | 1758 | ✗ |
| 2 | 状态种类 | 只有 4 种 | 6 种 | ✗ |
| 3 | 无 `unverified`/`n/a` | 0 / 0 | 956 / 20 | ✗ |
| 4 | `kernel.r` 带 `evidence_conflict` | 4 条 | **0 条** | ✗ |
| 5 | `enterprise-39c441` 改判 `missing` | missing | `missing` | ✓ |
| 6 | `ui.control` 行数 | 998 | 998 | ✓ |

**2 项成立、4 项不成立。**

第 1–3 项不是"数据没跟上"，而是**结构上不可能**：

- `OUT` 硬编码为 `MANIFEST-20261110.json`（第 49 行）——生成器**从不写** 1105 文件；
- `BASELINE` 硬编码为 `MANIFEST-20261109.json`（第 52 行）——基线是 1710 行的 1109，不是 1616 的 1105；
- `TODAY = "2026-11-10"` 硬编码（第 56 行）。

所以"按 §五 跑 `npm run parity:manifest` 之后总行数仍是 1616"这句话，用当前生成器**永远无法通过**。一份要求他人遵守的验收清单，自身不可执行。

第 4 项是**真实回退**：`kernel.r` 的 4 条全部没有 `evidence_conflict` 字段，yhbatch 行仍是原 notes `Tianhe R 4.5.3 validated on yhbatch 7287133; production session pending`。CANONICAL §3.1 要求撤回这条声明（版本号与作业号均与 `docs/tianhe-r-chat-bridge.md` 不符），该修正已丢失，需重做。

---

## 六、三套通过率口径，以及虚高是怎么发生的

| 口径 | 分母 | full | partial | unverified | full+partial | 剔掉未测后的分母 |
|---|---:|---:|---:|---:|---:|---:|
| 1105（CANONICAL 判作准） | 1616 | 121 | 851 | 0 | **60.1%** | 60.1% |
| 1110（README 判唯一来源） | 1758 | 149 | 466 | 956 | **35.0%** | 78.6% |
| 1110 按 CANONICAL 规则降级 | 1758 | 149 | 466 | → missing | 35.0% | 35.0% |

三个数字都能算出来，问题在于**哪一个敢写进验收**。

### 6.1 60.1% 为什么不能用

差值 25.1 个百分点，几乎全部来自 `ui.control` 一个域：

| | 1105 | 1110 |
|---|---:|---:|
| `ui.control` 总数 | 998 | 998 |
| `partial` | **495** | **13** |
| `partial` 占比 | 49.6% | 1.3% |

而这 495 条的判据，`SCORING-20261113.md` 写得很清楚：

> 判 `ui.control` 的依据，是标签是否出现在 `src/**/*.{ts,tsx}` 的任意位置 … 为了让评分器看见，`src/lib/biomni-parity/ui-control-capture-labels.ts` 直接列了一串字符串，`TaskDock.tsx` 再把它们 re-export 一次。**这些字符串不渲染任何东西，但足以让行翻成 `partial`。**

也就是说 495 条里有多少是"页面上真能点到一个叫这个名字的控件"，在旧口径下**根本不是被测量的事**。

### 6.1.1 397 条"从缺失变存在"，界面只改了 13 条

`ui.control` 在 1105 文件里的实际分布是 `partial 495 / missing 503`（**没有一条 full**）。
而 `SCORING-20261113.md` 追述"改之前"是 `partial 892 / missing 106`。两者差值**双向对称**：

```
1105 文件（11-05）   partial 495   missing 503
SCORING 追述（11-13） partial 892   missing 106
                     差值    +397         -397
```

即有 **397 条控件在 11-05 → 11-13 之间从 `missing` 翻成了 `partial`**，而同期真正新增的界面控件，按 `SCORING` §5/§6 的名单只有 **13 条**
（`about` `blog` `email` `faq` `pricing` `pricing-faq` `privacy-policy` `terms-of-service` `accept-all` `decline` `cookie-settings` `close` `open-menu`）。

差额约 380 条，来源在 `SCORING` 里被点名为：

> 为了让评分器看见，`src/lib/biomni-parity/ui-control-capture-labels.ts` 直接列了一串字符串

也就是说，**"完成度"在这 8 天里涨了 24.6 个百分点（397/1616），其中界面侧的真实贡献不超过 0.8 个百分点（13/1616）。** 这不是统计时点差异，是可以按条数对上的评分器自证。
（严格说 397 中可能有少量是真实的非界面实现，但规模远小于 397，不影响量级判断。）

### 6.2 78.6% 是最危险的那个

如果只算"已验证过的"（`1758 − 956 − 20 = 782`），通过率会飙到 **78.6%**。这就是验收框架要防的"靠未测把分母做小来抬分"——**它会比 60.1% 再虚高 43.6 个百分点**。

### 6.3 可报的只有四数分列

```
full          149   8.5%    代码 + 契约测试都在（UI 还需抓取）
partial       466  26.5%    代码在，1:1 DOM/文本/像素对比未做 / 运行时已渲染
fail-closed   131   7.5%    上游工具明确拒绝而非编造结果 —— 行为正确，不是缺失
missing        36   2.0%    源码里找不到对应实现
unverified    956  54.4%    未测量（781 无采集计划 + 175 等登录态）
n/a            20   1.1%    外部托管页，不归我们渲染
            ----- ------
             1758 100.0%
```

### 6.4 代价：613 条行动派发里，477 条指向不存在的控件

这一节是全篇最要紧的——**口径错不只是数字难看，它会派发错误的工作。**

`scripts/parity-ledger.mjs` 是 Phase 0 的"接下来该干什么"派发表，默认输入正是 `MANIFEST-20261105.json`：

```js
const MANIFEST = argManifest > 0 ? … : join(ROOT, "docs", "biomni-parity", "MANIFEST-20261105.json");
const OUT = join(ROOT, "docs", "biomni-parity", "LEDGER-20261113.json");
```

它产出的 `LEDGER-20261113.json`（1,616 行，`source.manifestSha256 = 36d6f40f…`，与 `CANONICAL.md` 引用的 sha 完全一致）里有 **613 条 `improv_ui`**。脚本对 `improv_ui` 的定义是：

> `improv_ui` — 界面 partial，**源码已有 label**，只差同环境像素比对

"源码已有 label"——这正是 11-13 上午被 `SCORING-20261113.md` 判定无效的那条判据。

拆开这 613 条，再用 1110 的运行时状态复核：

```
improv_ui 613 = ui.control 495 + ui.page 110 + ui.state 8

ui.control 495 条在 1110 里的实际状态：
    unverified 477   ← 从未在页面上测到
    partial       7   ← 真的渲染出来了
    missing       7
    n/a           4
```

| 派发内容 | 条数 | 站不站得住 |
|---|---:|---|
| `ui.page` + `ui.state`（页面/状态"只差比对"） | 118 | 站得住（1110 里 117 条为 partial） |
| `ui.control` 的像素比对工作 | 495 | **477 条（96.4%）站不住** |

**如果照 LEDGER 干活，团队会去给 477 个页面上根本没有的控件做像素比对。** 而真正需要登录态才能测的那 175 条，在 LEDGER 里同样被归入 `improv_ui`——**真该测的和根本不存在被混成同一堆。**

这就是"两份文件抢同一个答案"的真实代价。它不是文档洁癖问题。

> 时间线加重了这一判断：`d031b649`（运行时证据改造）与 `parity-ledger.mjs` 产出的 `LEDGER-20261113.json` **是同一天**。
> 上午刚证明"字符串不算证据"，傍晚的派发表仍用含有字符串判据的旧清单去分配 495 条 UI 工作。

### 6.5 更糟的是，它给每一行写了"抓包已渲染"

`classify()` 的判据是**纯状态映射，不做任何证据校验**：

```js
if (domain.startsWith("ui.")) {
  if (status === "partial") {
    return {
      disposition: "improv_ui",
      blocking: "credential",
      reason: "label 已在 src，抓包已渲染；缺同环境像素比对，需上游登录",
    };
  }
```

三处问题叠在一起：

1. **判据**：`status === "partial"` 就归 `improv_ui`。而 1105 的 partial 判据是"src 里有这个字符串"。
2. **陈述**：`reason` 里硬编码"**抓包已渲染**"。对那 477 条来说，这句话与运行时证据直接冲突——它们从未被采到过。
3. **阻塞类型**：`blocking: "credential"` 宣称这些活"只缺一个上游登录"。**这是一个假阻塞**：给了账号也测不到页面上不存在的控件。

**这条最该被记住的地方在于它会自我延续**：只要有人问"为什么复刻进度卡住"，这份账本都会回答"还缺一个账号，给了就能推进 613 条"。而实际上其中 477 条与账号无关。

真正因缺账号而阻塞的，只有 `plan.authed.json` 里那 **175** 条（§七）。**613 与 175 是两个完全不同的数**，混在一起会让阻塞看起来比实际大 3.5 倍。

---

## 七、956 条未验证的两种原因（三方咬合）

`unverified` 不是"没测就算了"，每一行都带自己的原因，且三个文件在同一批数字上完全对上：

| 原因 | 条数 | MANIFEST notes |
|---|---:|---|
| 六类排除项，无采集计划 | **781** | `not captured, see docs/biomni-parity/COVERAGE-20261113.md` |
| 已排进计划，等登录态 | **175** | `queued for capture in plan.authed.json but not run yet: needs an authenticated session` |

```
MANIFEST:  956 = 781 + 175
COVERAGE:  998 = 13 + 15 + 14 + 175 + 781
plan.authed.json: 175 条计划
```

三份独立文件在 **175** 与 **781** 上逐值咬合。这说明账本内部是自洽与可追溯的——它的问题从来不是"数字乱",而是"两份文件抢同一个解释权"。

---

## 八、可执行修正

### 8.1 `CANONICAL.md` 要改的三处

| 位置 | 现状 | 改为 |
|---|---|---|
| §一 候选表 | 1616 / 1747 / 1764，判 1616 作准 | 补入 `MANIFEST-20261110.json`（1758 行，本仓库，同一生成器）；判 1758 为覆盖面基线 |
| §二 | "只有 4 个状态，unverified/n/a 静默降级为 missing" | 改为 6 态；`unverified` 是"未测量"，**不得计入通过率分子，也不得强行降级为 missing**（降级会把"没测"和"确认缺失"混为一谈） |
| §五 | 检查总行数 1616 / 4 态 | 检查总行数 1758 / 6 态；`unverified` 必须能按其原因二分（计划内 vs 排除项） |

### 8.2 必须保留的

- §3.2 `enterprise-39c441 → missing`（已生效）
- §三 状态语义纪律：**禁止把"未测量"写成通过**。这条与 SCORING 的改造方向一致，只是实现手段应为 `unverified` 而非降级 `missing`。

### 8.3 需重做的

- §3.1 `kernel.r` 的 `evidence_conflict` 字段已在后续提交中丢失（4 条全无），需重新生成时补回，否则"yhbatch 已验证"这条不实声明会继续留在账本里。
- **`LEDGER-20261113.json` 需用 1110 重新派发**：现版把 495 条 `ui.control` 标为"只差像素比对"、`blocking: credential`，其中 477 条在运行时证据里从未出现过。
- **`parity-ledger.mjs` 的 `classify()` 要改成证据校验，而不是状态映射**：对 `ui.*` 行，不能用 `status === "partial"` 直接派 `improv_ui`，而应在 `docs/biomni-parity/evidence/runtime-controls/*.json` 里查该行的 `sha1(tag|name|state)` 是否存在；查不到就归 `unverified`，并保留"未采集"而非"缺凭证"的阻塞类型。`reason` 里的"抓包已渲染"必须由证据推出，不能硬编码。

### 8.4 建议的门禁（本轮已实现其一）

- `scripts/parity-ledger-audit.mjs`（本轮新增）：六条断言，含"四数之和 == 总行数""B ⊇ A 无 id 消失""每条 unverified 可归属原因"。四数之外的口径（如"剔掉未测重算分母"）在脚本里显式标记为 `forbidden_metric`。

### 8.5 对外报数规则

1. **不报单一整站百分比**。四数分列 + 分域明细。
2. 分母固定 **1758**，不得按"已验证项"重算分母。
3. `fail-closed` 单列并标"行为正确"，不计入"通过"也不计入"缺失"。
4. 每次重生成后跑 `ledger-audit.mjs`，四数之和必须等于总行数。

---

## 九、边界与未做

- **未实跑生成器**：本地工作树缺 `scripts/biomni-parity-manifest.mjs`、`MANIFEST-20261109.json`、`plan.authed.json`，不是有效 checkout。上述"检查清单不可执行"的结论来自源码行号级静态证据（第 49/52/54/56 行），不是运行结果。
- **未修正仓库文件**：本文只做裁决与建议，`CANONICAL.md` / `README.md` 的改动应作为独立 PR，由口径负责人确认后再落。
- **未复核 1747 / 1764 两个数字的原始出处**：CANONICAL 标注 1747 来自 `E:/ResDomain/_evidence/review/pr546-MANIFEST-20261110.json`（本地路径，本机无此文件），1764 无出处。
- **未判定 `ui.control` 剩余 13 条 partial 是否足够**：那是像素/DOM 1:1 的问题，属另一条线。

## 十、证据

```
evidence/MANIFEST-20261105.json                  1616 行（1616 原文）
evidence/ledger/MANIFEST-20261109.json           1710 行
evidence/ledger/MANIFEST-20261110.json           1758 行
evidence/ledger/MANIFEST-20261110-COMPARISON.md  生成器自带的 1109→1110 对比
evidence/SCORING-20261113.md                     口径修正三轮日志（892 / 0 / 13 的由来）
evidence/LEDGER-20261113.json                    Phase 0 行动派发表（1616 行，613 条 improv_ui）
evidence/existing-parity-ledger.mjs              派发脚本（默认输入 1105，improv_ui 定义为"源码已有 label"）
evidence/CANONICAL.md                            被裁决的口径文件
evidence/parity-README.md                        README 原文
evidence/gen/biomni-parity-manifest.mjs          生成器源码（1476 行）
evidence/ledger-reconcile-20261118.json          id 级对账结果
evidence/ledger-semantics-20261118.json          语义自证 + 四口径通过率
scripts/ledger_reconcile.mjs                     对账脚本
scripts/ledger_semantics.mjs                     语义与通过率脚本
```
