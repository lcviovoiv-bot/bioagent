> ## 文档索引
> 获取完整文档索引：https://bioagent.cloud/docs/llms.txt
> 在开始浏览之前，可先用该文件发现所有可用页面。

# 构建 Python 客户端

在官方 Python SDK 推出之前，如果你想用 Python 库而不是直接与 API 交互，可以使用本配方获得 Phylo API 的基础 Python SDK。

## 前置条件

* [一个 API 密钥](https://bioagent.cloud/docs/api/authentication.md)
* Python 3.10 或更高版本，并安装 `requests` 包

安装 `requests`，然后设置 API 密钥：

```bash theme={null}
python -m pip install requests
export PHYLO_API_KEY="<your-api-key>"
```

要使用其他 API 基础 URL，请设置 `PHYLO_BASE_URL` 环境变量。

## 本配方中的函数

* `create_project()`：创建一个项目。
* `list_projects()`：列出 API 密钥所属工作区中的项目。
* `create_task()`：默认以 `max` 档位与 Auto 模式创建任务，可选传入初始消息。
* `upload_file()`：上传文件。
* `send_message()`：向任务发送消息，并可附带文件。
* `get_task()`：获取任务当前状态与元数据。
* `wait_for_task()`：轮询直到任务完成、失败或被取消。
* `get_all_messages()`：获取任务中的全部消息，包括智能体的工具调用与结果。
* `download_results()`：下载已完成任务的所有结果文件。

## 创建客户端

复制此文件并保存为 `phylo_client.py`：

```python phylo_client.py theme={null}
import json
import mimetypes
import os
import time
from pathlib import Path, PurePosixPath

import requests


PHYLO_BASE_URL = os.getenv("PHYLO_BASE_URL", "https://api.phylo.bio/v1")
REQUEST_TIMEOUT_SECONDS = 60
POLL_INTERVAL_SECONDS = 15
TASK_TIMEOUT_SECONDS = 24 * 60 * 60
TERMINAL_TASK_STATUSES = {"completed", "failed", "cancelled"}
MESSAGE_PAGE_LIMIT = 500
MAX_MESSAGE_PAGES = 1000


class PhyloClient:
    def __init__(self, api_key=None, api_base=None):
        self.api_base = (api_base or PHYLO_BASE_URL).rstrip("/")
        self.session = requests.Session()
        self.session.headers["Authorization"] = (
            f"Bearer {api_key or os.environ['PHYLO_API_KEY']}"
        )

    def _request(self, method, path, **kwargs):
        response = self.session.request(
            method,
            f"{self.api_base}{path}",
            timeout=REQUEST_TIMEOUT_SECONDS,
            **kwargs,
        )
        response.raise_for_status()
        return response.json() if response.content else {}

    def list_projects(self):
        return self._request("GET", "/projects")

    def create_project(self, title, description=None):
        body = {"title": title}
        if description is not None:
            body["description"] = description
        return self._request("POST", "/projects", json=body)

    def create_task(
        self,
        project_id,
        title=None,
        initial_messages=None,
        model="max",
        auto_mode=True,
        disable_fallbacks=False,
    ):
        body = {
            "project_id": project_id,
            "auto_mode": auto_mode,
            "disable_fallbacks": disable_fallbacks,
        }
        if title is not None:
            body["title"] = title
        if initial_messages is not None:
            body["initial_messages"] = initial_messages
        if model is not None:
            body["model"] = model
        return self._request("POST", "/experimental/tasks", json=body)

    def upload_file(self, project_id, path, mime_type=None):
        path = Path(path)
        mime_type = (
            mime_type
            or mimetypes.guess_type(path.name)[0]
            or "application/octet-stream"
        )
        intent = self._request(
            "POST",
            "/experimental/files",
            json={
                "project_id": project_id,
                "filename": path.name,
                "size_bytes": path.stat().st_size,
                "mime_type": mime_type,
            },
        )
        if intent["upload_type"] != "single":
            raise RuntimeError("This client only handles single-part uploads.")

        with path.open("rb") as file_handle:
            upload = requests.post(
                intent["upload_url"],
                data=intent["fields"],
                files={"file": (path.name, file_handle, mime_type)},
                timeout=REQUEST_TIMEOUT_SECONDS,
            )
        upload.raise_for_status()

        self._request(
            "POST",
            f"/experimental/files/{intent['file_id']}/finalize",
            json={},
        )
        return intent["file_id"]

    def send_message(self, task_id, content, file_ids=None):
        return self._request(
            "POST",
            f"/experimental/tasks/{task_id}/messages",
            json={"content": content, "file_ids": file_ids or []},
        )

    def get_task(self, task_id):
        return self._request("GET", f"/experimental/tasks/{task_id}")

    def wait_for_task(
        self,
        task_id,
        timeout_seconds=TASK_TIMEOUT_SECONDS,
        poll_interval_seconds=POLL_INTERVAL_SECONDS,
    ):
        deadline = time.monotonic() + timeout_seconds
        while time.monotonic() < deadline:
            task = self.get_task(task_id)
            status = task["status"]
            print(f"Task status: {status}")
            if status in TERMINAL_TASK_STATUSES:
                if status != "completed":
                    raise RuntimeError(f"Task ended with status: {status}")
                return task
            time.sleep(poll_interval_seconds)
        raise TimeoutError(f"Task did not finish within {timeout_seconds} seconds")

    def get_all_messages(
        self,
        task_id,
        page_limit=MESSAGE_PAGE_LIMIT,
        max_pages=MAX_MESSAGE_PAGES,
    ):
        messages = []
        before_id = None
        for _ in range(max_pages):
            params = {"limit": page_limit}
            if before_id is not None:
                params["before_id"] = before_id
            page = self._request(
                "GET",
                f"/experimental/tasks/{task_id}/messages",
                params=params,
            )
            messages = page["data"] + messages
            if not page["has_more"]:
                return messages
            before_id = page["first_id"]
        raise RuntimeError(f"Task has more than {max_pages} pages of messages.")

    def download_results(self, task_id, output_directory):
        output_directory = Path(output_directory).resolve()
        output_directory.mkdir(parents=True, exist_ok=True)

        after_id = None
        downloaded_count = 0
        while True:
            params = {"with_urls": "true"}
            if after_id is not None:
                params["after_id"] = after_id
            page = self._request(
                "GET",
                f"/experimental/tasks/{task_id}/results",
                params=params,
            )

            for result in page["data"]:
                name = result["name"]
                relative_path = PurePosixPath(name)
                if (
                    not relative_path.parts
                    or relative_path.is_absolute()
                    or ".." in relative_path.parts
                    or "\\" in name
                ):
                    raise ValueError(f"Unsafe result path: {name}")

                output_path = output_directory.joinpath(*relative_path.parts)
                output_path.parent.mkdir(parents=True, exist_ok=True)
                if output_directory not in output_path.resolve().parents:
                    raise ValueError(f"Unsafe result path: {name}")
                if output_path.exists():
                    raise FileExistsError(f"Result path already exists: {output_path}")

                response = requests.get(
                    result["download_url"],
                    timeout=REQUEST_TIMEOUT_SECONDS,
                )
                response.raise_for_status()
                output_path.write_bytes(response.content)
                downloaded_count += 1
                print(f"Downloaded: {output_path}")

            if not page["has_more"]:
                break
            after_id = page["last_id"]

        if downloaded_count == 0:
            raise RuntimeError("The task completed without result files.")

        return output_directory


if __name__ == "__main__":
    print(json.dumps(PhyloClient().list_projects(), indent=2))
```

运行它，通过列出你的项目来验证 API 密钥：

```bash theme={null}
python phylo_client.py
```

要导入它，请把 `phylo_client.py` 放在脚本旁边：

```python theme={null}
# some-directory/
# ├── phylo_client.py
# └── analysis.py  # The file where you're importing phylo_client

from phylo_client import PhyloClient

phylo = PhyloClient()
project = phylo.create_project(title="My API project")
print(project["id"])
```

本文档基于 [Mintlify](https://mintlify.com) 构建并托管，Mintlify 是一个面向开发者的文档平台。
