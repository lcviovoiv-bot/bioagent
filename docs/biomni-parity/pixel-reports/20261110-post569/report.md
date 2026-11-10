# 像素 + DOM 对比报告

- 生成时间：2026-11-10T02:44:19.283Z
- 基线目录：`E:\ResDomain\_parity\_scratch\b1\baseline`
- 当前目录：`E:\ResDomain\_parity\_scratch\b1\current-final\out`
- 判定阈值：像素差 ≤ 2%；单像素阈值 30（sum）
- 判定：**FAIL**（0/3 个 state 通过）

| 视口 | 状态 | 像素差 % | DOM 文本 | 控件 | 环境 | 判定 |
|---|---|---:|---|---|---|---|
| desktop-1680x1050 | pipelines.tab-modules | 10.8013 | 不可用 | 不可用 | 一致 | FAIL |
| desktop-1680x1050 | pipelines.tab-pipelines | 8.8846 | 不可用 | 不可用 | 一致 | FAIL |
| desktop-1680x1050 | pricing.default | 51.8366 | 不可用 | 不可用 | 一致 | FAIL |

## 捕获环境

- 当前侧浏览器：Chrome/131.0.6778.33
- 基线侧浏览器：未记录（归档 PNG）
- 当前侧 capture-summary 浏览器：Chrome/131.0.6778.33

## 运行说明

- current: #569 后 + PipelinesView 按归档 DOM 对齐（wp5-ui @513d1b86 + 本地改动）在 GCP pixel-env 镜像内抓取；基线：REFERENCE-INDEX.json 归档 PNG（Windows Chrome，1680x1050）
- 环境：Chromium 131.0.6778.33 / Node 24.19.0 / Noto Sans CJK / TZ Asia/Shanghai / zh-CN / DPR 1 / 1680x1050；应用经 SSH 反向隧道访问本机 dev server

## 基线 DOM 指标不可用

- 3/3 个 state 的基线只有归档 PNG（`REFERENCE-INDEX.json`），没有运行时 DOM metrics。
- 这些 state 的 DOM 文本/控件判定不可用，按「两项必须同时满足」一律计为 FAIL；像素差仍然有效。
- 补 DOM 基线的方法见 `docs/biomni-parity/pixel-env/README.md` §7/§10，不要在报告里伪造数字。

## 差异分布（区域归因，只报告不判定）

每块给出「该区域内差异像素占比」和「占全页差异像素的份额」，用来区分布局/颜色/字体/数据缺口。

### desktop-1680x1050/pipelines.tab-modules（全页 10.8013%）

| 区域 | 矩形 x,y,w,h | 区域差异 % | 占全部差异 |
|---|---|---:|---:|
| rail | 0,0,60,1050 | 7.03 | 2.32% |
| sidebar | 60,0,320,1050 | 9.19 | 16.21% |
| main-header | 380,0,1300,150 | 1.88 | 1.93% |
| main-tabs | 380,150,1300,80 | 6.54 | 3.57% |
| main-cards | 380,230,1300,215 | 12.78 | 18.75% |
| main-list | 380,445,300,605 | 21.43 | 20.41% |
| main-detail | 680,445,1000,605 | 11.59 | 36.8% |

### desktop-1680x1050/pipelines.tab-pipelines（全页 8.8846%）

| 区域 | 矩形 x,y,w,h | 区域差异 % | 占全部差异 |
|---|---|---:|---:|
| rail | 0,0,60,1050 | 7.03 | 2.83% |
| sidebar | 60,0,320,1050 | 9.19 | 19.71% |
| main-header | 380,0,1300,150 | 1.87 | 2.33% |
| main-tabs | 380,150,1300,80 | 8.36 | 5.55% |
| main-cards | 380,230,1300,215 | 9.44 | 16.83% |
| main-list | 380,445,300,605 | 16.91 | 19.58% |
| main-detail | 680,445,1000,605 | 8.6 | 33.18% |

### desktop-1680x1050/pricing.default（全页 51.8366%）

| 区域 | 矩形 x,y,w,h | 区域差异 % | 占全部差异 |
|---|---|---:|---:|
| rail | 0,0,60,1050 | 3.21 | 0.22% |
| sidebar | 60,0,320,1050 | 50.45 | 18.54% |
| main-header | 380,0,1300,150 | 8.59 | 1.83% |
| main-tabs | 380,150,1300,80 | 6.2 | 0.7% |
| main-cards | 380,230,1300,215 | 72.65 | 22.21% |
| main-list | 380,445,300,605 | 73.17 | 14.52% |
| main-detail | 680,445,1000,605 | 63.44 | 41.97% |

## 未通过明细

### desktop-1680x1050/pipelines.tab-modules
- 像素差 10.8013% > 2%
- 基线没有运行时 DOM 指标（索引只有 PNG），DOM 文本/控件判定不可用

### desktop-1680x1050/pipelines.tab-pipelines
- 像素差 8.8846% > 2%
- 基线没有运行时 DOM 指标（索引只有 PNG），DOM 文本/控件判定不可用

### desktop-1680x1050/pricing.default
- 像素差 51.8366% > 2%
- 基线没有运行时 DOM 指标（索引只有 PNG），DOM 文本/控件判定不可用

## 阈值来源

- 像素差 ≤ 2%，同时 DOM 文本与控件数量完全一致：`docs/biomni-1to1-agent-handoff-20261109.md` §4.3。
- 单像素阈值 30（sum RGB）：沿用 `docs/biomni-parity/PIXEL-DIFF-20261106.md` 的既有做法。

> 只满足像素差或 DOM 任一项不算通过；两项必须同时满足。


---

## 归因分析（人工，2026-11-10，B1 pipelines 路由，两轮对齐）

本节的数字不是判定依据；判定只看上面 `compare.mjs` 的退出码。本节回答「#569 布局修复后 / `PipelinesView` 对齐后还差多少、差在哪、为什么仍然 FAIL」。

### 1. 本轮做了什么

| 项 | 值 |
|---|---|
| Docker | 本机 Docker Desktop 4.91.0 起不来（`docker info` 连不上 npipe；后台日志：`initializing engine paths ... cannot find registry key "SOFTWARE\\Docker Inc.\\Docker Desktop"`，`wsl.exe --version` 退出 1）。改用 GCP 主机 `ubuntu@1.117.65.211` 的 Docker（29.6.1）构建并运行镜像。 |
| 镜像 | `biogenius-pixel-env:2026-11-10`；`check-env` 通过：node v24.19.0、Playwright 1.49.1、Chromium 131.0.6778.33、TZ Asia/Shanghai、LANG zh_CN.UTF-8、Noto Sans CJK SC、1680x1050。 |
| 应用 | `E:\ResDomain\_parity\wp5-ui` @ `513d1b86`（含 #569），`next dev --webpack --port 43127`，SQLite `prisma/dev.db`（#568 同一份 seed 与登录态）。本轮在该工作区改了 `PipelinesView.tsx` 与 `pipeline-hub.ts`（见 §3），需按同内容落到主 worktree。 |
| 网络 | 容器在 GCP 上 `--network host`；本机 `ssh -R 127.0.0.1:43127:127.0.0.1:43127` 反向隧道。 |
| 抓取 | `capture --plan /work/plan.json --out /work/out --base-url http://127.0.0.1:43127 --auth /work/auth.json --state ... --load-timeout 240000 --state-timeout 600000 --settle 5000 --include-text`，3/3 成功。 |
| 基线 | `REFERENCE-INDEX.json` 的归档 PNG（Windows 本机 Chrome，1680x1050），`baseline-from-index.mjs` 生成；**没有运行时 DOM metrics**。 |

### 2. 三轮数字

| state | #568（#569 前） | 第一次（#569 后） | 第二次（`PipelinesView` 对齐后） |
|---|---:|---:|---:|
| pipelines.tab-pipelines | 11.7325% | 11.0043% | **8.8846%** |
| pipelines.tab-modules | 10.7629%（无效：抓的是默认 tab） | 12.2094%（真实 modules） | **10.8013%** |
| pricing.default | 51.5268% | 51.8366% | 51.8366%（本轮未改 pricing） |

`tab-pipelines` 从 11.73% 降到 **8.88%**；`tab-modules` 的真实差异从 12.21% 降到 **10.80%**。仍高于 2% 通过线。

### 3. 第二次对齐改了什么（`PipelinesView.tsx` / `pipeline-hub.ts`）

按 `_ui_capture/pages/pipelines__tab_pipelines.html` 的归档类名逐项对齐：

| 元素 | 改前 | 改后（= 参照） |
|---|---|---|
| 容器 | `px-4 py-7 ... lg:pt-[60px]` | `mx-auto max-w-7xl px-5 py-8 sm:px-8` |
| header | `mb-10`，`text-xs tracking-widest`，`font-serif text-4xl` | `mb-6 flex items-center gap-4`，`text-[10px] uppercase tracking-wider`，`font-display text-2xl leading-tight` |
| tabs | `mb-12`，`rounded-lg`，按钮 `px-4 py-2` | `mb-5 inline-flex h-10 rounded-md p-1`，按钮 `rounded-sm px-3 py-1.5`，选中 `bg-background shadow-sm` |
| 自定义流水线块 | `mb-6 p-7`，`mt-6 pt-6` | `rounded-2xl border-dashed p-5`，`mt-4 border-t pt-4` |
| 技能卡 | `min-h-[150px] p-5`，`gap-3`，箭头 `→` 文本 | `min-h-28 p-3`，`gap-2`，链接色 `text-muted-foreground` + `ArrowRight h-3.5` |
| 主网格 | `lg:grid-cols-[380px_...]` | `items-start gap-5 lg:grid-cols-[260px_minmax(0,1fr)]` |
| 流水线卡 | 只有名称，`font-semibold` | 名称 `text-sm font-medium` + 上游英文描述 `mt-1 text-xs leading-5`；选中 `border-primary bg-primary/10` |
| 详情面板 | `p-5 sm:p-7`，输入输出无底色 | `p-5`，输入/输出 `rounded-xl bg-muted/40 p-4`，`list-inside` |
| 文档链接 | 拓扑之后，无下划线 | 输入/输出之后、拓扑之前，`underline underline-offset-4` |
| 拓扑 | 包在 `mt-6` section 里 | `h3 mt-6` + `p mt-1 text-xs` + `PipelineTopology`（自带 `h-[480px]` 边框） |
| 相关分析 | 空列表也渲染「尚未关联」 | `related.length > 0` 才渲染（fetchngs 参照页没有这一节） |
| 流水线描述 | 用 `zh` 一句话 | 用上游英文 `description`（与参照一致；Biomni 的中文界面也保留英文流程描述） |
| 输入/输出文案 | `details.inputs[locale]` | `details.inputs.en`（参照页为英文） |
| modules 页签 | 「模块参考」标题 + 大卡片（含描述、计数、分成两块） | `space-y-5`：说明卡 + 搜索/类型行 + `md:grid-cols-2` 的 `<details>` 卡片（描述折叠）+ 标签 `text-[10px]` |

改完后：tabs 从 y≈165 回到 y≈100，流水线列表从 y≈590 回到 y≈445，列表列宽 380→260，详情列起点 805→690，与参照扫描线一致。差异图上整块的「双轮廓错位」基本消失，剩下的是文字边缘和少数换行造成的位移。

### 4. 剩余差异（按区域份额）

`pipelines.tab-pipelines`（8.8846%）的区域归因：

| 区域 | 区域差异 % | 占全部差异 | 主要原因 |
|---|---:|---:|---|
| rail | 7.03 | 2.83% | 参照的 logo/图标与当前占位图标不同（60px 宽已一致） |
| sidebar | 9.19 | 19.71% | 会话/云盘数据为空（seed 只有用户/项目/钱包） |
| main-header | 1.87 | 2.33% | 项目名（`Quick Tasks` vs `演示项目 · 小鼠 R...`）+ 字体边缘 |
| main-tabs | 8.36 | 5.55% | 两个 tab 的文字边缘；`模块` 未选中态底色 |
| main-cards | 9.44 | 16.83% | 技能卡文字边缘、按钮文字宽度 |
| main-list | 16.91 | 19.58% | 卡片描述换行行数不同（英文在 260px 宽下 2–4 行） |
| main-detail | 8.6 | 33.18% | 输出列表换行多一行 → 文档链接/拓扑整体下移；拓扑内部节点文字边缘 |

`pipelines.tab-modules`（10.8013%）的结构与 tab-pipelines 相同：header/tabs 已对齐，剩余集中在 module 卡片的文字边缘、sidebar 数据、rail 图标。

### 5. 为什么还差 8.9%：跨 OS 字体度量，不是布局

- 基线是 Windows 本机 Chrome（`SF Pro Text` / `Helvetica Neue`），当前容器用 Noto Sans CJK SC（`bodyFontFamily` 在 Linux 上全部回退，见 capture JSON 的 `metrics.env.bodyFontFamily`）。
- 同样 DOM、同样宽度下，文字换行行数不同：例如 `A samplesheet and study metadata for downstream analysis` 在参照里 1 行、当前 2 行；`rnaseq` 描述在参照 2 行、当前 3 行。行数一变，后续块整体位移，diff 就被放大。
- 差异图（`report.md` 附带的 diffs）显示红色是**字形边缘 + 少数块位移**，不是整页错位；这与 §10.1 的已知局限一致。
- 结论：**用 Windows 归档 PNG 作基线，像素差存在 >2% 的下限**；继续调字号/换行去凑 2% 会破坏 1:1 的 DOM/字号，不建议。要消除这一项，只能把参照端在同一镜像里重抓（需要 Biomni 访问权，U1/O3）。

### 6. 为什么退出码仍不是 0（结构性阻塞）

`compare.mjs` 要求「像素差 ≤ 2% **且** DOM 文本/控件一致」。`baseline-from-index.mjs` 的基线只有 PNG，`metrics = null`；比较时 DOM 判定记为「不可用」，并按「两项必须同时满足」**一律 FAIL**（`compare.mjs:436-440`）。因此：

- 即使 `PipelinesView` 做到与参照像素 0%，用索引 PNG 作基线，退出码仍然是 1；
- 要让退出码为 0，只有：① 在同一镜像里重抓参照端（需要 Biomni 访问权）；② 用户明确批准像素优先、DOM 缺失只告警（改 §4.3 口径）；③ 用静态 DOM 近似（`reference-dom-extract.mjs` 已声明不参与判定，不能伪造）。

本轮没有改判定口径，也没有伪造 DOM 基线。

### 7. 环境自稳定性与区分度（README §7 第 3/4 项）

- **自稳定性**：同一 state（`pipelines.tab-pipelines`）用同样容器参数连续抓两次再互比：像素差 **0%**、DOM 文本/控件一致、环境一致，`compare.mjs` 退出码 **0**（1/1 PASS，见同目录 `stability.md`）。
- **区分度**：同一轮抓到的 `pipelines.tab-pipelines` 与 `pipelines.tab-modules` 互比 **7.40%**（>2%），说明两个页签确实是不同状态，tab 动作有效。
- 因此 FAIL 来自（a）基线 PNG 没有运行时 metrics（§6），加上（b）真实的跨 OS 字体/数据差异（§4/§5），不是工具噪声或抓取失败。

### 8. 本轮顺手修掉的环境问题

1. **`fonts.conf` 是非法 XML，之前整份被 fontconfig 忽略。** 注释里写了 `--font-render-hinting` / `--disable-lcd-text`，XML 注释不允许连续两个连字符，`fc-cache` 报 `not well-formed (invalid token)`，字体别名与去 hinting 从未生效。已改注释并验证 XML；重建后 `font-sans` 解析到 `Noto Sans CJK SC`。**这会让当前侧渲染与 #568 的镜像略有差异，跨轮数字只作方向性参考。**
2. **tab 点击早于 hydration。** `action-overrides.json` 在 click 前加 `waitFor [role=tablist]` + `wait 3000ms`；`pipelines.tab-modules` 从「默认 tab 的重复截图」（controls 51 / nodes 328）变成真实 modules 页（controls 59 / nodes 733）。
3. **Docker Desktop 不可用时的替代路径**：GCP 构建/运行镜像 + 本机反向隧道；构建时用本地 `Dockerfile.gcp` 把 apt 源换成 `mirrors.cloud.tencent.com`（仅加速，未提交），Playwright Chromium 从 akamai 镜像下载成功。

### 9. 下一步（按优先级）

1. **侧栏 fixture**：用 `captured-sessions/` 灌 9 会话 + 2 文件 + 相对时间，消除 sidebar 的 ~1.7pp（19.7% 份额）。
2. **rail 图标/logo**：按参照补齐，消除 rail 的 7.03% 区域差异（全页 ~0.25pp）。
3. **DOM 基线决策**（O3）：拿 Biomni 访问权在同一镜像重抓参照端，或由用户明确批准像素优先口径；在此之前 `compare.mjs` 退出码不可能为 0。
4. 不建议为了凑 2% 改字号/行高/换行：那会偏离参照 DOM，且仍然消不掉字形边缘差异。
