# PAGE-AUDIT-20261106-v3 — delta after email / Atlas expression / deploy

- 基线：v2（parity 45 / partial 37 / stub 3 / divergent 13 / absent 0 / n/a 12，缺口 40）
- 本版只记录 v2 后已落地并复核的项，不重判其余 81 行。

## 计数

| 状态 | v2 | v3 | Δ |
|---|---:|---:|---:|
| parity | 45 | **47** | +2 |
| partial | 37 | **35** | -2 |
| stub | 3 | 3 | 0 |
| divergent | 13 | 13 | 0 |
| absent | 0 | 0 | 0 |
| n/a | 12 | 12 | 0 |

缺口：**40 → 38**。

## 关闭

| # | 页 | v2 → v3 | 证据 |
|---:|---|---|---|
| 1 | settings__profile | 🟡 → ✅ | User.email + GET/PUT /api/settings/profile；设置页“更改邮箱”可编辑/保存；生产实测 test@example.com 写入并读回；migration profile-email-20261106.sql |
| 83 | app_target_atlas__target_detail__expression | 🟡 → ✅ | Cell Type Expression Profile：Normal 14 + AD 14 细胞类型，pct/mean/点大小/颜色均来自抓包；atlas-expression.ts |

## 仍未关闭

- #81 Genetics：Rare 16 行表已补，但 References 段仍缺 → partial 保持。
- #14/#49 file preview：Full Screen 已补，但首行作表头、大小/时间列仍缺 → partial 保持。
- #34 compute jobs：quota 行已补，但仍无耗时/日志/下载列 → partial 保持。
- #104/#106/#108：待办/笔记空态文案与抓包一致（messages.ts panel.emptyTodo / emptyNotes），但规划行等仍 partial；不要再把共享空态单独算 30+ 缺口。

## 结论

v3 缺口 **38**；下一批优先 #81 References、file preview 表头/列、#109 上传文件、#103/#105/#107 技能 chip。
