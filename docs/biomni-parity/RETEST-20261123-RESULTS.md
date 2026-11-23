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

### D1（判定已撤回）技能详情页「全卡加载态」——实为抓取/判读误差

- **2026-11-23 18:05 复核（CDP + 真实 Chrome，两条进入路径）**：直接打开
  `/skills/clinical-trial-design-simulation` → 正文 8321 字符、标题与 markdown 都在；
  从 `/skills` 列表真实鼠标点击进入 → t+500ms 起就是完整正文，`正在加载技能` 不出现；
  console error 0、network loadingFailed 0。
- **产线 101 个 slug 全量扫描**：HTTP 100 个 200，其中 **99 个带边界激活脚本**；
  唯一没有的是旧别名 `phylo-create-skill`（它走 308 分支，响应里本来就没有正文）。
- **原判的技术错误**：该页的收尾脚本是 `$RS("S:1","P:1")`（乱序流式 swap），
  不是 `$RC`。只对 `$RC` 计数会得到 0，于是被误读成「边界永不落地」。
  同理，「删 .next 重建后形态不变」也被这条误读带偏——形态确实不变，因为本来就该是 `$RS`。
- **仍然存在的两个真问题，已在本轮修掉（commit `f9496b75`）**：
  1. 正文被塞进 `<div hidden id="S:1">`，可见性依赖 body 末尾的激活脚本。尾部脚本一旦缺失
     （网关缓冲截断、chunk 404、关闭 JS），就退化成永久加载态且零报错。实测关闭 JS 时
     body 可见文本只有 7 个字符。修法：删掉 `src/app/skills/[id]/loading.tsx`，首屏正文直出。
  2. `notFound()` / `permanentRedirect()` 在兜底壳 flush 之后才抛，只能返回 **200 + 纯骨架**
     （软 404 / 软 308）。删掉 `loading.tsx` 后恢复真实状态码：未知 slug **404**、旧别名 **308**。
- **结论**：D1 作为「产线阻断项」**撤回**；作为「首屏结构 + 软 404」的隐患**已修**。
  修复后本地实测：`/skills/rnaseq-fastq-to-counts` 200 且正文直出（`skill-loading`=0、`$RS`=0）。
- 完整证据与判别见 `docs/biomni-parity/D1-ROOTCAUSE.md`。

### D2（已修复）Atlas 未采集靶点没有任何预标注，点进去才失败

- **状态**：commit `f9496b75` 已修。生产构建 + 真实 Chrome 实测：147 行里 145 行显示「未采集」，
  点 APOE 不再整页报错（就地给出「该靶点尚未采集档案快照…」），点 APP 仍正常进档案页。
  实现与验收见 `docs/biomni-parity/D2-ATLAS-CAPTURE.md`。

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
