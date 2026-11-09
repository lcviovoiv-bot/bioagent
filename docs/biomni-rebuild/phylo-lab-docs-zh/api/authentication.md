> 本页中文译文暂未完成，以下为英文原文。

> ## Documentation Index
> Fetch the complete documentation index at: https://bioagent.cloud/docs/llms.txt
> Use this file to discover all available pages before exploring further.

# Authentication

> Create an API key and authenticate your requests to the Phylo API

## Plan and billing

To use the API, your workspace must be on a Pro or Team plan.

API usage draws only on your workspace's prepaid balance. It does not use your
daily credit allowance. To add funds, open **Settings → Billing** in
[BioAgent](https://bioagent.cloud). If the prepaid balance is empty, the API
refuses requests that start work and returns a `400` error with the code
`payment_required`.

## Create an API key

A key acts within the workspace it was created in, with your own permissions in
that workspace.

1. In [BioAgent](https://bioagent.cloud), open **Settings → API Keys**.
2. Click **Create key**, give it a name (e.g. `Batch analysis pipeline`), and
   optionally an expiration.

> [!WARNING]
>
> Treat your API key like a password. Anyone with it can act as you within that
> workspace.

## Base URL

For the self-serve platform, use:

```
https://api.phylo.bio/v1
```

If you're an Enterprise customer, contact your Phylo representative for your
API base URL.

## Authenticate a request

Send the key as a **bearer token** in the `Authorization` header:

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

## Revoke a key

From **Settings → API Keys**, **Revoke** disables a key immediately and
permanently.

Keys can carry an expiration. An expired key stops working automatically.

## Next steps

> [card] [Quickstart](https://bioagent.cloud/docs/api/quickstart.md)
>
> Key → project → task → results, end to end.

> [card] [Errors](https://bioagent.cloud/docs/api/errors.md)
>
> Status codes, error handling, and retries.


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.
