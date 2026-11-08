# 证据索引与复现

## 1. 材料规模

| 材料 | 文件数 | 体积 | 位置 |
|---|---:|---:|---|
| 三个 PR 审计树 | 301 | 11.8 MB | `docs/biomni-rebuild/biomni-full-audit-20261107/` |
| 前端 bundle（入口） | 55（52 JS + 3 CSS） | 4.31 MB | 本地抓取，未入库 |
| 上游 Biomni 源码 | 231 | 3.3 MB | `rea-20261020/05_源码与平台内容/01_开源Biomni源码/` |

## 2. 关键哈希

| 对象 | SHA-256 / 值 |
|---|---|
| `phylo-lab-docs/api-reference/openapi.json` | `99da8e30…`（与 11-07 `openapi.json` 字节相同） |
| `app/pages/files__drive_project-drive.txt` | `738e49b4d7bfbbec89dfd6c4bbbe727ab6b04a1fc3bd2a723fb353595ff5ad2d` |
| 根路径 new 条目 `sha256_new` | 同上（证明伪新增） |
| `biomni/version.py` | `0.0.8` |

## 3. 结构化数据（`data/`）

| 文件 | 行/条 | 说明 |
|---|---:|---|
| `skills-101.csv` | 101 | name / cat / beta / desc / state |
| `skill-pages.csv` | 98 | skill_id、页面字符数、首行 |
| `skill-prompt-structure.csv` | 98 | 正文结构：scripts/references/When to Use/Don't use |
| `docs-facts.json` | 51 | 每页的 rate/size/price/limit 命中行 |
| `skill-name-to-page.json` | 79 | 技能名 → 详情页 ID 的匹配 |
| `source-map.csv` | 77 | 每个 py 的行数/类/函数/导入 |
| `app-ia.csv` | 109 | 应用页 route/字符数 |
| `skill-dependencies.csv` | 79 | 技能 → 包/脚本/参考文件 |
| `source-functions.csv` | 608 | module/class/func 全量 |
| `flags-35.csv` | 35 | 开关名 + 分组 |
| `pricing.csv` | 7 | 计划、价格、周期、来源 |
| `bundle-flags.json` | 35 | 开关 + 上下文片段（本地） |

## 4. 关键数字

```text
技能目录        91 (2026-10-22) → 101 (2026-11-07)，+10 / -0 / 类目变动 0
新增技能 Beta   10/10
全库 Beta       19
类目            15
文档页          51（未变）
应用页          109（99 个 skill 详情）
APP_DIFF        105 changed，基线去重后仅 13 个哈希
点击巡览        43 captures / 57 clicks / 19 URLs / 15 blocked
构建期开关      35 个 NEXT_PUBLIC_*
服务端 flag     26 个（既有轮次）
API             17 路径 / 24 操作 / 38 schema（既有镜像）
技能正文        98 页 / 79 完整 / 中位 16.3 KB / 68 带 scripts
文档事实        51 页 / 29 页命中限额、价格或模型
源码            77 py / 49,158 行 / 25 类 / 608 函数
```

## 5. 复现命令

```powershell
# 技能新旧对比
py -c "import json;print(len(json.load(open(r'E:\ResDomain\_ui_capture\skills_catalog.json',encoding='utf-8'))))"
py -c "import csv;print(len(list(csv.DictReader(open('data/skills-101.csv',encoding='utf-8-sig')))))"

# APP_DIFF 基线去重
$d = Get-Content docs\biomni-rebuild\biomni-full-audit-20261107\app\APP_DIFF.json -Raw | ConvertFrom-Json
@($d.changed) | Group-Object chrome_sha256_old | Sort-Object Count -Descending | Select-Object -First 5

# 开关扫描（需本地 bundle）
py scan_bundles.py
```

## 6. 限制

- 无登录态、无 API key：所有应用/接口结论来自仓库内已有抓取，未做活体验证
- 前端只抓了入口 chunk：35 个开关是下界
- 截图（23 + 43 张）未做 OCR：视觉层未纳入
- 老价格 $120 的上下文未注明月付/年付
