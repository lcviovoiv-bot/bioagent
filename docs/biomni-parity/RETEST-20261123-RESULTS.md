# BioAgent 产线复测结果（2026-11-23，账号「测试」）

复测对象：`https://bioagent.cloud`，VERSION `90a3e39390cd…`，BUILD `90a3e393`，NEXT `WnvLu8nFEoJUx5rm1HUE7`。
方法：真实登录态浏览器（Chrome，CDP 驱动）+ 直接 HTTP/接口取证；每条都留截图或终端输出。

结论速览：**11 条规格里 6 条通过、2 条不通过、3 条未测**（未测项需要实际跑任务，消耗额度）。

---

## 一、通过

| 条目 | 实测 | 证据 |
|---|---|---|
| P1-1 项目创建 | 只填名字即创建成功并落在项目列表，没有 405；同名再建弹中文「已有同名项目，请换一个名字」；名字为空时提交按钮禁用（不会发请求） | `p1-dup-err2.png` |
| P1-1 命令面板一次点击 | Ctrl+K → 输入 `benchmark10` → 唯一命中 `benchmark10.csv`（类型「文件」）→ 单击即跳到 `/files?drive=project-drive&previewFile=benchmark10.csv&relPath=…`，面板自动关闭 | CDP eval 触发原生 click 后读回 URL |
| P1-1 文件预览深链 | `/files?drive=project-drive&previewFile=benchmark10.csv` 一次直达该文件预览，表头识别为列名、可全屏 | `p1-1-deeplink.png` |
| P1-2 技能计数与复制 | 全部 102 / 我的 1 / 智生云算 101，三者自洽（101 官方 + 1 自建）；复制官方技能后我的 +1 | `skills-list.png` |
| P1-2 旧别名 | `/skills/phylo-create-skill` → **308** 到规范 slug（Next 用 308 表达「永久」，手册写的 301 属表述差异） | `curl -I` |
| P1-3 个性化持久化 | 代码语言 R、图片格式 SVG、主题「现代」三项同时记住（不是只记最后一项）；刷新后三项仍选中；「沿用上一次会话的结果」开关与自定义指令同样持久；只 PUT `instructions` 时其它字段不被清空 | `settings?section=personalization` 前后 DOM 对照 |
| P2-2 最新动态 | 帮助菜单 → 最新动态，就地弹窗，URL 保持 `/new`（不跳 `/workbench/whats-new` 死链） | `p2-2-whats-new.png` |

---

## 二、不通过（含根因与定位）

### D1 技能详情页全部卡在「正在加载技能…」（严重）

- 现象：任意 `/skills/<slug>`（官方或旧别名）页面正文只有加载态；服务器返回 200。
- 根因链：
  1. 该路由有 `src/app/skills/[id]/loading.tsx`，即页面被包在 Suspense 里；
  2. 产线 HTML 里 `<div hidden id="S:0">` 内是**未解析的占位** `<template id="P:1">`，全文只有一处激活脚本 `$RC("B:0","S:0")`，**没有** `S:1` 的激活脚本；
  3. 因此内层边界永不落地，用户永远看到 `loading.tsx` 的兜底。
- 与代码无关的证据：用本地 `.next`（`BUILD_ID=WnvLu8nFEoJUx5rm1HUE7`，与产线同一份产物）`next start` 复现同样现象；直接 `curl` 的 HTML 里正文其实在 flight 数据中（含「临床试验」「把握度」「已启用」），说明**服务端渲染是成功的，坏在流式片段与激活脚本不配套**。
- **已排除是产物陈旧**：删掉 `.next` 重新 `next build`（`BUILD_ID=H9ia0a1jmUf-SCnvoCUNA`）后，
  输出形态一模一样（仍只有 `$RC("B:0","S:0")`，`S:1` 无激活脚本），浏览器里仍然只有加载态，
  且**没有任何 JS 报错**（`window.onerror` / `unhandledrejection` / `console.error` 全空）。
  浏览器 DOM 完整（89 KB，http/1.1），不是传输截断。
- 影响：技能详情（P1-2 的「新建并跳详情」「官方只读提示」）无法在产线验收。
- 继续排查的下一步：`/pipelines` 也有 `loading.tsx` 但能正常解析，所以问题不在 `loading.tsx` 本身；
  最可能的差别是「动态段 + 服务端 `await` 数据」这条路径。可做的一次判别实验：
  给该页加 `export const dynamic = "force-dynamic"`（或临时移走 `loading.tsx`）后重建，
  看 `S:1` 是否出现配套激活脚本。

### D2 Atlas 未采集靶点没有任何预标注，点进去才失败

- 现象：`/workbench/apps/target-atlas` 正常（147 targets，APOE 0.76 在列），但列表里**没有**「未采集」标注；点 APOE 后 iframe 报 `query snapshot not captured` + 一个无效的 Retry。
- 根因：`isTargetCaptured()`（`atlas/app-bridge.ts:172`）在 `src/` 下**没有任何调用点** —— W8 只写了纯函数和 8 条单测，UI 从未接线，所以测试绿但功能没生效。
- 数据侧证据：`/bioagent-apps/atlas/app-query-index.json` 只登记了 3 条（1 dashboard + APP + PSEN1），147 个靶点里 **145 个未采集**；`/bioagent-apps/atlas/targets/APOE.html` 直接 404。
- 可行修法（已验证）：靶点 SQL 是 `:'slug'` 占位模板（bundle 里 `const NC`），`replaceAll(":'slug'", "'APP'")` 后 `normalizeAppSql` + `fnv1a32` 能**精确复算**出产线登记的两条（APP `len=13351 hash=fe35911c`、PSEN1 `len=13355 hash=a3766e60`）。据此可在 iframe 渲染后给未采集行打标并禁用点击。

### D3 技能搜索：没有匹配类型标注，且手册点名的技能不存在

- 实现是字面子串（`SkillsView.tsx:126-147`，拼 name/slug/description/category/tags 后 `includes`），无「精确/前缀/标签/模糊」标注。
- `fastq` 召回 3 条；`fastqc` 0 条；`fastq_qc` 0 条。目录里没有手册写的 `fastq_qc_stats`，最接近的是 `rnaseq-fastq-to-counts` —— 手册该条的预期需要改写。

### D4 计费披露不在页面上

- `/pricing`、`/wallet`、`/upgrade` 三个入口的默认视图都搜不到「含税 / 自然月 / 不结转 / 可退款」；这四条只在 `pro-upgrade-dialog.tsx:165-167` 的弹窗里。

### D5 文案（小）

- 个性化说明中文写「指导 **Biomni** 如何为您服务」，同段下一句又是「告诉 **BioAgent** 该怎么回答你」；英文版本来就是 BioAgent。→ **已修**。
- 项目创建页占位符是英文 `Name your project` / `Describe your project, goals, subject, etc...`。→ **已修**（改走 `tx()`，并补 `TEXT_EN`）。

---

## 三、未测（需要实际跑任务，消耗额度）

| 条目 | 原因 |
|---|---|
| P0-1 上传原件字节保真 | 需要上传三个样本并逐个下载做 `sha256`/`cmp`，未做 |
| P0-2 产物物化（结果区 / ZIP / republish 幂等） | 需要跑一个能出产物的任务 |
| P0-3 失败态四枚举 + 额度 402 横幅 | 需要制造失败与额度不足 |
| P0-4 三方一致性（正文 / 文件 / manifest） | 需要跑统计类任务并逐值核对 |

---

## 四、复测中顺带确认的环境事实

- 产线服务名 `biomni.service`；`.next` 的 `BUILD_ID` 与 `NEXT` 响应头一致，说明前端产物就是 `90a3e393` 那一份。
- `prisma db push` 与 additive 迁移的已知限制见 `RELEASE-20261122.md`，本轮未再触发。
