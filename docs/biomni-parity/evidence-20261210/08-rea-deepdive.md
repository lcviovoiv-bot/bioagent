# 08 · REA 层：可复算的产物身份与工具边界

> 本轮用 REA 7.1.0（285 个 MCP 工具）对 `biomni.phylo.bio` 的客户端产物做了一次独立分析。
> 结论先说：**REA 在"身份与覆盖"上可靠，在"路由与端点抽取"上对本产物无效**。
> 本文所有数字都由 `scripts/recompute_surface.py` 从 `site-source/raw/` 重算，可逐条复核。

---

## 1. 为什么还要再做一轮

07 那轮的数字（53 路由 / 89 API 路径 / 18 特性位 / 38 模型 / 55 分类）是**人读压缩包数出来的**。人读有两个问题：

1. **不可复算**。换个人读同一份产物，可能数出 52 或 54，没人能判定谁对。
2. **数据文件与文档会脱钩**。本轮就抓到两处：`routes.json` 里 `static` 是空数组，而文档列了 53 条；`surface.json` 里还留着文档已经自纠剔除的 `/v2/redoc`。

所以这轮做三件事：把数字变成脚本可复现、把构建身份做成全量复核、把 REA 能补的那部分补上——包括**明确记录它什么都没返回的地方**。

---

## 2. 构建身份：全量 55 个资产复核

### 2.1 静态资产全部一致

对 `site-source/assets.json` 里的 55 个 `/_next/static/**` 资源逐个重新下载并算 sha256：

| 项 | 值 |
|---|---|
| 资产数 | 55 |
| sha256 一致 | **55** |
| 不一致 | 0 |

复核时间 `2026-12-10T12:2xZ`，完整结果见 `rea/asset-reverify.json`。**产物自 06:19:55Z 那轮抓取以来没有任何字节变化。**

`/new` 主链路三个 chunk 的现测值：

| chunk | bytes | sha256 前 16 | Last-Modified |
|---|---|---|---|
| `1023-95818381bb1ad642.js` | 195,407 | `60b21df9f1eba394` | Wed, 09 Dec 2026 22:09:31 GMT |
| `1362-d604b3bba416f699.js` | 22,769 | `8c2c0b73adbb6b57` | Wed, 09 Dec 2026 22:09:31 GMT |
| `1406-4375d0d085b0fe30.js` | 349,507 | `4b79989eeba225e5` | Fri, 04 Dec 2026 14:39:59 GMT |

### 2.2 一条方法学修正：HTML 的字节数不能当构建身份

07 的 `assets.json` 把 HTML 路由和静态资源放在一起记 `bytes`。本轮实测发现 **HTML 每次返回的字节数都不同**：

| 页面 | 三次连续抓取（bytes） |
|---|---|
| `/` | 131,008 / 131,009 / 131,010 |
| `/new` | 134,202 / 134,228 |

原因是页面里带动态内容（追踪 id、时间戳一类）。**所以 HTML 的 `bytes` 不是身份，只有 `_next/static/**` 的 sha256 是**——那些文件内容寻址、`immutable` 长缓存，改了名就会变。

07 里"`/new` 134,202 字节"这类记录本身没错，但**不能拿来跨轮比较**。跨轮比较只能比静态资产的 sha256。

### 2.3 `/new` 匿名可达，且带完整 RSC 载荷

07 的局限章节写的是"`/skills`、`/admin/*` 的页面内容未取证"。本轮重新确认：

```
GET https://biomni.phylo.bio/new
HTTP/1.1 200 OK
Content-Type: text/html; charset=utf-8
X-Powered-By: Next.js
Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate
Vary: rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch
```

**200，不是 302。** 应用外壳和 RSC 载荷都拿到了，只是页面内的数据请求仍然全部 401。这条差异很关键，它开出了一个 07 没有的数据源（见 §5）。

---

## 3. REA 给了什么

### 3.1 运行参数与结果

两次运行（第一次 5 个 `/new` 独占 chunk，第二次收窄到承载路由表的 2 个）：

| 项 | 第 1 次 | 第 2 次 |
|---|---|---|
| 选中源 | 5 个 chunk | `1406` + `main-app` |
| `parsed_javascript_files` | 5 | 2 |
| `visited_ast_nodes` | 64,220 | **109,277** |
| `findings` | 443 | **822** |
| `modules` | 71 | **233** |
| `parse_failures` | 0 | **0** |
| 覆盖 | 撞 `max_semantic_nodes_per_file=20000` | `application: partial`，55 个文件未入分析范围 |

第 2 次的 `evidence_id` 是 `ev_753fd8a3…336c6`，产物身份 `ae98e21a…7b34`（对 `work/biomni-app` 目录整体）。

### 3.2 REA 确实有用的三件事

**① 逐文件内容身份，且与独立测量吻合。**
每条事实都带自己源文件的 `artifact_sha256`。`1406` 那条的值是 `4b79989eeba225e5edc44ee0c192283aa1f7e0392796bd204f24b714d443d5be`——**与 `curl + sha256sum` 独立算出的完全一致**。两条互不相干的链路对上同一个值，这是本轮唯一一个真正意义上的"独立交叉验证"。

**② 每条事实都带精确源码区间。**
形如 `{start:{line:8,column:34894}, end:{line:8,column:34910}}`，可以直接回到 chunk 的那个偏移复读，不需要重跑分析。

**③ 覆盖度是显式否定的。**
`coverage.syntax.not-examined = 55`、`application.status = partial` 都写在载荷里。这一点很重要：正因为 REA 把"我没看"写出来了，下面那些空结果才能被判定成**工具边界**而不是**产物里没有**。

### 3.3 REA 空着回来的两个视图

**① `javascript-routes` → 0 条。**

真相是 53 条。原因可以精确定位：路由表是**赋给 `globalThis._sentryRouteManifest` 的一个 JSON 字符串**，同时被镜像进 `self.__next_f.push(...)` 的 RSC 载荷。它是字符串字面量里的数据，不是带路由语义的对象字面量。REA 在自己的 limitations 里写得很清楚：

> *Webpack/Rspack factories were recovered from AST literals; REA did not invoke push handlers or bundle bootstrap code.*

所以这不是"没找到"，是"设计上不解析这类载体"。

**② `javascript-facts / kinds=[endpoint]` → 9 条，真阳性 0 条。**

| REA 认为的"端点" | 实际是什么 |
|---|---|
| `baggage`、`sentry-trace`、`traceparent` | Sentry 追踪头名 |
| `sentry.dsc`、`sentry.sample_rate`、`sentry.sample_rand` | Sentry 配置键名 |
| `next-router-prefetch` | Next.js 请求头名 |
| `e.canonicalUrl` | 未解析的表达式 |
| 一处 `1406:4:2133-2207` 的部分字面量 | 未解析的表达式 |

真实的 88 条 `/v2` 路径**一条都没抓到**。原因同样是范围问题：这些路径是模板字符串和拼接，最终传给项目自己的 fetch 封装，而不是作为字符串实参直接进全局 `fetch` / `WebSocket` / `node:http`。REA 的请求抽取器覆盖的是后一种形态。

**③ `javascript-fact-groups / group_by=[kind]` → 一行、`properties: {}`。**
分组属性没生效，467 条观测挤在一个不分组的桶里，只能自己在客户端再分组。

### 3.4 预算行为的可复用教训

07 那轮已经吃过一次亏，本轮记录成规则：

| 旋钮 | 调大之后发生了什么 |
|---|---|
| `analysis_timeout_ms` 30s → 240s | 主 bundle 撞 240s 超时 |
| `semantic_precision.alias_selections` 512 → 4096 | loader 撞 `member_mutation_alias_states=524288` 硬上限 |

结果：`visited_ast_nodes` 173,634 → **30,145（−82.6%）**，`endpoint_candidates` 8 → **0**。

**这几个旋钮不是"越大越深"。** 抬时间会让更重的阶段被放进来跑，抬 alias 会让加载器先撞硬上限，两者都会让最终产物**变浅**。本轮第 2 次运行回到默认 512，反而拿到了 109,277 个 AST 节点。

另外 `1406` 的语义图这次是被 **parent result budget** 挡下的（可用 838,025,074 / 总 915,411,980 字节），即使把 `max_semantic_nodes` 抬到 600,000 也一样——因为限制在父进程结果准入，不在节点配额。

---

## 4. 复算：六个数字全部可复现

`scripts/recompute_surface.py` 只做确定性提取，不含人工判断：

```
raw files            : 57
manifest carriers    : 2 -> [1406-*.js, main-app-*.js]
static routes        : 53  (/admin/* subset: 28)
dynamic routes       : 9
isr routes           : 0
/v2 api paths        : 88
feature flags        : 18
model ids            : 38
capability categories: 55
next version         : 15.5.28
```

`--check` 模式会与已提交的 JSON 逐项比对。**它抓到了两处数据文件缺陷：**

| 缺陷 | 情况 | 处理 |
|---|---|---|
| `routes.json` 的 `static` 是 `[]` | 文档正文列了 53 条，数据文件却是空的 | 回填 53 条 + 9 条动态，并写入 `_provenance` 说明载体位置 |
| `surface.json` 有 89 条，含 `/v2/redoc` | 07 文档第 128 行已自纠："它是 GTEx 的外链（`gtexportal.org/api/v2/redoc`），属正则误收，已剔除" —— 但数据文件没改 | 剔除，改为 **88 条**，并把剔除理由写进 `_provenance` |

`/v2/redoc` 实测也确认不是本站端点：返回 404，且响应体是 109 KB 的 Next.js SPA 回退页，不是 ReDoc。

**所以本轮对外的口径是：88 条 bundle 内 `/v2` 路径**，不是 89。89 那个数字混进了两个不同来源（88 条来自 bundle 字面量 + 1 条来自外链误收）。

顺带确认的另一个数字：`/` 引 50 个 chunk，`/new` 引 55 个，差的正好是 `4028`、`677`、`7008`、`855`、`8917` 这 5 个——与 `new-extra-chunks.json` 完全一致。

---

## 5. 新开的数据源：匿名 RSC 载荷

`/new` 返回的 134 KB HTML 里有 **27 次 `self.__next_f.push`**，解码后 **97,413 字符**的 flight 载荷，含 **34 行** RSC 记录和 **24 个客户端组件引用**。

载荷里最大的一块是**完整 i18n 字典**：`{formats, locale:"en", messages:{…}, now, timeZone:"UTC", children}`。

| 项 | 值 |
|---|---|
| 命名空间 | **29** |
| 消息条数 | **1,541** |
| 最大三个 | `settings` 316、`taskView` 276、`projectSidebar` 106 |

全文落在 `rea/i18n-messages.json`，原始载荷在 `rea/new-rsc-payload.txt`。

**这是一个 07 完全没有的数据源**：服务端主动下发的、面向最终用户的完整产品文案。它比压缩包里反推出来的东西可信度高一级——这是服务端认定客户端要显示的内容。

---

## 6. 从文案字典读出的商业与产品面

### 6.1 四档套餐，一个硬价格

| 档位 | 关键文案（原文） |
|---|---|
| Free | *Free access includes a daily usage limit. Beyond it, responses may take longer, and very heavy usage is paused until the next day.* |
| Pro | *full Pro access with priority compute and 10× the daily usage limit of the free plan*；`upgradeToProWithPrice = **Upgrade to Pro · $100/mo**` |
| Team | 按席位计费，`/seat/month` 与 `/seat/year` 并存；*10× daily usage limits vs free* + *Priority access to HPC jobs* |
| Enterprise | *Your daily credit consumption and limit*；邮箱由组织管理（`emailEnterpriseManaged`） |

三个结构性事实：

1. **学术价是一条独立的席位价**。`seatBreakdownMixed = {standard} standard × {standardPrice} + {academic} academic × {academicPrice}` —— 同一个 workspace 里标准席位和学术席位可以混算，并且换邮箱会掉学术折扣（`emailAcademicDowngradeWarning`）。
2. **年付 = 2 个月免费**。`annualBilledNote = {total}/year · 2 months free`。
3. **预付余额是第二套计量**。`prepaidCredits.descriptionPersonal = "Used once you're past your daily usage and for API calls."` —— 额度用尽后不是停，是转预付；预付本身还有**日上限和月上限**（`dailyCapTitle` / `monthlyCapTitle`），超了要等窗口重开。

限额的具体形态：`fileSizeLimit = 25GB`、`machineResourceLimit = max {cpu} CPU cores & {memory} GB memory per machine`、按 credits 的 `runLimit`（单条消息超限即暂停）。

### 6.2 模型路由会自动降级，四个触发条件

`modelSwitch` 命名空间把切换原因写死了：

| key | 触发条件 |
|---|---|
| `capacity` | `{from} is busy` |
| `context` | `This conversation got too long for {from}` |
| `safety` | `{from} declined this step` |
| `unusableResponse` | `{from} returned an unusable response` |

并且 `scope: session` 时提示语是 *"will handle the rest of this task"* —— **降级是按 task 会话生效的，不是单条消息重试**。这是 07 从 38 个模型 ID 里读不出来的东西：ID 列表说明"有哪些模型"，这四个 key 说明"什么时候换、换多久"。

### 6.3 8 个产品域，其中一个是药企 demo

`domains` 命名空间只有 8 条，是产品的顶层切分：

```
Omics · Molecular Design · Genome Engineering · Human Genetics
Small Molecule · Literature · Explore · BMS Demo
```

`BMS Demo` = Bristol-Myers Squibb 的定制演示域。一个独立的一级域专门给单一药企留着，说明**企业定制是产品结构里的一等公民**，不是销售侧的临时页面。

### 6.4 数据用途声明

`helpImproveBiomniDescription = "Allow the use of your task sessions to train and improve Phylo AI models."`

任务会话可被用于训练 Phylo AI 模型，团队版另有 `teamTrainingConsentDescription` 说明该同意覆盖整个 workspace 的成员（含 SSO 成员）。这条对"能不能把企业数据放进去"是个实质性约束。

### 6.5 内部运营后台在前端是一等公民

`admin` 命名空间：`dashboard`、`users`、`insights`、`apps`、`queue`、`notifications`、`invitations` —— 与 07 数出的 28 条 `/admin/*` 路由互相印证，且**这些文案是下发给所有匿名访问者的**。

---

## 7. 这一轮对"REA 在这类产物上能干什么"的结论

可复用，适用于任何 Next.js App Router + 压缩产物的目标：

| 能做 | 不能做 |
|---|---|
| 逐文件 sha256 身份，且与外部测量吻合 | 抽 Next.js 路由表（在 JSON 字符串 + `__next_f.push` 载荷里） |
| 每条事实带精确 `{line, column}` 区间 | 抽拼接/模板字符串构造的 API 路径 |
| 显式声明未覆盖范围，使"空"可解释 | 按 `kind` 分组（`group_by` 未生效） |
| 零解析失败地处理 349 KB 压缩 bundle | 在抬预算后保持深度（抬了反而更浅） |

一句话：**REA 是可靠的"身份与覆盖记录仪"，不是"路由与端点抽取器"。** 对它报空的结果，必须自己用确定性脚本再算一遍才能写进结论。

---

## 8. 复现

```bash
cd reverse-engineering/deep-dives/2026-12-10/biomni-deep-dive-20261210

# 六个数字重算（确定性，无人工判断）
python scripts/recompute_surface.py

# 与已提交 JSON 逐项比对
python scripts/recompute_surface.py --check

# 55 个静态资产全量 sha256 复核
# （需网络；结果写入 rea/asset-reverify.json）

# 重新解 RSC 载荷
curl -sS https://biomni.phylo.bio/new -o new.html
# 取 self.__next_f.push([1,"…"]) 拼接后 json.loads，再取 messages 字段
```

数据文件：

| 文件 | 内容 |
|---|---|
| `rea/recompute-surface.json` | 六项数字 + 每项的来源文件 + 57 个源文件 sha256 |
| `rea/asset-reverify.json` | 55 个资产的期望/实测 sha256 逐条对照 |
| `rea/chunk-identity.json` | `/new` 主链路三个 chunk 的实时身份 |
| `rea/rea-analysis.json` | REA 两次运行的参数、结果、空结果与预算行为 |
| `rea/rsc-inventory.json` | RSC 载荷规模与命名空间分布 |
| `rea/i18n-messages.json` | 1,541 条完整文案字典 |
| `rea/new-rsc-payload.txt` | 解码后的 97,413 字符原始载荷 |
| `rea/new-page.html` | `/new` 原始响应（134,202 B，一份样本） |

---

## 9. 未决

1. **`/v2` 数据面仍然全 401。** 88 条路径一条都取不到数据，`public-platform-notice` 也一样。凡涉及服务端实际返回的结论，本文一律不写。
2. **模型与分类是前端默认值。** 服务端有 `model-overrides` / `model-routing/override-models` 可覆盖，实际生效集合未知。
3. **没做旧构建 diff。** 手上只有当前一份 `(url, sha256)` 快照，能证明"现在没变"，不能列出 12-04 那版改了什么。
4. **i18n 只有 `en`。** 载荷里 `locale:"en"`，其他语言包未拉取，无法确认文案是否有区域差异。
5. **`BMS Demo` 只确认了域名存在**，未确认是否对匿名用户可见（域内页面仍需登录）。
