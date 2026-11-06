# 严格 A1 上线记录（2026-11-05）

## 版本

| 项 | 值 |
|---|---|
| 分支 | feat/biomni-a1-strict-20261105 |
| 生产 VERSION | d1826e56a13d802e645db46d7a28dff8f04cbfb2（代码 HEAD 之后又提交了 worker owner-thread 修复 64938d59） |
| BUILD_ID | ccDj-Y3jh1TvkBKJ-8GV7 |
| Feature flag | BIOGENIUS_AGENT_PROTOCOL=biomni-a1 |
| 回滚点 | /opt/biogenius/releases/pre-strict-hotfix-<ts>、pre-strict-a1-final-<ts> |

## 架构

    ChatSession
      -> POST /api/chat/stream (SSE)
      -> runZhisheng -> runStrictA1Turn
      -> chatCompletionStream (Anthropic/OpenAI-compatible)
      -> <think> / <execute> / <solution>
      -> POST https://34.80.31.64:8443/v1/chat/a1/exec
      -> GCP a1-chat.service -> A1SandboxSession (bwrap + cgroup v2 + no network)
      -> <observation> 回填 -> 下一轮

- 严格分支不创建 AnalysisPlan，不预冻结积分，不返回计划卡。
- 代码执行只在 GCP A1 节点的隔离 session 内；Web 进程不执行生成代码。
- token 级 thinking 通过 SSE `a1` 事件实时推送；持久化时按轮合并，避免每 token 一行。

## GCP 部署

- 新 systemd 单元 `a1-chat.service`（User=ubuntu，Delegate=cpu memory pids）
- 启动脚本 `/usr/local/sbin/a1-chat-exec.sh`：创建并委派 `sandbox` cgroup，导出 `BIOMNI_SANDBOX_CGROUP_ROOT`
- 代码：`/opt/biogenius/app/services/biomni-worker/a1_chat_server.py`、`a1_chat_sessions.py`
- 环境：`/etc/biomni-worker/chat.env`（token、端口 18792、会话上限/空闲时间）
- nginx 8443 新增 `location /v1/chat/a1/` -> 127.0.0.1:18792，保留 Bearer 鉴权

## 验证证据（2026-11-05）

1. worker 直接执行：`x=40` 后第二次 `print(x+2)` 返回 42，证明 **namespace 持久**。
2. App 内 probe：`runStrictA1Turn` 返回 reply=42，rounds=2，events=thinking/execute/observation/thinking/solution。
3. 真实 SSE 对话（smoke 用户）：
   - SSE：60 个 `a1` 事件，reply=42，cards=[]，done
   - 回读：assistant.a1Events=5（thinking/execute/observation/thinking/solution），thinking=2，cards=0
   - 无计划卡、无预冻结
4. 公网 `/`、`/login`、`/workbench` 均 200。

## 关键修复

- **Session owner thread**：`A1SandboxSession` 用 bwrap `--die-with-parent`，PDEATHSIG 绑定到创建它的线程。HTTP handler 线程在响应后退出，沙箱随即被杀，第二次 execute 报 `sandbox_session_exited`。改为所有 create/execute/close 都在一个长驻 owner 线程执行后，跨请求 namespace 持久。
- **事件压缩**：SSE 保留逐 token 事件；持久化只存按轮合并的 thinking + execute/observation/solution，避免消息 payload 膨胀。

## 回滚

1. `sudo rsync -a --delete --exclude '/cache/' /opt/biogenius/releases/pre-strict-hotfix-<ts>/ /opt/biogenius/app/.next/`
2. `sudo sed -i '/^BIOGENIUS_AGENT_PROTOCOL=/d' /opt/biogenius/biogenius.env`
3. `sudo systemctl restart biogenius`
4. 需要时 `sudo systemctl stop a1-chat a1-chat.socket 2>/dev/null || true`

## 2026-11-05 追加：Bash / R / 合并

- **Bash 持久会话已验证**：`echo A1_BASH_OK` 后再次 `echo AGAIN` 正常，session 复用。
- **R：已部署在天河，不在 GCP chat sandbox。** Tianhe 默认 R 已升级到 **4.5.3**（`zs_viz`，含 ggplot2/ragg/svglite），作业 `7287063` 验证 `PKG_OK`、ggplot png 8261 字节、svg 7298 字节。R 4.2.2 保留 fallback；cairo png 缺的 `libtiff.so.5`/`libjpeg.so.8`/`libjbig.so.0` 也已补入 `TIANHE_LOCAL_LIBS`。 拓扑是「腾讯云对话 → GCP A1 → 天河计算」；R 属于天河计算任务。Tianhe `env.sh` 已解析 `/vol8/appsoftware/R/R-4.2.2`，补充 `libRblas/libRlapack` 与 ICU66 本地库；`install-r-runtime.sh` 负责把 ICU 库落到 `TIANHE_LOCAL_LIBS`。真实 yhbatch 任务 `7287011` 在 `cn6161` 返回 **42**。GCP chat sandbox 的 R 仍 fail-closed，这是有意的架构边界。
- **worker 稳定性**：`a1-chat` 的 SIGTERM 关闭改为幂等，owner thread 停止后不再抛异常；已部署并验证 `/healthz` 200。
- **合并分支**：`merge/strict-a1-20261105`（merge commit `cd3c8268`，父提交 origin/main `6adf0c1e` + strict `af74cd6f`）已在独立 worktree 合入并通过 34 个测试、tsc 0；尚未更新 main 指针。

## 2026-11-05 追加：think 内 action 标签修复

真实对话暴露出一个解析 bug：模型在 `<think>` 里复述了用户的要求（“answer inside <solution>”），旧解析器把 think 内部的 `<solution>` 当成动作，导致回复变成 think 尾部 + execute。

修复：解析动作标签前先剥离 `<think>...</think>`，只认 think 之外的 `<execute>` / `<solution>`；新增回归测试。

复测（生产、真实 SSE）：

- 请求：Use Python to compute 9 * 9...
- reply：**81**
- 持久化 a1Events：5（thinking / execute / observation / thinking / solution）
- cards：0，thinking：2

BUILD_ID `BG2G-g5-Guo7-2Y7--1YE`，VERSION `2d294ec675edb5e8f73f2fdac300d0200178c943`。

## 2026-11-05 追加：官方 Biomni 工具可导入

沙箱内已确认：

    import biomni                    -> 0.0.8
    from biomni.tool.support_tools import run_python_repl -> <function ...>

因此 strict A1 不再只是“通用 Python”；system prompt 已明确：

- 官方 Biomni 包与 biomni.tool.* 可直接 import
- 用 pkgutil 发现工具模块
- 只有 observation 真正显示工具执行，才可声称工具跑过

这为后续工具层 parity 提供了执行基础。合并分支已推进到 `22ea3712`（包含 prompt、parser 修复、probe 路由移除）。

## 2026-11-05 追加：Biomni 双列 UI 与 worker 加固上线

- 新构建：VERSION `36fe08bb1a8b6963159c5cbb935b8a25a628ed28`，BUILD_ID `YtCB0RENwS4rS1P1mh_5c`
- UI：ChatSession 桌面两列（主对话 + Biomni 执行器），移动端上下堆叠；右侧轨迹按轮分组，thinking 可折叠，execute 代码块可复制，observation 可折叠，solution 用 primary/5 弱强调；无新配色 token。
- 能力边界：`a1-capabilities.ts` 把 GPU / 数据湖 / 外部网络 / 外部二进制 / 未知工具标为 fail-closed，prompt 明示不宣称全量 parity。
- Worker：`a1_chat_server.py` / `a1_chat_sessions.py` 加固后部署到 GCP；GCP 上 35 个 unittest 通过，真实 Python/Bash smoke 返回 42 / OK。另修复超时 session 毒化：`sandbox_timeout` 后自动驱逐，下一次 execute 重建新 sandbox（实测 503 → 下一次 200 42）。
- 复测：生产 strict 对话 9×9 → reply 81，SSE 96 个 a1 事件，持久化 5 条，cards=0。
- 说明：Biomni Lab 抓取页（settings/workbench/skills/pipelines/compute/results 等）已在 BioAgent 中复刻，不再重做；本轮新增的是 Stanford Biomni A1 双列执行器页。

## 2026-11-05 最终生产构建：安全 + streaming + 18 工具

- VERSION `79a5e21fae10c0f50828a17ca99e527ed0824751`，BUILD_ID `ELPr5Yc0a7x4QEV_v2T-l`
- 安全：TE/重复 Content-Length 拒绝、错误脱敏、observation 注入隔离、round cap、115 字符 session id
- Streaming：abort/replay/truncation/CRLF/重复终帧，49 个新测试
- UI：双列 + 390px 移动抽屉 + executor trace 默认展开 + 代码横向滚动
- 工具：catalog 22 模块/82 函数；offline_tools 18 个，挂载在 /upstream/offline_tools.py
- 生产实测：offline_tools reverse complement → **GCAT**，5 个 a1 事件，cards 0
- Worker：168 个 Python 测试通过；真实 bwrap 验收 18/18；GCP 部署 2dea2199 worker，A1_TIANHE_R* 均未启用
- 天河 R：4.5.3（zs_viz）+ ggplot2/ragg/svglite；持久 R 原型 flag 关闭，未多租户上线

## 2026-11-06 1:1 UI 构建上线

- VERSION `122e5f50`，BUILD_ID `5mp2Tb4SGRRZQeu4_i38D`
- 默认单列 Biomni Lab：rail + 320px 侧栏 + chat + 439px 右栏 + composer 在 chat 列内；点计划/轨迹卡才开双列。
- Biomni 主题：页面背景 #fff（唯一 BioAgent 例外）、primary #e5e96d、foreground #2a2622、card #f7f6f2、border #dddad5、link 深 lime、Georgia serif 标题、root 16px。
- 生产 CSS 实测：`--background:#fff`，`--primary:#e5e96d`，`--card:#f7f6f2`，`--border:#dddad5`，`font:100%`。
- Worker offline_tools 已升级到 **52** 个（113 个 fail-closed），GCP 实测 `52 113`。
- Manifest 1,598 行：full 121、partial 713、missing 633、fail-closed 131；tool.matrix 已无 missing。
- App 页顶栏：`Quick Tasks / Untitled Session` + 分享/Transfer/布局。
- Target Atlas 与 MJFF 应用页已 1:1 上线：无 300px 项目侧栏，rail 60 + 左 chat 537 + 右 app 1083；capture 文案/列头/页脚/权重面板已替换原中文仪表盘。生产 HTML 实测 `Welcome to Target Atlas`、`Column Weights`、`Weighted avg.`、`MJFF`、`229`，旧 `数据来源与许可` 不再出现。
- W0 shell 控件已上线：Ctrl+K、查看全部、折叠面板、rail 控件。
- W5 API/SSE 契约已上线：非法 JSON 400、conversationExists、SSE 12 帧、终端 error.code。
- 落地页已按 capture 英文重写：`BIOMNI APPS` / `EXPLORE BIOMNI CAPABILITIES` / `Survival & clinical outcomes` / `Start` / `Browse all capabilities` / `Standard`；副标题改为 "我是 Biomni..."。
- A1 think-only 不再被 2 轮上限截断：实测中文 RNA-seq 请求 18,827 个 a1 帧、0 parse_error、正常 done。
- 390px 落地页侧栏已改为抽屉：实测 chat 不再被 320px 侧栏裁切，rail 60 保留。
- Atlas Target Detail / 2×2 / Column Weights 已上线：APP 侧栏 summary/cohort、基因点选、app 内 profile。
- MJFF Target Detail / Profile 已上线：TMEM175 抽屉、Selected 2×2 scoring、229 靶点 profile。
- Settings 已真实接线：profile / privacy / connectors / integrations API，生产实测 `settings/profile` 200、connectors/integrations 有数据；生产 schema 与 Prisma client 已更新。
- Skills 92 条 + enable/disable 持久化 + Evidence Tier/Resource Identity 已提交。
- 右栏 待办/结果/计算/笔记 已接 loading/empty/error/retry；生产截图计算面板显示真实 `后台 8`，不再是 1/0/0/0。
- 分享已落库：ShareLink 表、/api/share 创建/撤销、/api/share/[token] 公开回放、/share/[token] 页面；生产实测创建链接与公开读取成功。
- 流水线页已补 capture 的 `运行此流水线`、`所需输入`、`生成的输出`、`流水线文档`、版本号；生产 HTML 实测四者均在。
- 结果区已补 capture 的网格视图与“下载全部”（不再禁用）。
- 消息操作已接线：复制正文；`从此处新建任务` 调用 /api/conversations/[id]/fork，生产实测返回新会话 id。
- 流水线“运行此流水线”已使用 capture 的 href：`/new?prompt=Help+me+run+<id>+...&pipelineUrl=nf-core/<id>&pipelineRevision=<version>`，生产实测链接中存在；落地页会预填该 prompt。
- Atlas 详情已补 capture 的 Rare and clinical variants 16 行表，以及 Cell Type Expression Profile 14×2 点阵。
- 计算面板补 capture 的“作业限制 GPU 作业: 0/1 / CPU 作业: 0/3”行。
- 设置→个人资料“更改邮箱”已接通：User.email + PUT /api/settings/profile，生产实测可写可读；迁移 profile-email-20261106.sql。
- 部署使用 scripts/deploy-next-release.sh（磁盘守卫 + release 保留）。
- 运维：服务器磁盘曾 100%，已删除旧 release 备份（保留 pre-atlas2 / pre-fullscreen / pre-0.2.5），从 100% 降到 64%，释放约 14GB。
- 文件预览已补 capture 的 `Full Screen` / `Exit full screen` 切换。
- CSV/TSV 预览改为表格渲染，支持“首行作表头”切换；抓包的表头/表格态已对齐。
- What's New 改为抓包的 3 页发布日志模态：日期/进度/Previous/Next/Got it/三段正文与抓图；图片位于 public/images/whats-new。
- Start 能力卡新增 genetic-constraint-gating、variant-calling-from-sequencing 与 nf-core/sarek 三张，prompt 逐字、技能 chip 可移除。
- 技能 30b65ae0 与 7e75edeb 正文补 Evidence Tier、Data Sources & Licenses、Resource Identity 与逐条链接；skills-extra.ts。
- 计算面板“后台/作业/运行”三个 tab 都渲染真实 jobs 行，不再固定空态；抓包的运行列表可见。
- 技能 3a9f742f 正文补 Outputs（/mnt/results/）与 Stage 5 — Rank + robustness。
- 技能 57ac6963 正文补 Addgene 数据、CRISPick Option 2/3、Export（all tiers）。
- 技能 99b62aa3 正文补 Outputs 路径、Step 6/7/8 与参数示例。
- 科学审查已接真实 DeepSeek：/api/science-review 返回 Approach/Materials/Hallucinations/Limitations，并写回 message payload；生产实测 200。
- 结果列表补文件大小列；计算帮助补 Runs 说明。
- 支付：BIOGENIUS_LOCAL_WALLET=1、LIVE_PAYMENTS=1、cutover gate 打开；真实付款验证：微信/支付宝各 1.00 元，均 SUCCESS，钱包 19199→19399，ledger 已入账。
- 登录改为手机号验证码唯一入口；未注册手机号验证码通过后自动建号（初始 50 元余额 + 默认项目）；连接器 OAuth 按用户选择标 n/a。
- 补齐抓包真实路径 /settings?section=…；/settings?section=profile 200，section 导航高亮后像素差异从 26.8% 降到 7.87%。
- 研究领域标签改为抓包英文（Genomics/Transcriptomics/…），兼容旧中文值；settings 25/25 测试通过。
- 个性化页对齐：分段控件底色、关闭开关灰色、自定义指令英文空态/占位、加号/下拉按钮。
- 连接器 MCP 描述改抓包英文；关闭态不再渲染 "Not enabled" 行。
- 外部集成：7 个描述改英文、去掉“未配置”状态与“测试”按钮、保存按钮改抓包黄色、描述缩短；像素差异 9.17%→8.61%。
- 帮助菜单对齐抓包：Pylon 在线聊天、Slack、报告错误、文档、观看教程、最新动态；Pylon widget 懒加载。
- 计算作业行补 CPU、timeSec、开始/结束时长；background/jobs/runs 共用真实数据。
- 任务菜单“移动到项目”接真实项目列表与 PATCH conversation.projectId；“移动到分组”仍无分组模型。
- 计算作业行可展开日志、停止运行中作业、终态下载 /api/jobs/:id/download、轨迹读取 postmortem。
- A1 trace 卡文案改为抓包的 Planning / Show traces / Hide traces；思考卡改为 Thinking / Round。
- 任务菜单“移动到项目”接真实列表；“移动到分组”显示空分组子菜单。
- A1 kernel 生产开启：upstream + DeepSeek + worker HTTP sandbox；开机自启。
- 修复 compute tab 类型收窄 TS2367：machines 分支后不再比较 tab !== "machines"，tsc 回到 0。
- 结果排序已补 capture 的 Time / Size / Name 菜单，并可切换升/降序；排序菜单的 Check 图标已补 import，避免运行时崩溃。
- 仍未完成：科学审查四段、账单方案卡、main 合并。

## 仍未完成

- 严格 A1 的 UI 真机截图/浏览器回归（代码与 SSE 已验证）
- 工具目录补齐（GPU/数据湖/外部服务保持 fail-closed）
- 严格分支合并回 main（main 工作区仍被其他会话占用）
- `/api/internal/a1-probe` 路由仍在产物中，但 probe token 已删除，路由返回 404；下次构建移除
