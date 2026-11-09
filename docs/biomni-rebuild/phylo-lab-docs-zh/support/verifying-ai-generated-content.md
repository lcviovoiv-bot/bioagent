> ## 文档索引
> 获取完整文档索引：https://bioagent.cloud/docs/llms.txt
> 在开始浏览之前，可先用该文件发现所有可用页面。

# 核验 AI 生成内容

> 如何用免费工具检查内容是否来自 BioAgent

BioAgent 是 AI 系统。它的回答、报告、图表与代码由 AI 模型生成。在启用 EU AI Act 透明度控制的部署中，BioAgent 还会以机器可读的方式标记这些输出。本页说明这些标记，以及任何人如何免费检查它们。

> [!NOTE]
>
> 这些标记按部署启用。如果不确定你的工作区是否启用了它们，请询问管理员或[联系支持](https://bioagent.cloud/docs/support/customer-support.md)。

## BioAgent 标记什么

| 内容所在位置 | 标记 | 如何检查 |
| - | - | - |
| 复制到「我的云盘」或项目云盘的结果，以及 BioAgent 生成的图片 | 对象元数据 `ai-generated: true` 与 `generator: bioagent`，以及已知时的 `task-id` 与 `model-id` | 从 BioAgent 下载文件时的响应头：`x-amz-meta-ai-generated`、`x-amz-meta-generator` |
| 以 ZIP 下载的结果 | 响应头 `X-AI-Generated: true` 与 `X-AI-Generator: bioagent` | 下载时查看浏览器的网络检查器 |
| BioAgent API 与 MCP 服务器返回的消息与结果列表 | 一个 `ai_disclosure` 对象：`{"is_ai_generated": true, "generator": "bioagent", ...}` | 读取 JSON 响应中的字段。见[API 快速开始](https://bioagent.cloud/docs/api/quickstart.md)。 |
| 共享会话链接 | 重放载荷上的顶层 `ai_disclosure` 对象（不含任务或模型标识符） | 读取 JSON 响应中的字段 |
| 生成的图片 | 图像模型提供方嵌入的 C2PA Content Credentials，BioAgent 原样保存 | [Content Credentials Verify](https://contentcredentials.org/verify) 或 `c2patool <file>` |
| Claude 模型撰写的文本 | Anthropic 施加的不可见水印 | Anthropic 已宣布检测工具，但尚未公开发布 |

## 检查一次下载

这些标记是 HTTP 响应头，因此请在从 BioAgent 下载时检查。对于文件下载链接，下面的命令会发起 GET 下载、打印响应头并丢弃响应体：

```bash theme={null}
# 把 URL 替换为 BioAgent 的下载链接。
curl -s -D - -o /dev/null "<download-url>" | grep -i -E "x-amz-meta-ai-generated|x-ai-generated|x-amz-meta-generator"
```

对于登录状态下下载的 ZIP，请使用浏览器的网络检查器查看下载请求的响应头。

对于图片，可将其上传到 [contentcredentials.org/verify](https://contentcredentials.org/verify)，或运行开源工具 [`c2patool`](https://github.com/contentauth/c2pa-rs/tree/main/cli)：

```bash theme={null}
c2patool figure.png
```

## 局限

* 文件标记与下载响应头只存在于 BioAgent 的响应中。它们不会写入文件，因此即使保存的副本未被修改，也不携带这些标记。
* 嵌入内容中的标记（图片中的 C2PA、文本水印）会随内容一起传播，但重新保存、转换、截图，或把文本复制到另一份文档中可能会移除它们。
* 文本水印可能无法在大量编辑、改写或翻译后保留。缺少标记并不能证明内容由人类撰写。
* 你自己上传的文件永远不会被标记。
本文档基于 [Mintlify](https://mintlify.com) 构建并托管，Mintlify 是一个面向开发者的文档平台。
