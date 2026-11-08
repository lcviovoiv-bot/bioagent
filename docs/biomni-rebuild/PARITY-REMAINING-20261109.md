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
8. /files 默认侧栏宽度与抓取页巡游状态宽度不同。
9. 任务页待办插图透明度/尺寸与抓取页仍有像素差。

## 禁止事项

- 不伪造后续问题静态列表。
- 不在未读取抓取图的情况下删除任何区块。
- 不把路由 200 当作逐像素完成。
