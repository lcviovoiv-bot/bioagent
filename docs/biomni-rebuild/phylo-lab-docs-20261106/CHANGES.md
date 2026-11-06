# Changes vs 2026-11-03 scrape (`/workspace/scrapes/biomni-docs/`)

- 新目录: `/workspace/scrapes/biomni-docs-20261106/`
- 旧目录: `/workspace/scrapes/biomni-docs/`（未覆盖）

## 摘要（文档页口径）

- **文档页新增 3**：`api/recipes/running-an-analysis.md`、`batch-analysis.md`、`gene-list-review.md`
- **文档页删除 1**：`api/recipes/running-a-benchmark.md`（线上 307/308 重定向到 `running-an-analysis`）
- **文档正文内容变化 1**：`api/recipes/wrapping-the-api-in-python.md`（9087→9086；注释 `benchmark.py` → `analysis.py`）
- **索引资源变化**：`llms.txt`、`llms-full.txt`（反映上述页面调整）；本次另存 `sitemap.xml`（旧目录无此文件）
- **其余文档 `.md` 与 `openapi.json`：48 项相对旧版字节级未变**（不含上述新增/删除/变化）
- **introduction.html 导航快照有变化**（131204→127007），正文以 `introduction.md` 为准（与旧版 md 未变）

## 页面集合

- 旧内容键数量: 52
- 新内容键数量: 55
- **新增**: 4
  - `api/recipes/batch-analysis.md`
  - `api/recipes/gene-list-review.md`
  - `api/recipes/running-an-analysis.md`
  - `sitemap.xml`
- **删除**: 1
  - `api/recipes/running-a-benchmark.md` （现 307/308 → `api/recipes/running-an-analysis`）
- **内容变化**（字节或哈希不同）: 3
  - `api/recipes/wrapping-the-api-in-python.md`: 9087 → 9086 bytes（注释中 `benchmark.py` → `analysis.py`；`08d852c1` → `e16ec2bb`）
  - `llms-full.txt`: 131971 → 153873 bytes (`17c567bd` → `8b58b513`)
  - `llms.txt`: 6876 → 7283 bytes (`0f58ab75` → `d412844c`)
- **内容未变**: 48

## 重定向 / 探测

- `GET /api/recipes/running-a-benchmark.md` → **307** `Location: /api/recipes/running-an-analysis.md`
- `GET /api/recipes/running-a-benchmark` → **308** `Location: /api/recipes/running-an-analysis`
- 新增 API recipes: `running-an-analysis`, `batch-analysis`, `gene-list-review`

## HTML 快照

- `introduction.html`: 有变化 (131204 → 127007 bytes)；仅作导航核对，正文以 `.md` 为准

## 完整性

- sitemap 51 路径 ↔ 已下载 51 文档 `.md`：一致
- llms.txt 51 文档链 ↔ 已下载：一致
- 站内 Markdown 内链：无缺失文档页（`/llms.txt` 为索引资源，已单独下载）
- 文档页下载失败数: **0**

