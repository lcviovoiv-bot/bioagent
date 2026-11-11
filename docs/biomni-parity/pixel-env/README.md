# 截图与像素对比环境（WP1-c）

> **状态：镜像未构建、未验证。**
>
> 本目录是「设计 + 脚本 + 文档」交付。2026-11-09 在 `wp1-pixel` worktree 内**没有**执行
> `docker build`、**没有**下载 Chromium、**没有**对真实应用抓过一张截图：构建会下载约
> 130 MB 的 Chromium，超出本任务「单次命令 < 5 分钟」的预算。已完成的是静态与离线校验
> （见 §11「本轮验证记录」）。镜像可用之前，任何人不得引用本环境声称「像素 1:1 通过」。
> 构建后必须逐项完成 §7 检查清单。

对应手册：`docs/biomni-1to1-agent-handoff-20261109.md` §4.3（main 分支，#496）。
任务卡：`task-5`（WP1-c）。

---

## 1. 为什么需要固定镜像

§4.3 原文（要点）：

- 视口 **1680×1050** 和 **390 宽**两档。
- 固定 Chrome 版本与字体，放在 Docker 镜像里（**Windows 本机字体渲染不同，不能作为验收环境**）。
- 固定测试账号与种子数据（`npm run db:reset` 后的演示账号 `13800138000`）。
- 判定 = **像素差 ≤ 2% 且 DOM 文本与控件数量完全一致**。只满足一项不算通过。

推论：

1. 基线与当前**必须在同一个镜像里抓**。本仓库 `_ui_capture/pages/*.png` 是 Windows 本机
   Chrome 抓的，字体/DPR/抗锯齿都不同，**不能直接当基线**；它只适合做历史和结构参考。
2. 镜像只固定「浏览器 + 字体 + 时区 + 视口」。应用、数据库、种子数据不在镜像里，
   由使用者按 §4.3 另行启动（本机 dev server / staging / 生产只读账号均可）。
3. 像素与 DOM 两项**同时**满足才算通过；`compare.mjs` 的退出码就是这个判定的机器可读形式。

---

## 2. 目录结构

```text
docs/biomni-parity/pixel-env/
├── Dockerfile                 # 固定 Node/Playwright/Chromium/字体/时区
├── Dockerfile.dockerignore    # 构建上下文只保留脚本与入口，避免 node_modules 进上下文
├── entrypoint.sh              # check-env / serve / capture / shell
├── fonts.conf                 # fontconfig：中文优先 Noto Sans CJK SC、去 hinting
└── README.md                  # 本文件

scripts/pixel-diff/
├── capture.mjs                # 按 plan 抓 PNG + DOM 指标（裸 CDP，无第三方依赖）
├── pixel-diff.mjs             # 两张 PNG 的像素差百分比
├── dom-compare.mjs            # 两份 DOM 指标对比
├── compare.mjs                # 一次对比的汇总入口（判定 + 报告）
├── selftest.mjs               # 离线自检（25 项，不需要 Chromium）
├── lib/
│   ├── args.mjs               # CLI 参数
│   ├── cdp.mjs                # 最小 CDP 客户端
│   ├── diff.mjs               # 像素差算法 + 差异图
│   ├── metrics.mjs            # DOM 文本/控件指标 + 比较
│   ├── png.mjs                # 无依赖 PNG 解码/编码（只支持 8 位非隔行）
│   ├── plan.mjs               # plan 校验 / 归一化
│   └── util.mjs
└── states/
    ├── plan.example.json      # 示例抓取计划
    └── auth.example.json      # 登录态格式示例（值是占位符）
```

CDP 思路复用 `_ui_capture/*.mjs`：连 `--remote-debugging-port`，用
`Page.navigate` / `Runtime.evaluate` / `Page.captureScreenshot`，不引入 Playwright 运行时。
Playwright 在镜像里只负责「锁死并下载 Chromium」。

---

## 3. 镜像固定了什么

| 项 | 值 | 说明 |
|---|---|---|
| Node | `24.19.0`（`node:24.19.0-bookworm-slim`） | 与本仓库开发机一致 |
| Playwright | `1.49.1`（`ARG PLAYWRIGHT_VERSION`） | 只用于下载它锁定的 Chromium |
| Chromium | 由 Playwright 版本锁定 | 实际 build 号构建时写入 `/opt/pixel-env/versions.txt`；每次抓图的 JSON 也会记录 `Browser.getVersion` |
| 字体 | `fonts-noto-cjk` / `fonts-noto-core` / `fonts-noto-color-emoji` / `fonts-liberation` / `fonts-dejavu-core` | `fonts.conf` 固定匹配顺序与去除 hinting |
| 时区 | `TZ=Asia/Shanghai` + `/etc/localtime` + CDP `Emulation.setTimezoneOverride` | 镜像级 + 页面级双重固定 |
| 语言 | `LANG/LC_ALL=zh_CN.UTF-8` + CDP `Emulation.setLocaleOverride(zh-CN)` | |
| 视口 | `PIXEL_VIEWPORT=1680x1050`、`PIXEL_VIEWPORT_MOBILE=390x844` | plan 默认两档；DPR 固定 1 |
| 渲染开关 | `--force-color-profile=srgb`、`--disable-lcd-text`、`--font-render-hinting=none`、`--hide-scrollbars`、`--force-device-scale-factor=1` | 见 `entrypoint.sh` 的 `start_chrome` |
| 主题 | `prefers-color-scheme=light`（可覆盖） | 两套主题都要验，但一次只比一套 |

> 为什么 Playwright 只用来下浏览器、抓图却用裸 CDP：抓图逻辑要能在宿主机、容器、CI 里
> 跑，不能绑死在一个 npm 依赖上；而且 `_ui_capture/*.mjs` 已经验证了这套 CDP 用法。

---

## 4. 构建镜像

前置：Docker 24+（BuildKit），网络能拉 npm 包与 Playwright 的 Chromium。

在**仓库根目录**执行（构建上下文必须是根目录）：

```bash
docker build -f docs/biomni-parity/pixel-env/Dockerfile -t biogenius-pixel-env:2026-11-09 .
```

- `Dockerfile.dockerignore` 会把上下文裁剪到只含 `scripts/pixel-diff/**` 和
  `docs/biomni-parity/pixel-env/{entrypoint.sh,fonts.conf}`，不会把 `node_modules` 发进构建。
- 预计耗时/体积（**估算，未实测**）：构建 2–4 分钟；镜像 1.0–1.4 GB
  （Chromium 约 400–500 MB，Noto CJK 字体约 600–700 MB）。
- 构建结束会打印 `versions.txt`，里面有 `node` / `playwright` / `chromium` / `tzdata` /
  `fonts-noto-cjk` / `fontconfig` 的真实版本。**这四个数字就是这次对比的环境指纹**。

升级浏览器（会改变像素基线，必须重抓两侧基线）：

1. 改 `Dockerfile` 的 `ARG PLAYWRIGHT_VERSION`（必要时改 `ARG NODE_IMAGE`）；
2. 重新构建并换 tag；
3. 重抓基线与当前（旧基线全部作废，不能和新截图混比——`compare.mjs` 会因
   `browser` 不一致而直接判 FAIL）。

---

## 5. 环境自检

```bash
docker run --rm biogenius-pixel-env:2026-11-09 check-env
```

预期输出包含：

- `node: v24.19.0`
- `playwright: Version 1.49.1`
- `chrome: Chromium <版本号>`（版本号由 Playwright 决定）
- `timezone: TZ=Asia/Shanghai -> CST`、`node-timezone: Asia/Shanghai`
- `font-cjk: NotoSansCJK-Regular.ttc: "Noto Sans CJK SC" ...`
- `cjk-font-count:` 大于 0
- `viewport: 1680x1050 (mobile: 390x844)`
- `versions.txt:` 版本清单

`check-env` 会硬性断言时区和中文字体；失败退出码 2。它**不**启动浏览器渲染，像素级验证
见 §7。

---

## 6. 跑一次对比

### 6.1 准备

1. 目标端可达：参照端 + 当前端各一个 URL（本机 dev server、staging、或生产只读账号）。
   - Linux 上用 `--network host` 让容器访问宿主机；
   - Docker Desktop（Windows/macOS）用 `host.docker.internal` 作为 plan 的 `baseUrl`。
2. 固定测试数据：按 §4.3，先 `npm run db:reset` 并用 `13800138000` 登录，保证基线与当前
   的数据快照一致。
3. 登录态文件（值自填，**不要提交**），格式见 `scripts/pixel-diff/states/auth.example.json`：

```json
{
  "cookies": [
    {
      "name": "zs_session",
      "value": "REPLACE_WITH_REAL_SESSION_VALUE",
      "domain": ".phylo.bio",
      "path": "/",
      "secure": true,
      "httpOnly": true,
      "sameSite": "Lax"
    }
  ],
  "localStorage": {}
}
```

建议放 `E:\ResDomain\_parity\_scratch\wp1-pixel\auth.json`（scratch 目录不提交）。
Cookie 过期会让整页落在登录页——抓完先看 capture JSON 的 `state.finalUrl`。

4. 抓取计划：复制 `scripts/pixel-diff/states/plan.example.json` 改 `baseUrl` 与 `states`。
   下面命令在**仓库根目录**（`E:\ResDomain\_parity\wp1-pixel`）执行，先把两个路径变量设好
   （PowerShell 写法；bash 把 `$env:` 换成普通赋值即可）：

```powershell
$SCRATCH = "E:\ResDomain\_parity\_scratch\wp1-pixel"   # 临时产物，不提交
$AUTH    = "$SCRATCH\auth.json"                        # 登录态，不提交
New-Item -ItemType Directory -Force -Path $SCRATCH | Out-Null
```

```powershell
# 抓基线（参照端），产出 $SCRATCH/baseline
docker run --rm --network host -v "${SCRATCH}:/work/out" -v "${AUTH}:/work/auth.json:ro" biogenius-pixel-env:2026-11-09 capture --plan /opt/pixel-diff/states/plan.example.json --out /work/out/baseline --base-url https://<参照端> --auth /work/auth.json

# 抓当前（被验收的应用），产出 $SCRATCH/current
docker run --rm --network host -v "${SCRATCH}:/work/out" -v "${AUTH}:/work/auth.json:ro" biogenius-pixel-env:2026-11-09 capture --plan /opt/pixel-diff/states/plan.example.json --out /work/out/current --base-url https://<当前端> --auth /work/auth.json
```

容器内已带 `/opt/pixel-diff/states/plan.example.json`；自定义 plan 用
`-v "${SCRATCH}/plan.json:/work/plan.json:ro"` 挂进去，并把 `--plan` 改成 `/work/plan.json`。
Docker Desktop（非 Linux）访问宿主机服务时，`--base-url` 用 `http://host.docker.internal:<端口>`。

### 6.2 汇总判定（宿主机即可，不需要 Chromium）

```powershell
node scripts/pixel-diff/compare.mjs --baseline "$SCRATCH/baseline" --current "$SCRATCH/current" --out "$SCRATCH/report.json" --markdown "$SCRATCH/report.md"
```

产物：

```text
baseline/current/
├── plan.json                     # 本次使用的 plan 快照
├── capture-summary.json          # 浏览器版本、成功/失败、警告
└── <viewport>/<state>.png|.json  # 截图 + DOM 指标 + 捕获元数据
report.json                       # 机器可读判定
report.md                         # 人读表格
diffs/<viewport>/<state>.png      # 差异图（未变压暗、变化标红）
```

退出码：**0 = 全部通过；1 = 有 state 不通过；2 = 参数/读取/环境错误**。
CI 里直接看退出码，不要解析中文输出。

### 6.3 宿主机直连 CDP（调试用）

```bash
docker run --rm -p 9222:9222 biogenius-pixel-env:2026-11-09 serve
node scripts/pixel-diff/capture.mjs --plan scripts/pixel-diff/states/plan.example.json \
  --out "$SCRATCH/current" --endpoint http://127.0.0.1:9222 \
  --base-url http://127.0.0.1:43127
```

（`$SCRATCH` 见 §6.1；bash 里用普通变量，Windows 用 `$env:SCRATCH`。）

`serve` 绑定 0.0.0.0，容器端口 9222 映射到宿主机；抓图脚本不关心 Chrome 在哪。
注意这种模式下 `capture.mjs` 跑在宿主机 Node 上，Chromium 仍来自镜像，环境指纹以
`capture-summary.json` 的 `browser` 为准。

---

## 7. 构建后检查清单（**必须逐项做完才可声称环境可用**）

镜像未构建前，下面全部是「未验证」。构建后按顺序做，任一项失败都不能开始像素验收：

1. `docker build` 成功；`versions.txt` 里四个版本号齐全。
2. `check-env` 输出符合 §5（TZ、CJK 字体、视口）。
3. **自稳定性**：同一 state 连续抓两次，`pixel-diff.mjs` 结果必须是 `0%` 且 DOM 一致。
   命令示例：
   ```bash
   docker run ... capture --plan ... --out /work/out/run1 --state home
   docker run ... capture --plan ... --out /work/out/run2 --state home
   node scripts/pixel-diff/compare.mjs --baseline .../run1 --current .../run2 --out .../selftest.json
   ```
   这一步不过，任何业务对比都不作数（说明动画/字体/时间戳没固定住）。
4. **区分度**：抓两个明显不同的 state（如 `home` 与 `settings`）互比，像素差应远大于 2%
   且 DOM 不一致；否则说明截图路径写错（比如永远截到同一页/登录页）。
5. 截图尺寸精确等于 1680×1050 与 390×844（数字来自 PNG 头，`pixel-diff.mjs` 会打印）。
6. 基线/当前 `capture-summary.json` 的 `browser.product` 相同，且与 `versions.txt` 一致。
7. `state.finalUrl` 不是登录页；cookie 有效，各状态数据一致。
8. 抽查差异图：差异集中在预期区域，而不是整页位移/字体全错。

---

## 8. 抓取计划（plan）格式

```jsonc
{
  "schemaVersion": 1,
  "name": "biomni-parity-smoke",
  "baseUrl": "https://<目标端>",
  "viewports": [
    { "name": "desktop-1680x1050", "width": 1680, "height": 1050, "mobile": false },
    { "name": "mobile-390x844",    "width": 390,  "height": 844,  "mobile": false }
  ],
  "states": [
    {
      "name": "home",                  // 必填，[a-z0-9][a-z0-9._-]*，作为文件名
      "path": "/",                     // path 与 url 二选一；url 优先
      "waitMs": 2500,                  // 动作完成后的额外等待（默认 2000）
      "maskSelectors": [".timestamp"], // 动态内容：截图前隐藏 + DOM 指标剔除
      "viewports": ["desktop-1680x1050"], // 可选：只在指定视口跑
      "actions": [
        { "type": "waitFor", "selector": "[data-testid=\"chat-input\"]" },
        { "type": "click", "selector": "[data-testid=\"new-chat\"]" },
        { "type": "fill", "selector": "textarea", "value": "你好" },
        { "type": "press", "key": "Enter" }
      ]
    }
  ]
}
```

动作 DSL（全部使用 CSS selector，不支持 `text=` / XPath；selector 必须先在目标页面核实，
不要凭猜测写）：

| type | 必填 | 可选 | 说明 |
|---|---|---|---|
| `click` | `selector` | `timeoutMs`、`afterMs` | 鼠标移动到元素中心后按下/抬起（带 hover 态） |
| `hover` | `selector` | `timeoutMs`、`afterMs` | 仅移动鼠标 |
| `fill` | `selector`、`value` | `timeoutMs`、`afterMs` | 原生 setter + input/change，兼容 React 受控组件 |
| `select` | `selector`、`value` | `timeoutMs`、`afterMs` | 原生 select setter + change |
| `press` | `key` | `modifiers`、`afterMs` | 支持 Enter/Escape/Tab/方向键/Home/End/PageUp/PageDown/Space |
| `waitFor` | `selector` | `timeoutMs` | 轮询到元素出现 |
| `wait` | `ms` | — | 固定等待 |
| `scroll` | `y` | `selector`、`afterMs` | 滚窗口，或把 selector 滚进视口 |
| `evaluate` | `script` | `afterMs` | 逃生通道；慎用，会破坏可重复性 |

约定：

- state 的**状态**必须靠 `actions` 显式打开（弹窗、菜单、运行中、错误态），不能靠
  「直接路由默认态」蒙混——`PIXEL-DIFF-20261106.md` 的教训就是大量 40%+ 差异其实是
  参照截图处于弹窗状态而路由截图没有。
- 动态内容用 `maskSelectors` 遮掉，**不要**通过放宽阈值来消除差异。
- 登录态用 `--auth`，不写进 plan（plan 会随产物提交，认证文件不会）。

---

## 9. 判定规则与阈值来源

`compare.mjs` 对每个 `<viewport>/<state>` 要求**同时**满足：

1. **像素差 ≤ 2%**
   - 像素差 = 「超过单像素阈值的像素数 / 总像素数」；
   - 单像素阈值默认 **30**，口径为 `|ΔR| + |ΔG| + |ΔB| > 30`（`--channel-mode max` 可切换）；
   - 来源：2% 来自手册 §4.3；单像素 30 沿用 `docs/biomni-parity/PIXEL-DIFF-20261106.md`
     的既有做法，保持历史可比。
2. **DOM 文本一致**：归一化可见文本的 sha256 前 16 位相等。
3. **控件数量一致**：交互控件总数相等；默认还要求**分类控件数量**逐类相等
   （`--loose-controls` 可退化为只比总数）。
4. 额外前置条件：基线/当前的 **browser product、时区、语言、DPR、视口** 一致，
   否则像素比较没有意义（`--allow-env-mismatch` 可降级为警告，不建议）。

只满足一项不算通过。退出码 0 只在**所有 state 全部通过**时出现。

DOM 指标定义：

- 文本：`document.body.innerText` 归一化（NFC、去零宽字符、NBSP→空格、合并空白、去首尾），
  被 `maskSelectors` 遮掉的元素不计入。
- 控件类别：`buttons` / `links` / `textboxes` / `checkboxes` / `radios` / `selects` /
  `tabs` / `menuitems` / `files`；只统计可见（`visibility/display/opacity` 正常）且未被遮罩的元素。
- 辅助指标（只报告不判负）：headings / images / tables / dialogs / forms / iframes /
  表单值 hash / DOM 节点数；`--strict-forms` 才让表单值参与判定。

---

## 10. 已知局限（必须随报告一起说明）

1. **字体渲染差异**：镜像用 Noto CJK，参照端实际字体未知；即使都在同一镜像里抓，
   OS/浏览器升级也会改变渲染。因此基线必须在**同一镜像**里重抓，Windows 上抓的
   `_ui_capture/pages/*.png` 不可作为基线。
2. **动态内容**：相对时间（「1w ago」）、头像、随机 ID、在线数、订阅状态等会让像素和
   DOM 文本都漂移。用 `maskSelectors` 处理；不处理就会稳定 FAIL。
3. **动画**：脚本默认注入 `prefers-reduced-motion`、暂停 CSS/WAAPI 动画；但应用用
   `setTimeout`/`requestAnimationFrame` 驱动的动画仍会动。必要时 `waitFor` + 遮罩，
   或在 plan 里精确等待状态稳定。
4. **跨域 iframe**：DOM 指标只采集顶层 document。Atlas / MJFF iframe 内文字不进入
   DOM 文本/控件统计（像素里包含 iframe 渲染结果）。需要逐 iframe 指标时要扩展
   「按 frame 采集」，当前未实现。
5. **Canvas / WebGL / 图表**：软件渲染、时间相关、字体度量敏感，像素差可能很大，
   不在本工具的「可解释通过」范围内。
6. **滚动条 / 全页截图**：Chrome 参数 + `Emulation.setScrollbarsHidden` 隐藏滚动条；
   `--full-page` 与视口截图不能混比（尺寸不同会被判不可比）。
7. **懒加载与网络**：`settle`/`waitFor` 只是启发式；CDN 资源版本、慢请求都会造成差异。
8. **emoji**：Noto Color Emoji 与参照端 emoji 字体不同。
9. **headless=new**：与有头 Chrome 可能有细微渲染差异；验收只保证同镜像同参数下可比。
10. **2% 是全局比例**：大面积相同背景会稀释局部大差异（例如整块 header 全错仍可能
    <2%）。报告一定附带差异图与 bbox；重要页面要人工看差异图，不能只看百分比。
    这是 §4.3 阈值本身的局限，不是脚本能修的。
11. **DPR 固定 1**：不比较 DPR=2 的 Retina 截图。
12. **时区只影响客户端**：`Emulation.setTimezoneOverride` 改的是页面内 `Intl`/`Date`；
    服务端渲染的时间字符串不受影响，需要固定种子数据。
13. **登录态/数据漂移**：cookie 过期、会话列表不同、任务名不同都会造成整页差异。
    抓完先核对 `finalUrl` 与 `state` 数据。
14. **环境不一致直接 FAIL**：浏览器版本、时区、语言、DPR、视口任一不同都会判 FAIL
    （这是有意的：跨环境像素比较没有意义）。

---

## 11. 本轮验证记录（2026-11-09，wp1-pixel）

真实执行过的命令与输出摘要：

| 检查 | 命令 | 结果 |
|---|---|---|
| 脚本语法 | `node --check` × 12 个 `scripts/pixel-diff/**/*.mjs` | 全部通过 |
| 工具链自检 | `node scripts/pixel-diff/selftest.mjs` | **通过 25 项，失败 0 项**（PNG 编解码/5 种过滤器/CRC/隔行拒绝、0%/1%/5% 像素差、sum vs max、差异图、DOM 文本/控件/表单严格度、plan 校验、端到端 `compare.mjs` PASS/FAIL/缺 state、`capture.mjs --check-plan`） |
| 真实 Chromium 截图 CLI 演示 | `node scripts/pixel-diff/pixel-diff.mjs --baseline _ui_capture/pages/pipelines.png --current _ui_capture/pages/pipelines__tab_pipelines.png` | 1680x1050，差异 6.7836%，退出码 1（FAIL）；换两张同内容页则 0%，退出码 0（PASS）。只证明算法能处理真实 Chromium PNG，**不是**基线/验收 |
| Dockerfile 静态检查 | `docker build --check -f docs/biomni-parity/pixel-env/Dockerfile .` | `Check complete, no warnings found.`（Docker 29.8.0；仅静态检查，不执行 RUN、不下载 Chromium） |
| 基础镜像存在性 | 同上，BuildKit 解析 `node:24.19.0-bookworm-slim` | 元数据解析成功（未拉取完整镜像层） |
| 入口脚本语法 | `docker run --rm -v .../pixel-env:/work:ro bash:5.2 bash -n /work/entrypoint.sh` | 退出码 0 |
| ShellCheck | `docker run --rm -v .../pixel-env:/work:ro koalaman/shellcheck:stable -S warning /work/entrypoint.sh` | 退出码 0（仅修掉一处 SC2034 未使用循环变量） |
| hadolint | 本机未安装 | 用 `docker build --check` 的内置规则代替；未跑 hadolint |

**未验证（明确声明）**：

- 镜像未构建（`docker build` 未执行），`versions.txt` 里的 Chromium 实际版本未产生；
- Playwright 1.49.1 锁定的 Chromium 在 Debian bookworm 上的运行库依赖未实测
  （`libnss3`/`libatk*` 等包名按 bookworm 常见依赖手写，构建时可能需微调）；
- 字体替换后的真实渲染未与参照端比对；
- `capture.mjs` 未对真实应用运行过（需要目标端 + 登录态 + Chromium）；
- `Emulation.setTimezoneOverride` / `setLocaleOverride` / `setScrollbarsHidden` 在目标
  Chromium 上的兼容性未实测（脚本遇错会降级为 warning，不中断抓取）；
- 390×844 视口的真实布局未验证；
- 两份真实截图的像素差分布未验证。

---

## 12. 安全与仓库约定

- `auth.json`、带 session 的截图/报告一律放 `_parity/_scratch/wp1-pixel/`，
  **不要提交**；本目录只放占位符示例。
- 不抓生产用户数据；固定测试账号 + 种子数据。
- 不把 `node_modules`、产物 PNG/报告放进提交（worktree 只提交脚本与文档）。
- 判定只认 `compare.mjs` 的退出码 + 报告，不认「页面 200 / 肉眼看着一样」。

---

## 13. 给下一个 agent / 使用者

- `wp5-ui` 做逐像素剩余项时，**先等镜像构建 + §7 检查清单通过**，再拿报告说事。
- 需要新增状态（弹窗、菜单、运行中、错误态）：在 plan 里加 `states` + `actions`，
  selector 先在目标页面核实；不要复用「直接路由默认态」的旧截图当基线。
- 需要调整阈值：只能改 `--max-pct`/`--threshold` 并在报告里写明理由；**不要**为了通过
  而放宽，判定口径由 §4.3 固定。
- 需要换浏览器版本：按 §4 的升级步骤，重抓两侧基线，旧报告作废。

---

## 14. 本机跑通记录（2026-11-10，wp5-ui，Windows + Docker Desktop）

§7 检查清单里凡是「未验证」的项，本轮第一次真实执行。以下是实际执行过的命令、
环境指纹与踩到的坑（后续 agent 直接照抄，不用重踩）。

### 14.1 构建与自检

```powershell
docker build -f docs/biomni-parity/pixel-env/Dockerfile -t biogenius-pixel-env:2026-11-10 .
docker run --rm biogenius-pixel-env:2026-11-10 check-env
```

`check-env` 通过，实测指纹（`versions.txt`，镜像内 `pixel-env-version=2026-11-09`，
tag 用了 2026-11-10；两者含义不同，引用时以 versions.txt 为准）：

```text
node=v24.19.0
playwright=Version 1.49.1
chromium=Chromium 131.0.6778.33
tzdata=2026f-0+deb12u1
fonts-noto-cjk=1:20220127+repack1-1
fonts-noto-core=20201225-1
fontconfig=2.14.1-4
```

`check-env` 输出 `timezone: TZ=Asia/Shanghai -> CST`、`cjk-font-count: 15`、
`font-cjk: NotoSansCJK-Regular.ttc: "Noto Sans CJK SC"`、`viewport: 1680x1050`。

**坑 1：entrypoint.sh 的 CRLF。** Windows `core.autocrlf=true` 会把
`docs/biomni-parity/pixel-env/entrypoint.sh` checkout 成 CRLF，Docker `COPY` 后容器里
报 `/usr/bin/env: 'bash\r': No such file or directory`，镜像不可用。本目录已加
`.gitattributes`（`entrypoint.sh text eol=lf`）钉死；如果拿到的镜像仍报这个错，先
`docker build` 重建（或确认 checkout 里 `file` 显示 LF）。

### 14.2 起应用（本仓库在 Windows 上的三个坑）

```powershell
# .env（不提交）
#   DATABASE_URL="file:E:/ResDomain/_parity/wp5-ui/prisma/dev.db"   # 绝对路径，见坑 3
#   BIOGENIUS_LOCAL_WALLET="1"                                     # 见坑 4
npx prisma db push --force-reset --skip-generate
$env:DATABASE_URL='file:E:/ResDomain/_parity/wp5-ui/prisma/dev.db'; $env:BIOGENIUS_LOCAL_WALLET='1'
npx tsx prisma/seed.ts
npx next dev --webpack --port 43127 --hostname 0.0.0.0
```

- **坑 2（Next 16 + Turbopack）：** `npm run dev` 默认 Turbopack，遇到本仓库的
  `node_modules` junction（指向项目目录之外）会 panic：
  `Symlink [project]/node_modules is invalid, it points out of the filesystem root`。
  必须用 `next dev --webpack`。
- **坑 3（SQLite 相对路径）：** `DATABASE_URL="file:./dev.db"` 的 `./` 是按**生成
  Prisma client 时记录的 schema 路径**解析的；`node_modules` 是跨 worktree 共享的，
  生成路径可能指向别的 worktree（本轮实测指向 `_parity/deploy-build/prisma`），于是
  `db push` 与 client 用的不是同一个 `.db`（表现为 `P2021 table main.User does not exist`）。
  本机改成绝对路径即可。
- **坑 4（钱包 authority）：** 非 test 模式下 `walletAuthority()` 是 `control`，
  `prismaWalletIsReadOnly()` 为真，`seed.ts` 的 `recharge` 抛
  `prisma_wallet_read_only:recharge`。本机开发用 `BIOGENIUS_LOCAL_WALLET=1`
  （或 `BIOGENIUS_TEST_MODE=1`）。另外 `tsx prisma/seed.ts` **不会**自动读 `.env`，
  要在 shell 里显式 export。
- **坑 5（慢磁盘）：** 每个路由首次访问要现场编译，实测 1–3 分钟。`capture` 的
  `Page.navigate` 命令超时原来硬编码 30s，会把正常慢编译误判为抓取失败；已在
  `scripts/pixel-diff/lib/cdp.mjs` 里改成至少等于 `--load-timeout`。抓图前建议先在
  宿主机用同一登录态预热目标路由（见 §14.5）。

### 14.3 登录态（不依赖 /api/auth/login）

`/api/auth/login` 首次访问要编译 2.4 分钟，且 dev server 的首次编译会拖垮超时。本机用
应用自己的 `createUserSession(DEMO_USER_ID)`（`src/lib/auth.ts`）直接建 session 行，
把 `zs_session` 写进仓库外的 `auth.json`（cookie 同时给 `host.docker.internal`、
`127.0.0.1`、`localhost` 三个 domain，`secure=false`，值要 `decodeURIComponent`：
`cookiePair()` 会 URL 编码）。`auth.json` 永远不提交。

### 14.4 从参照索引生成 plan / 基线

```powershell
node scripts/pixel-diff/plan-from-index.mjs --out plan.json --check `
  --overrides docs/biomni-parity/pixel-env/states/action-overrides.json
node scripts/pixel-diff/baseline-from-index.mjs --plan plan.json --out baseline
```

- 88 条 captured → 76 个 state：11 个 `blob:` iframe 状态无法按 URL 导航（B7 负责）、
  1 个 `/p/session?secret=REDACTED` 无法重建；排除原因逐条写在 `plan.meta.json`。
- 参照索引只有 PNG，**没有运行时 DOM metrics**。`baseline-from-index.mjs` 不伪造：
  基线 JSON 的 `metrics` 为 `null`，`compare.mjs` 把这些 state 的 DOM 判定记为
  「不可用」并按「两项必须同时满足」判 FAIL。要补 DOM 基线，只能按 §4 在同一镜像里
  重抓参照端（需要 Biomni 访问权，见 U1/O3），或用
  `scripts/pixel-diff/reference-dom-extract.mjs` 从归档 HTML 做**静态**近似提取
  （明确标注「近似、不参与判定」）。
- 参照 PNG 是 Windows 本机 Chrome 抓的（§10.1），不在镜像内，所以像素差里含字体/
  抗锯齿噪声；`compare.mjs` 对「基线未记录的 env 字段」记为未知（warning），不伪装成
  环境一致。

### 14.5 抓图与判定

```powershell
# 宿主机预热（示例脚本在 E:\ResDomain\_evidence\b1\warm-routes.mjs，不提交）
node warm-routes.mjs pipelines.tab-pipelines pricing.default

$S = "E:\ResDomain\_parity\_scratch\b1"
docker run --rm -v "${S}:/work/out" -v "${S}\auth.json:/work/auth.json:ro" -v "${S}\plan.json:/work/plan.json:ro" `
  biogenius-pixel-env:2026-11-10 capture --plan /work/plan.json --out /work/out/current `
  --base-url http://host.docker.internal:43127 --auth /work/auth.json `
  --state pipelines.tab-pipelines --state pricing.default `
  --load-timeout 240000 --state-timeout 600000 --settle 5000 --include-text

node scripts/pixel-diff/compare.mjs --baseline "${S}\baseline" --current "${S}\current" `
  --out report.json --markdown report.md `
  --regions docs/biomni-parity/pixel-env/regions/pipelines-1680x1050.json `
  --allow-env-mismatch --allow-extra `
  --note "..." --append-md <人工归因分析.md>
```

- Docker Desktop 用 `http://host.docker.internal:43127`（不能用 `--network host`）。
- `--regions <json>`：把页面划成 rail/sidebar/header/tabs/… 矩形，报告里给每块的差异
  百分比与「占全部差异像素的份额」，只用于归因，不参与判定（见
  `docs/biomni-parity/pixel-env/regions/`）。
- `--append-md <path>`：把人工归因分析追加到 `report.md` 末尾，让机器判定和「为什么差」
  在同一份报告里，且不出现第二份互相打架的结论。
- **状态必须靠 `--overrides` 里的 actions 打开**：索引没有记录点击/弹窗操作。本轮
  实测 `click` 在 React hydration 之前执行会无效（`?tab=` 当时也不被应用读取），所以
  tab 状态要么等应用支持 URL 参数，要么在 action 前加 `waitFor` + `wait`；不要用
  「路由默认态」冒充 tab 状态写进报告。
- 像素环境里的**侧栏数据**：参照截图侧栏有会话和云盘文件，而本机 `db:reset` 的
  seed 是空的。只做像素抓取时可以按 `src/lib/biomni/captured-sessions/` 的归档 fixture
  灌入确定性数据（不改生产 seed），并在报告 note 里写明数据来源。

### 14.6 2026-11-10 复跑：Docker Desktop 不可用，改用 GCP Docker

- 本机 Docker Desktop 4.91.0 起不来：`docker info` 连不上
  `npipe:////./pipe/dockerDesktopLinuxEngine`；`com.docker.backend.exe.log` 报
  `initializing engine paths: getting WSL CLI image path: cannot find registry key
  "SOFTWARE\\Docker Inc.\\Docker Desktop"`，`wsl.exe --version` 退出 1。`HKLM`/`HKCU`
  下该键都不存在，恢复要重装 Docker Desktop/WSL，不在本任务范围。
- 替代路径（已实测 3/3 抓取成功）：在 GCP 主机 `ubuntu@1.117.65.211`（Docker 29.6.1）
  用同一 Dockerfile 构建并运行镜像；本机 dev server 用
  `ssh -R 127.0.0.1:43127:127.0.0.1:43127` 暴露给容器，容器 `--network host`
  访问 `http://127.0.0.1:43127`。生产机内存小，运行加
  `--memory=1400m --memory-swap=2800m --cpus=1.5`，避免影响生产服务。
- 构建加速：该主机访问 `deb.debian.org` 只有 ~26KB/s。临时用本地 `Dockerfile.gcp`
  把 `/etc/apt/sources.list.d/debian.sources` 换成 `mirrors.cloud.tencent.com`
  （不改仓库 Dockerfile；镜像内包版本与指纹一致）。Playwright 会先试
  `playwright.azureedge.net` 超时，再回落 `playwright-akamai.azureedge.net` 成功。
- **fonts.conf 修复**：原文件的 XML 注释里有 `--font-render-hinting` /
  `--disable-lcd-text`，XML 注释不允许连续两个连字符，fontconfig 报
  `not well-formed (invalid token)` 并**忽略整份配置**（字体别名与去 hinting 从未生效）。
  已改注释措辞；重建后 `check-env` 的 `font-sans` 解析到 `Noto Sans CJK SC`。
  这会改变当前侧渲染，跨轮（含 #568）的报告不能直接混比。
- **tab 动作修复**：`action-overrides.json` 在 click 前加
  `waitFor [role=tablist]` + `wait 3000ms`。实测 `pipelines.tab-modules` 从
  「默认 tab 的重复截图」（controls 51 / nodes 328）变成真实 modules 页
  （controls 59 / nodes 733）。
- **`PipelinesView` 对齐归档类名**（本轮）：容器/header/tabs 的垂直节奏、`260px`
  列表、卡片英文描述、输入输出底色、文档链接位置、拓扑文案、空「相关分析」块，
  以及 modules 页签的说明卡 + 搜索行 + `<details>` 卡片。`tab-pipelines`
  11.00% → **8.88%**，`tab-modules` 12.21% → **10.80%**。
- 结果与归因见 `docs/biomni-parity/pixel-reports/20261110-post569/report.md`。
  结论：布局已与参照扫描线一致，剩余 8.9% 主要是 **Windows 基线 vs Linux
  容器的字体换行差异**（§10.1）与侧栏数据缺失；且索引基线没有运行时 DOM
  metrics，`compare.mjs` 按「两项必须同时满足」**不可能返回 0**，补齐路径见该
  报告 §5/§6。
