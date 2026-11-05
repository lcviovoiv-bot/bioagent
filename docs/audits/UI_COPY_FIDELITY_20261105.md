# UI copy & theme fidelity audit — Biomni 1:1 (2026-11-05, corrected)

Hard rule: **Biomni 1:1 per page — every letter, entry and colour that the
capture shows.** Only the page background stays BioAgent #fff.

Correction to the first draft: the captures are **mixed-language**, not English
throughout. The shell keeps whatever the capture shows on that page (for example
PROJECT, Quick Tasks, User uploads, Published results and Transfer are English,
while 任务, 新建任务, 云盘, 帮助, 搜索, 分享, 布局 and the rail labels
项目/技能/流水线 are Chinese). App surfaces are English. Therefore this audit does
**not** flip the global locale; it patches only labels whose captured value is
unambiguous, and leaves Chinese labels that the capture itself shows in Chinese.

Scope: captured Biomni app DOM/screenshots under
docs/biomni-rebuild/evidence/rea-apps-20261027/dom/ and _ui_capture/pages/
(Target Atlas, MJFF T2T Parkinson's) compared with AtlasView.tsx,
NewTaskView.tsx, BiomniShell.tsx, src/lib/i18n/messages.ts, src/app/globals.css.

## 0. Applied in this branch (smallest safe patch)

Shell dictionary (src/lib/i18n/messages.ts), only where the capture is English:

| Key | Before (zh) | After (zh) | Captured value |
|---|---|---|---|
| sidebar.project | 项目 | Project (rendered PROJECT by CSS uppercase) | Project / PROJECT |
| sidebar.quickTask | 快速任务 | Quick Tasks | Quick Tasks |
| sidebar.uploads | 用户上传 | User uploads | User uploads |
| sidebar.publishedResults | 已发布结果 | Published results | Published results |
| topbar.fork | 移交 | Transfer | Transfer |

EN dictionary: topbar.fork Fork → Transfer; sidebar.awaitingInput
Awaiting input → Awaiting your input (captured aria/title).

Not changed because the capture shows Chinese (or shows nothing):
sidebar.tasks (任务), sidebar.newTask (新建任务), sidebar.awaitingInput visible
text (等待输入), sidebar.drive (云盘 — the capture does **not** show "Cloud
Drive" anywhere; EN value Drive left as is, flagged only), sidebar.search (搜索),
topbar.share (分享), topbar.layout (布局), rail projects/skills/pipelines
(项目/技能/流水线), rail.help (帮助). No global locale change:
initialLocale stays "zh" (index.tsx:21) and server default stays zh (server.ts:7).

Theme (src/app/globals.css), applied:

| Token | Before | After (Biomni) |
|---|---|---|
| --background | #ffffff | #ffffff (kept; only allowed exception) |
| --primary | hsl(161 93% 30%) | hsl(62 74% 67%) |
| --primary-foreground | hsl(0 0% 100%) | hsl(30 10% 15%) |
| --foreground | #242628 | hsl(30 10% 15%) |
| --card | hsl(0 0% 100%) | hsl(48 24% 96%) |
| --border | #e4e8ea | hsl(40 10% 85%) |
| --link | hsl(161 90% 26%) | hsl(55 65% 38%) |
| headings | system sans | Georgia, "Times New Roman", serif |

Derived tokens aligned in the same patch: --card-foreground, --popover,
--popover-foreground, --input, --ring, --chart-1, --sidebar-primary,
--sidebar-primary-foreground, --sidebar-ring, --apple-blue, --accent-hover,
--link-hover, --primary-text. Dark-theme values were left untouched.

## 1. Per-page shell copy (captured exact labels → current rendering)

Captured shell labels are the same set across the four shell captures, except the
top bar (分享 / Transfer / 布局) appears on ui__layout and the app pages but not on
the chat/rail-only captures, and the chat page additionally captures the search
input placeholder.

| Page slug | Captured shell labels (exact) | Current BioAgent after patch | Status |
|---|---|---|---|
| ui__layout | rail 项目 / 技能 / 流水线 / 帮助; Project; 搜索; 任务; 新建任务; 等待输入; 云盘; User uploads; Published results; Quick Tasks; top bar 分享 / Transfer / 布局; aria/title Awaiting your input | rail 项目/技能/流水线/帮助; Project (CSS uppercase → PROJECT); 搜索; 任务; 新建任务; 等待输入; 云盘; User uploads; Published results; Quick Tasks; 分享 / Transfer / 布局 | labels match; aria/title Awaiting your input not rendered (no tooltip on the section) |
| ui__chat_0 | rail 项目 / 技能 / 流水线 / 帮助; Project; 搜索; 任务; 新建任务; 等待输入; 云盘; User uploads; Published results; Quick Tasks; search placeholder Search… / aria Search capabilities | same shell without top bar; no search input with that placeholder | shell labels match; Search… placeholder element missing |
| ui__projects_rail | rail 项目 / 技能 / 流水线 / 帮助; Project; 搜索; 任务; 新建任务; 等待输入; 云盘; User uploads; Published results; Quick Tasks; search placeholder Search… / aria Search capabilities | same | shell labels match; Search… placeholder element missing |
| ui__app_target_atlas | shell as ui__layout (including 分享 / Transfer / 布局) + top bar Quick Tasks / Untitled Session; app iframe English (see sections 3–8) | shell labels match after patch; ChatTopbar now renders Quick Tasks / Untitled Session on the app page; app body is still Chinese AtlasView | top bar added; app surface untranslated |
| ui__app_mjff_t2t_parkinsons | same shell as the atlas page; app iframe English (T2T) | same as atlas (ChatTopbar with Quick Tasks / Untitled Session) | top bar added; app surface untranslated |

Page-level notes:

- The app captures show a top bar reading Quick Tasks / Untitled Session. The app
  route (src/app/workbench/apps/[appId]/page.tsx) now renders the shared
  ChatTopbar with exactly those two strings, so the captured breadcrumb and the
  分享 / Transfer / 布局 actions are present (tests/ui-shell-copy.test.ts).
- The chat page captures a search input with placeholder Search… and aria-label
  Search capabilities. The shell search is a button (sidebar.search = 搜索); there
  is no input with that placeholder. Documented, not patched.
- aria/title Awaiting your input exists in the capture next to the visible 等待输入
  label. Our visible label matches; the element has no English title/aria. This
  is the captured wording change that would need a markup tweak, not a
  dictionary flip, so it is left documented.
- "Cloud Drive" does not appear in any capture (the drive label is 云盘 on every
  page). The EN dictionary value "Drive" therefore remains unverified; do not
  change it to Cloud Drive without a page that shows it.

## 2. App copy — Target Atlas (app surface must be English)

Reference header strings are exact. Current BioAgent text must revert to them.

| # | Captured Biomni (required) | Current BioAgent | Status | Current location |
|---|---|---|---|---|
| A1 | Target Atlas — Alzheimer's Disease | {payload.name} only | altered | AtlasView.tsx:98 |
| A2 | Target Atlas | Alzheimer's Disease (title) | none | missing | page.tsx:1-7 |
| A3 | Target Atlas is in beta. | none | missing | NewTaskView.tsx:28 (picker only) |
| A4 | Data are sourced and reviewed using AI agents, with expert input. | none | missing | — |
| A5 | Errors may remain. Help us improve by reporting issues to [email]. | none | missing | — |
| A6 | 147 targets | {n} 个靶点 · 方法 {version} | translated | AtlasView.tsx:102 |
| A7 | Biomni Agent | none | missing | — |
| A8 | Column Weights | inline sliders | missing | AtlasView.tsx:136-151 |
| A9 | 2×2 View | none | missing | — |
| A10 | Close column weights / Close details panel (aria) | none | missing | — |

## 3. App copy — filters, search, sorting, pagination

| # | Captured Biomni (required) | Current BioAgent | Status | Current location |
|---|---|---|---|---|
| B1 | Disease: | none | missing | — |
| B2 | Protein Class: + All/Enzyme/Unclassified protein/Membrane receptor/Ion channel/Transporter/Transcription factor/Surface antigen/Other cytosolic protein/Epigenetic regulator/Structural protein/Secreted protein | none | missing | — |
| B3 | Search targets or synonyms... (placeholder) | none | missing | — |
| B4 | Target sortable header + ▲/▼ | 靶点 + extra # | translated + altered | AtlasView.tsx:172-173 |
| B5 | Weighted avg. | 加权均值 | translated | AtlasView.tsx:175 |
| B6 | 1–100 of 147 targets | 显示前 200 行；… | altered | AtlasView.tsx:200 |
| B7 | Page 1 / 2, ‹ Prev, Next ›, (20 of 20 shown) | none | missing | — |
| B8 | Show or hide table columns | none | missing | — |
| B9 | Equal weights, Reset to defaults, Select all, Deselect all | 恢复方法权重 only | missing/translated | AtlasView.tsx:155 |
| B10 | Loading target details… | 正在校验数据来源与授权… | translated | AtlasView.tsx:58 |
| B11 | not available | — | altered | AtlasView.tsx:63-65 |
| B12 | Active pillar weight: 100.0 | none | missing | — |
| B13 | 2 columns — per-column weights / 3 columns … / 4 columns … | none | missing | — |

## 4. App copy — table headers (1:1 entries)

Captured header row: Target, Weighted avg., Target Properties (Surface, Surface
MS, SM Tract.), Genetics (GWAS, ClinVar, Gene burden, Mendelian), Expression
(AD Microglia %, AD Neuron %, AD Astro. %, AD Oligo %, AD Bulk, AD Atlas DEG,
RNA DE, AD Atlas CT, AD Atlas Eff., AD Atlas Mic, AD Atlas Neur), Biology
(Lit. patients, Lit. in vivo, Lit. in vitro, Reactome, AD Direct #), Clinical
(Stage (any dis.), Stage (AD), CT.gov programs), Landscape (LOEUF, Non-ess.,
Mouse, Tissue Sp.).

| # | Captured Biomni (required) | Current BioAgent | Status | Current location |
|---|---|---|---|---|
| C1 | Target row header | 靶点 | translated | AtlasView.tsx:219 |
| C2 | (not in reference) | # rank column | extra | AtlasView.tsx:172 |
| C3 | Weighted avg. | 加权均值 | translated | AtlasView.tsx:175 |
| C4 | Target Properties / Surface / Surface MS / SM Tract. | none (payload labels only) | missing | AtlasView.tsx:220-222 |
| C5 | Genetics / GWAS / ClinVar / Gene burden / Mendelian | none | missing | — |
| C6 | Expression + 11 expression entries | none | missing | — |
| C7 | Biology / Lit. patients / Lit. in vivo / Lit. in vitro / Reactome / AD Direct # | none | missing | — |
| C8 | Clinical / Stage (any dis.) / Stage (AD) / CT.gov programs | none | missing | — |
| C9 | Landscape / LOEUF / Non-ess. / Mouse / Tissue Sp. | none | missing | — |
| C10 | (BioGenius-only decoded columns) | 发布值, 偏差 | extra, Chinese | AtlasView.tsx:176-177 |
| C11 | (BioGenius-only coverage) | 覆盖 | extra, Chinese | AtlasView.tsx:178 |

## 5. App copy — methodology, column weights, 2×2

| # | Captured Biomni (required) | Current BioAgent | Status | Current location |
|---|---|---|---|---|
| D1 | How normalization and weights work | 评分方法 | translated | AtlasView.tsx:121 |
| D2 | Min–max scaling puts each number on a 0–1 scale using its own column's bounds. | decoded-heatmap text instead | missing | AtlasView.tsx:122-135 |
| D3 | Each column has its own maximum: / = column maximum / = column minimum / = normalized value / = this value / Minimum (L) is 0 | none | missing | — |
| D4 | for every scored column in this release. The numerator subtracts this minimum; the denominator is the maximum minus the minimum. | none | missing | — |
| D5 | Results below 0 become 0; above 1 become 1. | none | missing | — |
| D6 | Across diseases: / Across columns: / The same column uses the same scale in every disease. RNA DE's maximum was chosen from that column's values across diseases, then fixed for the release. | none | missing | — |
| D7 | Switching diseases or filtering targets does not recalculate these scales. / Values from different columns are never pooled to calculate these scales. | none | missing | — |
| D8 | Column weights set importance within a pillar (such as Genetics). Pillar multipliers adjust that pillar's influence on the Score. | none | missing | — |
| D9 | Toggle columns on/off and adjust weights to re-rank targets by weighted score. | none | missing | — |
| D10 | These columns are not in the Score. Scored columns are shown or hidden in their pillar above. | none | missing | — |
| D11 | 2×2 axis methodology / Point colour — therapeutic direction: / Direction: / Group I / Group II / Group III / X axis / Y axis / Target summary / Swap axes | none | missing | — |
| D12 | (BioGenius warning) | 当前为临时权重，不是已发布方法；… | extra, Chinese | AtlasView.tsx:154 |

## 6. App copy — MJFF T2T Parkinson's

MJFF reuses the generic AtlasView (src/lib/atlas/catalog.ts:4); the T2T surface is
absent.

| # | Captured Biomni (required) | Current BioAgent | Status |
|---|---|---|---|
| E1 | Parkinson's Disease Therapeutic Target Prioritization / … Michael J. Fox Foundation | MJFF T2T Parkinson's Atlas picker label only | altered |
| E2 | The Michael J. Fox Foundation for Parkinson's Research - | none | missing |
| E3 | Targets to Therapies (T2T) | none | missing |
| E4 | T2T Scores, Deep Score, Light Score, Weight Score, Expert Rank, Structural Score, MOA Score | none | missing |
| E5 | Genetic Constraint, Protein Aggregation, GP2 Genetics, Risk Gene, Causal Gene | none | missing |
| E6 | Clinical programmes (ClinicalTrials.gov, reconciled), Differential-expression evidence (proxy), Literature support: in vitro / in vivo / patient samples (proxy), Genetic association: ClinVar / credible sets / curated Mendelian / gene burden | none | missing |
| E7 | Target Selection:, Discovery Group:, Variant Type, Genetic Variant:, Disease Modifying:, Symptom:, Pathway:, Drug Class: | none | missing |
| E8 | In Vitro Studies, In Vivo Studies, Patient Studies, Pre-Clinical Evidence, Patient Evidence | none | missing |
| E9 | Target Properties, Tissue Specificity, Mouse Safety, Gene Essentiality, Biomni Agent | none | missing |
| E10 | Top 21, Top 59 | none | missing |

## 7. Error / loading / empty strings

| # | Captured Biomni (required) | Current BioAgent | Status | Location |
|---|---|---|---|---|
| F1 | Loading target details… | 正在校验数据来源与授权… | translated | AtlasView.tsx:58 |
| F2 | not available | — | altered | AtlasView.tsx:63 |
| F3 | — | 请先登录以查看此应用。 | extra, Chinese | AtlasView.tsx:18 |
| F4 | — | 您没有权限查看此应用。 | extra, Chinese | AtlasView.tsx:19 |
| F5 | — | 未找到此应用。 | extra, Chinese | AtlasView.tsx:20 |
| F6 | — | 服务暂不可用，请稍后重试。 | extra, Chinese | AtlasView.tsx:21,29 |
| F7 | — | 数据状态未知。 | extra, Chinese | AtlasView.tsx:23 |
| F8 | — | 应用暂不可用。 | extra, Chinese | AtlasView.tsx:26 |
| F9 | — | 该靶点暂无绑定证据条目。 | extra, Chinese | AtlasView.tsx:270 |

## 8. BioGenius-only app sections that still must be English

Kept only if the product wants them; app content is English, so these must be
translated back (not kept in Chinese).

| # | Current string | Location |
|---|---|---|
| G1 | 数据来源与许可 | AtlasView.tsx:108 |
| G2 | 来源 / 权利方 / 许可 / 范围 / 用途 / 授权有效期至 | AtlasView.tsx:110-115 |
| G3 | 评分方法 | AtlasView.tsx:121 |
| G4 | 加权平均 · 缺失列不计入分母/按 0 计入 · 方法摘要 | AtlasView.tsx:123-125 |
| G5 | 分数为参考产品已发布值，本系统未按列重算；权重滑块在此数据集上只作展示。 | AtlasView.tsx:127 |
| G6 | 逐列值为抓证热图色阶的反解结果（推断值，不是发布数值）… | AtlasView.tsx:131-133 |
| G7 | 当前为临时权重，不是已发布方法；已发布分数以方法摘要为准。 / 恢复方法权重 | AtlasView.tsx:154-155 |
| G8 | 靶点排序 / 仅显示可评分靶点 | AtlasView.tsx:162,165 |
| G9 | 靶点 / 类别 / 加权均值 / 覆盖 | AtlasView.tsx:173-178 |
| G10 | 显示前 200 行；点击任一行查看该靶点的结构化证据。 | AtlasView.tsx:200 |
| G11 | 逐列热图 / {n} 个维度 · 颜色按列值深浅编码，与参考页面一致 / 在格内显示数值 | AtlasView.tsx:207-212 |
| G12 | 未覆盖 / 已展示 · 数值未归档 / 缺失 / 权重 | AtlasView.tsx:263-265 |
| G13 | 置信度： / 缺口： | AtlasView.tsx:275,283 |
| G14 | 授权编号 … · 签发 … · 用途 … / 数据摘要 … · 授权摘要 … · 方法摘要 … | AtlasView.tsx:292-293 |

## 9. Counts and remaining work

- App surface: 56 captured strings — 0 exact, 10 translated, 6 altered (one row
  both), 41 missing.
- Shell: all captured labels now match after the patch, including the app-page
  top bar Quick Tasks / Untitled Session. Remaining gaps are the chat search
  placeholder Search… / Search capabilities and the Awaiting your input
  aria/title. 云盘 stays Chinese; Cloud Drive is not in any capture.
- Theme tokens and serif headings are applied; only the page background remains
  #fff as required.

Next (not in this patch, needs the app-surface work): restore the English copy
in AtlasView.tsx from sections 2–8 and implement/descope the missing Biomni views
(search, filters, Column Weights panel, 2×2 view, target-detail tabs,
pagination, column show/hide).

No production/main edits. The shell patch and theme are in
src/lib/i18n/messages.ts and src/app/globals.css on this branch.

## Repro

py -3.12 C:/Temp/uiaudit/extract.py page <capture>.html   # visible text + attributes
