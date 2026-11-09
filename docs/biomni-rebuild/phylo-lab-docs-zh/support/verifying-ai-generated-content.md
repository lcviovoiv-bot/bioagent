> 本页中文译文暂未完成，以下为英文原文。

> ## Documentation Index
> Fetch the complete documentation index at: https://bioagent.cloud/docs/llms.txt
> Use this file to discover all available pages before exploring further.

# Verifying AI-Generated Content

> How to check whether content came from BioAgent, using free tools

BioAgent is an AI system. Its responses, reports, figures, and code are generated
by AI models. On deployments that enable EU AI Act transparency controls,
BioAgent also marks this output in machine-readable ways. This page explains
those markers and how anyone can check for them, free of charge.

> [!NOTE]
>
> These markers are enabled per deployment. If you are unsure whether your
> workspace has them, ask your administrator or
> [contact support](https://bioagent.cloud/docs/support/customer-support.md).

## What BioAgent marks

| Where the content is | Marker | How to check |
| - | - | - |
| Results copied to My Drive or a Project Drive, and images BioAgent generates | Object metadata `ai-generated: true` and `generator: bioagent`, plus `task-id` and `model-id` where known | The response headers when downloading the file from BioAgent: `x-amz-meta-ai-generated`, `x-amz-meta-generator` |
| Results downloaded as a ZIP | Response headers `X-AI-Generated: true` and `X-AI-Generator: bioagent` | Your browser's network inspector while downloading |
| Messages and result listings from the BioAgent API and MCP server | An `ai_disclosure` object: `{"is_ai_generated": true, "generator": "bioagent", ...}` | Read the field in the JSON response. See the [API quickstart](https://bioagent.cloud/docs/api/quickstart.md). |
| Shared session links | A top-level `ai_disclosure` object on the replay payload (no task or model identifiers) | Read the field in the JSON response |
| Generated images | C2PA Content Credentials embedded by the image model provider, which BioAgent stores unchanged | [Content Credentials Verify](https://contentcredentials.org/verify) or `c2patool <file>` |
| Text written by Claude models | An imperceptible watermark applied by Anthropic | Anthropic has announced a detection tool but has not released it publicly yet |

## Checking a download

The labels are HTTP response headers, so check them while downloading from
BioAgent. For a file download link, this fetches the file (GET), prints the
headers, and discards the body:

```bash theme={null}
# Replace the URL with a download link from BioAgent.
curl -s -D - -o /dev/null "<download-url>" | grep -i -E "x-amz-meta-ai-generated|x-ai-generated|x-amz-meta-generator"
```

For a ZIP downloaded while signed in, use your browser's network inspector and
look at the download request's response headers.

For an image, upload it to [contentcredentials.org/verify](https://contentcredentials.org/verify)
or run the open-source [`c2patool`](https://github.com/contentauth/c2pa-rs/tree/main/cli):

```bash theme={null}
c2patool figure.png
```

## Limits

* File labels and download headers exist only on the response from BioAgent.
  They are not written into the file, so a saved copy, even an unchanged one,
  does not carry them.
* Marks embedded in the content (C2PA in images, text watermarks) travel with
  it, but re-saving, converting, screenshotting, or copying text into another
  document can remove them.
* Text watermarks may not survive heavy editing, paraphrasing, or translation.
  A missing marker does not prove that content was written by a person.
* Files you upload yourself are never marked.


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.
