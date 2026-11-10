# A1 kernel 生产启用记录（2026-11-06）

## 拓扑

- Next 生产：Tencent bioagent.cloud（`1.117.65.211`）
- A1 kernel：GCP `biomni-a1` / `a1-kernel-proto.service`，`127.0.0.1:18796`
- 对外：GCP nginx `8443` 新增 `/v1/chat/a1/kernel/` -> `127.0.0.1:18796`
- 执行沙箱：GCP worker `127.0.0.1:18792` 的 `/v1/chat/a1/exec`，每轮独立 session

## 生产 env（Next）

```
BIOGENIUS_A1_KERNEL=upstream
BIOGENIUS_A1_KERNEL_URL=https://35.201.147.195:8443
BIOGENIUS_A1_KERNEL_TOKEN=<set>
BIOGENIUS_A1_KERNEL_TIMEOUT_MS=900000
NODE_EXTRA_CA_CERTS=/opt/biogenius/certs/biomni-a1-8443-ca.pem
```

> 2026-11-10 起 URL 改为静态地址 `35.201.147.195`（原 `34.80.31.64` 是临时外部 IP，实例重启后会变）。

## kernel env

```
BIOGENIUS_A1_KERNEL=upstream
BIOGENIUS_A1_KERNEL_UPSTREAM_ROOT=/opt/biogenius/app/upstream/biomni
BIOGENIUS_A1_KERNEL_WORK_DIR=/var/lib/biomni-kernel
BIOGENIUS_A1_KERNEL_EXECUTOR=http
BIOGENIUS_A1_KERNEL_HTTP_URL=http://127.0.0.1:18792
BIOMNI_A1_KERNEL_PROVIDER=deepseek
BIOMNI_A1_KERNEL_MAX_TOKENS=8192
```

真实模型来自 `/etc/biomni-worker/secrets.env` 的 `DEEPSEEK_API_KEY`；模型 `deepseek-chat`。

系统服务已 enable，开机自启；health：

```json
{"status":"ok","kernel":"upstream","mode":"biomni-a1-kernel-provider"}
```

## 生产实测（2026-11-06）

2+2：

```
event: a1  {"type":"solution","round":0,"text":"4"}
event: reply {"reply":"4"}
event: done
```

Python 执行：

```
execute: print(6*7)
observation: 42
solution: 42
done
```

说明：模型生成的代码经 worker HTTP executor 在 bwrap/cgroup 沙箱执行，不经 kernel 进程本地 subprocess。

## 变更（2026-11-06）

- `a1_kernel_adapter.py`：run_turn 支持注入真实 LLM；llm_trace 对 provider 安全。
- `a1_kernel_server.py`：ProviderKernelRunner、HttpExecutorFactory、DeepSeek ChatOpenAI。
- `a1_kernel_proto.service`：加载 secrets/chat/kernel env。
- nginx：新增 kernel 路由。

---

## 2026-11-10 停机恢复与迁移记录

### 事故与恢复

| 时间（CST） | 事件 |
|---|---|
| 15:20 前后 | GCP 计费账号 `01E347-8B5319-FA8714` 被关闭（免费试用到期），项目 `biogenius-preprod` 变为 `billingEnabled: false`，实例 `biomni-a1` 停机，8443 从腾讯生产与本机都不通；同机 3 个 CI runner 一并 offline |
| 18:27 | 计费恢复，实例 `RUNNING`，**外部 IP 由 `34.80.31.64` 变为 `35.201.147.195`** |
| 18:28 | 确认 8443 不通的原因是 IP 变化（防火墙只放行腾讯生产源地址，且旧证书 SAN 不含新 IP） |
| 18:31 | 把当前外部 IP 提升为静态地址 `biomni-a1-ip`（`asia-east1`，`IN_USE`） |
| 18:33 | 按新 IP 重签 TLS 证书并 reload nginx |
| 18:35 | 生产替换 CA、改 `BIOGENIUS_A1_KERNEL_URL`、重启 `biogenius`，应用侧 TLS 校验通过 |
| 18:39 | 发现 VM 内核代码仍是 11-09 旧版（不支持 A5-b 分块上传，>512 KiB 附件一律 422），部署 main 版本并重启 |
| 18:45 | 端到端验证通过（见下） |

### 现在的固定值

| 项 | 值 |
|---|---|
| 实例 | `biomni-a1`，`asia-east1-c`，`RUNNING` |
| 静态地址 | `biomni-a1-ip`，`asia-east1`，`35.201.147.195`（`IN_USE`） |
| 内网地址 | `10.140.0.2`（仅项目内可达） |
| 防火墙 | `allow-biomni-rpc-8443-from-tencent-prod`：`tcp:8443`，源 `1.117.65.211/32`，目标 tag `biomni-rpc` |
| TLS | `/etc/biomni-worker/tls/fullchain.pem`，`CN=35.201.147.195`，SAN `IP:35.201.147.195, DNS:localhost`，有效期至 2029-02-12 |
| 生产信任链 | `/opt/biogenius/certs/biomni-a1-8443-ca.pem`（自签证书本体，旧文件保留为 `.bak-<时间戳>`） |
| 内核代码 | main `3ccb7053` 的 5 个文件：`a1_kernel_server.py`、`a1_kernel_contract.py`、`a1_kernel_adapter.py`、`kernel_extensions.py`、`mcp_config.py`，部署在 `/opt/biogenius/a1-kernel-prototype/app/`，旧文件备份在 `backup-20261110-103915/` |
| 启动日志 | `inputMaxBytes: 67108864`（64 MiB） |

### 2026-11-10 验证证据

1. `GET /healthz` -> `{"status":"ok","kernel":"upstream","mode":"biomni-a1-kernel-provider"}`；
2. 回合 `2+2` -> `reply: "4"`；
3. 2.00 MiB 文件按 512 KiB 分 5 块 POST `/v1/chat/a1/kernel/input` -> 5 个 `200`，末块返回 `complete: true` 与整文件 sha256；
4. 带 `inputFiles: ["airway_rawcounts.csv"]` 的回合问文件大小 -> 回答 `2097181`，与上传字节数一致；文件落盘位置 `conversations/probe-size-20261110/biomni_data/data_lake/airway_rawcounts.csv`（2,097,181 字节）。

### 下次重启 / 换 IP 的检查清单

1. **先确认 IP**：`gcloud compute addresses describe biomni-a1-ip --region asia-east1`。已是静态地址，正常重启不会变；若被动过，用 `--addresses` 重新提升为静态，或把实例绑回该地址。
2. **IP 变了就重签证书**：

   ```bash
   sudo openssl req -x509 -newkey rsa:2048 -nodes -days 825 \
     -keyout /etc/biomni-worker/tls/privkey.pem.new \
     -out /etc/biomni-worker/tls/fullchain.pem.new \
     -subj "/CN=<新IP>" -addext "subjectAltName=IP:<新IP>,DNS:localhost"
   # 备份旧文件后替换，chown root:ubuntu、644/640，再 nginx -t && systemctl reload nginx
   ```

3. **同步生产信任链**：把新 `fullchain.pem` 拷到生产 `/opt/biogenius/certs/biomni-a1-8443-ca.pem`（先备份），并确认 `app/.env` 与 `biogenius.env` 里的 `NODE_EXTRA_CA_CERTS` 都指向它。
4. **改 URL 并重启**：`BIOGENIUS_A1_KERNEL_URL=https://<新IP>:8443` 写进 `/opt/biogenius/app/.env`，`systemctl restart biogenius`。
5. **内核代码与 main 对齐**：`services/biomni-worker/` 下上述 5 个 `.py` 拷到 `/opt/biogenius/a1-kernel-prototype/app/`，`rm -rf __pycache__`，`systemctl restart a1-kernel-proto`。旧版内核不接受分块上传，会让所有 >512 KiB 的附件 422。
6. **三连验证**：`/healthz`、`2+2` 回合、2 MiB 分块上传 + 带 `inputFiles` 的回合。

> 2026-11-10 这一次是热改生产 `.env` 与 CA（未走发布流程）；后续同类变更建议并入发布记录。
