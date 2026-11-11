> ## 文档索引
> 获取完整文档索引：https://bioagent.cloud/docs/llms.txt
> 在开始浏览之前，可先用该文件发现所有可用页面。

# 认证

> 创建 API 密钥，并为发往 Phylo API 的请求完成认证

## 套餐与计费

要使用 API，你的工作区必须处于 Pro 或 Team 套餐。

API 用量只消耗工作区的预付余额，不使用每日额度。要充值，请在 [BioAgent](https://bioagent.cloud) 中打开 **设置 → 计费**。如果预付余额为空，API 会拒绝会开始工作的请求，并返回 `400` 错误，`code` 为 `payment_required`。

## 创建 API 密钥

密钥在创建它的工作区内生效，并拥有你在该工作区中的权限。

1. 在 [BioAgent](https://bioagent.cloud) 中打开 **设置 → API 密钥**。
2. 点击 **创建密钥**，给它取一个名称（例如 `Batch analysis pipeline`），并可选设置过期时间。

> [!WARNING]
>
> 请像对待密码一样对待 API 密钥。任何持有它的人都可以在该工作区内以你的身份行事。

## 基础 URL

对于自助平台，请使用：

```
https://api.phylo.bio/v1
```

如果你是企业客户，请联系你的 Phylo 代表获取 API 基础 URL。

## 认证请求

在 `Authorization` 头中以 **bearer token** 的形式发送密钥：

```bash curl theme={null}
curl https://api.phylo.bio/v1/projects \
  -H "Authorization: Bearer $PHYLO_API_KEY"
```

```python Python theme={null}
import os, requests

BASE = "https://api.phylo.bio/v1"
headers = {"Authorization": f"Bearer {os.environ['PHYLO_API_KEY']}"}

resp = requests.get(f"{BASE}/projects", headers=headers)
resp.raise_for_status()
print(resp.json())
```

## 吊销密钥

在 **设置 → API 密钥** 中，**吊销** 会立即且永久地禁用密钥。

密钥可以设置过期时间。过期的密钥会自动停止工作。

## 下一步

> [card] [快速开始](https://bioagent.cloud/docs/api/quickstart.md)
>
> 从密钥到项目、任务、结果，端到端走一遍。

> [card] [错误](https://bioagent.cloud/docs/api/errors.md)
>
> 状态码、错误处理与重试。
本文档基于 [Mintlify](https://mintlify.com) 构建并托管，Mintlify 是一个面向开发者的文档平台。
