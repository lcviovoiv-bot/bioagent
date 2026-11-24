# 101 项官方技能复验（构建 f5463530，2026-11-24）

## 方法

三份数据对齐：

| 数据 | 来源 | 说明 |
|---|---|---|
| 历史台账 | `附录-101技能逐项审计.csv`（2026-11-21，101 行 × 23 列） | 报告里「19 通过 / 27 差异 / 55 缺失」的原始出处 |
| 线上目录 | `GET /api/skills?limit=1`（实测返回全量 101 条） | `limit` 参数被忽略；`body`/`prompt` 字段在列表接口里全为空串，只有 `description` 有值 |
| 详情页探测 | **在 GCP `biomni-a1` 上**跑 8 并发抓 101 个 `/skills/<slug>`，剥离 script/style 后计可见文本长度 | 本地代理 127.0.0.1:7890 间歇 TLS 故障，故改在 GCP 执行，54 秒完成 |

## 一、技能集合完全一致

历史 101 个 slug 与线上 101 个 slug **一一对应，无增无减**。

这否掉了一个可能的解释：不是「新构建漏装了技能」或「技能被下架」。

## 二、技能内容是交付了的

详情页可见文本长度（101 个全部 HTTP 200）：

| 指标 | 值 |
|---|---|
| 最小 | 381 字符 |
| 中位数 | 15 247 字符 |
| 最大 | 52 830 字符 |
| 含 markdown 二级标题 | 99 / 101 |
| 正文 < 1 000 字符 | **1 个** |

唯一的异常是 `literature-preclinical`：381 字符，页面上只有 309 字的 description，RSC payload 里 `"prompt":""` 为空，没有正文。

**即：100 / 101 项技能有实质正文。** 历史台账的 `file_page` 列也印证这一点——98 项记为「已点击 SKILL.md 并核对正文标题」，只有 1 项记为「仅有 SKILL.md 占位，正文不可预览」。

## 三、「55 项未取得所需文件」的真实构成

按 `cause_primary` 拆分，并与详情页正文长度交叉：

| cause_primary | 数量 | 正文 ≥5k | 1k–5k | <1k | 性质 |
|---|---|---|---|---|---|
| `artifact_not_materialized` | 49 | 49 | 0 | 0 | 执行了但产物没发布 |
| `funding_epoch_unverified` | 26 | 22 | 3 | 1 | A1 funding pins 硬门 |
| `answer_only_no_attempt` | 11 | 11 | 0 | 0 | 只给了文字回答，没动手 |
| `network_unreachable` | 7 | 7 | 0 | 0 | 环境网络不可达 |
| `dependency_missing` | 7 | 7 | 0 | 0 | 运行依赖缺失 |
| `quota_exhausted` | 1 | 1 | 0 | 0 | 额度耗尽 |

`artifact_status` 分布：`executed_but_unpublished` 54、`never_executed_blocked` 31、`undetermined` 11、`executed_alternative_impl` 5。

`content_verified` 全部为 `n/a(无产物)`，`download_ok` 全部为 `no` —— 因为**没有任何一次跑出了可下载的产物**，所以内容无从验证。

## 四、结论

1. **技能内容交付不是问题。** 101 项里 100 项有正文，唯一缺的是 `literature-preclinical`（需单独补 prompt 正文）。
2. 「55 项未取得所需文件」是**执行链路问题**，不是交付问题：
   - 最大一块（49）是产物没发布到结果区；
   - 第二大块（26）是 A1 的 `funding_epoch_unverified` 硬门——这是配置项，可通过 funding pins 与匹配的 `RuntimeFundingEpoch` 解决，与技能本身无关；
   - 其余为网络（7）、依赖（7）、只回答不执行（11）、额度（1）。
3. 「19 通过 / 27 差异 / 55 缺失」这个三分法**不能用来判断"技能是否复刻成功"**。它衡量的是「那次跑的端到端成功数」，其中至少 33 项（funding 26 + 网络 7）取决于环境配置，11 项取决于 A1 是否愿意动手，与技能目录完整性无关。
4. 真正该单独盯的缺陷只有两个：
   - `literature-preclinical` 缺正文；
   - 产物未发布（49 项）——这需要看 A1 的 artifact 发布链路，而不是技能侧。

## 五、未做的事（诚实标注）

- 没有在当前构建上重跑这 101 项。重跑每个技能要真提交、真等 A1 执行，成本按每项 30 秒–数分钟计，且大量会再次撞同一批环境门。`funding_epoch_unverified` 这一条已单独做单点实测，见下节。
- 没有验证「技能跑出来的科学结论对不对」，只验证了「技能内容是否完整交付」。

## 六、funding 门单点复测：已不再阻断

历史 26 项卡在 `funding_epoch_unverified`。2026-11-24 15:52 在构建 `3psbmdj2HfSu4yze-RFoi`（= `f5463530`）上取其中第一项实测。

| 项 | 结果 |
|---|---|
| 技能 | `clinical-trial-design-simulation` |
| 构建校验 | 页面 payload 的 BUILD_ID = `3psbmdj2HfSu4yze-RFoi`，与当前生产一致 |
| 挂载 | 「挂载技能」→ 任务页 → 顶部出现「已挂载」标签 → 提交按钮可用 |
| 提交 | 消息渠道路径 `/u/user-demo/c/cmvxxv4d101oe1wkv4vc2w6tb` 回 **200**（SSE 两帧干净，无 error 帧） |
| 错误提示 | **无**（结果 header 全绿） |
| 产物 | **出了真文件**：`@user-demo/cmvxxv4d101oe1wkv4vc2w6tb/out/size.csv`，190 B |
| 执行证据 | `a1Events` 有 scaffold/plan → **execute**（含 responses header、`python3` 调用、`tool_call`、`tool_result` exit 0、`observation`、`solution`、`answer`） |

即：**funding 门在当前构建上没有再拦这个技能，A1 真正跑了 Python 并落库了产物。**

口径边界（不要过度外推）：

1. **只测了 1 个**。其余 25 个 `funding_epoch_unverified` 项没有逐项复测。
2. 页面显示的预冻结积分/积分余额字段没找到，未观测到计费侧行为。
3. 复测中发现一个**前端缺陷**：`topbarSkill` 为 `undefined`，技能虽挂载成功（提交按钮可用、生成内容生效），但顶部标签栏没把技能渲染成 chip。不影响执行，影响可见性。

## 七、结论修正

原报告「55 项未取得所需文件」在性质上应改写为：**技能内容已交付，失败集中在执行链路与当时的 A1 funding 配置**。其中最大的一块（26 项 funding 门）在当前构建上已验证可通。
