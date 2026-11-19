# Canonical Manifest 口径（唯一权威定义）

日期：2026-11-14（2026-11-18 按 `LEDGER-VERDICT-20261118.md` §8.1 修订）
状态：**生效**。以下口径与本文件冲突时，以本文件为准。

---

## 一、哪一份清单作准

**只有 `docs/biomni-parity/MANIFEST-20261110.json`（1758 行）作准，它是唯一真源分母。**

判定依据 [实测，`scripts/parity-ledger-audit.mjs` 可复跑]：

| 候选 | 行数 | 结论 |
|---|---|---|
| `MANIFEST-20261110.json` | 1758 | ✅ 本仓库生成器产物（六态），**覆盖面基线** |
| `MANIFEST-20261105.json` | 1616 | 只读历史基线；是 1758 的子集（仅 1105 有 0 条 / 仅 1110 有 142 条），**不得作分母** |
| `MANIFEST-20261109.json` | 1710 | 只读历史基线，生成器的上一版对比对象 |
| `E:/ResDomain/_evidence/review/pr546-MANIFEST-20261110.json` | 1747 | ❌ 外部本地副本，非本仓库产物 |
| 方案引用的 1764 行清单 | 1764 | ❌ **不产于本仓库** |

多出的 142 条全部落在 1105 没有建的域上：`api.route` 61 / `flags.*` 35 / `api.public` 24 / `apps.query` 6 / `billing.trigger` 4 / `trace` 4 / `followups` 4 / `science-review` 2 / `api.sse` 1 / `kernel.a1` 1。

**结论**：1764 那份不再寻找、不再对账；1616 / 1710 仅作历史对比。方案里所有基于 1764 的数字（1004 / 760 / 1022）视为**历史参考**。

---

## 二、状态集合（6 个）

生成器 `scripts/biomni-parity-manifest.mjs` 的 `STATUSES` 常量（六态表）认 6 个状态：

```
full | partial | unverified | missing | fail-closed | n/a
```

- 对外报数的 `verified` = `full` + `partial` 合并计数（代码在，1:1 DOM/像素比对未做也算在内，但必须同时给出 `unverified`，不得只报合并值）。
- **`unverified` 表示"未测量"，不得计入通过率分子，也不得降级为 `missing`**——降级会把"没测"和"确认缺失"混为一谈，正是 11-13 之前高估的来源。每条 `unverified` 必须能按原因二分（`COVERAGE-20261113.md` 六类排除项 / `plan.authed.json` 等登录态）。
- `n/a` 只用于 D3/D4 明确不复刻或外部托管的页面（provider-hosted），不计入缺失。

**CANONICAL 旧版"只有 4 个状态、unverified/n-a 静默降级为 missing"的表述已废止。**

**"声称验证但不可复现"不再靠降级表达**：`status` 保持 `partial`，在 `notes` 里写明声明已撤回，并加 `evidence_conflict` 字段记录冲突细节（见 §3.1）。"永久不做"用独立出账文件（`phase6/*/ledger-*.json`）的 `status_target: "frozen"` 表达，**不改清单状态**。

---

## 三、已生效的清单修正（重生成时必须保留）

### 3.1 `kernel.r` — yhbatch 验证声明撤回

| 项 | 内容 |
|---|---|
| 行 | `domain == "kernel.r"` 且 `reference` 含 `yhbatch`（当前清单里为 `kernel.r.tianhe-job-submit`） |
| 原 notes | `Tianhe R 4.5.3 validated on yhbatch 7287133; production session pending` |
| 问题 | 桥默认 `A1_TIANHE_R_RSCRIPT=/vol8/appsoftware/R/R-4.2.2/bin/Rscript`；`docs/tianhe-r-chat-bridge.md` 记录 smoke 作业 `7287076–7287079`、R 4.2.2。版本号与作业号**均不符** |
| 处置 | 声明撤回，`status` 保持 `partial`，新增 `evidence_conflict` 字段。**2026-11-18 实测：1758 行清单里 `evidence_conflict` 为 0 条；1616 行那份同样是 0 条 —— 本条修正从未落地过**；根因是生成器把该 notes 写死在 `kernel.r` 的 `tianhe-job-submit` 种子行（搜 `Tianhe R 4.5.3 validated on yhbatch`）且从不产出该字段，重生成必然覆盖。修法见本 PR 的 diff |
| 上游对照 | biomni `utils.py:24-52` 的 `run_r_code` 是 tempfile + `subprocess.run(["Rscript", …])`，**没有作业号概念**，该声明在语义上不可判定 |

### 3.2 `ui.control.a.enterprise-39c441` — partial 改判 missing

| 项 | 内容 |
|---|---|
| 原状态 | `partial` |
| 真实情况 | 仓库无 `/enterprise` 路由；partial 系 `"Enterprise"` 作为 FAQ 文案子串命中（`src/app/biomni/page.tsx:9,14`），非控件 |
| 处置 | 出账文件标 `status_now: "missing"`，清单状态待 Phase 0 重生成时改判 |

---

## 四、出账口径

### 4.1 企业桶：只出 1 条

依据 biomni 范式：企业/商用 = `commercial_mode: bool = False`（`config.py:47`）+ 换一份数据集字典（`a1.py:100-106`）。上游 `grep -i "enterprise|tenant|multi-user|saas"` **零命中**——没有多租户、没有客户桶、没有 SSO。

| 条目 | 处置 |
|---|---|
| `ui.control.a.enterprise-39c441` | 出账 1 条（`frozen`） |
| `features.enableCustomerBucketsUi` | 记 `adjacentNotFrozen`，`in_manifest: false` |
| `features.enableCustomerBucketUploads` | 记 `adjacentNotFrozen`，`in_manifest: false` |

**禁止**把上游服务端 flag 做成前端开关：上游 `false` 时界面不渲染，造开关等于造上游不存在的控件，像素比对永久失败。

### 4.2 kernel.r：4 条保持 frozen

按方案第 6 节。不因开关可开就制造 full。

---

## 五、重生成检查清单

`npm run parity:manifest` 之后必须核验（标 ★ 的已被 `npm run parity:audit` 写成断言，非 0 退出即失败）：

- [ ] 总行数为 **1758**（不是 1616：生成器只按 `PARITY_AS_OF` 写 `MANIFEST-<AS_OF>.json`，1616 那份是 11-05 的历史基线，重生成不会碰它）
- [ ] ★ 状态值出现 **6 种**（`full/partial/unverified/missing/fail-closed/n/a`）
- [ ] ★ `unverified` 按原因二分，且两数之和等于 `unverified` 总数（当前 781 无采集计划 + 175 等登录态 = 956）
- [ ] ★ 四数之和 == 总行数：`verified(full+partial) 615 / fail-closed 131 / missing 36 / unverified 956 / n/a 20 = 1758`
- [ ] ★ `kernel.r` 的 yhbatch 行带 `evidence_conflict`（若丢失，按 §3.1 改生成器里 `kernel.r` 的 `tianhe-job-submit` 种子行——搜 `Tianhe R 4.5.3 validated on yhbatch`，不要手改清单）
- [ ] ★ `enterprise-39c441` 为 `missing`（已生效；若回退，检查 `_ui_capture` 页面集合）
- [ ] `ui.control` 行数为 998，其中 `partial` 13 / `missing` 15 / `n/a` 14 / `unverified` 956
- [ ] ★ 与上一版清单做 id 级对比：`仅上一版有 = 0`（新清单必须是旧清单的超集，禁止靠删 id 抬分）

条文执行方式：`npm run parity:manifest && npm run parity:audit`（后者读 `MANIFEST-20261105.json` 与 `MANIFEST-20261110.json`，输出四数分列并把 `rate_if_drop_unmeasured` 标为 `forbidden_metric`）。

---

## 六、对外报数规则（2026-11-18 起）

1. **不报单一整站百分比**。只报四数分列（`verified / fail_closed / missing / unverified / n/a`）+ 分域明细。
2. 分母固定 **1758**，不得"剔除未测"或"剔除 n/a"后重算分母（该口径在 `parity-ledger-audit.mjs` 输出里名为 `rate_if_drop_unmeasured`，标记 `forbidden_metric`，禁止引用）。
3. `fail-closed` 单列并注明"上游明确拒绝 = 行为正确"，既不计入通过，也不计入缺失。
4. 每次重生成后跑 `npm run parity:audit`，四数之和必须等于总行数，否则不得对外发布该版数字。
