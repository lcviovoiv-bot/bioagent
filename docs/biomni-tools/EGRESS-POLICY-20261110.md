# B2-4：worker 侧出网策略（域名白名单 + 速率限制 + 录制回放）（2026-11-10）

> 范围：**只做 worker 侧策略模块与测试**。GCP 海外出口节点 / 域名白名单的实际网络
> 配置属 O1（运维），本任务不做、不声称已部署。
> 依据：`docs/biomni-tools/TOOL-BATCHES-20261109.md` §4（B 批 64 个网络工具）、
> `docs/biomni-tools/WORKER-ENV-20261109.md` §9 第 3 条。

## 1. 结论

- 新增 `services/biomni-worker/biomni_egress_policy.py`（纯标准库，运行时不引入依赖）：
  - **域名白名单**：`ALLOWED_HOSTS` = B 批证据里 40 个 URL 字面量主机；
    测试从 `docs/biomni-tools/tool-batches-20261109.json` 的 `apiHosts` 重新推导并比对，
    两边不能漂移；
  - **HTTPS only + 443 only + 精确主机匹配**，拒绝 `rest.uniprot.org.evil.example` 这类
    近似域名、大小写/结尾点/带凭证 URL 归一化；
  - **重定向目标也校验**（先校验再跟随，最多 3 跳）；
  - **令牌桶速率限制**：默认每主机 30 req/min（burst 5）、全局 120 req/min（burst 20），
    时钟可注入（测试确定性），超限抛 `EgressRateLimited(retry_after)`；
  - **注入式 transport**：模块本身**没有默认网络实现**；未配置 transport 时一律 fail closed。
    生产接 GCP 出口代理，测试接 `tests/biomni-tools/replay_http.py` 的录制回放。
  - **错误语义**：transport/网络异常**原样抛出**，B 批工具因此返回与上游完全相同的错误文本；
    策略拒绝发生在任何 socket 之前，抛 `EgressPolicyError`。
- 新增 `services/biomni-worker/test_egress_policy.py`（14 个用例，纯标准库，`python -B -S`）：
  白名单一致性、近似域名拒绝、scheme/port、重定向校验、速率限制恢复、
  transport 异常原样抛出、录制回放通过策略且未录制请求抛 `ReplayMiss`（不出网）。

## 2. 为什么默认 deny 且没有隐式 transport

B2-4 要求"测试一律用录制响应，不打真实服务"。如果模块自带 `requests` 兜底，
任何一次误用都会真的出网。因此：

- `EgressPolicy(transport=None)` 时 `request()` 直接抛
  `EgressPolicyError("no transport configured ...")`；
- 生产路径必须显式注入出网代理 transport（GCP 节点）后才可能出网；
- 测试路径注入 `ReplayTransport`，未录制的请求抛 `ReplayMiss`，不会 fallback 到网络。

## 3. 与 B 批 64 个工具的关系（尚未接线）

- 本模块只提供**策略与传输层**，还没有把 64 个 `query_*` 工具改成走它。接线工作需要在
  B 批实现 PR 里做（并补每个工具的录制响应 fixture）。
- `ALLOWED_HOSTS` 只覆盖源码里能静态提取的 40 个主机；另有工具 endpoint 由参数/内部常量
  拼出（`TOOL-BATCHES` §4 "—" 行），接线时需按工具补白名单条目并重跑一致性测试。

## 4. 验证

```powershell
python -B -S services/biomni-worker/test_egress_policy.py
# Ran 14 tests ... OK
```

CI 建议（由 A1 应用，本任务不改 workflow）：在 python-suites 里加
`python -B -S services/biomni-worker/test_egress_policy.py`（纯标准库 step）。

## 5. 已知限制

- 未部署、未连接真实 GCP 出口；不声称"B 批已可出网"。
- 速率限制默认值是保守初值，需按 B 批工具的录制请求量调整（属接线 PR）。
- 白名单是主机级，不含路径级限制；如需路径级限制在接线时扩展。
