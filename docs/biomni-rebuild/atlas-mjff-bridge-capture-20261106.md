# Target Atlas 和 MJFF 上游界面取证

2026 年 11 月 6 日的取证包括 Target Atlas 和 MJFF 的前端 bundle，以及 Target Atlas 的 iframe 消息和下载交互。本记录保留历史观测的统计及当前仓库中的证据入口。

## 已收录的前端资源

- [Target Atlas](../../public/bioagent-apps/atlas/index.html) 使用与取证分支逐字节一致的 [JavaScript bundle](../../public/bioagent-apps/atlas/index-ClxJF_0i.js) 和 [样式](../../public/bioagent-apps/atlas/style-DMVSIxvf.css)。
- [MJFF](../../public/bioagent-apps/mjff/index.html) 使用与取证分支逐字节一致的 [JavaScript bundle](../../public/bioagent-apps/mjff/index-C9LEtb-p.js)。

## Target Atlas 消息和下载观测

| 取证范围 | `app.query` | `app.getFileUrl` | `app.setViewState` | 直接外链点击 |
| --- | ---: | ---: | ---: | ---: |
| 仪表板加载与目标详情 | 2 | 19 | 1 | 0 |
| 下载走查 | 2 | 11 | 1 | 7 |

第一轮的 22 次消息和第二轮的 14 次消息均收到成功响应。第二轮的 7 次直接点击未观测到 iframe 消息。独立记录的下载结果中，6 次返回 HTTP 200 且收到文件字节，1 次未记录到 HTTP 状态或文件字节。

这两条路径分别覆盖 iframe 消息回执和详情页直接外链。维护界面回归时可使用本地模拟响应检查消息与请求的对应关系，并使用受控的本地文件验证下载入口。这里的计数仅反映当次取证。
