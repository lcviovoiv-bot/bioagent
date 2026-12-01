# A1 沙箱出口白名单代理（`a1-egress`）

**状态：草稿（未安装、未重启任何服务）。** 本页是运维唯一入口，一页读完就能
判断「为什么这么设计 / 怎么加白名单 / 怎么验证 / 出问题怎么回滚」。

| 文件 | 用途 |
|---|---|
| `services/biomni-worker/a1_sandbox_egress.py` | 代理本体（纯 stdlib，AF_UNIX 监听 + 域名白名单） |
| `services/biomni-worker/a1_sandbox_egress.env.example` | `/etc/biomni-worker/a1-egress.env` 模板（只有一个白名单追加变量） |
| `deploy/a1-kernel/a1-egress-proxy.service` | systemd 单元（`RuntimeDirectory=a1-egress`，socket 0660） |
| `tests/test_a1_sandbox_egress.py` | 策略表驱动 + 活体代理测试（39 例） |

---

## 1. 威胁模型

沙箱里跑的是 **不可信代码**（模型生成的 Python/R，可能是被投毒的 notebook）。
它能做的最坏事情之一就是「打电话回家」：

| 攻击 | 目标 | 本方案如何阻断 |
|---|---|---|
| SSRF 打云元数据 | `http://169.254.169.254/computeMetadata/v1/...` 偷 SA token | 沙箱内**无路由**（`--unshare-net`，内核级）+ 代理拒绝一切 IP 字面量 |
| 扫宿主私网 | `10/8`、`192.168/16`、`172.16/12`、`127.0.0.1:9200` | 同上；环回在沙箱内是自己的 netns，连宿主需要先有路由 |
| 内网横向 | `*.internal`、`*.cluster.local`、`*.local`、`localhost` | 代理拒绝元数据名与本地解析名 |
| 数据外泄 | 把数据 POST 到任意域名 / 任意端口 | 域名白名单 + 端口白名单（只 443/80）+ 后缀点边界匹配 |
| 走奇怪端口隧道 | 22/3306/6379/9200/2375/6443 | 端口白名单 |
| DNS rebinding 绕过域名白名单 | 白名单域名解析到 `127.0.0.1` / 私网 | **未做 IP 校验**（见 §5 已知缺口），但 DNS 由代理侧解析、沙箱侧无解析器 |

链路：

```
沙箱（bwrap --unshare-net, 无路由）
  └─ 客户端 curl/requests/R-libcurl/urllib
       └─ http_proxy=http://127.0.0.1:3128        ← 沙箱自己的 netns 内
            └─ a1_sandbox_payload.py 的 relay（TCP→UDS）
                 └─ /run/a1-egress/proxy.sock     ← 本模块
                      └─ 白名单校验 → 代理侧 DNS → 直连 443/80
```

关键点：**白名单判定在沙箱外**。沙箱内改 `http_proxy`、改 hosts、注入
`NO_PROXY` 都没用——它没有第二条路可走。

## 2. 为什么 `--unshare-net` + 代理，而不是 iptables

* **iptables 是「允许列表写在宿主上，沙箱仍有路由」**：沙箱有一个真实网卡，
  规则写错/规则被 flush/Docker 起个新 bridge，都可能绕过。`--unshare-net`
  是**内核层面没有网卡**，攻击者无法通过与规则竞态来获得路由。
* **可解释、可测试**：代理的策略函数 `is_allowed()` 是纯函数（零 IO、零 DNS），
  37 条用例离线跑完；iptables 规则只能靠端到端碰运气。
* **故障方向安全**：代理挂了/单元停了 → 沙箱直接断网（fail-closed）。
  iptables 链被清空 → 沙箱直连（fail-open）。
* **有审计**：每次拒绝在 journal 里留 `host:port + reason`（不记请求内容）。
* 代价：客户端必须认 `http_proxy`（curl/requests/R libcurl/urllib 都认），
  `https` 必须走 `CONNECT`，且代理不做 TLS MITM——这是刻意的：不解密就看不到
  凭据，也就不会误记。

## 3. 策略（`is_allowed`）

| 规则 | 例子（均拒绝） |
|---|---|
| 归一化：strip / 小写 / 去掉**一个**尾部点 | `"  REST.KEGG.JP  "` → 放行 |
| 长度 ≤ 253，拒绝 `\x00`/空白/引号/`@`/`/`/`\`/`:` | `rest.kegg.jp/evil`、`user@x`、`rest.kegg.jp\x00` |
| **拒绝一切 IP 字面量** | `169.254.169.254`、`127.0.0.1`、`10.1.2.3`、`[::1]`、`fe80::1`、`0x7f.1`、`2130706433`、`0177.0.0.1` |
| 拒绝元数据/本地名 | `metadata`、`metadata.google.internal`、`*.internal`、`*.local`、`localhost`、`*.localhost`、`*.localdomain`、`*.cluster.local`、`instance-data`、`*.ec2.internal` |
| 拒绝无点主机名 | `kegg` |
| 端口白名单 `{443, 80}` | `:22`、`:3306`、`:6379`、`:9200`、`:2375`、`:6443` |
| 后缀匹配带点边界 | 放行 `rest.kegg.jp`；拒绝 `evil.kegg.jp`、`xkegg.jp`、`kegg.jp.attacker.com`、`kegg.jp.attacker.com` 类的 `rest.kegg.jp.attacker.com` |

「一条规则封掉全部 IP」比逐条写死网段更抗演进：网段会新增，非常规进制、
IPv4-mapped IPv6、`[v6]` 括号形式都会被同一条规则拦下。

默认白名单 15 条：`rest.kegg.jp`、`www.kegg.jp`、`genome.jp`、
`eutils.ncbi.nlm.nih.gov`、`www.ncbi.nlm.nih.gov`、`ftp.ncbi.nlm.nih.gov`、
`api.fda.gov`、`rest.ensembl.org`、`rest.uniprot.org`、`www.ebi.ac.uk`、
`ftp.ebi.ac.uk`、`alphafold.ebi.ac.uk`、`api.crossref.org`、`files.rcsb.org`、
`search.rcsb.org`。

**加白名单**（唯一支持的方式，改代码以外）：

```bash
# /etc/biomni-worker/a1-egress.env
A1_EGRESS_ALLOWLIST=my.new.host,another.example.org
systemctl restart a1-egress-proxy
journalctl -u a1-egress-proxy -n 20 | grep -E 'a1-egress (bound|ignore)'
```

条目是**追加**，不覆盖默认表。非法条目会被忽略并打警告
（`a1-egress ignore invalid allowlist entry=...`）——加了不生效先看这条。

## 4. 安装与验证

### 安装（运维动作，本分支未执行）

```bash
install -m 755 services/biomni-worker/a1_sandbox_egress.py \
        /opt/biomni/a1-kernel-prototype/app/
install -m 644 deploy/a1-kernel/a1-egress-proxy.service /etc/systemd/system/
install -m 600 services/biomni-worker/a1_sandbox_egress.env.example \
        /etc/biomni-worker/a1-egress.env          # 可选
systemctl daemon-reload
systemctl enable --now a1-egress-proxy.service
```

`a1-kernel.service` 的 `Group=` 必须与代理单元一致（都是 `ubuntu`）：`/run/a1-egress`
属主是代理单元的 `User:Group`、目录 0750、socket 0660，组不一致 kernel 侧会 EACCES。

### 验证

```bash
# 1) 代理自身健康（退出码 0 = listening）
/opt/biomni/a1-kernel-prototype/venv/bin/python \
  /opt/biomni/a1-kernel-prototype/app/a1_sandbox_egress.py \
  --socket /run/a1-egress/proxy.sock --health
# {"status": "listening", "allowlist": 15, "connections": 0, "denied": 0, "allowed": 0}

# 2) socket 权限
ls -l /run/a1-egress/proxy.sock        # srw-rw---- ubuntu ubuntu

# 3) 从沙箱里探针（在内核执行器跑一次，确认只有白名单可通）
getent hosts rest.kegg.jp              # 沙箱内无解析器：预期失败（DNS 在代理侧）
curl -sS -o /dev/null -w '%{http_code}\n' https://rest.kegg.jp/list/pathway   # 200
curl -sS -m 5 http://169.254.169.254/  ; echo "exit=$?"                        # 403 / 拒
curl -sS -m 5 https://example.com/     ; echo "exit=$?"                        # 403 / 拒
```

期望：白名单域名 200；元数据与任意域名立刻 403（journal 有对应
`a1-egress reject ... reason=denied_ip_literal|denied_not_allowlisted`）。

### 回滚（零出口，不静默降级）

```bash
systemctl stop a1-egress-proxy          # 沙箱立即断网（fail-closed）
# 想让沙箱彻底没有出网能力（连代理都不给挂）：
#   /etc/biomni-worker/a1-kernel.env 里设 BIOMNI_A1_KERNEL_SANDBOX_NET=none
systemctl restart a1-kernel
```

`BIOMNI_A1_KERNEL_SANDBOX_NET=none` 时 kernel 不挂载该 socket、沙箱保持
`--unshare-net`：**没有任何降级到宿主网络的路径**。若需要「恢复成改造前的
行为」，那是显式操作（改 kernel env + 重启），不会自动发生。

## 5. 已知缺口（诚实清单）

1. **DNS rebinding 未防**：代理侧解析域名，若白名单域名的权威 DNS 被攻陷/
   被投毒，可能解析到私网 IP，代理会照样连过去。缓解：沙箱内无解析器，攻击者
   不能自己发起「先解析再连 IP」；但要彻底闭合，需要在 `_open_upstream` 里对
   解析结果做 IP 校验（拒绝私网/环回/链路本地），当前**未做**。
2. **绝对 URI 形态是「单请求单连接」**：代理不解析响应帧，发完一个请求后
   `Connection: close` 并关连接；客户端的 keep-alive 会退化成每请求一条连接。
   HTTPS 走 CONNECT，不受影响（隧道内是长连接）。
3. **单连接字节数不设硬上限**：只按 64 KiB 分块转发 + `idle_timeout` 兜底。
   大文件下载/上传会一直占一个线程名额（受 `max_connections=32` 约束）。
4. **不检查响应内容**：不做 DLP、不拦「把数据 POST 到白名单域名」。白名单域名
   本身就是信任边界（这些是公共生物信息库，`api.crossref.org` 之类仍是可写面）。
5. **审计粒度粗**：只记 `host:port + reason`，不记请求头/请求体（这是刻意：
   避免日志成为凭据泄露源），因此无法事后精确定位「哪段代码访问了什么」。
6. **健康探针是 socket 上的明文 token**（`A1-EGRESS-HEALTH/1`）：能连上 0660
   socket 的同组进程本来就能用代理，不额外扩大权限面；但它会返回计数，
   不要把它暴露到非受信路径上。

## 6. 测试

```bash
python -B -m unittest discover -s tests -p "test_a1_sandbox_egress.py" -v
```

* 策略表 79 条断言 / 39 个用例，纯内存零 IO。
* 活体代理用 `socket.socketpair()` + 注入 `connector`，**不 DNS、不出网**。
* AF_UNIX 专属用例（`chmod 0660`、活 socket 占用、残留 socket、真实 `--health`）
  在没有 `socket.AF_UNIX` 的平台上自动 skip，需在 Linux 上跑一遍。
