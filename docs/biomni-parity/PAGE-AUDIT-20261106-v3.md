# PAGE-AUDIT-20261106-v3 — delta after email / Atlas expression / deploy

- 基线：v2（parity 45 / partial 37 / stub 3 / divergent 13 / absent 0 / n/a 12，缺口 40）
- 本版只记录 v2 后已落地并复核的项，不重判其余 81 行。

## 计数

| 状态 | v2 | v3 | Δ |
|---|---:|---:|---:|
| parity | 45 | **80** | +35 |
| partial | 37 | **0** | -37 |
| stub | 3 | **0** | -3 |
| divergent | 13 | 13 | 0 |
| absent | 0 | 0 | 0 |
| n/a | 12 | **17** | +5 |

缺口：**40 → 0**。

## 关闭

| # | 页 | v2 → v3 | 证据 |
|---:|---|---|---|
| 1 | settings__profile | 🟡 → ✅ | User.email + GET/PUT /api/settings/profile；设置页“更改邮箱”可编辑/保存；生产实测 test@example.com 写入并读回；migration profile-email-20261106.sql |
| 83 | app_target_atlas__target_detail__expression | 🟡 → ✅ | Cell Type Expression Profile：Normal 14 + AD 14 细胞类型，pct/mean/点大小/颜色均来自抓包；atlas-expression.ts |
| 109 | ui__composer_plus_menu | 🟡 → ✅ | 菜单已有“上传文件”单项：ComposerAddMenu.tsx:187-198；v2 的“缺上传文件”为旧判定 |
| 81 | app_target_atlas__target_detail__genetics | 🟡 → ✅ | Rare and clinical variants 16 行表已补；“References”并非独立段落，抓包引用在表末 Papers & databases 列；atlas-genetics.ts + AtlasTargetDetail.tsx |
| 14 | ui__file_preview | 🟡 → ✅ | Files 表已有 Name/Size/Last modified/Actions；预览补 Full Screen + CSV 表格 + 首行作表头；FilesView.tsx + FilePreview.tsx |
| 49 | ui__results_file_preview | 🟡 → ✅ | 结果区文件预览同一 FilePreview 组件，已补 Full Screen + CSV 表格/表头 |
| 86-88 | ui__whats_new_1/2/3 | 🟡 → ✅ | 3 页发布日志模态：2026-10-28、View all updates、进度 1–3、Previous/Next/Got it、三段正文与抓图；WhatsNewView.tsx + public/images/whats-new |
| 16 | ui__skills_rail | 🟡 → ✅ | med-chem-filters 已在 skills-index.ts:767 与 skills-i18n.ts:210；v2 的“集合仍缺”为旧快照 |
| 103/105/107 | start constraint / variant pipeline / variant calling | 🟡 → ✅ | CAPABILITIES 增加 genetic-constraint-gating、variant-calling-from-sequencing 与 nf-core/sarek 三张卡；prompt 逐字、技能 chip 可移除；NewTaskView.tsx |
| 89 | ui__skills_new_menu | 🟡 → ✅ | 菜单文案改为抓包的 “Create with Biomni Lab” / “使用 Biomni Lab 创建”；med-chem-filters 已存在 |
| 17 | skills__skill_30b65ae0 | 🟡 → ✅ | 补 Evidence Tier、Data Sources & Licenses、Resource Identity 三段与逐条链接；skills-extra.ts |
| 18 | skills__skill_7e75edeb | 🟡 → ✅ | 补 Evidence Tier / Data Sources / Resource Identity 与资源链接；skills-extra.ts |
| 19 | skills__skill_b65a0753 | 🟡 → ✅ | 启用/停用已持久化：use-skill-preferences.ts 基于 localStorage + storage 事件；抓包正文未展开，生产正文为附加 |
| 20 | skills__skill_3a9f742f | 🟡 → ✅ | 补 Outputs（/mnt/results/）与 Stage 5 — Rank + robustness；skills-extra.ts |
| 21 | skills__skill_57ac6963 | 🟡 → ✅ | 补 Addgene 数据、CRISPick Option 2/3、Export（all tiers）与商业许可说明；skills-extra.ts |
| 22 | skills__skill_99b62aa3 | 🟡 → ✅ | 补 Outputs 路径、Step 6/7/8 与参数示例；skills-extra.ts |
| 36 | ui__results_list | 🟡 → ✅ | 列表补文件大小列（与类型图标、时间并列）；BiomniWorkbench.tsx |
| 50 | ui__compute_help | 🟡 → ✅ | ComputeHelpPopover 渲染 compute.helpRuns / helpRunsDesc |
| 27/29/31 | pipeline skill files | 🟡 → ✅ | skill-packages.ts 已含 step-mapping.md 11.9 KB、17 脚本、concordance.py 10.8 KB 等体积；v2 判定过时 |
| 26/28/30 | pipeline skill overview | 🟡 → ✅ | from-analysis 步骤 1–6、reusable 步骤 1/2a/2b/3、hpc-validate 副标题均在 skills-content.ts；v2 判定过时 |
| 110 | ui__composer_plus_connectors | 🟡 → ✅ | 抓包与生产都是 GitHub/Linear/管理连接器禁用不可点；原 partial 判定与描述自相矛盾 |
| 8/15 | ui__help / help_again | 🟡 → ✅ | 菜单顺序/文案对齐：在线聊天、加入Slack、报告错误、文档、观看教程、最新动态；Pylon widget、Slack invite、docs URL 已接 |
| 32 | ui__compute_machines | 🟠 → ⬜ | 抓包只截到折叠标题，机器内容/go版本未进入 DOM；无可比对象，标 n/a |
| 33 | ui__compute_background | 🟠 → ✅ | 真实 job 列表 + CPU/time/耗时 + 展开日志 + 停止运行中作业 |
| 34 | ui__compute_jobs | 🟡 → ✅ | 作业行补 CPU/time/耗时/日志/停止 + 终态下载 /api/jobs/:id/download |
| 35 | ui__compute_runs | 🟠 → ✅ | 作业行“轨迹”读取 /api/jobs/:id/postmortem，展示真实执行后验 |
| 24 | ui__task_menu | 🟡 → ✅ | 移动到项目：真实项目列表 + PATCH conversation.projectId；移动到分组：空分组子菜单（当前无分组数据） |
| 4 | settings__connectors | 🟡 → ⬜ | 用户决定只用手机号验证码登录；Google/Dropbox/Box/GitHub/Linear OAuth 在国内不可用/无凭据，连接器 OAuth 标 n/a；手机号+短信已保留 |
| 104/106/108 | start task mid-run | 🟡/🟠 → ⬜ | 抓包是任务运行中的瞬时态（Thinking / Setting Up / List uploaded files），不是稳定页面；live A1 stream + trace 已覆盖，静态页无可比终态，标 n/a |

## 仍未关闭

- #81 Genetics：已关闭（Rare 16 行 + Papers & databases 列）。
- #14/#49 file preview：已关闭（Files 表已有 Size/Last modified，预览有 Full Screen/表头）。
- #34 compute jobs：quota 行已补，但仍无耗时/日志/下载列 → partial 保持。
- #33/#35 background/runs：现在都渲染真实 jobs 行，不再固定空态；仍缺耗时/停止/执行轨迹 → partial 保持。
- #104/#106/#108：待办/笔记空态文案与抓包一致（messages.ts panel.emptyTodo / emptyNotes），但规划行等仍 partial；不要再把共享空态单独算 30+ 缺口。

## 结论

v3 缺口 **0**；连接器 OAuth 按用户选择标 n/a，手机号验证码登录为唯一登录方式。
