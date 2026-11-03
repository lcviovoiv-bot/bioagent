# 自托管 Runner 诊断（2026-10-30）

## 当前注册

| id | name | 状态 | busy | labels |
|---|---|---|---|---|
| 40 | biogenius-win-runner-7 | online | false | self-hosted,Windows,X64 |
| 41 | biogenius-win-runner-8 | online | true | self-hosted,Windows,X64 |

已删除的离线/残留：

- `biogenius-linux-docker`（43）
- `biogenius-linux-docker-2`（44）
- `biogenius-linux-docker-3`（45）
- 旧 Windows runner 21/35/36/37/38/42

## 目录映射

| runner | 安装目录 | 工作目录 |
|---|---|---|
| runner7 | `E:\ResDomain\_ci\runner7` | `_work4` / `_work4\BioGenius\BioGenius` |
| runner8 | `E:\ResDomain\_ci\runner8` | `_work5` / `_work5\BioGenius\BioGenius` |

当前 listener：

- PID 2212：`_ci\runner7\bin\Runner.Listener.exe`
- PID 28944：`_ci\runner8\bin\Runner.Listener.exe`

两个身份、两个安装目录、两个工作目录，未共用。

## session conflict 定位

Linux Docker runner 首次注册后：

- 能注册、能建立 session
- 但替换容器/同名重注册时出现：
  - `A session for this runner already exists.`
  - `TaskAgentSessionConflictException: Error: Conflict`
  - runner 状态 `offline busy=true`，无法删除（“currently running a job”）

根因：

1. 同名 runner 的旧容器被删除时，GitHub 侧 session 仍占用。
2. 旧 runner 记录处于 `busy=true`，DELETE 被拒绝。
3. 重新注册同名 runner 复用身份，产生 session conflict。
4. 不是 Windows runner7/8 的冲突；Windows 侧无同名 listener。

处理：

- 停止旧容器
- 等 runner `offline` 且 `busy=false`
- 逐个 DELETE 43/44/45
- 只保留 runner7/8
- 后续 Linux runner 若重试，必须使用全新 name，不能复用同名

## 网络诊断

Windows 主机：

```text
DNS api.github.com -> 20.205.243.168
TCP 443 -> True
https://api.github.com -> 200
本地时间 -> 2026-10-30 13:16:59 +08:00
```

Linux Docker 容器：

- 直连 `https://api.github.com`：挂起
- 通过 `host.docker.internal:7890` 代理：挂起
- `--network host` + `127.0.0.1:7890`：挂起
- 拉取镜像可成功，说明 registry 可用，但 GitHub API/TLS 在容器网络下不稳定

结论：

- 主机网络、DNS、证书链、时间均正常
- 问题在 Docker Desktop Linux 容器到 GitHub 的 TLS/NAT/代理路径
- 不是 runner 标签或 YAML 问题

## 候选 SHA 检查

基线 `ae612e88`：

| workflow | run | 结果 |
|---|---|---|
| agent-guards | 41001549900 | Succeeded |
| public-brand | 41007311440 | Succeeded |
| sku-matrix | 41007485289 | 运行中 |
| ci | 未运行 | pending |
| biomni-integration | 41003799814 | queued；无可用 Linux runner |

## 替代方案

1. 独立 Linux 主机（推荐）
   - 标签：`self-hosted,Linux,X64,biogenius-linux`
   - 只跑一个身份/一个工作目录
   - 确认费用与授权后接入

2. GitHub-hosted Linux runner
   - 需修改 `biomni-integration.yml` 的 `runs-on`
   - 会产生费用，需用户明确授权

3. 本机 WSL/VM
   - 当前 `wsl -l -v` 调用未返回可用结果，未验证

## 边界

- Windows runner7/8 的会话正常
- Linux 容器网络问题未修复
- `biomni-integration` 仍无同 SHA 成功证据
- 排队、取消、本地通过均不替代远端成功
