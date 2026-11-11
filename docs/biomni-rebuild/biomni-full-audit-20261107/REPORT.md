# Biomni 全站审查报告（文档 + 应用）

- **生成/更新时间**: 2026-11-07 23:05:55 Asia/Shanghai (UTC+8)
- **文档站**: https://docs.biomni.phylo.bio/
- **应用站**: https://biomni.phylo.bio/（已登录 revisit）
- **文档基线**: `/workspace/scrapes/biomni-docs-20261106`（2026-11-06）
- **应用基线**: `/workspace/scrapes/biomni-app-20261106`（2026-11-06）
- **本次落盘**: `/workspace/scrapes/biomni-full-audit-20261107`

## 总览（docs + app）

| 范围 | 计划/总数 | 成功 | 失败 | 主要对比结论 |
| --- | ---: | ---: | ---: | --- |
| 文档 sitemap | 51 | 51 | 0 | **51 unchanged** / 0 changed / 0 new / 0 removed |
| 应用内页 revisit | 109 | 109 | 0 | 原始 sha: 0 unchanged / 105 changed / 4 new；chrome 规范化: **9 unchanged / 96 changed**；missing_not_revisited 0 |
| 营销站 phylo.bio | — | — | — | 另档 `/workspace/scrapes/phylo-site-20261107/`（blog 26/26）；本包仅路径引用 |

登录态: **logged_in=True**（`app/login.json`）。

---

## 一、文档站（保持原结论）

- **范围**: docs.biomni.phylo.bio 的 sitemap 全部 URL；另刷新 `phylo.bio/biomni` 与 `biomni.phylo.bio/` 首页。
- **方法**: 无 Firecrawl；`urllib`/`curl` 只读 GET；优先 `URL.md`（Mintlify）。
- **对比**: 与 `biomni-docs-20261106` 对应 `.md` 规范化 sha256。

### 文档汇总

| 项 | 数量 |
| --- | ---: |
| sitemap 文档 URL 总数 | 51 |
| 已抓且成功 | 51 |
| 已抓且无变化 (unchanged) | 51 |
| 有变化已更新 (changed) | 0 |
| 新增已抓 (new / missing_before) | 0 |
| 已下线 (在基线、不在现 sitemap) | 0 |
| 失败 | 0 |

### 资源文件 vs 基线

| 文件 | 状态 |
| --- | --- |
| `sitemap.xml` / `llms.txt` / `llms-full.txt` / `openapi.json` | 均无变化（字节级一致） |

**文档结论**: 相对 2026-11-06 基线，sitemap 51 页与资源文件 **全部无变化**。

### 营销页刷新（phylo-biomni/）

- https://phylo.bio/biomni → `phylo-biomni/phylo-bio-biomni.html`
- https://biomni.phylo.bio/ → `phylo-biomni/biomni-phylo-bio-home.html`（SPA）

---

## 二、应用内页（本轮新增）

- **计划**: 109（canonical + skills；见 `app-revisit-plan.json`）
- **结果**: ok=109 fail=0；正文 `app/pages/` 109 个；截图 `app/shots/` 23 个（部分 skill 无 png）
- **基线 unique-urls**: 127（已排除 ephemeral sess_* 22 条）
- **对比文件**: `app/APP_DIFF.md` / `app/APP_DIFF.json`

### 应用对比汇总

| 项 | 数量 |
| --- | ---: |
| unchanged（原始 sha） | 0 |
| changed（原始 sha） | 105 |
| 　└ 仅 chrome/空白/任务列表时间 | 9 |
| 　└ 规范化后仍不同 | 96 |
| unchanged（chrome 规范化） | 9 |
| changed（chrome 规范化） | 96 |
| new（仅 20261107） | 4 |
| missing / not-revisited | 0 |

**解读**: 原始 sha 几乎全变，主因是抽取空白不同 + 侧栏相对时间（`17h ago`→`2d ago`）。请优先看 **chrome 规范化** 口径。new 例：`/settings`、`/workspaces/new`、`/`、`/projects/proj_…`。基线大量 `/tasks/sess_*` 与部分列表变体未纳入本次 109 计划 → missing_not_revisited（本次为 0：非 ephemeral unique 均被 identity 覆盖）。

---

## 三、营销站 phylo-site-20261107（路径引用）

- 路径: `/workspace/scrapes/phylo-site-20261107`
- INDEX: `True` / README: `True`
- `md/`: 39 files, 360396 bytes
- `raw/`: 39 files, 3545245 bytes
- `browser/`: 9 files, 1215420 bytes
- `app/`: 7 files, 502159 bytes
- **不并入** 本次 `github-app-followup.zip`（体积/截图另档）；报告仅指向路径。
- blog **26/26** 全文见该目录 `md/` + `raw/`。

---

## 落盘路径

```
/workspace/scrapes/biomni-full-audit-20261107/
  REPORT.md / REPORT.json / README.md
  CLOUD_AGENT_PROMPT.md
  github-app-followup.zip   # 供 PR #488 续推
  sitemap.xml / llms.txt / llms-full.txt / openapi.json
  pages/                    # 文档 md
  diff/ / baseline-map.json / phylo-biomni/
  app/
    pages/ shots/ progress.json summary.json login.json
    APP_DIFF.json APP_DIFF.md
```

## GitHub

- 文档审计已在 [PR #488](https://github.com/lcviovoiv-bot/BioGenius/pull/488) / 分支 `cursor/biomni-full-audit-20261107-40d6`（**未合 main**）。
- 应用对比与更新后的 REPORT 见 `github-app-followup.zip` + `CLOUD_AGENT_PROMPT.md`，供 CloudAgent 同分支续推；**不要 merge main**。

更新时间: 2026-11-07 23:05:55 Asia/Shanghai (UTC+8)
