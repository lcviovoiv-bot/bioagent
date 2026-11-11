# BioAgent × Biomni 1:1 剩余差异清单

更新：2026-11-09（生产 54edf6ea / O_5X-xa3fiU-NitdSBeGt）

## 已验证

- 101/101 /skills/<id> 详情返回 200
- docs.biomni.phylo.bio sitemap 51/51 返回 200
- bioagent.cloud/blog 26 个 slug 全部返回 200
- 14 个应用路由返回 200
- 后续问题：POST /api/followups 真实调用 LLM，实测返回 6 条相关追问
- 后续问题 UI：任务页真实截图确认「后续问题」折叠块已渲染
- 文件：新建文件夹、进入/返回、子文件夹、上传后移动进文件夹（8MB 实测 201/200/200）
- /files：恢复项目侧栏；Published results 恢复侧栏
- 任务页：待办面板默认显示，并补抓取页手电筒空态插图
- 项目页：默认侧栏宽度改为 470px，任务表顶栏/搜索框/纵向间距按抓取页调整
- 真实会话回放：/workbench/t/captured-airway-20261109（真实 prompt/plan/823 gene summary/todo 7/43 result metadata，licensed data 未提交）
- 模型可用性：根因为 DeepSeek 402 余额耗尽；已充值，/api/chat 实测 model source + reply OK
- /new：按 2026-11-09 目标图重建 770px 主列、APPS/CAPABILITIES 默认展开、2 张应用卡、3 张默认能力卡、Browse all
- 根路径 / 改为与 /login 相同的 SMS 登录面板
- 结果 dock 预览/下载：修复 relPath 重复 userId 的 URL，预览 inline 与下载 attachment 均 200，真实 PNG 字节一致
- 任务行菜单：重命名 / 移动到项目 / 移动到分组 / 创建副本 / 删除
- 登录页：SMS 登录、Biomni 米色背景、无红色 footer 链接
- /new：EXPLORE BIOAGENT CAPABILITIES 区块与三张目标卡保留，折叠时隐藏搜索

## 尚未完成

1. /pipelines 首屏「加载中…」状态：当前为静态数据，无该 loading 态。
2. /pipelines 模块 tab：有实现，但未与抓取页逐项逐像素核对。
3. 43 个巡游状态未全部逐像素截图对比；已完成 /new、/pipelines、/files、/skills detail、/login、/workspaces/new 的关键截图核对。
4. 后续问题 UI 已截图确认渲染；点击回填/收起尚未逐项截图。
5. 大文件分片上传进文件夹只验证了 file.id 透传代码，未真实上传大文件测试。
6. 技能详情标题字号/menu 与抓取页仍有像素差。
7. 云盘 Published results 仍为设计性空态（无发布 API）。
8. 巡游抓取中侧栏宽度本身有变化，无法用一个固定宽度覆盖全部状态。
9. 任务页待办插图透明度/尺寸与抓取页仍有像素差。
10. /new 内容列已对齐目标图：卡片边界 target x766–1533，生产实测一致；纵向边界 target 223/455，生产 224/455；APPS/CAP 行 535/586/655/804 完全一致。
11. 真实会话回放的 PDF/表格 available:false（无真实字节，不提供假下载）。
13. DeepSeek 余额仅约 17 CNY，需要低余额告警；402 会再次显示「科研模型暂时不可用」。
14. captured 侧栏已按真实 body 平铺 7 任务（等待输入计数 1），不再显示「已完成 6」。
15. /skills 已改为独立全宽壳，卡片边界 159–1810 与 001 抓取一致，3 列网格，首 9 个技能顺序一致。
16. 全局 rail 已从 60px 改为抓取页的 100px；/new 侧栏 280px，任务页侧栏保持 470px。
17. /skills 首卡 top≈449、SOURCE top≈264、h1 x≈155；搜索框 top≈148，基本对齐。
18. 任务页布局已回到 Biomni 028 尺寸：rail 100 + sidebar 470，聊天列 max 760 居中，右侧 dock 488。
19. 结果/笔记空状态图片 404：molecule.png / lines.png / wet_lab.png 已上传并在重启后返回 200。
20. 对话流程：新增 traceVersion=1/traceEvents、GET /api/conversations/[id]、SSE trace frames、legacy a1Events 回退；通用 TraceTimeline 渲染 thought/tool/plan/sources，captured 37/130 步，普通会话 130 步。
12. 消息操作行已只在最终 assistant 回答下显示，并移到「后续问题」之前。

## 禁止事项

- 不伪造后续问题静态列表。
- 不在未读取抓取图的情况下删除任何区块。
- 不把路由 200 当作逐像素完成。
