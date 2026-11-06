# PAGE-AUDIT-20261106-v2 — Biomni 抓包页面 vs strict 生产逐页复审

- **审计对象**：`_ui_capture/pages/index.json` 的 **110 条**页面条目（109 条有 HTML；`ui__results_download` 只有索引条目）。抓包 `capturedAt` 2026-11-05T07:47:26Z，源 `https://biomni.phylo.bio`。
- **生产快照**：`feat/biomni-a1-strict-20261105` HEAD **`e26b7b3d`**（VERSION `ad6a0c9f`，settings/share/compute 边界报告后）。
- **上一版**：`docs/biomni-parity/PAGE-AUDIT-20261106.md`（13:10，25 / 54 / 4 / 21 / 2 / 4，缺口 60）。本版只复判上版之后落地的改动 + 两处口径（billing、科学审查），其余 81 行沿用上版判定并复核文件仍在。
- **审计日期**：2026-11-06（Asia/Shanghai）。**只读**：未改 `src/`，产物只有本文件。

## 0. 结论（一屏）

| 状态 | 上版 13:10 | 本版 v2 | Δ | 含义 |
|---|---:|---:|---:|---|
| ✅ parity | 25 | **45** | +20 | 路由、控件、文案、动作均对齐 |
| 🟡 partial | 54 | **37** | -17 | 路由在、主体在，仍缺控件/文案/接线 |
| 🟠 stub | 4 | **3** | -1 | 路由在，但页面是静态占位/假数据 |
| 🔀 divergent | 21 | **13** | -8 | 有意换产品口径（应用 iframe→原生 12 + 定价 1） |
| ❌ absent | 2 | **0** | -2 | 无对应路由或界面 |
| ⬜ n/a | 4 | **12** | +8 | 抓包为空 / 外部订阅面 / 历史别名 |

**仍缺口 40 页**（37 partial + 3 stub + 0 absent），**已收口 70 页**（45 parity + 13 divergent + 12 n/a）。上版为缺口 60 / 收口 50。

三句话：

1. **结果区、分享、流水线、fork 四条主缺口本轮全部收口**：网格视图 / 下载全部 / 三键排序、分享链接落库+撤销+回放、11 条流水线运行入口与 IO 契约、从此处新建任务（fork）+ 复制。`absent` 首次归零。
2. **设置与团队从“控件在、没接线”变成真接口**：profile/integrations/privacy/organizations 均走 `src/app/api` 落库；仅剩邮箱变更（明确置灰）与连接器 OAuth。
3. **账单与科学审查按 n/a 处理**：上游 `/billing` 是 Next 404，订阅面（$100/月、Stripe 门户）不复刻；科学审查四段在抓包里没有展开的 DOM，无可比对象，两项都不再计缺口。

## 1. 本轮收口 delta

| 项 | 行 | 上版 → 本版 | 证据 |
|---|---|---|---|
| 分享链接（ShareLink） | #10 | 🟡 → ✅ | `overlays.tsx:411-607` 创建/撤销/复制/已复制 + `access`/`includeFiles`；`POST/GET/DELETE /api/share` 落 `ShareLink` 表；`/share/:token` 只读回放页 |
| 结果网格视图 | #38 | ❌ → ✅ | `BiomniWorkbench.tsx:1335` 三档 `list/columns/grid`；`:1626-1632` 渲染 `ResultsGrid`（`:1046-1090`） |
| 下载全部 | #46 | ❌ → ✅ | `:1337-1352` 对当前筛选结果逐文件下载，按钮 `:1505-1514` 不再 disabled |
| 结果排序 | #43 | 🟡 → ✅ | `:1333` `time\|size\|name` + 升降序；菜单 `:1462-1504` |
| 流水线运行入口 | #90–#100 | 🟡 → ✅（11 行） | `PipelinesView.tsx:78-83` `运行此流水线` → `/workbench/new?prompt=…&pipelineUrl=…`；`:209-221` 版本 + 所需输入/生成的输出；`NewTaskView.tsx:106-112` 预填 |
| fork / 复制 | #40 | 🟡 → ✅ | `BiomniWorkbench.tsx:1957-1971` `POST /api/conversations/:id/fork` → 跳新任务（`:2575`）；copy 按钮写剪贴板 |
| 团队页 | #3 | 🟡 → ✅ | `OrganizationTeamPanel.tsx:15-52` 组织列表 `/api/organizations`；`organization-members-panel.tsx:34-72` 成员/角色变更 |
| 文件页 | #25 | ✅（复核无变化） | `FilesView.tsx:1-320` 本已是真实现，无需改动 |
| 设置 personalization / integrations / privacy | #2 #5 #6 | 🟡 → ✅ | `settings-panels.tsx:327-523`（主题文案 i18n）、`:845-1036`、`:1038-1101` 走 `/api/settings/*` 落库；#1 仍 🟡（邮箱变更置灰） |
| 计算 jobs | #34 | 🟠 → 🟡 | `BiomniWorkbench.tsx:652-668` `computeJobsFromPayload` + `:753-776` 真实作业行（状态点 + 状态文案） |
| Atlas Target Detail（抽屉 + profile） | #79 | ✅（维持续） | `AtlasTargetDetail.tsx:8-90,92-470` 侧栏 1:1 + Open profile 进应用内整页 profile |
| MJFF Target Detail | #85 | ✅（维持续） | `MjffTargetDetail.tsx:187-248` 抽屉 1:1 |
| 账单/升级 8 行 | #52-55 #57 #58 #60 #61 | 🔀 → ⬜ | 上游 `/billing` 404（`billing.png`）+ Phylo/Stripe 订阅面；见 `docs/biomni-rebuild/billing-404-evidence-20261106.md` |
| absent | — | 2 → **0** | 由 #38 / #46 收口 |

**仍维持原判的两项**：`ui__pricing`(#59) 保持 divergent（两边都有公开定价页，币种/档位是产品分叉）；`#81/#83` Atlas Genetics/Expression 保持 partial，缺口具体化为两张表（见 §2）。

## 2. 逐页清单（110 条，按 index.json 顺序）

| # | slug | 状态 | 说明 / 证据 |
|---:|---|---|---|
| 1 | `settings__profile` | 🟡 | 资料字段 + 研究领域 14 项（已 i18n）走 GET/PUT /api/settings/profile；「更改邮箱」仍 disabled 占位 · settings-panels.tsx:83-325 |
| 2 | `settings__personalization` | ✅ | 语言/图像格式/主题/界面语言/自定义指令齐备；主题两张卡文案已进 i18n · settings-panels.tsx:327-523 |
| 3 | `settings__team` | ✅ | 组织列表 /api/organizations + 成员/角色变更 /api/organizations/:id/members；抓包仅「创建团队」CTA，自助建组织未复刻（管理员开通） · OrganizationTeamPanel.tsx:15-52 · organization-members-panel.tsx:34-72 |
| 4 | `settings__connectors` | 🟡 | 连接器读写走 /api/settings/connectors；连接=布尔 PATCH，无 OAuth 授权流；自定义连接器可增删 · settings-panels.tsx:525-843 |
| 5 | `settings__integrations` | ✅ | 7 个 API Key GET/PUT、DELETE 与 /test 连通性 · settings-panels.tsx:845-1036 |
| 6 | `settings__privacy` | ✅ | 帮助改善 开关 GET/PUT 落库，失败回滚 · settings-panels.tsx:1038-1101 |
| 7 | `ui__cmdk` | ✅ | 4 页签 + 仅此项目 + 最近列表；项目页签只列快速任务 · overlays.tsx:49-266 |
| 8 | `ui__help` | 🟡 | 缺 在线聊天/加入Slack/最新动态；多出 常见问题/能力目录 · overlays.tsx:623-688 |
| 9 | `ui__project_picker` | ✅ | 快速任务/所有最近任务/创建新项目齐备 · overlays.tsx:267-337 |
| 10 | `ui__share` | ✅ | 创建/撤销/复制/已复制，access+includeFiles 落库（ShareLink），/share/:token 只读回放 · overlays.tsx:411-607 · api/share/route.ts · api/share/[token]/route.ts · app/share/[token]/page.tsx |
| 11 | `ui__transfer` | ⬜ | 抓包为空（按钮禁用），无可复刻 · shell.tsx TRANSFER_DISABLED_HINT |
| 12 | `ui__layout` | ✅ | 待办/结果/计算/笔记 四勾选项齐备 · overlays.tsx:835-893 |
| 13 | `ui__model_picker` | ✅ | 标准/Max/Custom(6 模型锁定)/用量 · overlays.tsx:895-981 |
| 14 | `ui__file_preview` | 🟡 | 缺 首行作表头 开关；缺 大小/修改时间 列 · FilePreview.tsx |
| 15 | `ui__help_again` | 🟡 | 同 file_preview；帮助菜单缺 3 项 · overlays.tsx:623-688 |
| 16 | `ui__skills_rail` | 🟡 | 92 条与抓包同数但集合仍缺 med-chem-filters；启用/停用仅本地 state · SkillsView.tsx |
| 17 | `skills__skill_30b65ae0dee54a929017fbc760aefe01` | 🟡 | 缺 Evidence Tier / Resource Identity 两段与 20+ 资源链接 · skills-content.ts:30b65ae0 |
| 18 | `skills__skill_7e75edebba727a083edbcd1a1f58de11` | 🟡 | 缺 Evidence Tier 段与 10 条资源链接 · skills-content.ts:7e75edeb |
| 19 | `skills__skill_b65a07539d1b4f5e8955b98c7aaca5fe` | 🟡 | 抓包正文未展开；生产有正文，启用状态不持久 · skills-content.ts:b65a0753 |
| 20 | `skills__skill_3a9f742f9ccb071b1720a6c41dfdbb38` | 🟡 | 缺 Outputs(/mnt/results/) 段、Stage 5 段与两处工具引用 · skills-content.ts:3a9f742f |
| 21 | `skills__skill_57ac6963ab7d26bdd50823638a00473e` | 🟡 | 缺 Addgene 协议链接、CRISPick Option 2/3、Export(all tiers) · skills-content.ts:57ac6963 |
| 22 | `skills__skill_99b62aa3fd5ef6688b599c2a76b92313` | 🟡 | 缺参数示例行、Step 6/7/8 与 Outputs 路径 · skills-content.ts:99b62aa3 |
| 23 | `projects__new` | ✅ | 名称/目标/取消/创建齐备；文案中文（抓包英文） · CreateProjectView.tsx:1-120 |
| 24 | `ui__task_menu` | 🟡 | 移动到项目/移动到分组 仍只关菜单，无二级列表与落点 · overlays.tsx:338-409 |
| 25 | `files` | ✅ | Type/Size/Last modified/Actions + 新建文件夹/上传/网格列表/全屏预览 · FilesView.tsx:1-320 |
| 26 | `pipelines__skill_from_analysis__overview` | 🟡 | 步骤 5 缺（1/2/3/4/6 有）；启用停用不持久 · SkillDetailView.tsx |
| 27 | `pipelines__skill_from_analysis__files` | 🟡 | 文件清单无体积（step-mapping.md 11.9 KB 等） · SkillDetailView.tsx |
| 28 | `pipelines__skill_reusable_modules__overview` | 🟡 | 步骤 2/4 缺（1/3 有）；启用停用不持久 · SkillDetailView.tsx |
| 29 | `pipelines__skill_reusable_modules__files` | 🟡 | 17 个脚本无体积；目录层级与抓包不一致 · SkillDetailView.tsx |
| 30 | `pipelines__skill_hpc_validate__overview` | 🟡 | 缺副标题 Validate a Nextflow pipeline on Biomni HPC · SkillDetailView.tsx |
| 31 | `pipelines__skill_hpc_validate__files` | 🟡 | scripts 无体积（concordance.py 10.8 KB 等） · SkillDetailView.tsx |
| 32 | `ui__compute_machines` | 🟠 | 机器固定 worker-0/Idle，无包版本与 Expand all · BiomniWorkbench.tsx:594-601,745-752 |
| 33 | `ui__compute_background` | 🟠 | 后台进程固定空态，无列表/耗时/停止 · BiomniWorkbench.tsx:699-704,777-779 |
| 34 | `ui__compute_jobs` | 🟡 | 作业已读 payload（computeJobsFromPayload）：planId + 状态；仍无耗时/日志/下载列 · BiomniWorkbench.tsx:652-668,753-776 |
| 35 | `ui__compute_runs` | 🟠 | 运行固定空态，无历史/执行轨迹 · BiomniWorkbench.tsx:699-704 |
| 36 | `ui__results_list` | 🟡 | 列表项只有名称/时间/下载/删除；无类型图标与大小列 · BiomniWorkbench.tsx:946-1044 |
| 37 | `ui__results_refresh` | ✅ | 刷新按钮 + aria-busy 旋转 · BiomniWorkbench.tsx:1427-1437 |
| 38 | `ui__results_view_grid` | ✅ | list/columns/grid 三档；grid 为 2-3 列文件卡片（图标，无图片首帧） · BiomniWorkbench.tsx:1046-1090,1335,1439-1461,1626-1632 |
| 39 | `ui__results_view_list` | ✅ | 列表视图（三档之一） · BiomniWorkbench.tsx:1634-1639 |
| 40 | `ui__branch_new_task` | ✅ | 「从此处新建任务」→ POST /api/conversations/:id/fork（复制到被点消息为止）→ 跳新任务 · BiomniWorkbench.tsx:1957-1971,2575 · api/conversations/[id]/fork/route.ts |
| 41 | `ui__ask_in_new_task` | ✅ | 个性化设置 链接 = composer.personalize；仅文案差异 · messages.ts:346 |
| 42 | `ui__results_collapse` | ✅ | 分区折叠/展开 + 高度记忆 · BiomniWorkbench.tsx CollapsiblePanel |
| 43 | `ui__results_sort` | ✅ | 排序菜单：时间/大小/名称 + 升降序 · BiomniWorkbench.tsx:1333,1462-1504 |
| 44 | `ui__results_filter` | ✅ | 筛选框 + 计数 + 清除 · BiomniWorkbench.tsx ResultsPanel(filter) |
| 45 | `ui__results_home` | ✅ | 房子面包屑回根目录 · BiomniWorkbench.tsx ResultsColumns(root) |
| 46 | `ui__results_download_menu` | ✅ | 下载全部 已启用：对当前筛选结果逐文件下载（无打包 zip/格式菜单） · BiomniWorkbench.tsx:1337-1352,1505-1514 |
| 47 | `ui__results_download` | ⬜ | 索引别名，无 html/png（历史条目） · _ui_capture/pages/index.json |
| 48 | `ui__results_folder_open_rnaseq_samplesheet_csv` | ✅ | 文件夹列 + 面包屑 + 目录内文件 · BiomniWorkbench.tsx ResultsColumns |
| 49 | `ui__results_file_preview` | 🟡 | 同 file_preview：缺表头开关与 大小/时间 列 · FilePreview.tsx |
| 50 | `ui__compute_help` | 🟡 | 浮层缺 Runs 一条（compute.helpRuns 有词条未渲染） · BiomniWorkbench.tsx ComputeHelpPopover |
| 51 | `ui__compute_mute` | ✅ | 铃铛开关 + localStorage 持久化 · BiomniWorkbench.tsx MuteToggle |
| 52 | `settings__billing` | ⬜ | 上游 /billing 为 Next 404（_ui_capture/pages/billing.png），用量与账单属 Phylo $100/月 + Stripe 订阅面，BioAgent 走人民币钱包，按不复刻处理 · docs/biomni-rebuild/billing-404-evidence-20261106.md · settings-panels.tsx:1107- |
| 53 | `ui__billing_usage` | ⬜ | 上游 /billing 为 Next 404（_ui_capture/pages/billing.png），用量与账单属 Phylo $100/月 + Stripe 订阅面，BioAgent 走人民币钱包，按不复刻处理 |
| 54 | `ui__billing_coupon` | ⬜ | 优惠码属上游 Stripe 订阅流程；上游 /billing 为 Next 404（_ui_capture/pages/billing.png），用量与账单属 Phylo $100/月 + Stripe 订阅面，BioAgent 走人民币钱包，按不复刻处理 |
| 55 | `ui__upgrade_external` | ⬜ | 按月/按年 + 外跳结账为 Stripe 流程；上游 /billing 为 Next 404（_ui_capture/pages/billing.png），用量与账单属 Phylo $100/月 + Stripe 订阅面，BioAgent 走人民币钱包，按不复刻处理 |
| 56 | `ui__billing_details_portal` | ⬜ | 外部 Stripe 门户 /p/session?secret=REDACTED，有意不复刻 · _ui_capture/pages/ui__billing_details_portal.png |
| 57 | `ui__upgrade_pro` | ⬜ | Pro 升级弹窗为上游订阅面；上游 /billing 为 Next 404（_ui_capture/pages/billing.png），用量与账单属 Phylo $100/月 + Stripe 订阅面，BioAgent 走人民币钱包，按不复刻处理 |
| 58 | `ui__upgrade_dialog` | ⬜ | 同上（添加付款方式 属上游订阅面）；上游 /billing 为 Next 404（_ui_capture/pages/billing.png），用量与账单属 Phylo $100/月 + Stripe 订阅面，BioAgent 走人民币钱包，按不复刻处理 |
| 59 | `ui__pricing` | 🔀 | 公开营销页对公开营销页：抓包 Phylo 英文 / $100 月付 / 年付 $83.34，生产 免费/Pro/企业 人民币三档 + FAQ · app/pricing/page.tsx:1-120 |
| 60 | `ui__upgrade_pro_monthly` | ⬜ | 月付 $100 方案卡属上游订阅面；上游 /billing 为 Next 404（_ui_capture/pages/billing.png），用量与账单属 Phylo $100/月 + Stripe 订阅面，BioAgent 走人民币钱包，按不复刻处理 |
| 61 | `ui__upgrade_pro_yearly` | ⬜ | 年付 $83.34/月（$1,000/年）方案卡属上游订阅面；上游 /billing 为 Next 404（_ui_capture/pages/billing.png），用量与账单属 Phylo $100/月 + Stripe 订阅面，BioAgent 走人民币钱包，按不复刻处理 |
| 62 | `ui__app_mjff_t2t_parkinsons` | ✅ | 应用壳 1:1：Quick Tasks / Untitled Session 顶栏 + 分享/Transfer/布局，rail 60 + chat + app 列 · AppPageShell.tsx:1-40 · app-meta.ts:48 |
| 63 | `ui__app_target_atlas` | ✅ | 同上，Target Atlas (beta) 壳与 welcome 文案 · AppPageShell.tsx:1-40 · app-meta.ts:38 |
| 64 | `ui__app_mjff_t2t_parkinsons__iframe` | 🔀 | 不再嵌 blob iframe；同内容由原生 MjffSurface 承载（DOM 结构不同） · MjffSurface.tsx:46-400 |
| 65 | `ui__app_mjff_t2t_parkinsons__column_weights` | ✅ | Reset/Equal/Select all/逐列权重滑块/pillar 倍数/归一化公式 · MjffSurface.tsx:348-400 |
| 66 | `ui__app_mjff_t2t_parkinsons__column_weights__iframe` | 🔀 | 原生 Column Weights 面板替代 iframe · MjffSurface.tsx:348-400 |
| 67 | `ui__app_target_atlas__iframe` | 🔀 | 原生 AtlasSurface 替代 iframe 承载 · AtlasSurface.tsx:259-930 |
| 68 | `ui__app_mjff_t2t_parkinsons__2x2_view__iframe` | 🔀 | 原生 2×2 散点替代 iframe · MjffSurface.tsx:260-340 |
| 69 | `ui__app_mjff_t2t_parkinsons__2x2_view` | ✅ | 2×2 散点：轴选择/象限标签/点标签与引导线/Dashboard ↔ 2×2 · MjffSurface.tsx:260-340 |
| 70 | `ui__app_mjff_t2t_parkinsons__target_profile__iframe` | 🔀 | 原生全页 profile（MjffTargetProfile）替代 iframe；抓包该状态无 profile 正文（见 #71） · MjffTargetDetail.tsx:278-313 · MjffSurface.tsx:108-112 |
| 71 | `ui__app_mjff_t2t_parkinsons__target_profile` | ⬜ | 抓包只截到 2×2 与隐藏的 Column Weights，profile 正文未进 DOM，无抓包可比 · MjffTargetDetail.tsx:278-313 · MjffSurface.tsx:108-112 |
| 72 | `ui__app_target_atlas__column_weights__iframe` | 🔀 | 原生 Column Weights 面板替代 iframe · AtlasSurface.tsx:749-870 |
| 73 | `ui__app_target_atlas__column_weights` | ✅ | Column Weights 面板 + 归一化公式 + pillar 倍数 + Select/Deselect all + 逐列 detail · AtlasSurface.tsx:749-870 |
| 74 | `ui__app_target_atlas__dashboard__iframe` | 🔀 | 原生 Dashboard 替代 iframe · AtlasSurface.tsx:387-620 |
| 75 | `ui__app_target_atlas__dashboard` | ✅ | 标题/beta 免责、靶点检索、Disease/Protein Class 筛选、表格列 · AtlasSurface.tsx:387-620 |
| 76 | `ui__app_target_atlas__2x2_view` | ✅ | 2×2 散点（轴选择/象限/自动标签/点选进详情） · AtlasSurface.tsx:620-740 |
| 77 | `ui__app_target_atlas__2x2_view__iframe` | 🔀 | 原生 2×2 替代 iframe · AtlasSurface.tsx:620-740 |
| 78 | `ui__app_target_atlas__target_detail__iframe` | 🔀 | 原生 summary 侧栏 + 全页 profile 替代 iframe（深度见 #79/#81/#83） · AtlasTargetDetail.tsx:8-90,92-470 |
| 79 | `ui__app_target_atlas__target_detail` | ✅ | 侧栏 1:1：TARGET SUMMARY / APP in AD / Open APP profile ↗ / Executive Summary / Included because；profile 为应用内整页状态（10 段） · AtlasTargetDetail.tsx:8-90,92-470 · AtlasSurface.tsx:145-160 |
| 80 | `ui__app_target_atlas__target_detail__genetics__iframe` | 🔀 | 原生详情/Profile 替代 iframe（Genetics 段见 #81） · AtlasTargetDetail.tsx:194-293 |
| 81 | `ui__app_target_atlas__target_detail__genetics` | 🟡 | score cards（GWAS/ClinVar/Mendelian）+ GWAS 15 行 + How calculated；仍缺 Rare and clinical variants（抓包 16 条 ClinVar/文献）与 References 段 · AtlasTargetDetail.tsx:194-293 |
| 82 | `ui__app_target_atlas__target_detail__expression__iframe` | 🔀 | 原生详情/Profile 替代 iframe（Expression 段见 #83） · AtlasTargetDetail.tsx:295-372 |
| 83 | `ui__app_target_atlas__target_detail__expression` | 🟡 | Baseline GTEx（Tau/器官条）+ DLPFC 5 张卡；仍缺 Cell Type Expression Profile（约 15 细胞类型 pct/mean 表与图例） · AtlasTargetDetail.tsx:295-372 |
| 84 | `ui__app_mjff_t2t_parkinsons__target_detail__iframe` | 🔀 | 原生详情抽屉替代 iframe（见 #85） · MjffTargetDetail.tsx:187-248 |
| 85 | `ui__app_mjff_t2t_parkinsons__target_detail` | ✅ | 抽屉 1:1：Open TMEM175 profile / Selected 2×2 scoring / 六段 evidence / UniProt·Open Targets·GeneCards · MjffTargetDetail.tsx:187-248 |
| 86 | `ui__whats_new_1` | 🟡 | 生产为 3 页功能导览，无按日期发布条目/View all updates/Got it · WhatsNewView.tsx:1-120 |
| 87 | `ui__whats_new_2` | 🟡 | 生产为 3 页功能导览，无按日期发布条目/View all updates/Got it；只有 上一页/下一页 · WhatsNewView.tsx:1-120 |
| 88 | `ui__whats_new_3` | 🟡 | 生产为 3 页功能导览，无按日期发布条目/View all updates/Got it；抓包末页为 Got it · WhatsNewView.tsx:1-120 |
| 89 | `ui__skills_new_menu` | 🟡 | 92 条同数但集合仍缺 med-chem-filters；Create with Biomni Lab → 使用 BioAgent Lab 创建 · SkillsView.tsx / skills-index.ts |
| 90 | `pipelines__tab_pipelines` | ✅ | 运行此流水线 → /workbench/new?prompt=…（预填抓包提示词，非就地提交）+ 版本号 + 所需输入/生成的输出 · PipelinesView.tsx:78-83,209-221 · NewTaskView.tsx:106-112 |
| 91 | `pipelines__pipeline_fetchngs` | ✅ | 同 #90；VERSIONS 与 pipeline-io 的输入/输出按该流程渲染 · PipelinesView.tsx:48-59,217-221 · pipeline-io.ts |
| 92 | `pipelines__pipeline_rnaseq` | ✅ | 同 #90；VERSIONS 与 pipeline-io 的输入/输出按该流程渲染 · PipelinesView.tsx:48-59,217-221 · pipeline-io.ts |
| 93 | `pipelines__pipeline_sarek` | ✅ | 同 #90；VERSIONS 与 pipeline-io 的输入/输出按该流程渲染 · PipelinesView.tsx:48-59,217-221 · pipeline-io.ts |
| 94 | `pipelines__pipeline_scrnaseq` | ✅ | 同 #90；VERSIONS 与 pipeline-io 的输入/输出按该流程渲染 · PipelinesView.tsx:48-59,217-221 · pipeline-io.ts |
| 95 | `pipelines__pipeline_chipseq` | ✅ | 同 #90；VERSIONS 与 pipeline-io 的输入/输出按该流程渲染 · PipelinesView.tsx:48-59,217-221 · pipeline-io.ts |
| 96 | `pipelines__pipeline_atacseq` | ✅ | 同 #90；VERSIONS 与 pipeline-io 的输入/输出按该流程渲染 · PipelinesView.tsx:48-59,217-221 · pipeline-io.ts |
| 97 | `pipelines__pipeline_methylseq` | ✅ | 同 #90；VERSIONS 与 pipeline-io 的输入/输出按该流程渲染 · PipelinesView.tsx:48-59,217-221 · pipeline-io.ts |
| 98 | `pipelines__pipeline_nanoseq` | ✅ | 同 #90；VERSIONS 与 pipeline-io 的输入/输出按该流程渲染 · PipelinesView.tsx:48-59,217-221 · pipeline-io.ts |
| 99 | `pipelines__pipeline_raredisease` | ✅ | 同 #90；VERSIONS 与 pipeline-io 的输入/输出按该流程渲染 · PipelinesView.tsx:48-59,217-221 · pipeline-io.ts |
| 100 | `pipelines__pipeline_oncoanalyser` | ✅ | 同 #90；VERSIONS 与 pipeline-io 的输入/输出按该流程渲染 · PipelinesView.tsx:48-59,217-221 · pipeline-io.ts |
| 101 | `pipelines__tab_modules` | ✅ | 2,204 条 / 30 每页 / 74 页 + 搜索 + 类型筛选 · module-references.json · PipelinesView.tsx:85-176 |
| 102 | `pipelines__modules_page2` | ✅ | 第 2 页顺序与抓包一致；条目名与标签拼接格式不同 · module-references.json |
| 103 | `ui__start_genetic_constraint_prompt` | 🟡 | 能力卡未绑定抓包技能 id（genetic-constraint-gating），无技能 chip/移除技能 · NewTaskView.tsx:1-260 |
| 104 | `ui__start_genetic_constraint_task` | 🟡 | 待办/笔记仅空态；执行器 trace（PlanTraceCard/ThinkingLog/右栏）已上线；科学审查抓包无 DOM（见 §3） · BiomniWorkbench.tsx:173-520,2029 |
| 105 | `ui__start_variant_pipeline_prompt` | 🟡 | 提示词模板未复用（抓包为纯提示无 chip）；能力卡文案不同 · NewTaskView.tsx:1-260 |
| 106 | `ui__start_variant_pipeline_task` | 🟡 | 任务页缺口同上；Planning nf-core/sarek 规划行未渲染 · BiomniWorkbench.tsx:348-520 |
| 107 | `ui__start_variant_calling_prompt` | 🟡 | 技能 chip（variant-calling-from-sequencing）+ 移除技能 未绑定 · NewTaskView.tsx:1-260 |
| 108 | `ui__start_variant_calling_task` | 🟡 | 待办/笔记空态；trace 已有 · BiomniWorkbench.tsx:2029 |
| 109 | `ui__composer_plus_menu` | 🟡 | 缺 上传文件 单项（只有 上传文件夹/从已上传文件选择/从云盘导入）；多出 MCP 服务器；顺序不同 · ComposerAddMenu.tsx |
| 110 | `ui__composer_plus_connectors` | 🟡 | GitHub/Linear/管理连接器 未启用且不可点（与抓包一致） · ComposerAddMenu.tsx |

## 3. 口径与例外

- **账单 8 条记 n/a（404）**：`#52-55`、`#57`、`#58`、`#60`、`#61`。`_ui_capture/pages/billing.png` 是 Next 默认 404；其余是 Phylo `$100/月` + Stripe 门户的订阅流程，属上游计费面。BioAgent 的“用量与账单”走人民币钱包 + 订阅积分（`settings-panels.tsx:1107-`），属产品自身能力，**不作为漏复刻**。`#56` 外部门户与 `#59` 定价页维持原判（后者仍 divergent）。
- **科学审查记 n/a（无展开 DOM）**：任务页抓包里 `Hallucination / Approach / Materials / Limitations` 在渲染文本中 **0 命中**（仅出现在 i18n 载荷里），四段面板从未打开，没有可比对象。因此“科学审查未实现”不再计入 110 页缺口，也不作为 partial 依据；#104/#106/#108 的 partial 仅由待办/笔记空态与规划行支撑。
- **12 条应用 iframe 计 divergent**（`#64/#66/#67/#68/#70/#72/#74/#77/#78/#80/#82/#84`）：生产用原生 `AtlasSurface`/`MjffSurface`/`*TargetDetail` 承载同一内容，不嵌 blob iframe；不是缺失，不再排修复优先级。
- **n/a 共 12 条**：`#11`（按钮禁用，抓包空）、`#47`（索引别名无文件）、`#56`（Stripe 外部门户）、`#71`（抓包无 profile 正文）、账单 8 条（见上）。
- **absent 为 0**：上版仅剩的网格视图与下载全部两条已收口。
- **数据面**：Atlas profile 正文只有 APP 一个靶点有完整数据，其余走 cohort 摘要 fallback；MJFF profile 覆盖 229 靶点（`mjff-detail-data.ts`）。授权/实时数据属 `/api/atlas/[appId]` 契约，不计入 UI parity。

## 4. 剩余缺口（40 条 = 37 partial + 3 stub）Top 12

| # | 缺口 | 影响页 | 现状（证据） |
|---:|---|---:|---|
| 1 | 待办面板只有空态 | 30+ | `BiomniWorkbench.tsx` 待办区仍 `EmptyBox`；接 plan/AgentRun 步骤事件 |
| 2 | 笔记面板只有空态 | 30+ | 同上；`notesStorageKey` 已做会话级本地持久化，缺编辑态渲染 |
| 3 | 计算 machines/background/runs 是常量 | 3 | `BiomniWorkbench.tsx:594-601`（`1/0/0/0`）、`:745-752`（固定 `worker-0`） |
| 4 | 技能正文丢 Evidence Tier / Resource Identity 段 | 6 | `skills-content.ts` 有正文但无这两段与逐条资源链接 |
| 5 | 技能集合缺 `med-chem-filters` | 2 | 92 条同数不同集合（`skills-index.ts`） |
| 6 | What's New 不是发布日志 | 3 | `WhatsNewView.tsx` 3 页导览，无按日期条目/View all updates |
| 7 | Atlas Genetics 缺 Rare and clinical variants + References | 1 | `AtlasTargetDetail.tsx:194-293` 只有 score cards + GWAS 表 |
| 8 | Atlas Expression 缺 Cell Type Expression Profile | 1 | `AtlasTargetDetail.tsx:295-372` 只有 Baseline GTEx + 5 张 DLPFC 卡 |
| 9 | 文件预览缺表头开关与 大小/时间 列 | 2 | `FilePreview.tsx` |
| 10 | 设置：邮箱变更置灰、连接器无 OAuth | 2 | `settings-panels.tsx:217-218`、`:525-843` |
| 11 | + 菜单缺“上传文件”单项；多出 MCP 服务器 | 2 | `ComposerAddMenu.tsx` |
| 12 | Start 能力卡未绑定抓包技能 id（无 chip/移除技能） | 5 | `NewTaskView.tsx:1-260` |

另有非阻断项：任务菜单“移动到项目/分组”只关菜单（`overlays.tsx:338-409`）、帮助菜单缺 3 项（`overlays.tsx:623-688`）、流水线运行入口是提示词跳转而非就地提交（`PipelinesView.tsx:78-83`）。

## 5. 局限与复核

- **静态源码审计**，未跑浏览器：控件是否“真渲染”按组件源码 + 抓包 PNG 判定；后端下发同形控件的情况会判缺失，已在行内注明“无调用点”。
- **行号基准**：本文件所有 `file:line` 均指 HEAD `e26b7b3d`；上一版行号已随 `BiomniWorkbench.tsx`（1,964 → 2,587 行）、`settings-panels.tsx`（760 → 1,456 行）、`overlays.tsx`（760 → 1,060 行）重标。
- **未复判的 81 行**沿用 13:10 版判定，已确认对应文件仍在；若后续再改这些组件，需重跑本表。
- **建议下一轮**（按影响面）：待办/笔记/计算三块真实数据 → 技能正文重抓 → 79/81/83 两张表 → 用 CDP 复核 `Show traces`/`Expand all`/390px 抽屉展开态。
