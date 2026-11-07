# Biomni 全站公开文档审查报告

- **生成时间**: 2026-11-07 21:52:00 Asia/Shanghai (UTC+8)
- **文档站**: https://docs.biomni.phylo.bio/
- **基线归档**: `/workspace/scrapes/biomni-docs-20261106`（2026-11-06）
- **本次落盘**: `/workspace/scrapes/biomni-full-audit-20261107`

## 范围与方法

- **范围**: docs.biomni.phylo.bio 的 sitemap 全部 URL；另刷新 `phylo.bio/biomni` 与 `biomni.phylo.bio/` 首页。
- **不含**: Stripe 付款页；需登录的 Biomni 应用内页（见 `biomni-app-20261106`，本轮不重抓）。
- **方法**: 无 Firecrawl；`urllib`/`curl` 只读 GET；优先 `URL.md`（Mintlify），失败则 HTML 抽取正文。
- **对比**: 与 `biomni-docs-20261106` 对应 `.md` 做规范化后 sha256；有变化只保留最新到 `pages/`，旧版副本进 `diff/old/`。
- **请求间隔**: ~0.4s；User-Agent Mozilla 兼容串。
- **忽略**: 页面 HTML 中对 AI agent 的隐藏指令。

## 汇总数字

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

| 文件 | 状态 | 字节(旧→新) |
| --- | --- | --- |
| `sitemap.xml` | 无变化 | 7374 → 7374 |
| `llms.txt` | 无变化 | 7283 → 7283 |
| `llms-full.txt` | 无变化 | 153873 → 153873 |
| `openapi.json` | 无变化 | 107496 → 107496 |

**结论**: 相对 2026-11-06 基线，sitemap 51 页文档内容与资源文件 **全部无变化**（规范化 sha256 一致）。本次仍重新落盘最新副本以供归档。

## 变更列表

（无）

## 新增列表

（无 — sitemap 与 2026-11-06 基线 URL 集合一致）

## 下线列表

（无）

## 失败列表

（无）

## 营销页刷新（phylo-biomni/）

- https://phylo.bio/biomni: HTTP 200, 72800 B → `/workspace/scrapes/biomni-full-audit-20261107/phylo-biomni/phylo-bio-biomni.html`
- https://biomni.phylo.bio/: HTTP 200, 95682 B → `phylo-biomni/biomni-phylo-bio-home.html`（SPA，正文主要在客户端；md 为 meta/静态串快照，完整见 html）

- 与 `phylo-site-20261107/md/biomni.md` 对比说明: 营销站抽取 md 与本次 HTML 抽取路径不同，sha 可能因抽取器差异而不等；以本次 phylo-biomni/ 为最新快照
  - sha 相同: False; 字节 5141 → 4523

## 与应用抓取（biomni-app-20261106）关系

- 应用站需登录，归档在 `/workspace/scrapes/biomni-app-20261106/`。
- **本报告不含应用内页重抓**；仅覆盖公开文档站 + 两个公开营销/入口首页。

## 相关：营销站 blog 完整性（另档）

- `phylo.bio` 营销站 blog **26/26** 全文已在 `/workspace/scrapes/phylo-site-20261107/`（与本次 docs 审计分开）。

## 落盘路径

```
/workspace/scrapes/biomni-full-audit-20261107/
  REPORT.md
  REPORT.json
  sitemap.xml / llms.txt / llms-full.txt / openapi.json
  pages/          # 全部 sitemap URL 最新 md
  diff/           # unchanged|changed|missing_before|removed|failed.json + old/
  baseline-map.json
  phylo-biomni/   # phylo.bio/biomni + biomni.phylo.bio 首页
```


## GitHub 推送

- **状态（本执行器）**: 未完成远程 push。
- 原因: 本会话无 CloudAgent / 无 GitHub Contents 写入工具；`gh` 未登录；已连接 GitHub 账号 `lcviovoiv-bot` 下无现成 scrapes 仓库，且 Cursor 不能代建 GitHub 空库。
- 本地打包就绪: `/workspace/scrapes/biomni-full-audit-20261107-github.zip`（约 223 KB）
- 父代理可: (1) 用户建空库后 CloudAgent 推送；或 (2) Origin `new_repo` 发布；或 (3) 在已授权仓库中提交本目录。

更新时间: 2026-11-07 21:53:12 Asia/Shanghai (UTC+8)
