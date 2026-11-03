# 验证 AI 生成的内容

> 如何使用免费工具检查内容是否来自 Biomni

Biomni 是一个 AI 系统。其回复、报告、图表和代码均由 AI 模型生成。在启用了 EU AI Act 透明度控制的部署中，Biomni 还会以机器可读的方式标记这些输出。本页说明这些标记以及任何人如何免费检查它们。

> [!NOTE]
>
> 这些标记按部署逐个启用。如果您不确定您的工作区是否启用了这些标记，请询问您的管理员或[联系支持](https://docs.biomni.phylo.bio/support/customer-support.md)。

## Biomni 标记的内容

| 内容位置 | 标记 | 检查方法 |
| - | - | - |
| 复制到 My Drive 或 Project Drive 的结果，以及 Biomni 生成的图像 | 对象元数据 `ai-generated: true` 和 `generator: biomni`，以及已知情况下的 `task-id` 和 `model-id` | 从 Biomni 下载文件时的响应头：`x-amz-meta-ai-generated`、`x-amz-meta-generator` |
| 作为 ZIP 下载的结果 | 响应头 `X-AI-Generated: true` 和 `X-AI-Generator: biomni` | 下载时使用浏览器的网络检查器 |
| 来自 Biomni API 和 MCP 服务器的消息及结果列表 | `ai_disclosure` 对象：`{"is_ai_generated": true, "generator": "biomni", ...}` | 读取 JSON 响应中的字段。参见 [API 快速入门](https://docs.biomni.phylo.bio/api/quickstart.md)。 |
| 共享的会话链接 | 回放载荷上的顶层 `ai_disclosure` 对象（不含任务或模型标识符） | 读取 JSON 响应中的字段 |
| 生成的图像 | 由图像模型提供商嵌入的 C2PA 内容凭证，Biomni 原样存储 | [Content Credentials Verify](https://contentcredentials.org/verify) 或 `c2patool <file>` |
| Claude 模型编写的文本 | Anthropic 应用的不可感知水印 | Anthropic 已宣布检测工具，但尚未公开发布 |

## 检查下载内容

这些标签是 HTTP 响应头，因此需要在从 Biomni 下载时检查。对于文件下载链接，以下命令会获取文件（GET），打印响应头，并丢弃正文：

```bash theme={null}
# Replace the URL with a download link from Biomni.
curl -s -D - -o /dev/null "<download-url>" | grep -i -E "x-amz-meta-ai-generated|x-ai-generated|x-amz-meta-generator"
```

对于登录后下载的 ZIP 文件，请使用浏览器的网络检查器查看下载请求的响应头。

对于图像，请上传至 [contentcredentials.org/verify](https://contentcredentials.org/verify) 或运行开源工具 [`c2patool`](https://github.com/contentauth/c2pa-rs/tree/main/cli)：

```bash theme={null}
c2patool figure.png
```

## 局限性

* 文件标签和下载头仅存在于 Biomni 的响应中。它们不会写入文件内部，因此保存的副本即使是未修改的，也不会携带这些标记。
* 嵌入内容中的标记（图像中的 C2PA、文本水印）会随内容一起传播，但重新保存、转换格式、截图或将文本复制到其他文档中可能会去除这些标记。
* 文本水印可能无法在大量编辑、改写或翻译后保留。缺少标记并不能证明内容是由人类编写的。
* 您自己上传的文件永远不会被标记。
