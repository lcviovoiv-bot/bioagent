# 深挖归档 · 2026-12-10

本轮两条线：**上游仓库发行版 vs main 的源码级差异**，以及 **`biomni.phylo.bio` 前端产物的源码深挖**。
所有结论都可由本目录内的原始件复算，不依赖外部链接。

## 结论摘要

### A. 上游：main 相对发行版差在哪

| 项 | 值 |
|---|---|
| 变更文件 | 104（92 新增 + 12 修改，0 删除） |
| 行数 | +15,504 / −24 |
| 工具 | 218（21 模块）→ **224（22 模块）** |
| 增量构成 | 协议语料 82 个 txt 占 81.1% 行数；Python 代码仅 1,619 行（10.4%） |

三件要记住的事：

1. **版本号没动**。两版 `biomni/version.py` 都是 `0.0.8`，PyPI 也停在 0.0.8 —— 版本号已经无法区分发行版与 main。
2. **两处修复会改同一函数的输出**：`analyze_fda_outcome_statistics` 的严重性字段取错路径（旧版恒为 0）；`query_openfda` 的 `search/sort/count/skip` 参数旧版从未拼进请求。拿两版跑同一套夹具，FDA 相关结果必然不一致。
3. **新语料不进包**。`MANIFEST.in` 两版相同，用规则回放 0.0.8 的 sdist 零误判，作用到 main 得 121 个文件、**0 篇协议文本**、`know_how` 只有 2 个 `.py`。任何 `pip install` 装到的都是空知识库。

### B. 站点：`biomni.phylo.bio` 前端源码

1. **12-09 22:09:31 GMT 有过一次部署**，动的是 `/new` 工作台主链路。
2. 客户端自带路由表：**53 静态 + 9 动态**，其中 **28 条 `/admin/*`** —— 内部运营后台与对外产品长在同一前端。
3. **`know-how` 是「技能包」不是文档**：`SKILL.md` 入口 + 文件树 + `projection=published/user` + 状态机 + 产出回写。上游 `know_how/*.md` 只是它的最简退化形态。
4. **88 条 `/v2` 路径，实测全鉴权**，含名字带 `public` 的 `/v2/public-platform-notice`。
5. 前端内置：18 个特性位、38 个模型 ID、55 个能力分类、56 条数据源（数据源为 4 值枚举，多一个 `biomni_package`）。

### C. REA 层（08 轮，可复算）

1. **55 个静态资产 sha256 全量复核，55 条全部一致** —— 产物自 06:19:55Z 以来零字节变化。
2. **六个数字全部脚本可复现**：53 静态 / 28 条 `/admin/*` / 9 动态 / 88 `/v2` / 18 特性位 / 38 模型 / 55 分类，Next.js `15.5.28`。
3. **修正两处数据文件缺陷**：`routes.json` 的 `static` 原本是空数组（文档列了 53 条）；`surface.json` 仍留着文档已自纠剔除的 `/v2/redoc`（GTEx 外链误收）。**口径从 89 改为 88。**
4. **REA 的边界是实测出来的**：`javascript-routes` 返回 0 条（路由表在 `_sentryRouteManifest` 的 JSON 字符串 + `__next_f.push` 载荷里）；`endpoint` 事实 9 条、真阳性 0 条（全是 Sentry/Next 追踪头名）。
5. **新开数据源**：`/new` 匿名返回 200，RSC 载荷解码 97,413 字符，含 **29 个命名空间 / 1,541 条完整 i18n 文案**。
6. **从文案读出商业结构**：Pro `$100/mo`、Team 按席位（标准 + 学术混算）、年付 2 个月免费、预付余额有日/月上限、模型自动降级有 4 个触发条件、8 个产品域（含 `BMS Demo`）。

## 目录

```
biomni-deep-dive-20261210/
├── 01-github-increment.md            仓库增量主线与实现风险
├── 02-site-increment.md              斯坦福站点 10 条路由实测、退役公告
├── 03-commercial-successor.md        phylo.bio 承接站一手探测
├── 04-quantification.md              量化矩阵与跨源一致性
├── 05-corrections.md                 6 条自我修正
├── 06-release-vs-main-sourcediff.md  A 线：发行版 vs main 源码级差异
├── 07-site-source-deepdive.md        B 线：站点源码深挖
├── 08-rea-deepdive.md                C 线：REA 层，可复算的产物身份与工具边界
├── report-2026-12-10.html            可读版报告页
├── scripts/
│   └── recompute_surface.py          六项数字的确定性复算 + --check 交叉校验
├── site-source/
│   ├── routes.json / routes-flags.json   53+9 路由、18 特性位
│   ├── surface.json                      88 API 路径、38 模型、55 分类
│   ├── resources-catalog.json            56 条数据源
│   ├── assets.json                       55 资源的 size/sha256/Last-Modified
│   ├── new-extra-chunks.json             /new 独占的 5 个 chunk
│   ├── api-probe.json                    8 端点实测
│   ├── recompute.json                    复算输出（含 57 个源文件 sha256）
│   └── raw/                              57 个 JS + 4 条路由 HTML（原文，可复算哈希）
├── rea/
│   ├── rea-analysis.json                 REA 两次运行的参数、结果、空结果
│   ├── asset-reverify.json               55 个资产期望/实测 sha256 逐条对照
│   ├── chunk-identity.json               /new 主链路三个 chunk 的实时身份
│   ├── recompute-surface.json            复算快照
│   ├── rsc-inventory.json                RSC 载荷规模与命名空间分布
│   ├── i18n-messages.json                1,541 条完整文案字典
│   ├── new-rsc-payload.txt               解码后的 97,413 字符载荷
│   └── new-page.html                     /new 原始响应样本
└── upstream-diff/
    └── snapshots/                        上游 main / v0.0.8 / PyPI sdist 三份 tar + SHAS.txt
```

## 复现

```bash
# A 线
git clone --no-checkout https://github.com/snap-stanford/Biomni.git
tar -xzf upstream-diff/snapshots/biomni-main.tar.gz
tar -xzf upstream-diff/snapshots/biomni-v0.0.8.tar.gz
git diff --no-index --numstat Biomni-0.0.8 Biomni-main   # 104 files, +15504/-24

# B 线
python scripts/fetch_site_assets.py     # 拉入口与全部 /_next/static 资源
python scripts/parse_resources.py       # 解析 /resources 数据源注册表

# C 线（确定性复算，无人工判断）
python scripts/recompute_surface.py           # 六项数字重算
python scripts/recompute_surface.py --check   # 与已提交 JSON 逐项比对，不一致则非零退出
```

## 局限

1. **没做旧构建字节级 diff**：手上没有 12-04 的 `(url, sha256)` 快照，故只凭 `Last-Modified` 判定"12-09 有部署"，无法列出改了哪几行。08 轮补了全量 55 资产复核，能证明"现在没变"，仍不能列出"变了什么"。
2. **无登录态**：所有 `/v2` 数据面、`/skills`、`/admin/*` 页面内容未取证，相关描述全部来自客户端代码与路由表。
3. **模型 ID 与分类是前端内置默认值**，服务端可覆盖（`/v2/flags`、`model-overrides`），实际生效集合未知。
4. **HTML 的 `bytes` 不是身份**：实测同一页面连续抓取字节数不同（`/` 131,008–131,010；`/new` 134,202–134,228），跨轮比较只能用 `_next/static/**` 的 sha256。
5. **i18n 只有 `en`**：RSC 载荷里 `locale:"en"`，其他语言包未拉取，无法确认文案是否有区域差异。
