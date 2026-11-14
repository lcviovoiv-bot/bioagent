# A1 沙箱 worker 部署与验收（2026-11-04）

> 适用：GCP `biomni-a1`（项目 `biogenius-preprod`、`asia-east1-c`），受审沙箱策略 `bwrap-cgroup-v2-deny-v1`。
> 本文记录**实际踩过的三个坑**与一次成功验收，供重建时直接照做。

## 1. 服务拓扑

| 项 | 值 |
|---|---|
| 主机 | `biomni-a1` / `35.201.147.195` |
| 服务 | `biomni-rpc.service`（User=ubuntu，监听 127.0.0.1:8765，nginx 终结 TLS 于 :8443） |
| 单元 | `/etc/systemd/system/biomni-rpc.service` + drop-in `/etc/systemd/system/biomni-rpc.service.d/` |
| 启动包装 | `/usr/local/sbin/biomni-rpc-exec.sh` |
| 环境 | `/etc/biomni-worker/rpc.env`、`/etc/biomni-worker/secrets.env` |
| 沙箱运行时 | `/home/ubuntu/miniconda3/envs/biomni_e1` |
| 地址变更 | 2026-11 起该主机从 `34.80.31.64` 迁到 `35.201.147.195`；旧地址已不可达，勿再用作探活依据 |

关键 env（`rpc.env`）：

```text
BIOMNI_SANDBOX_POLICY=bwrap-cgroup-v2-deny-v1
BIOMNI_EGRESS_POLICY=deny-all-v1
BIOGENIUS_A1_ENABLED=1
BIOMNI_SANDBOX_CGROUP_ROOT=<由 exec 脚本注入>=$CG/sandbox
```

## 2. 三个必须照做的修复

### 2.1 systemd 控制器委派

cgroup v2 下 worker 要自己建子 cgroup 放 bwrap 进程，单元必须有：

```ini
Delegate=cpu memory pids
```

不要写 `DelegateControllers=...`——systemd 249 不认这个指令，会被忽略并留下误导性配置。
也不要试图在 `ExecStartPre` 里 `echo +cpu > cgroup.subtree_control`：子 shell 里 `echo` 写 cgroup 会报 `I/O error`。

### 2.2 沙箱根必须在服务自己的 cgroup 子树里

Ubuntu 默认启用 `nsdelegate`，进程只能管理自身 cgroup 命名空间根以下的子树。把沙箱根放在 `/sys/fs/cgroup/biomni-sandbox`（服务子树之外）会失败：

```text
sandbox_cgroup_membership_failed   # mkdir/写入 cgroup.procs 被拒
```

正确做法由 `biomni-rpc-exec.sh` 完成：

1. `$$` 写入 `$CG/init/cgroup.procs`，腾空父节点（cgroup v2 "no internal process" 规则）；
2. 在 `$CG` 上打开 `+cpu +memory +pids`；
3. `export BIOMNI_SANDBOX_CGROUP_ROOT="$CG/sandbox"` 后 exec 服务进程。

### 2.3 沙箱运行时必须装 biopython

`upstream/biomni/biomni/tool/molecular_biology.py` 顶部 `from Bio import Entrez, Restriction, SeqIO`。
`biomni_e1` 环境默认**没有 biopython**，子进程直接 `ModuleNotFoundError` 退出 2，被后端统一包成：

```text
sandbox_tool_failed
```

服务随即重启循环，日志里看不到真实原因（stderr 被丢弃）。修复：

```bash
/home/ubuntu/miniconda3/envs/biomni_e1/bin/python3.11 -m pip install biopython
# 验证
/home/ubuntu/miniconda3/envs/biomni_e1/bin/python3.11 -c "import Bio; print(Bio.__version__)"   # 1.88
sudo systemctl restart biomni-rpc
systemctl is-active biomni-rpc   # active
```

## 3. 验收

### 3.1 健康检查

```bash
# A1 本机
curl -s -k https://127.0.0.1:8443/healthz          # {"status":"ok"}
# 腾讯云产机（防火墙只放行产机出口 IP）
curl -sS --cacert /opt/biogenius/certs/biomni-a1-8443-ca.pem \
  https://35.201.147.195:8443/healthz                # {"status":"ok"} 200
```

### 3.2 一次真实受审工具执行（pcr_simple）

参数契约由 `reviewed_tool.py::_validate_pcr_simple` 固定为
`{sequence, forward_primer, reverse_primer[, circular]}`，多一个少一个都会 `reviewed_arguments_invalid` → `sandbox_tool_failed`。

```bash
TOKEN=$(sudo grep -E '^BIOMNI_RPC_TOKEN=' /etc/biomni-worker/secrets.env | cut -d= -f2-)
RID=$(cat /proc/sys/kernel/random/uuid)
HASH=$(printf 'seed' | sha256sum | cut -d' ' -f1)
ARGS='{"sequence":"CCCCACGTACGTAAAAGGGGTTTT","forward_primer":"ACGTACGT","reverse_primer":"TTTT","circular":false}'
BODY=$(printf '{"runId":"%s","revision":1,"inputHash":"%s","budget":{"cpuSeconds":6,"memoryMb":192,"maxToolCalls":1},"plan":{"planId":"plan-a1-acceptance","pipelineId":"molbio-clone-v1","params":{"execution":"reviewed-upstream-tool","reviewedTool":"pcr_simple","biomniArgs":%s}}}' "$RID" "$HASH" "$ARGS")
curl -s -k -X POST http://127.0.0.1:8765/v1/approved-runs/execute \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $RID:1" -d "$BODY"
```

2026-11-04 实测回执（HTTP 200）：

```json
{"status":"completed","completed":true,"artifacts":[],
 "text":"{\"tool\":\"pcr_simple\",\"result\":{\"success\":true,\"products\":[…\"size\":20…]},
   \"provenance\":{\"source\":\"upstream/biomni/biomni/tool/molecular_biology.py\",
     \"sourceSha256\":\"de47e1dc…\",\"implementationAstHash\":\"273d3f8f…\",
     \"biopythonVersion\":\"1.88\",\"execution\":\"reviewed-upstream-function-child\"}}"}
```

`status=completed` + `provenance.biopythonVersion=1.88` + `execution=reviewed-upstream-function-child`
即证明：请求确实在 bwrap + 独立 cgroup 的沙箱里执行了受审函数，而不是在宿主进程内跑。

## 4. 排障顺序（照这个顺序查，别跳）

1. `systemctl is-active biomni-rpc` → 不是 active 就看 `journalctl -u biomni-rpc -n 20`；
2. 报 `sandbox_cgroup_*` → 查 §2.1/§2.2 的委派与沙箱根；
3. 报 `sandbox_tool_failed` → 几乎都是沙箱内依赖问题，按 §2.3 逐个验 `Bio / pandas / requests / bs4`；
4. 报 `reviewed_arguments_invalid`（被包成 `sandbox_tool_failed`）→ 对照 §3.2 的参数契约。

> 注：`sandbox_tool_failed` 会吞掉子进程 stderr，定位时可直接按 `_mount_command` 的同一组 bwrap 参数手工复现，把 stderr 打出来。
