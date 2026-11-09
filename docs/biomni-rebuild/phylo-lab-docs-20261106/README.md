# Biomni documentation scrape

- **时间**: 2026-11-06 08:36 CST (Asia/Shanghai)（抓取窗口约 2026-11-06 08:34–08:36 Asia/Shanghai）
- **来源**: https://docs.biomni.phylo.bio/ （Mintlify 公开文档）
- **入口**: https://docs.biomni.phylo.bio/introduction
- **方法**: `FIRECRAWL_API_KEY` 未配置；使用公开 Mintlify 备用路径：`llms.txt` / `llms-full.txt` / `sitemap.xml` + 各页 `*.md`（curl），必要时 HTML；含 `api-reference/openapi.json`
- **发现来源**:
  1. `llms.txt`（51 个文档链 + openapi）
  2. `llms-full.txt`
  3. `sitemap.xml`（51 个 URL）
  4. `/introduction` HTML 站内导航与链接
  5. 已下载 Markdown 内链二次核对
- **范围**: 仅 `docs.biomni.phylo.bio` 站内；**不**抓 Slack Community 外链；不覆盖旧目录 `/workspace/scrapes/biomni-docs/`
- **落盘**: `/workspace/scrapes/biomni-docs-20261106/`（保留 URL 路径；Markdown 优先）
- **遗漏 / 说明**:
  - 旧页面 `/api/recipes/running-a-benchmark` 已从索引与 sitemap 移除，服务器对其返回 307/308 重定向到 `/api/recipes/running-an-analysis`（非独立内容页）
  - 响应头中的 Mintlify `/.well-known/*` 元数据端点未列入文档导航/sitemap，本次未当文档页抓取
  - `mint.json` / `docs.json` 返回 404
  - 根路径 `/` 重定向到 `/introduction`
- **对照旧版**: 见同目录 `CHANGES.md`（对比 `/workspace/scrapes/biomni-docs/`，约 2026-11-03）
- **未推 GitHub**（本轮未要求 push）
