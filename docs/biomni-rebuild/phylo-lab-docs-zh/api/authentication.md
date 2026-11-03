# Authentication

> 创建 API key 并对 Phylo API 请求进行认证

## 套餐与计费

要使用 API，您的工作区必须使用 Pro 或 Team 套餐。

API 用量仅从工作区的预付费余额中扣除，不会使用每日的 credit 额度。
如需充值，请在 [Biomni Lab](https://biomni.phylo.bio) 中打开 **Settings → Billing**。
如果预付费余额为空，API 将拒绝启动工作的请求，并返回 `400` 错误，
错误码为 `payment_required`。

## 创建 API key

每个 key 在其创建时所在的工作区内生效，拥有您在该工作区中的权限。

1. 在 [Biomni Lab](https://biomni.phylo.bio) 中，打开 **Settings → API Keys**。
2. 点击 **Create key**，为其命名（例如 `Batch analysis pipeline`），
   并可选择设置过期时间。

> [!WARNING]
>
> 请像对待密码一样妥善保管您的 API key。任何持有该 key 的人都可以
> 在该工作区内以您的身份执行操作。

## Base URL

自助服务平台使用以下地址：

```
https://api.phylo.bio/v1
```

如果您是 Enterprise 客户，请联系您的 Phylo 代表获取 API base URL。

## 对请求进行认证

将 key 作为 **bearer token** 通过 `Authorization` header 发送：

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

## 吊销 key

在 **Settings → API Keys** 中点击 **Revoke** 可立即永久禁用某个 key。

key 可以设置过期时间。过期的 key 将自动失效。

## 后续步骤

> [card] [快速开始](https://docs.biomni.phylo.bio/api/quickstart.md)
>
> Key → project → task → results，端到端流程。

> [card] [错误处理](https://docs.biomni.phylo.bio/api/errors.md)
>
> 状态码、错误处理与重试。
