# BioAgent → Biomni 改造资料入口

**范围与上线阻塞更新：[2026-10-30 生产改造范围](production-plan-20261030/README.md)。原任务与验收合同：[2026-10-22 计划 V2](plan-20261022/README.md)。**

V2 汇总 #164–190 的实现与复审状态、39 项任务、A01–A17、28 个后台入口和10类参考库，包含可直接交接的工作包、文件所有权、执行锁与验收规则。其他 agent 开工先读 V2，刷新远端 SHA，再领取具体范围。

原 `01_全面改造计划.md`、`02_任务清单.json`、`05_能力追踪清单.json` 与 `06_第51轮后台与参考库改造补充.md` 是范围/依赖/证据基线；其 `planning-only/planned` 为初始历史状态，不是最新进度。V2 保留范围和原验收，更新状态与执行顺序。

实现记录：[IMPLEMENTATION.md](IMPLEMENTATION.md)。已验证的有限真实工具链路与边界：[VERIFIED-EXECUTION.md](VERIFIED-EXECUTION.md)。其中历史缺陷按条目日期解释，不能盖过 V2/后续精确 SHA 的复审结论。

对话/任务流程与 Biomni 的对照，以及 2026-11-04 的“起草即执行”改造（取消任务卡确认门）：[biomni-dialogue-flow-20261104.md](biomni-dialogue-flow-20261104.md)。

## 2026-11-06 Phylo Lab 只读抓取

`phylo-lab-docs/` 仍是 2026-11-03 文档快照（见该目录 README），本轮不覆盖、不删除。新抓取另存为下面两个目录，正文未改。

| 目录 | 日期 | 来源 | 文件数 | 范围 |
| --- | --- | --- | ---: | --- |
| `phylo-lab-docs-20261106/` | 2026-11-06 08:34–08:38 Asia/Shanghai | https://docs.biomni.phylo.bio/ | 63 | 公开文档页与索引资源 |
| `phylo-lab-app-20261106/` | 2026-11-06 Asia/Shanghai | https://biomni.phylo.bio/ | 761 | 应用只读页面记录 |

只读范围：页面正文、截图和索引。不含浏览器 profile、cookie、登录态，也不含用户上传的原始数据文件。盘点未发现私钥、cookie、Bearer 实值或会话凭据。`phylo-lab-app-20261106/new-public.html` 带有公开页面自带的前端 Sentry DSN，其中 `meticulousRecordingToken` 为空。文档 API 示例仍是 `$PHYLO_API_KEY` / `<your-api-key>` 占位符。

核对（未改抓取文本）：

- 文档 `INDEX.md`：51 个文档页全部成功；表内 57 条源 URL 在目录中都有文件。
- 应用：251 组 `.txt` 正文与 `.png` 截图一一对应；JSON 257 个（其中 6 个是索引文件）。磁盘上的索引文件名是 `index.json`（抓取 README 写作 INDEX.json），245 条，指向的 JSON 和截图都在。另有 6 组在盘上但不在该索引中：`01-new-dashboard`、`03-pipelines`、`04-project-tasks`、`misc/help-popover`、`misc/pipelines-modules`、`misc/pipelines-ready`。
