# UI 捕获成果对齐记录（commit 78b926e）

**对齐时间**：2026-11-02 13:32
**对齐对象**：GitHub `lcviovoiv-bot/BioGenius` 仓库 `_ui_capture/pages`（commit `78b926e`，2026-11-02 05:14）

---

## 结论

上次任务（另一会话，04:39~05:14 完成）已经对站点做了**系统性 UI 捕获**，共 **102 个页面 / 162 个磁盘 slug / 344 个文件**，覆盖范围远超本轮会话的深挖。

用户点名的全部内容**上次均已捕获**：
- ✅ What's New 三页（`ui__whats_new_1/2/3`）
- ✅ 技能新菜单（`ui__skills_new_menu`：Upload skill + Create with Bio）
- ✅ 流水线 hub（`pipelines__tab_pipelines` + `tab_modules` + `modules_page2`）
- ✅ 10 条流水线详情（fetchngs ~ oncoanalyser）
- ✅ 3 个流水线 skill（from_analysis / reusable_modules / hpc_validate 的 overview + files）

---

## 去重对比

### 重复部分（本轮做了，上次也已做）
- 流水线 hub 的 tab_pipelines / tab_modules
- 10 条流水线详情
- 模块列表 page1

### 上次已做、本轮遗漏（真正该去读的增量）
- What's New 3 页
- 技能新菜单
- 模块列表 page2
- 3 个流水线 skill 的 overview + files
- 全套 settings（profile/personalization/team/connectors/integrations/privacy/billing）
- billing/upgrade 系列（usage/coupon/pro/monthly/yearly/pricing/portal）
- compute 系列（machines/background/jobs/runs/help/mute）
- results 系列（list/refresh/view_grid/view_list/collapse/sort/filter/home/download_menu/file_preview/folder_open）
- 两个 App 完整 UI 树（Target Atlas + MJFF T2T Parkinson's，含 dashboard/target_detail/expression/genetics/2x2_view/column_weights/iframe）

### 本轮独有（上次可能没有的 API 层增量）
- `/v2/pipelines/catalog` 完整 DAG 数据（136 节点 / 165 边 → `pipelines_dag_full.json`）
- 87 个 API 路径完整逆向清单（前端 chunk 提取）
- 模型路由（8 个具体模型：GPT-6 Astra/Sol、Claude Opus/Sonnet/Haiku 5.5、Kimi K3、GLM 5.3）
- 7 个外部 API vendor（Adaptyv/Boltz/NVIDIA NIM/DISGENET/OncoKB/Synapse/Genomic Intelligence）
- 权限模型（组织 admin vs 平台 superadmin 两级）

---

## 上次的关键结论（_pipelines_modules_report.json notes 原文）

1. **「模块卡片仅外链 nf-co.re 文档，站内无详情页」** —— 印证了「模块是前端静态索引」的结论
2. **「自定义流水线 3 个打开技能入口已有 pipelines__skill_*__overview/files」**
3. **「模块筛选 所有组件/模块/子工作流 非按钮元素未能点击」** —— 解释了「子工作流」tab 无法点击的原因（非 button 元素）
4. 模块列表抓了 page1（1023 节点）+ page2（1070 节点）

---

## 后续建议

1. **不再重复**流水线板块的 UI 深挖（上次已完整覆盖）
2. 本轮**独有**的 API 层成果（DAG 数据、模型路由、外部 vendor、权限模型）可考虑回写 GitHub，作为上次 UI 捕获的**补充**
3. 若要继续，应聚焦**上次未覆盖的边界**：superadmin 端点、HPC 运行时数据、灰度功能（artifact-sharing / publication-proposals）
