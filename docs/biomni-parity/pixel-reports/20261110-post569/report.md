# 像素 + DOM 对比报告

- 生成时间：2026-11-10T02:33:42.143Z
- 基线目录：`E:\ResDomain\_parity\_scratch\b1\baseline`
- 当前目录：`E:\ResDomain\_parity\_scratch\b1\current-post569`
- 判定阈值：像素差 ≤ 2%；单像素阈值 30（sum）
- 判定：**FAIL**（0/3 个 state 通过）

| 视口 | 状态 | 像素差 % | DOM 文本 | 控件 | 环境 | 判定 |
|---|---|---:|---|---|---|---|
| desktop-1680x1050 | pipelines.tab-modules | 12.2094 | 不可用 | 不可用 | 一致 | FAIL |
| desktop-1680x1050 | pipelines.tab-pipelines | 11.0043 | 不可用 | 不可用 | 一致 | FAIL |
| desktop-1680x1050 | pricing.default | 51.8366 | 不可用 | 不可用 | 一致 | FAIL |

## 捕获环境

- 当前侧浏览器：Chrome/131.0.6778.33
- 基线侧浏览器：未记录（归档 PNG）
- 当前侧 capture-summary 浏览器：Chrome/131.0.6778.33

## 运行说明

- current: #569 后（wp5-ui @513d1b86）在 GCP 构建的 pixel-env 镜像内抓取；基线：REFERENCE-INDEX.json 归档 PNG（Windows Chrome，1680x1050）
- 环境：Chromium 131.0.6778.33 / Node 24.19.0 / Noto Sans CJK / TZ Asia/Shanghai / zh-CN / DPR 1 / 1680x1050；应用经 SSH 反向隧道访问本机 dev server
- tab 动作：waitFor [role=tablist] + wait 3000ms + click（#568 的 click 早于 hydration，本次已修）

## 基线 DOM 指标不可用

- 3/3 个 state 的基线只有归档 PNG（`REFERENCE-INDEX.json`），没有运行时 DOM metrics。
- 这些 state 的 DOM 文本/控件判定不可用，按「两项必须同时满足」一律计为 FAIL；像素差仍然有效。
- 补 DOM 基线的方法见 `docs/biomni-parity/pixel-env/README.md` §7/§10，不要在报告里伪造数字。

## 差异分布（区域归因，只报告不判定）

每块给出「该区域内差异像素占比」和「占全页差异像素的份额」，用来区分布局/颜色/字体/数据缺口。

### desktop-1680x1050/pipelines.tab-modules（全页 12.2094%）

| 区域 | 矩形 x,y,w,h | 区域差异 % | 占全部差异 |
|---|---|---:|---:|
| rail | 0,0,60,1050 | 7.03 | 2.06% |
| sidebar | 60,0,320,1050 | 9.19 | 14.34% |
| main-header | 380,0,1300,150 | 3.4 | 3.08% |
| main-tabs | 380,150,1300,80 | 4.37 | 2.11% |
| main-cards | 380,230,1300,215 | 13.96 | 18.12% |
| main-list | 380,445,300,605 | 25.56 | 21.54% |
| main-detail | 680,445,1000,605 | 13.8 | 38.75% |

### desktop-1680x1050/pipelines.tab-pipelines（全页 11.0043%）

| 区域 | 矩形 x,y,w,h | 区域差异 % | 占全部差异 |
|---|---|---:|---:|
| rail | 0,0,60,1050 | 7.03 | 2.28% |
| sidebar | 60,0,320,1050 | 9.19 | 15.91% |
| main-header | 380,0,1300,150 | 3.26 | 3.27% |
| main-tabs | 380,150,1300,80 | 9.94 | 5.32% |
| main-cards | 380,230,1300,215 | 11.53 | 16.6% |
| main-list | 380,445,300,605 | 16.4 | 15.34% |
| main-detail | 680,445,1000,605 | 13.24 | 41.27% |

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
- 像素差 12.2094% > 2%
- 基线没有运行时 DOM 指标（索引只有 PNG），DOM 文本/控件判定不可用

### desktop-1680x1050/pipelines.tab-pipelines
- 像素差 11.0043% > 2%
- 基线没有运行时 DOM 指标（索引只有 PNG），DOM 文本/控件判定不可用

### desktop-1680x1050/pricing.default
- 像素差 51.8366% > 2%
- 基线没有运行时 DOM 指标（索引只有 PNG），DOM 文本/控件判定不可用

## 阈值来源

- 像素差 ≤ 2%，同时 DOM 文本与控件数量完全一致：`docs/biomni-1to1-agent-handoff-20261109.md` §4.3。
- 单像素阈值 30（sum RGB）：沿用 `docs/biomni-parity/PIXEL-DIFF-20261106.md` 的既有做法。

> 只满足像素差或 DOM 任一项不算通过；两项必须同时满足。


---

## 归因分析（人工，2026-11-10 复跑，B1 pipelines 路由）

本节的数字不是判定依据；判定只看上面 `compare.mjs` 的退出码。本节回答「#569 布局修复后还差多少、差在哪、为什么仍然 FAIL」。

### 1. 本轮做了什么

| 项 | 值 |
|---|---|
| Docker | 本机 Docker Desktop 4.91.0 起不来（`docker info` 连不上 npipe；后台日志：`initializing engine paths ... cannot find registry key "SOFTWARE\\Docker Inc.\\Docker Desktop"`，`wsl.exe --version` 退出 1）。改用 GCP 主机 `ubuntu@1.117.65.211` 的 Docker（29.6.1）构建并运行镜像。 |
| 镜像 | `biogenius-pixel-env:2026-11-10`，与 #568 同一 Dockerfile；`check-env` 通过：node v24.19.0、Playwright 1.49.1、Chromium 131.0.6778.33、TZ Asia/Shanghai、LANG zh_CN.UTF-8、Noto Sans CJK SC、1680x1050。 |
| 应用 | `E:\ResDomain\_parity\wp5-ui` @ `513d1b86`（含 #569），`next dev --webpack --port 43127`，SQLite `prisma/dev.db`（#568 同一份 seed 与登录态，session 有效期到 2026-11-16）。 |
| 网络 | 容器在 GCP 上以 `--network host` 运行；本机到 GCP 开 `ssh -R 127.0.0.1:43127:127.0.0.1:43127` 反向隧道，容器访问 `http://127.0.0.1:43127`。 |
| 抓取 | `capture --plan /work/plan.json --out /work/out --base-url http://127.0.0.1:43127 --auth /work/auth.json --state pipelines.tab-pipelines --state pipelines.tab-modules --state pricing.default --load-timeout 240000 --state-timeout 600000 --settle 5000 --include-text`，3/3 成功。 |
| 基线 | `REFERENCE-INDEX.json` 的归档 PNG（Windows 本机 Chrome，1680x1050），`baseline-from-index.mjs` 生成；**没有运行时 DOM metrics**。 |

### 2. #569 前后对比（同一基线、同一 seed 数据）

| state | #568（布局修复前） | 本轮（#569 后） | 说明 |
|---|---:|---:|---|
| pipelines.tab-pipelines | 11.7325% | **11.0043%** | 默认 tab；−0.73pp |
| pipelines.tab-modules | 10.7629% | **12.2094%** | #568 那次 `?tab=` 不生效，实际抓到的是默认 tab；本轮 click 生效（controls 51→59、nodes 328→699），**两次数字不可直接比较** |
| pricing.default | 51.5268% | **51.8366%** | 手册 D4 允许的币种/价格差异，不在本路由验收范围 |

结论：外壳几何（rail 60 / sidebar 320 / 内容起点 x=380）已与参照对齐，但 `/pipelines` 路由自身仍有 **~11%** 的差异，**远未到 2%**。`/pipelines` 的差异不是「整页水平位移」了，而是路由内部布局与内容。

### 3. 剩余差异的四个来源（按区域份额）

`pipelines.tab-pipelines` 的区域归因：main-detail 41.27%、main-cards 16.6%、sidebar 15.91%、main-list 15.34%、main-tabs 5.32%、rail 2.28%。逐项对应到代码/参照 DOM：

#### 3.1 路由容器与 header 的垂直节奏（影响整页）

参照归档 DOM（`_ui_capture/pages/pipelines__tab_pipelines.html`）与当前 `PipelinesView.tsx` 的类名对比：

| 元素 | 参照 | 当前 | 影响 |
|---|---|---|---|
| 外层容器 | `mx-auto max-w-7xl px-5 py-8 sm:px-8` | `px-4 py-7 sm:px-8 lg:pt-[60px] lg:pb-10` | 当前多 ~52px 顶部留白，整页下移 |
| header | `mb-6 flex items-center gap-4` | `mb-10` | +16px |
| eyebrow | `text-[10px] uppercase tracking-wider` | `text-xs font-medium tracking-widest` | 字号/字距不同 |
| h1 | `truncate font-display text-2xl font-normal leading-tight` | `mt-1 font-serif text-4xl font-normal tracking-tight` | 当前 36px，参照 24px；标题高度多 ~20px |
| tabs | `inline-flex h-10 rounded-md bg-muted p-1 ... mb-5`，按钮 `px-3 py-1.5` | `flex w-fit gap-1 rounded-lg p-1 ... mb-12`，按钮 `px-4 py-2` | 当前 tabs 在 y≈165，参照 y≈105；相差 ~55px |
| tab 内容 | `mt-2` + `space-y-6` | 直接 `mb-6` 等 | 段间距不同 |

证据：同一条 y 扫描线上，参照的 tabs 在 100–130，本轮截图的 tabs 在 160–190；参照的流水线列表从 y≈445 开始，本轮从 y≈590 开始。**这一层修好后，main-header/tabs/cards 的差异会大幅下降。**

#### 3.2 主内容网格与卡片（影响 list/detail）

| 元素 | 参照 | 当前 |
|---|---|---|
| 主网格 | `grid items-start gap-5 lg:grid-cols-[260px_minmax(0,1fr)]` | `lg:grid-cols-[380px_minmax(0,1fr)]` |
| 列表 nav | `grid gap-2 sm:grid-cols-2 lg:grid-cols-1` | `space-y-2` + 内层 `grid ...` |
| 卡片 | `rounded-xl border p-4`；名称 `text-sm font-medium` + 描述 `mt-1 block text-xs leading-5` | `px-4 py-4`；只有名称 `font-semibold`，**无描述行** |
| 详情面板 | `rounded-2xl border bg-card p-5` | `p-5 sm:p-7` |
| 输入/输出 | `mt-5 grid gap-4 sm:grid-cols-2`，每块 `rounded-xl bg-muted/40 p-4` | `mt-6 grid gap-5`，无底色、`list-disc pl-5` |
| 文档链接 | 输入/输出之后、拓扑之前，`mt-4 underline underline-offset-4` | 拓扑之后，无下划线 |
| 拓扑 | `h-[480px] overflow-hidden rounded-xl border` | `PipelineTopology`（高度/边框需按参照核对） |

当前列表列宽 380（参照 260），导致右侧详情从 x≈805 开始，而参照是 x≈690；这是 main-detail 区域 41% 差异的主因。卡片缺描述行则直接造成列表区 15% 差异。

#### 3.3 侧栏数据缺失（影响 sidebar 15.9%）

参照账号有 9 条会话（`waiting 2`）、2 个云盘文件（`airway_metadata.csv`、`airway_rawcounts.csv`）和相对时间；本轮 `db:reset` 的 seed 只有用户/项目/钱包，侧栏是空态。这是**像素环境的数据快照问题**，不是 CSS 问题。只做像素抓取时可按 `src/lib/biomni/captured-sessions/` 的归档 fixture 灌确定性数据（不改生产 seed），否则 sidebar 会稳定差 ~2pp（全页）。

#### 3.4 字体/渲染差异（全页噪声，无法归零）

基线是 Windows 本机 Chrome（`SF Pro Text`/`Helvetica Neue` 等），当前容器是 Noto Sans CJK；应用 CSS 的 `bodyFontFamily` 在 Linux 上全部回退。文字边缘在差异图上呈全页红边，这是 §10.1 已声明的已知局限，不能靠改 CSS 消除。**只有把参照端在同一镜像里重抓，才能消除这一项。**

### 4. 为什么退出码不是 0（结构性阻塞，不是本次改动能解的）

`compare.mjs` 的判定要求「像素差 ≤ 2% **且** DOM 文本/控件一致」。`baseline-from-index.mjs` 生成的基线只有 PNG，`metrics = null`；比较时 DOM 判定记为「不可用」，并按「两项必须同时满足」**一律 FAIL**（`compare.mjs:436-440`）。因此：

- 即使把 `PipelinesView` 改到像素 0%，用索引 PNG 作基线，退出码仍然是 1；
- 要让退出码为 0，只有三条路：
  1. **在同一镜像里重抓参照端**（需要 Biomni 访问权，U1/O3），得到运行时 DOM metrics 与同字体截图；
  2. 用户明确批准把判定降级为「像素优先、DOM 缺失只告警」（改 §4.3 口径，不建议静默做）；
  3. 用归档 HTML 的静态 DOM 近似替代运行时 metrics（`reference-dom-extract.mjs` 已明确标注「近似、不参与判定」，不能用来伪造通过）。

本轮没有改判定口径，也没有伪造 DOM 基线；报告按现有规则判 FAIL。

### 5. 本轮顺手修掉的环境问题（已实测）

1. **`fonts.conf` 是非法 XML，之前整份被 fontconfig 忽略。** 第 6 行注释里写了 `--font-render-hinting` / `--disable-lcd-text`，XML 注释不允许连续两个连字符，`fc-cache` 报 `not well-formed (invalid token)`，导致自定义字体别名与去 hinting 设置从未生效。已改成不带双连字符的描述并验证 `xml.dom.minidom` 可解析；重建镜像后 `check-env` 输出 `font-sans: NotoSansCJK-Regular.ttc "Noto Sans CJK SC"`。**注意：这改变了当前侧渲染，与 #568 的截图不是严格同环境，前后数字只能作方向性参考。**
2. **tab 点击早于 hydration。** `action-overrides.json` 原来只有 `click`，在 dev server 上点击发生在 React hydration 之前，`?tab=modules` 也未被应用读取。本轮在 click 前加 `waitFor [role=tablist]` + `wait 3000ms`，重建 plan 后 `pipelines.tab-modules` 抓到了真实 modules 页（controls 59 / nodes 699，默认 tab 是 51 / 328），说明动作序列已可用。
3. **Docker Desktop 不可用时的替代路径**已跑通：GCP 上构建/运行镜像、本机 dev server 走反向 SSH 隧道。构建时为避开 `deb.debian.org` 的 ~26KB/s 限速，用本地 `Dockerfile.gcp` 把 apt 源换成 `mirrors.cloud.tencent.com`（仅构建加速，未提交；镜像内版本与 Dockerfile 一致）。Playwright 的 Chromium 从 `playwright-akamai.azureedge.net` 下载成功。

### 6. 环境自稳定性与区分度（README §7 第 3/4 项，本轮补做）

- **自稳定性**：同一 state（`pipelines.tab-pipelines`）用同样容器参数连续抓两次，再互比：像素差 **0%**、DOM 文本/控件一致、环境一致，`compare.mjs` 退出码 **0**（1/1 PASS）。说明抓取链路可重复，且「两侧都有运行时 metrics 时 compare 能返回 0」。
- **区分度**：同一轮抓到的 `pipelines.tab-pipelines` 与 `pipelines.tab-modules` 互比 **7.40%**（>2%），说明确实抓到了两个不同页签，tab 动作有效，不是同一页截了两次。
- 因此本报告的 FAIL 来自（a）基线 PNG 没有运行时 metrics（§4，结构性），加上（b）真实的 UI/数据差异（§3），不是工具噪声或抓取失败。

### 7. 下一步（按优先级）

1. **对齐 `PipelinesView` 到归档 DOM 的类名**（§3.1/§3.2，一处 PR）：容器/header/tabs 垂直节奏、260px 列表、卡片描述行、输入输出底色、文档链接位置、拓扑高度。目标是先把 tab-pipelines 从 11.0% 降到个位数低位。
2. **侧栏 fixture**：用 `captured-sessions/` 灌 9 会话 + 2 文件 + 相对时间，消除 §3.3 的 ~2pp。
3. **DOM 基线决策**（O3）：拿 Biomni 访问权在同一镜像重抓参照端，或由用户明确批准像素优先口径；在此之前 `compare.mjs` 退出码不可能为 0。
4. 再抓一次 `pipelines.tab-modules`（本轮 12.21%），按 §3.2 修完 modules 页签的列表/分页后再判定。
