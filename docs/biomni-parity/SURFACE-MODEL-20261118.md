# 表面模型裁定：上游不是一个站，是五个域（2026-11-18）

> 本轮目标：回答"公开面到底该拿什么对照"。
> 触发原因：上一轮报告把 `public-20261118.json`（52 条）记成"上游线上公开面采集"，
> 而该文件实际是我方 `bioagent.cloud/pricing` 的 en 桌面 + 移动两态。继续追下去发现，
> **错的不止一行引用，而是整个"公开面"的对标对象。**

---

## 1. 结论（九条，全部可复算）

| # | 结论 | 证据 |
|---|---|---|
| 1 | 上游有 **5 个域**，各有分工：`phylo.bio`（公司/营销/法律）、`biomni.phylo.bio`（产品应用）、`api.phylo.bio`（API）、`signin.phylo.bio`（WorkOS 托管登录）、`trust.phylo.bio`（SafeBase 第三方 Trust Center） | `upstream-anon-phylo.bio-20261118.json`、`upstream-anon-trust-20261118.json`、`upstream-anon-root-20261118.json`（最终 URL 是 signin） |
| 2 | 产品域 `biomni.phylo.bio` 上**没有任何营销/法律页**：19 个候选路由里只有 `/`、`/login`、`/new` 返回 200，`/pricing`、`/terms`、`/privacy`、`/faq`、`/docs`、`/about`、`/careers`、`/blog`、`/security`、`/status` 等 16 个全部 404 | 见 §3 扫描表 |
| 3 | 产品域**未登录访问 `/` 直接跳 WorkOS 登录**（`signin.phylo.bio`），不是落地页；登录页 6 个控件 | `upstream-anon-root-20261118.json`（`url` 为 signin，`t=15s` 后 `readyState=complete`） |
| 4 | 上一轮"上游 /pricing 404，实时对照不可做"的结论方向对、归因错：404 是因为在**应用域**找营销页；营销页在 `phylo.bio`，实测 `/pricing` 200 / 35 控件 | `upstream-anon-phylo.bio_pricing-20261118.json` |
| 5 | 我方 `bioagent.cloud` 是**单域整合**：营销、法律、登录、产品同域。根路径 `/` 未登录 = 登录页（10 控件），与上游应用域行为同构；营销落地页则**没有**（`/` 被登录页占用） | `ours-anon-root-20261118.json` |
| 6 | 我方与上游公司站（`phylo.bio`）真实差 4 个页：`/use-cases`、`/enterprise`、`/research`、`/careers` 全部 404；`/about` 重定向到 `/docs/introduction`（语义错位） | `ours-anon-{use-cases,enterprise,research,careers,about}-20261118.json` |
| 7 | 账本里 27 条 pricing 控件的归档实体 `ui__pricing.html` 其实是 **`phylo.bio/pricing`**（`og:url=https://phylo.bio`，标题带 `\| Phylo`）；账本从建立起就**没有记录域** | `E:/BioGenius-a1-e2e-20261105/_ui_capture/pages/ui__pricing.html` |
| 8 | 这 27 条里 22 条是全站导航/页脚/Cookie 横幅，只有 5 条是 pricing 页专属 → 单页分母被站点框架污染 | 见 §5.2 |
| 9 | 上游**没有独立文档站**（`docs.phylo.bio` 连接被终止），产品介绍在 `phylo.bio/biomni`（46 控件）；我方 `/docs` 是**超出上游**的能力，应记 n/a 或 accepted_diff，不是缺口 | `upstream-anon-docs.phylo.bio-20261118.json`、`upstream-anon-phylo.bio_biomni-20261118.json` |

一句话：**上游的"公开面"不是一套页面，是"公司站 + 应用域登录跳转"两件事；把两者混在 `biomni.phylo.bio` 上找，必然得出一片 404。**

---

## 2. 五个域的实测形态

| 域 | 角色 | 未登录访问根 | 控件数 | 备注 |
|---|---|---|---:|---|
| `phylo.bio` | 公司站：营销 + 法律 + 招聘 + 博客 | 200，落地页 | 42 | 导航：Use Cases / Enterprise / Research / Blog / Company(About,Careers) / Pricing / Biomni Lab |
| `biomni.phylo.bio` | 产品应用 | → `signin.phylo.bio` | — | 已登录时 `/` 重定向 `/new` |
| `api.phylo.bio` | API 基址 | — | — | `biomni.phylo.bio/v2/*` 是 404 HTML，不能用 |
| `signin.phylo.bio` | WorkOS 托管登录 | 200 | 6 | 邮箱 + Google SSO + 注册 + 条款 + 隐私 |
| `trust.phylo.bio` | SafeBase 第三方 Trust Center | 200 | 72 | 标题 `Powered by SafeBase`，非自研 |

---

## 3. 应用域 19 路由扫描（登录态带 cookie，`fetch` follow 重定向）

| 路由 | HTTP | title | 判定 |
|---|---:|---|---|
| `/` | 200 | Biomni Lab | 落地→`/new`（已登录） |
| `/login` | 200 | Biomni Lab | 存在 |
| `/new` | 200 | Biomni Lab | 应用主界面 |
| `/pricing` | **404** | 404: This page could not be found. | 无 |
| `/signin` `/signup` `/terms` `/privacy` `/faq` `/docs` `/about` `/changelog` `/status` `/security` `/contact` `/blog` `/careers` `/legal/terms` `/legal/privacy` | **404** | 同上 | 全无 |

合计：**200 有 3 个，404 有 16 个**。

---

## 4. 登录页：6 ↔ 10 结构同构

| 上游 `signin.phylo.bio` | 我方 `bioagent.cloud/` | 判定 |
|---|---|---|
| 邮箱输入（`input[type=email]`，placeholder「您的邮箱地址」） | 手机号输入 | 身份方式差异（WorkOS 邮箱 vs 手机号），**accepted_diff** |
| 使用电子邮件继续（submit） | 使用手机号继续（submit） | 对应 |
| 使用 Google 继续（`/api/login?provider=GoogleOAuth`） | 使用账号密码登录（`/login/password`） | 第二凭证方式不同，**accepted_diff** |
| 注册（`/sign-up`） | 注册（`/register`） | 对应 |
| 服务条款 → `https://phylo.bio/terms` | 服务条款 → `/terms` | 对应（跨域 vs 同域） |
| 隐私政策 → `https://phylo.bio/privacy` | 隐私政策 → `/privacy` | 对应 |
| — | 联系我们（mailto）、湘 ICP 备案号 | 中国合规必备，**accepted_diff** |
| **6** | **10** | 结构 6/6 命中 |

这条是全场最干净的对照：**登录页同构，差在身份方式与合规备案，两处都可解释。**

---

## 5. 营销面：`phylo.bio` ↔ `bioagent.cloud` 逐页

同口径采集（匿名隔离 context、同一抽取器、同一等待时长）。

| 页面 | 上游 `phylo.bio` | 我方 `bioagent.cloud` | 判定 |
|---|---:|---:|---|
| `/` | 200 / 42 控件 / 3,808 字 | 登录页 10 控件 / 122 字 | **accepted_diff**（根被登录页占用） |
| `/pricing` | 200 / 35 控件 / 1,929 字 | 200 / 31 控件 / 672 字 | present（内容密度差 2.9×） |
| `/faq` | 200 / 56 控件 / 8,437 字 | 200 / 25 控件 / 1,639 字 | present（内容密度差 5.1×） |
| `/blog` | 200（导航可达） | 200 / 30 控件 / 2,897 字 | present |
| `/terms` | 200 / 29 控件 / 63,288 字 | 200 / 27 控件 / 1,362 字 | present（篇幅差 46×） |
| `/privacy` | 200 / 46 控件 / 46,226 字 | 200 / 27 控件 / 1,153 字 | present（篇幅差 40×） |
| `/about` | 200 / 68 控件 / 2,660 字 | **→ `/docs/introduction`** 70 控件 / 1,281 字 | **语义错位**：上游是团队页，我方把 about 指到文档 |
| `/careers` | 200 / 29 控件 / 892 字 | **404** | **missing** |
| `/use-cases` | 200 / 49 控件 / 1,838 字 | **404** | **missing** |
| `/enterprise` | 200 / 48 控件 / 18,433 字 | **404** | **missing** |
| `/research` | 200（导航可达） | **404** | **missing** |
| Trust Center | `trust.phylo.bio`（SafeBase，72 控件 / 2,208 字） | 404 | **n/a**（第三方托管，不自研） |
| `/biomni`（产品介绍） | 200 / 46 控件 / 4,908 字 | — | 我方无对应页（产品介绍并入 `/` 与 `/pricing`） |
| `/blog` | 200 / 25 控件 / 3,584 字 | 200 / 30 控件 | present |
| 文档站 | **不存在**（`docs.phylo.bio` 无法连接） | `/docs/*` 70 控件 + 搜索 | **ours_only**（我方超集） |

**闭合校验**（`evidence/surface-model-20261118.json` 的 `closes`）：**10 对配对页** = `structurally_aligned` 1 + `present` 4 + `semantic_mismatch` 1 + `missing` 3 + `third_party` 1 = 10；`fail9_sum` = 3+4+2 = 9。两个和都对得上。

表里另有 3 行不计入这 10 对（JSON 的 `supplementary`）：`/biomni`（上游独有）、`/blog`（两边都有，未纳入配对）、文档站（`exists:false`）。

### 5.1 归档里那份 `ui__pricing.html` 也是公司站

账本 27 条 pricing 控件的 `reference` 写的是 `_ui_capture/pages/ui__pricing.html`，**没有域**。查归档实体（`E:\BioGenius-a1-e2e-20261105\_ui_capture\pages\ui__pricing.html`，69,787 B，2026-11-05 19:51）：

| 检查项 | 值 |
|---|---|
| `<title>` | `Phylo - AI Agents for Biomedical Research Pricing \| Phylo` |
| `og:url` | `https://phylo.bio` |
| 正文导航 | `Use Cases Enterprise Research Blog Company About Careers Pricing Biomni Lab` |
| 域字符串出现次数 | `phylo.bio` 18 / `biomni.phylo.bio` 6 / `bioagent.cloud` 0 |

结论：**11-05 抓的就是 `phylo.bio/pricing`（公司站），不是应用域。** 这坐实了两件事——(a) 我方线拿这 27 条对我方 `/pricing` 对标对象是**对的**；(b) 账本从建立第一天起就**没有记录域**，"上游有 pricing"与"上游应用域 404"两个结论可以同时成立而不矛盾。

### 5.2 27 条的分母被导航/页脚污染

逐条看那 27 行：`About / Blog / Careers / Company / Email / Enterprise / FAQ / LinkedIn / Pricing / Privacy Policy / Research / Slack / Team / Terms of Service / Trust Center / Use Cases / X / Accept All / Close / Cookie Settings / Decline / Open menu` —— **共 22 条是全站导航、页脚或 Cookie 横幅**，只有 5 条是 pricing 页专属（`Pricing FAQ`、`Get started for free`、`Get started today`、`Contact our team`、价格档位）。

含义：把 27 条整块算作"pricing 页复刻率"的分母，等于用**站点框架**去评判**单页**。框架类控件应当在账本里单列为 `site-shell`（全站共享，只在首页或根布局判一次），否则每个页面都会重复计入同一批导航链接，既虚增分母，也让"某页缺 3 个导航项"看起来像"该页功能不全"。

---

## 6. 判定改写：把 9 条「fail」拆成三类

上一轮我方线的结论是「fail 9 条全是营销外链（Careers / Enterprise / LinkedIn / Slack / Team / Trust Center / X / Company / Open menu）」。按本节证据，这 9 条应拆成：

| 原判 | 条目 | 应改为 | 理由 |
|---|---|---|---|
| fail | Careers、Enterprise、Team(About) | **missing** | 上游 `phylo.bio` 确有对应页，我方 404 或错位；这是"没建"，不是"链坏了" |
| fail | LinkedIn、X、Slack | **n/a（营销面未建）** | 上游社交外链挂在公司站首页；我方根路径是登录页，无营销首页，天然没有承载位 |
| fail | Trust Center | **n/a** | 上游用第三方 SafeBase（`Powered by SafeBase`），不自研 |
| fail | Company（下拉）、Open menu | **present（形态差异）** | 导航折叠方式不同，非缺失 |

净效果：**营销面 9 条 fail 里，真缺口 3 条（Careers / Enterprise / Team），其余 6 条是口径错挂。**

### 6.1 记账悖论：上游账本自己说"不实现"，却记作 `missing`

9 条 fail 里有 5 条（Careers / LinkedIn / Trust Center / Company / Open menu）在 `LEDGER-20261113.json` 里状态就是 `missing`，reason 原文是：

> 「营销/计费/升级页外链，BioAgent 源码不实现该页面」

按六态定义，`missing` = 上游存在、我方缺失（属于待补的缺口）。但这句话本身是在说**这是已约定的产品决定：不做**。既然约定不做，正确状态是 `n/a`，不是 `missing`。

后果是同一个事实被记了两遍账：
- 记为 `missing` → 进"待补"清单 → 未来所有百分比都被它拉低；
- 记为 `n/a` → 进"已约定不做"清单 → 不进分母。

本轮不建议直接改账本（口径负责人的决定），但把这条列成**第三处口径缺陷**，与 `LEDGER-VERDICT-20261118.md` 里"477 条派发到从未渲染的控件"同级。

---

## 7. 对账本的影响

`MANIFEST-20261110.json`（1,758 行）里的 `ui.page` 110 条、`ui.control` 998 条，是按**上游单域假设**枚举的。既然上游是五域，账本需要一次"域归属"补列：

- 应用域条目（`biomni.phylo.bio/*`）：99 项能力的主体，口径不变。
- 公司站条目（`phylo.bio/*`）：营销/法律/招聘，属"对外门户"，与产品能力不同层。**不应与产品功能混算同一个分母。**
- 第三方条目（`trust.phylo.bio` SafeBase、`signin.phylo.bio` WorkOS）：**只能判 n/a 或 accepted_diff**，不能判 missing。

本轮不改账本文件（那是口径负责人的决定），只提交这条拆分建议与证据。

---

## 8. 方法学（可复用）

新增 `scripts/anon.mjs`：用 CDP `Target.createBrowserContext` 建**隔离匿名 context**，在里面开 target 采集，结束 `disposeBrowserContext` 回收。

三个要点：

1. **不污染登录态**。主 context 的 WorkOS cookie 完全不动；这也是本轮能在同一台机器上同时跑「已登录实测」和「未登录公开面」的原因。
2. **能看到重定向终点**。匿名访问 `biomni.phylo.bio/` 最终 `location.href` 是 `signin.phylo.bio/?client_id=…`，这是"未登录即登录页"的硬证据；用已登录 context 永远看不到。
3. **等待要够**。上游首次 SSR 空壳（`chars=0`），7 s 时可能还没跳转，15 s 才稳定到登录页。**先给 15 s 再判定空白**，否则会把"还在加载"误判成"白屏故障"。

`WAIT_MS` 环境变量控制等待；输出含 `ready/htmlLen/bodyKids/scripts` 便于区分"真空页"与"未加载完"。

---

## 9. 边界

| 边界 | 说明 | 解除条件 |
|---|---|---|
| 只做了 5 个域的首页级采集，未做公司站全站爬 | `phylo.bio` 的 `/use-cases`、`/enterprise`、`/research`、`/blog` 只确认 200 与控件数，未逐条对照 | 逐页跑 `anon.mjs` 即可 |
| 未测我方注册流 | `/register` 只确认链接存在 | 需一个未注册手机号，会写业务数据 |
| 未做像素比对 | 本轮全部是 DOM/文本口径 | 需固定视口 + 稳定字体，我方 MJFF 有 8 个字体 404（我方线已记） |
| 法律页篇幅差 40–46× | 只记字数，未判内容是否覆盖同等条款 | 需法务口径，不是工程口径 |
| Trust Center 未展开 | 只确认是 SafeBase 托管 | 需企业账号登录 SafeBase |

---

## 10. 证据清单

| 文件 | 大小 | 内容 |
|---|---:|---|
| `evidence/upstream-anon-root-20261118.json` | 2.2 KB | 匿名访问应用域根 → 跳 signin，登录页 6 控件 |
| `evidence/upstream-anon-phylo.bio-20261118.json` | 7.1 KB | 公司站首页 42 控件（含全部导航与社交外链） |
| `evidence/upstream-anon-phylo.bio_pricing-20261118.json` | 5.7 KB | 公司站定价页 35 控件 |
| `evidence/upstream-anon-phylo.bio_faq-20261118.json` | 9.1 KB | 公司站 FAQ 56 控件 |
| `evidence/upstream-anon-phylo.bio_about-20261118.json` | 11.0 KB | 公司站团队页 68 控件 |
| `evidence/upstream-anon-phylo.bio_careers-20261118.json` | 4.9 KB | 公司站招聘 29 控件 |
| `evidence/upstream-anon-phylo.bio_use-cases-20261118.json` | 9.5 KB | 用例页 |
| `evidence/upstream-anon-phylo.bio_enterprise-20261118.json` | 8.1 KB | 企业页 |
| `evidence/upstream-anon-phylo.bio_terms-20261118.json` | 4.8 KB | 服务条款（63,288 字） |
| `evidence/upstream-anon-phylo.bio_privacy-20261118.json` | 7.5 KB | 隐私政策（46,226 字） |
| `evidence/upstream-anon-trust-20261118.json` | 12.9 KB | SafeBase Trust Center 72 控件 |
| `evidence/ours-anon-root-20261118.json` | 1.8 KB | 我方根路径 = 登录页 10 控件 |
| `evidence/ours-anon-{pricing,faq,blog,terms,privacy}-20261118.json` | 4.9 / 4.2 / 7.1 / 4.4 / 4.4 KB | 我方对应页 |
| `evidence/ours-anon-{careers,use-cases,enterprise,research,trust}-20261118.json` | 0.34–0.35 KB | 我方 404（每份 344–354 B，正文 33 字） |
| `evidence/ours-anon-about-20261118.json` | 11.2 KB | 我方 `/about` → `/docs/introduction` |
| `evidence/upstream-anon-docs.phylo.bio-20261118.json` | 0.9 KB | 文档域不存在（连接终止） |
| `evidence/upstream-anon-phylo.bio_biomni-20261118.json` | 7.6 KB | 产品介绍页 46 控件 |
| `evidence/upstream-anon-phylo.bio_blog-20261118.json` | 3.8 KB | 博客 25 控件 |
| `scripts/anon.mjs` | — | 隔离匿名 context 采集器 |

复跑一条命令：

```bash
export NO_PROXY=127.0.0.1,localhost
node scripts/anon.mjs https://phylo.bio/pricing out/pricing.json
```
