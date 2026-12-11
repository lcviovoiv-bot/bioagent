# 05 · 修正记录

逐条写「当时的依据 / 错在哪 / 怎么发现的 / 正确表述 / 可复用教训」。

---

## C1 · 以为站点「没有下线公告」，其实有，只是没挂链接

- **当时依据**：多篇二手报道与行业文章称，「没有任何官方页面给出停止服务时间」，最可靠表述只是 HAI 的 "migrated to the new entity"。
- **错在哪**：把「公开检索没找到」当成了「不存在」。检索工具没索引到，不等于页面不存在。
- **怎么发现的**：解析站点 bundle 的路由表，发现 10 条路由里有 `/notice`，而导航只有 8 项 —— `/notice` 是孤岛。直接渲染该页，拿到署名 Jure Leskovec 的完整退役公告，含明确日期 "Friday, March 6"。
- **正确表述**：存在一手退役公告，日期为 2026-03-06（已核该日确为周五），只是未在导航中暴露，因此长期未被检索与传播。
- **教训**：SPA 的「路由表」比「导航栏」更接近真实站点结构。路由里出现但导航里没有的页面，往往是最高价值的那一页。

---

## C2 · 以为 bundle 里的 AppSync 是任务执行通道

- **当时依据**：bundle 里出现 AWS Amplify / AppSync / `x-api-key` / WebSocket 订阅相关代码，第一反应是「网页版 agent 通过 AppSync 跑任务」。
- **错在哪**：把「依赖库的存在」当成了「业务逻辑的存在」。Amplify 是打包进来的 SDK，它的全部能力都在包里，不代表站点用了。
- **怎么发现的**：把 bundle 里所有 GraphQL 文档模板串抽出来，只有 **2 条**：`CreateRegistrationRequest` 与 `GetRegistrationRequest`。没有执行、没有会话、没有流式订阅。再查 `fetch(` / `EventSource` / `sessionId`，均无业务命中。
- **正确表述**：AppSync 在本站只承载「内测申请单」一张表，状态机 `PENDING/APPROVED/REJECTED` + `inviteCode`。站点没有任务执行面。
- **教训**：判断「有没有某个能力」，标准是**找到该能力的请求/响应**，而不是找到「能实现该能力的库」。

---

## C3 · 以为 v0.0.8 之后「代码冻结」了

- **当时依据**：二手对比站写 "The open-source release was frozen in April 2025"；README 里也有一句 `This release was frozen as of April 15 2025`。
- **错在哪**：把 README 里针对**某个发行快照**的一句话，扩大成了针对**整个代码库**的判断。
- **怎么发现的**：拉 tag 快照逐文件比对，main 相对 v0.0.8 有 24 个提交、104 个文件变更、代码 +1,619 行；README 那句话的上下文在「Important Note」段落，说的是该 release 的快照状态。
- **正确表述**：**版本号冻结，代码未冻结**。`version.py` 两处都写 `0.0.8`，PyPI 停在 2025-10-27，但 main 一直有提交（末次 2026-11-16）。
- **教训**：看到 "frozen" 要问「冻结的是哪个对象」。同理，看到 "latest" 要问「latest 是谁的 latest」。

---

## C4 · 以为 README 已把网页入口改到 phylo.bio

- **当时依据**：有二手来源称「论文与 README 的网页入口都指向 biomni.phylo.bio」。
- **错在哪**：直接采信了转述，没读原文。
- **怎么发现的**：`README.md:399` 原文为 `Experience Biomni through our no-code web interface at **[biomni.stanford.edu](https://biomni.stanford.edu)**`。该站已于 2026-03-06 退役。
- **正确表述**：main 分支 README **仍指向已退役的 stanford 域名**，未更新到 `biomni.phylo.bio`，也未提及退役或商业实体。
- **教训**：涉及「谁指向谁」的事实，必须落到具体文件的具体行号；行号经得起复核，转述经不起。

---

## C5 · 差点把 commercial_mode 当成新增功能

- **当时依据**：`a1.py` 新增了 `_filter_know_how_for_commercial_mode()`，第一印象是「上游新增了商业模式」。
- **错在哪**：只看了 diff 的「+」侧，没查基线是否已有。
- **怎么发现的**：在 v0.0.8 的 `a1.py` 里 grep 到 `commercial_mode`（第 65/96/112 行），`config.py:43` 也有 `commercial_mode: bool = False`，且 `env_desc_cm.py` 在基线就存在。
- **正确表述**：`commercial_mode` 是**存量机制**，本次增量是把它**延伸到 know_how 文档**（a1.py:216、876），判定方式为对元数据字符串做子串匹配。
- **教训**：写「新增」之前，先在基线里搜一遍。diff 的「+」只说明这行是新写的，不说明这个能力是新有的。

---

## C6 · 差点把站点「150 tools」当成上游能力上限

- **当时依据**：首页大标题下方写 "150 specialized tools, 59 databases, and 105 software"，且首页是「官方口径」。
- **错在哪**：把营销数字当成事实基线。它是 2025-06 论文时期的快照。
- **怎么发现的**：按 `"required_parameters"` 逐模块计数工具描述，v0.0.8 = 218，main = 224；`data_lake_dict` 189 条、`library_content_dict` 113 条。
- **正确表述**：站点数字为论文快照（150/59/105），仓库实测为 224 工具 / 189 数据湖文件 / 113 库。**能力基线以仓库为准。**
- **教训**：厂商页面上的数字先记作「厂商声称」，必须回溯一手材料；这条规则这次又应验了一次。

---

## 未解决 / 待补

| 项 | 状态 | 说明 |
|---|---|---|
| 商业产品能力面 | 无法取证 | `api.phylo.bio` 无公开 OpenAPI，`/api/` 被 robots 禁止，全站鉴权 |
| Science 论文卷期页码 | 未一手核实 | 二手来源称 2026-07，393(6813) eadz4351 |
| 融资与客户名单 | 未一手核实 | 均来自报道与厂商文案，已在 03 明确标注为二手 |
| `/environment` 条目总数 | 未穷举 | Radix 虚拟滚动，需滚到底才能数全 |
| 托管实例历史行为 | 永久缺失 | 服务已下线，不可回溯 |
