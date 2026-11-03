# 个性化与记忆

> 设置持久化偏好和项目特定指令

Biomni 在不同作用域内使用对话上下文、个人指令和项目设置。选择适合指令的最小作用域。

## 对话上下文

在任务中，Biomni 可以使用之前的消息、附加文件和生成的结果。将后续的细化调整保持在同一任务中：

```text theme={null}
Use the same filtered cohort, but stratify the result by treatment arm.
```

当目标或证据边界发生实质性变化时，再开始新任务。

## 个人指令

打开 **Settings → Personalization**，在 **Custom Instructions** 下添加条目。添加持久化偏好，例如：

* 首选编程语言；
* 期望的图表或报告格式；
* 使用术语和单位；或
* 你希望跨任务保持的回复约定。

个人指令存储在当前工作区中与你用户关联，并在 Biomni 开始工作时纳入。你可以随时编辑或移除它们。

> [!TIP]
>
> 将偏好写成直接指令："Use R for statistical analysis" 比 "I sometimes prefer R" 更清晰。

## 项目设置

使用 **Settings → Projects** 管理仅适用于某个项目的上下文或指令。项目设置包括：

* 项目上下文；
* 有序的自定义指令；以及
* 新任务首条消息自动附加的 Skills。

项目指令比个人指令更具针对性。更改会被新任务捕获，不会改写已有的对话。

## 不应存储的内容

不要在个人或项目指令中放置密码、API key、access token、私钥或其他凭证。请使用已批准的连接和密钥管理流程。

关于项目级配置，请参阅 [Projects & Drive](https://docs.biomni.phylo.bio/features/projects-and-drive.md)。
