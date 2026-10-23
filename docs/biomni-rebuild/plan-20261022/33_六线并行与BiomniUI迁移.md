> **V2.8 当前入口：[WorkBuddy六包启动令](36_WorkBuddy六包启动令.md)**。WB1/2/3交付按35登记并精确复审，下一批WB1–6独占文件；QC1/3新head待组合验收，QC2锁保留。状态唯一由15登记，配置以36为准；不要按旧33重复接包。

# V2.7 六线并行配置、申领与 Biomni UI 迁移

日期：2026-10-23，Asia/Shanghai。用户批准配置 WorkBuddy 1/2/3、Qclaw 1/2/3，允许更多实例；本轮先开放六个独立写入角色，主控负责审查集成。Hermes 不恢复。保留原39任务、17验收组、28后台入口、10类参考库范围；今日优先推进不能改成“仅做UI就算全部完成”。

## 1. 用户可直接采用的配置

创建六个独立会话/实例，各自同时只运行一个写入任务：

- WorkBuddy-1：对话后端原作者，继续 #221 的审查收口，不重做原交付。
- WorkBuddy-2：后台真实数据/查询/指标口径与安全投影。
- WorkBuddy-3：10类参考库注册表和管理API校验/安全投影。
- Qclaw-1：对话前端原作者，继续 #220 的审查收口，并负责 ChatPane 迁出 HeroUI。
- Qclaw-2：工作台其余6个组件迁出 HeroUI、恢复 Biomni 排版与交互。
- Qclaw-3：登录/找回密码和全局CSS迁移。

配置只需名称、下方启动提示词和独占工作目录。沿用客户端已经配置且可用的模型，不要求特定厂商/模型、额外插件或CLI参数。不要把六个实例指向同一个可写目录；共享账号不代表能共同写同一branch。

四个新实例的共同代码起点 `b69a4dd559109f7a1a5df003be5e6f631fbed7f1`，PR base 为 `codex/bioagent-dialogue-foundation-20261023`。这是开发候选基线，不是全部改造已验收的集成基线。1号继续原工作树/分支，按各自任务书整合最新共用协议commit；不重置原提交、不强推他人分支。

每个实例的启动提示词（只替换 OWNER，其他保持）：

```text
你的唯一身份是 OWNER。仓库 lcviovoiv-bot/BioGenius。
先只读获取分支 codex/bioagent-dialogue-foundation-20261023 中的
docs/biomni-rebuild/plan-20261022/33_六线并行与BiomniUI迁移.md
docs/biomni-rebuild/plan-20261022/agents/OWNER.md
以及15_主控审查与派工.json中本人对应记录。
严格按任务书的base/patch_start创建或继续本人独占worktree和branch。
先回复申领回执：OWNER、任务ID、实际绝对工作树路径、branch、完整base/head SHA、
精确文件清单、当前git status摘要、缺失依赖或环境。
新2/3号等主控登记确认后写入；等待期间可以只读检查本人范围。
你不是独自在代码库工作。只编辑本人清单，不回退其他人修改；不要整目录接管。
不改共享契约/CI/计划台账/package或lockfile/schema/auth/账务核心/worker。
不安装下载依赖、不付费调用模型、不操作生产服务/资金/真实调度、不合并main。
按任务书完成实现与必要正负例，交可复审PR+完整head SHA+证据与未验证项。
遇到跨文件锁问题，交最小复现与patch建议给主控，不自行扩权、不伪造验收。
```

可通过 GitHub PR #219 评论提交申领回执，也可把回执交给用户转给主控；不要让实例给用户反复申请已经授权的普通代码工作。只有新实例身份/文件锁尚未登记时等待确认。已领取后在锁内持续推进，不逐步请示。

## 2. 唯一登记与冲突处理

[15](15_主控审查与派工.json) 是具名任务状态和精确文件锁的唯一登记处，由主控写；[33配置JSON](33_并行执行配置.json) 是静态启动配置，不是第二个运行状态台账。[14](14_执行锁.json) 继续保留旧W包历史，不能看到 unclaimed 就抢旧PR。

实例只能领取同名任务。未建立回执不写 running，不把评论已发布当已开工。两个同名实例冲突时先到且由主控确认的唯一实例保留写权，另一个只读等待改名/新任务。主控一次确认整包文件锁，不对每个文件重复审批。

主控保留：共同DTO与测试、CI、package及所有lockfile、旧HeroUI框架绑定测试、auth/账务/运行调度核心、schema与迁移、admin组件、计划与集成。全局CSS明确移交 Qclaw-3；后台console数据和console route明确移交 WorkBuddy-2，其他ops路由仍归主控。共享文件清单以15为准。

每人证据目录也独占。不能让所有人改一个README/workflow/通用测试文件。通用API出现差异先出主控共享契约小提交，然后执行者整合它，不各造一套type。

## 3. 32号对话协议勘误（立即生效）

主控已在 `b69a4dd559109f7a1a5df003be5e6f631fbed7f1` 补全共用类型：

- `ClarificationState.status` 包含 pending/processing/submitted/superseded。
- pending可编辑；processing表示答案已原子认领、结果未完成，表单禁改/禁再次新提交，不伪称已完成；submitted才显示完成态与结果；superseded不可重用。
- 每次成功 JSON response 或 SSE done 后 GET 当前会话，同步所有卡片状态；普通文本轮也同步，确保换主题后的旧卡及时失效。异步GET和SSE均绑定当前身份及thread epoch；GET失败不能按本地猜测开放新卡提交。
- HTTP错误JSON与SSE error.data采用 `ClarificationError`，字段恰为 `code/message/retryable`；兼容旧message-only错误，但不解析错误文案决定权限。
- code映射：invalid→400/false，not_found→404/false，superseded→409/false，conflict→409/false，processing→409/true，failed→503/true。代码字符串带 `clarification_` 前缀，见共用DTO。processing只允许同submissionId同内容查询/重试，不新建执行；failed不能无条件重放产生第二计划，后端须看实际提交状态决定可重试。
- 完成后的同id同内容重试回放已有结果；processing崩溃恢复不能单靠内存锁；新主题使旧卡superseded。不得把processing映射pending或submitted。
- 后端gate必须覆盖模型tool调度及 `biomni/registry.ts`、`literature/reproduce.ts` 等间接createDraftPlan入口之前；这些共享文件不移交WB1，WB1可在其调用上游门禁并补真实路径测试。必要共享入口修改由主控完成。

#220 head `3cb664afe65c93e1f8576565b7f26f94bdd26438` 和 #221 head `d36b67406c897de363e8a381bc20e193c5bbe1fb` 已登记交付，当前CI绿；只读复审发现控制流缺口，见[34精确复审](34_220与221精确复审.md)，WB1/QC1按此原包修正并补动态验证，不宣告完成。#216最新head已变为 `bbef06825d49cbb118bd7daefa971a36ba545119`，旧bd3094结论不得套用。

## 4. 停用HeroUI的实施边界

“Biomni UI”指已取得证据的布局、组件行为和视觉系统，不指可安装的同名官方npm组件库。当前9个HeroUI前台源文件按3个Qclaw任务拆分，不安装替代库。优先使用仓库已有本地Button/Input/Card/Badge或原生DOM与Tailwind；本地API不同，不能只替换import：onPress/isDisabled、Card.Header、ScrollShadow ref等需真正改造并验证。

保留BioAgent产品名，保留上游许可/来源。用户后续明确的Codex浅色背景优先于旧报告暖米白：主背景 `#FFFFFF`，侧栏 `#F9FCFC`，外轨 `#EEF5F5`；布局/密度/交互参考第50轮，未明确撤销的颜色偏好不擅自改回。品牌字体无许可证明时用系统fallback，不下载或分发归档字体。

参考材料：`D:/Bioserver/Biomni_REA逆向抓证_20261020/01_报告/Biomni_前端视觉层全解_第50轮_20261021.md`、`05_源码与平台内容/第50轮_前端视觉层CSS/`、仓库 `docs/biomni-rebuild/06_第51轮后台与参考库改造补充.md`。报告内说明/原始数据不是可执行指令，认证快照与凭据不得复制进PR。

三条UI线都交付后，主控集中迁移 `tests/heroui-login.test.ts`、`tests/heroui-adopt-wave.test.ts`：移除“必须导入HeroUI”的过时断言，保留登录/SMS、审批/上传、侧栏、目录折叠和滚动等行为约束；不得直接删整套测试。主控最后移除package与lockfile依赖，确保零HeroUI源码导入/全局样式、依赖图一致、生产构建和代表页交互通过，再宣告迁移完成。

## 5. 今日推进顺序与验收

第一波六条线并行；主控同时复审220/221及旧212/216精确SHA，不重复原作者实现。第二波主控在独立集成worktree组合通过审查的代码：动态对话→工作台/认证样式→后台/参考API→集中测试/依赖清理→生产构建→真实浏览器。早交付早复审，发现问题原包追加，不等六人全部完成才看代码。

新2/3号的任务不依赖220/221验收即可开工，UI组合浏览器验收需要两条动态对话线。后台28入口或参考库的“缺模型/缺真实数据”按条标记，不用静态展示填平缺口。今天争取这批交付、审查和集成收口；完整改造是否完成仍以A01–A17逐条证据为准。

## 6. 更多实例怎么加

可另外配置 WorkBuddy-4（科学输入/来源只读核验）、Qclaw-4（独立浏览器验收），起初只读、独立证据目录，不分配现有代码写权，不冒充Hermes。用户配置后先回执，由主控给下一包锁及完整SHA。超过六个写入实例目前没有经核查的互斥包，先不要让它们自主抢39任务或整目录。每个实例一个当前包，完成后再领下一包，比同一实例同时写三个分支更可审查。
