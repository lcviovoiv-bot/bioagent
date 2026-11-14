# Canonical Manifest 口径（唯一权威定义）

日期：2026-11-14
状态：**生效**。以下口径与本文件冲突时，以本文件为准。

---

## 一、哪一份清单作准

**只有 `docs/biomni-parity/MANIFEST-20261105.json`（1616 行）作准。**

判定依据 [实测]：

| 候选 | 行数 | 结论 |
|---|---|---|
| `MANIFEST-20261105.json` | 1616 | ✅ 本仓库生成器产物，sha256 `36d6f40f…` |
| `E:/ResDomain/_evidence/review/pr546-MANIFEST-20261110.json` | 1747 | ❌ 有 n/a 无 unverified，与生成器口径不符 |
| 方案引用的 1764 行清单 | 1764 | ❌ **不产于本仓库** |

**结论**：1764 那份不再寻找、不再对账。方案里所有基于 1764 的数字（1004 / 760 / 1022）视为**历史参考**，不作为验收分母。

---

## 二、状态集合（只有 4 个）

生成器 `scripts/biomni-parity-manifest.mjs` 只认 4 个状态：

```
full | partial | missing | fail-closed
```

**`unverified` 和 `n/a` 会被静默降级为 `missing`。** 这是已知行为，不是 bug。

因此：
- 需要表达"声称验证但不可复现"时，**不能引入 `unverified`**，只能：
  1. 保持 `partial`（保守值）
  2. 在 `notes` 里写明声明已撤回
  3. 加 `evidence_conflict` 字段记录冲突细节
- 需要表达"永久不做"时，用独立出账文件（`phase6/*/ledger-*.json`）的 `status_target: "frozen"`，**不改清单状态**。

---

## 三、已生效的清单修正（重生成时必须保留）

### 3.1 `kernel.r` — yhbatch 验证声明撤回

| 项 | 内容 |
|---|---|
| 行 | `domain == "kernel.r"` 且 `reference` 含 `yhbatch` |
| 原 notes | `Tianhe R 4.5.3 validated on yhbatch 7287133; production session pending` |
| 问题 | 桥默认 `A1_TIANHE_R_RSCRIPT=/vol8/appsoftware/R/R-4.2.2/bin/Rscript`；`docs/tianhe-r-chat-bridge.md` 记录 smoke 作业 `7287076–7287079`、R 4.2.2。版本号与作业号**均不符** |
| 处置 | 声明撤回，`status` 保持 `partial`，新增 `evidence_conflict` 字段 |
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

`npm run parity:manifest` 之后必须核验：

- [ ] 总行数仍为 1616
- [ ] 状态值只出现 4 种（无 `unverified` / `n/a`）
- [ ] `kernel.r` 的 yhbatch 行仍带 `evidence_conflict`（若丢失，重新执行 3.1）
- [ ] `enterprise-39c441` 已改判 `missing`（若丢失，重新执行 3.2）
- [ ] `ui.control` 行数仍为 998
