# 营销面补齐：/use-cases、/enterprise、/research、/careers

日期：2026-11-18
工作副本：`E:/tmp/r4git-b`（GitHub main `7b81bccc` 的 src/public 副本，无 `.git`、无 `docs/`、无 `scripts/`）
上游参照：`https://phylo.bio/{use-cases,enterprise,research,careers}`（本文正文经 WebFetch 与 `E:/biomni-dive-20261118/evidence/upstream-anon-phylo.bio_*.json` 的 `head` 字段交叉核对）

## ① 结论

新建 4 个公开路由，均使用既有 `PublicSite` 布局、`publicPageMetadata()` 与 `readLocale()` 服务端双语内联，不新增依赖、不新增消息词条键：

| 路由 | 页面定位 | 规模（行/字节/汉字*） | 对齐上游的部分 |
| --- | --- | --- | --- |
| `/use-cases` | 16 个已接通分析场景的画廊，每卡指向真实能力条目 | 297 / 11,446 / 656 | 对齐 `UseCaseGallery` 的卡片画廊形态、卡片数量级（上游 20）、以及"卡片 → 用例详情"的动线；把上游的 replay 外链换成本站 `/capabilities/<id>` |
| `/enterprise` | 企业版：五段价值链 + 企业级信任 + 三步上手 | 318 / 12,893 / 760 | 对齐上游 `BIOMNI LAB FOR ENTERPRISES` 的主张结构、五段价值链（EARLY DISCOVERY → CLINICAL）及每段三条能力、`Designed for Enterprise Trust` 四卡 |
| `/research` | 研究与方法：评估原则 4 条 + 当前方向 4 条 + 明确归属的 5 条上游参考文献 + 公开材料 | 271 / 12,930 / 819 | 对齐上游 `/research` 的"研究"定位与分节列表形态；论文只作为**上游团队成果**引用，不写成我方发表（见 ③） |
| `/careers` | 招聘：团队主张 + 协作方式 3 条 + 职位区 | 111 / 5,631 / 374 | 对齐上游 `Join our team` + 两段文化描述 + `Job openings` 三段式；职位区按实际情况写"暂无开放职位" |

\* 汉字数含中英双份文案与代码内中文注释，用于量级比较，不代表最终可见字数。

导航：`LINKS` 顶部新增 `用例 / 企业 / 科研 / 招聘` 四项，桌面端与移动面板同源；页脚因复用 `LINKS` 自动获得四个入口。未引入下拉或新分组逻辑。

## ② 逐页对照表

### /use-cases

| 上游有 | 我方有 | 取舍理由 |
| --- | --- | --- |
| `Use Case Gallery` + 一句 lead | `用例画廊` eyebrow + `用例` H1 + lead | 保留画廊心智，标题改成本站直白命名 |
| 20 张卡，卡片仅标题 + `View use case in Biomni Lab →` | 16 张卡，含领域 eyebrow、标题、一句范围说明、`查看能力说明 →` | 上游卡片点进 replay 录像；我方没有 replay 资产，强行做"录像"就是编造。改为指向 `/capabilities/<id>`，场景与可运行条目一一对应 |
| 卡片覆盖 DESeq2、Survival、Binder Design、Primer、GRN、PRS、Fine-mapping、Binding Affinity ML、Biomarker Panel、Variant Annotation、MR、Pseudotime、Clinical Trial、Proteomics、scRNA annotation、Spatial、Structure、Co-expression、Cell-cell、Microbiome | 仅收 16 个**本站已接通**的方向：Bulk RNA-Seq（counts/FASTQ）、scRNA-Seq、注释、轨迹、细胞通讯、空间 spot/结构域、蛋白组、ChIP/CUT&Tag、ATAC、GWAS 质控、遗传度、宏基因组、Perturb-seq、富集 | 上游的 Binder Design、PRS、Fine-mapping、MR、Biomarker Panel、Clinical Trial Landscaping 在本站目录中没有对应 SKU，写上去等于承诺不存在的能力 |
| 页尾无兜底 | 页尾"没有看到你的场景？"→ 工作台 / 联系邮箱 | 承接长尾需求，并明确"未接通会明确失败，不返回占位结果" |

### /enterprise

| 上游有 | 我方有 | 取舍理由 |
| --- | --- | --- |
| `BIOMNI LAB FOR ENTERPRISES` eyebrow | `BioAgent 企业版` eyebrow | 品牌替换 |
| `The New Way Life Sciences Teams Work` | `生命科学团队的新工作方式` | 保留主张句式 |
| 统计三连 5K+ / 40X+ / 70K+ | **删除**，改为"药企、生物技术团队、科研院所与高校实验室"的定性受众句 | 三个数字是上游客户数据，我方无对应事实，照搬即虚假宣传 |
| Bayer / Chugai / Ono / Merck / Alumnis / Alector / MJFF logo 墙 | **删除**，不做 logo 墙 | 无授权、无合作关系可引 |
| 7 段客户证言（Ono、Chugai、Ginkgo、UCSD、NYU、UPenn、Harvard） | **删除** | 非我方客户，引用即编造 |
| 五段价值链，每段 3 条能力 | 同名五段（早期发现/靶点验证/先导发现/先导优化/临床），每段 3 条**本站真实 SKU** 对应的能力 | 学结构，不抄内容。上游的虚拟筛选、生成式分子设计、ADMET 预测、群体 PK、EHR/claims 分析在我方目录中没有对等能力，换成 GWAS 质控、多组学网络、公开结构查询、酶动力学、VCF 汇总、TCR/BCR 等 |
| `Target Atlas` 应用卡 | **不写** | 我方无此产品，不能虚构应用 |
| `Designed for Enterprise Trust` 四卡（scientifically valid / reproducible / model-agnostic / private by design，含 VPC、100+ workflows） | 四卡改为可核实事实：计划先行、算力与结算可追溯、团队协作（共享项目/云盘/权限）、结果可导出无水印 | 上游的"100+ workflows""部署进你的 VPC""不用于训练模型"我方无公开依据，不能承诺 |
| 无上手路径 | 三步：描述目标 → 确认计划 → 执行与结算 + 联系销售 / 定价 | 从 FAQ 与定价页已有的产品事实改写 |

### /research

| 上游有 | 我方有 | 取舍理由 |
| --- | --- | --- |
| `Research` H1 + 17 条论文/技术报告时间线（Science、bioRxiv、arXiv、Nature 等） | `研究与方法` H1 + 评估原则 4 条 + 当前方向 4 条 + 5 条明确归属的上游参考文献 + 公开材料 3 条 + 合作邮箱 | 上游清单里的论文属于上游团队及其合作者。直接原样列出会被读成我方成果；改为单列"上游研究来源"一节，写明"属于 Biomni 开源项目及其学术团队，不是智生云算的发表记录"，并保留 DOI/arXiv 原文外链 |
| 每条含期刊、日期、Paper/GitHub/Blog 外链 | 5 条代表作：CRISPR-GPT、Popper、TxGNN、TDC、Evaluating LLMs in Scientific Discovery；每条含标题、期刊/会议、年份与外链，并附开源项目仓库链接 | 不追求 17 条全量（日期与外链容易在转载中失真），保留方法学上最相关的代表；未引用任何 phylo.bio 链接，避免上游公司品牌出现 |
| 无原则说明 | 原则：真实结果优先 / 过程可核查 / 边界写清楚 / 结算可追溯 | 全部可在现有能力说明、FAQ、定价页中找到依据 |
| 无方向说明 | 方向：智能体规划与工具编排 / 工具在真实算力落地 / 可复现与失败语义 / 算力与成本对应 | 与工程实践一致，不承诺论文或里程碑 |
| 无材料入口 | 链接 `/capabilities`、`/docs`、`/faq` | 把"研究"落到可查的公开材料 |

### /careers

| 上游有 | 我方有 | 取舍理由 |
| --- | --- | --- |
| `Join our team` + 世界级团队主张 | `加入我们` + "把生信分析变成一次可核查的对话" | 保留三段式，主张改为本站可解释的使命 |
| 两段文化：ownership/flat/long-term impact | 三段协作方式：把问题讲清楚 / 让结果可复现 / 对边界诚实 | 上游的"扁平组织""长期主义"是组织承诺，我方无公开依据；改为工作方法 |
| `Job openings`（客户端动态加载，抓取文本无职位） | `开放职位`：暂无开放职位，欢迎投递 | 无真实职位数据，不编岗位、不编地点、不编薪资 |
| `careers@phylo.bio` | `SUPPORT_MAILTO`（`bioagent@mail.grokbot.com`） | 用品牌常量，不出现上游邮箱 |

## ③ 刻意偏离上游的地方及理由

1. **品牌**：页面不出现 `Phylo`、`Biomni Lab`、`BioGenius`，也不使用上游公司名或产品名作为我方名称；产品统一写 `BioAgent` / `智生云算`。唯一例外是 `/research` 按补充红线保留的 `Biomni` —— 仅用于标注"上游开源项目"的文献归属与仓库链接（3 处，均在同一节），不进入标题、导航或任何自我介绍。上游的 "in Biomni Lab" CTA 改为 "查看能力说明"。
2. **统计数字**：企业页删除 `5K+ organizations`、`40X+ faster`、`70K+ scientists`。不替换成任何具体量级，只保留定性表述。理由：这三个数字是上游客户与团队数据，我方没有任何可公开的对应统计。
3. **客户 logo 与证言**：全部删除。无授权、无合作关系，展示即虚假背书。
4. **论文归属**：`/research` 的单列「上游研究来源」只引用 5 条上游团队公开成果，并在标题段与说明段两次写明"属于上游开源项目及其学术团队，不是智生云算的发表记录"；不复制 17 条全量清单，不写"我们的研究/我们的成果"，不编造我方论文。参考文献链接只指向期刊/arXiv/仓库，不出现 `phylo.bio`。
5. **职位**：不编造职位、地点、薪资、融资、办公地址。只写"暂无开放职位"与真实支持邮箱。
6. **能力边界**：企业页与用例页只写本站目录里存在的 SKU；上游有但我方没有的能力（虚拟筛选、生成式分子设计、ADMET 预测、PRS、Fine-mapping、MR、临床试药景观）一律不写。卡片说明保留"不做谱图搜库""不调用 MACS2""FASTQ 单细胞不使用 Cell Ranger"等限制，避免营销页比能力目录更乐观。
7. **不承诺部署形态**：上游"可部署进你的 VPC""数据不用于训练模型"未在我方公开材料中出现，企业页不写。
8. **导航文案**：四个新入口沿用既有 `<T>` 机制；为让英文界面不回落中文，在 `text-en.ts` 字面量表新增 4 条（`用例/企业/科研/招聘`）。这是该文件既有的"字面量 → 英文"用法，未新增 `messages.ts` 词条键，也未改 i18n 机制。

## ④ 验证结果

### 依赖环境

`E:/BioGenius/BioGenius_WB8S_v39/node_modules` 为空；改用 `E:/BioGenius/BioGenius_WB6A_v35/node_modules` 建立目录联接（只读使用，未改动目标目录）。该副本缺少 `@prisma/client` 生成产物与 `@babel/core`，影响下列工具结果。

### 类型检查 `npx tsc --noEmit`

`npx` 在 Windows 上解析到了全局同名包，报 "This is not the tsc command you are looking for"；改用本地编译器：

```
$ node node_modules/typescript/bin/tsc --noEmit
（输出 468 行 error TS，全部位于未改动文件，典型为：）
src/lib/sqlite-additive.ts(3,10): error TS2305: Module '"@prisma/client"' has no exported member 'PrismaClient'.
src/lib/uploads/session.ts(5,15): error TS2305: Module '"@prisma/client"' has no exported member 'UploadSession'.
src/lib/settings/connectors.ts(109,30): error TS2339: Property 'accountLabel' does not exist on type '{}'.
...

$ node node_modules/typescript/bin/tsc --noEmit 2>&1 | grep -E "use-cases|enterprise|research|careers|components/layout|geo/facts|sitemap|text-en"
（无输出）
```

结论：新增 4 页与改动的 `public-site.tsx`、`public-menu.tsx`、`facts.ts`、`sitemap.ts`、`text-en.ts` **0 条报错**。468 条均为工作副本缺少 Prisma 生成物导致的既有错误。

### ESLint

```
$ node node_modules/eslint/bin/eslint.js src/app/use-cases src/app/enterprise src/app/research src/app/careers src/components/layout
Oops! Something went wrong! :(

ESLint: 9.39.5

Error: Cannot find module '@babel/core'
Require stack:
- E:\BioGenius\BioGenius_WB6A_v35\node_modules\eslint-plugin-react-hooks\cjs\eslint-plugin-react-hooks.development.js
- E:\BioGenius\BioGenius_WB6A_v35\node_modules\eslint-config-next\dist\index.js
...
```

仓库配置无法启动（借用副本缺 `@babel/core`，且四个 BioGenius 副本都没有）。未安装新依赖（约束 3），改用同一 ESLint 9 加载 `typescript-eslint` recommended 做替代检查：

```
$ node node_modules/eslint/bin/eslint.js --config E:/tmp/r4eslint.config.mjs \
    src/app/use-cases src/app/enterprise src/app/research src/app/careers \
    src/components/layout/public-site.tsx src/components/layout/public-menu.tsx
（无输出）
ESLINT_EXIT=0
```

全目录（含 `app-shell.tsx`）时唯一报错是既有问题：`app-shell.tsx:166 'toggle' is assigned a value but never used`，非本次改动。

### 构建 `next build`

```
$ node node_modules/next/dist/bin/next build
▲ Next.js 16.3.4 (Turbopack)
Error [TurbopackInternalError]: Symlink [project]/node_modules is invalid, it points out of the filesystem root
```

Turbopack 不接受指向工作副本之外的 `node_modules` 联接。改用 webpack：

```
$ node node_modules/next/dist/bin/next build --webpack
Failed to compile.

./src/lib/agent/biomni/model-tier.ts
Module not found: Can't resolve '../../../../config/biomni-llm-profile.json'
./src/lib/agent/biomni/data-lake-manifest.ts
Module not found: Can't resolve '../../../../data/biomni-data-lake/manifest.json'
```

构建失败原因是本副本只有 `src/` 与 `public/`，缺 `config/`、`data/`、`docs/`；与新增页面无关。构建未通过，故未取得产物级验证。

### 能力引用核对

用例/企业页引用的 28 个 SKU 均与 `E:/BioGenius/BioGenius_WB8S_v39/docs/sku-capability-matrix.md` 核对，全部为 `stage=1`、`runner=real` 且位置列含"已上线"：16 个用例卡片 id + 企业页的 `multiomics-grn-v1`、`database-query-v1`、`structure-query-v1`、`pharmacology-admet-v1`、`molbio-clone-v1`、`enzyme-kinetics-v1`、`flow-cyto-v1`、`fba-metabolic-v1`、`wgs-v1`、`wes-v1`、`tumor-mut-pack-v1`、`tcr-bcr-v1`。卡片说明沿用 `public-skus.ts` 的 `BLURBS` 口径，不新增能力承诺。

### 品牌门禁

`scripts/check-public-brand.mjs` 与 `scripts/check-public-brand-jsx.mjs` **在本副本中不存在**（根目录无 `scripts/`），无法执行。手工 grep：

```
$ grep -rniE "phylo|biomni|biogenius|careers@phylo" \
    src/app/use-cases src/app/enterprise src/app/research src/app/careers
src/app/research/page.tsx:191: ... "the public research of the Biomni open-source project and its academic team" ...
src/app/research/page.tsx:192: ... "BioAgent 的方法论参考了 Biomni 开源项目及其学术团队的公开研究" ...
src/app/research/page.tsx:215: href="https://github.com/snap-stanford/Biomni"
$ grep -niE "phylo|biomni|biogenius" \
    src/components/layout/public-site.tsx src/components/layout/public-menu.tsx
（无命中）
```

`Biomni` 的 3 处命中全部位于 `/research` 的「上游研究来源」归属说明与开源仓库链接，按 team-lead 的补充红线保留；页面无 `Phylo`、`Biomni Lab`、`BioGenius`，也不把这些文献表述为我方成果。`src/lib/geo/facts.ts` 仍有 `X @BiomniDaily` 等既有的第三方引用常量（本次只改 path 联合类型与 PUBLIC_PATHS，未触碰该段），属既存事实数据。

### sitemap 与 i18n 字面量

`sitemap.ts` 改为带 priority 的条目表：

```
/              1.0  monthly
/docs/introduction 0.8 monthly
/pricing       0.8  monthly
/faq           0.8  monthly
/capabilities  0.8  weekly
/use-cases     0.7  monthly
/enterprise    0.7  monthly
/research      0.6  monthly
/careers       0.6  monthly
```

`text-en.ts` 新增 4 条映射（原文 → 英文），与 `public-site.tsx` 的中文 label 逐字对应：

```
"用例": "Use cases"
"企业": "Enterprise"
"科研": "Research"
"招聘": "Careers"
```

既有不一致（**本任务未改**）：`public-site.tsx` 导航与页脚把 FAQ 指向绝对地址 `https://bioagent.cloud/docs/faq`，而 sitemap 收录 `/faq`；同时 `/docs/faq` 与 `/faq` 两个路由并存。两者均属既有冗余，按 team-lead 指示只在报告记录，不顺手修改。

## ⑤ 未覆盖项与已知限制

1. **无真实职位数据**：`/careers` 只写"暂无开放职位"，未建职位详情路由。拿到真实 JD 后应补 `JobPosting` 结构化数据与职位列表。
2. **上游 `/research` 已成功抓取**，不是推断：上游是 17 条论文/技术报告清单。我方只引用其中 5 条代表作，并单列归属说明；未复刻全量清单（日期与出处易在转载中失真，且全量列表更像在攀附上游发表记录）。因此 `/research` 与上游在**内容形态**上仍有明显偏离，只对齐页面定位与分节形态。
3. **无 replay / 客户案例资产**：`/use-cases` 卡片落到能力详情而非演示录像；后续若有公开的 share/replay 链接，可在卡片上增加第二入口。
4. **未做浏览器级验收**：本副本缺 `config/`、`data/`、`docs/`，开发服务器无法整站启动；导航在 1024px 下的折行、移动面板滚动仅做了代码层评估（`flex-wrap` 保留，面板补 `overflow-y-auto`），未截图核对。
5. **ESLint 未能按仓库配置执行**：受借用依赖缺 `@babel/core` 限制；合并到完整仓库后应重跑 `npm run lint`。
6. **`next build` 未通过**：缺配置文件与 Prisma 生成物，属环境限制。
7. **`/capabilities/<id>` 依赖 `docs/sku-capability-matrix.md`**：该文件不在本副本，无法在本地打开卡片目标页；能力 id 均取自 `public-skus.ts` 的 `BLURBS` 键，与完整仓库一致。

## ⑥ 文件清单

新增：

- `src/app/use-cases/page.tsx`
- `src/app/enterprise/page.tsx`
- `src/app/research/page.tsx`
- `src/app/careers/page.tsx`

修改：

- `src/components/layout/public-site.tsx` —— `LINKS` 新增 4 个入口（顶部导航与页脚共用）
- `src/components/layout/public-menu.tsx` —— 移动面板加 `overflow-y-auto`，容纳新增条目
- `src/lib/geo/facts.ts` —— `publicPageMetadata()` 的 path 联合类型新增 4 条；`PUBLIC_PATHS` 同步
- `src/app/sitemap.ts` —— 改为带 priority 的条目表，新增 4 条公开路径（0.7 / 0.7 / 0.6 / 0.6）
- `src/lib/i18n/text-en.ts` —— 新增 4 条导航字面量英译（`用例` / `企业` / `科研` / `招聘`，不新增 `messages.ts` 词条键）

未新增目录、未新增依赖、未改动 `src/lib/i18n/messages.ts`。
