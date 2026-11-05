# 严格 A1 上线记录（2026-11-05）

## 版本

| 项 | 值 |
|---|---|
| 分支 | feat/biomni-a1-strict-20261105 |
| 生产 VERSION | d1826e56a13d802e645db46d7a28dff8f04cbfb2（代码 HEAD 之后又提交了 worker owner-thread 修复 64938d59） |
| BUILD_ID | ccDj-Y3jh1TvkBKJ-8GV7 |
| Feature flag | BIOGENIUS_AGENT_PROTOCOL=biomni-a1 |
| 回滚点 | /opt/biogenius/releases/pre-strict-hotfix-<ts>、pre-strict-a1-final-<ts> |

## 架构

    ChatSession
      -> POST /api/chat/stream (SSE)
      -> runZhisheng -> runStrictA1Turn
      -> chatCompletionStream (Anthropic/OpenAI-compatible)
      -> <think> / <execute> / <solution>
      -> POST https://34.80.31.64:8443/v1/chat/a1/exec
      -> GCP a1-chat.service -> A1SandboxSession (bwrap + cgroup v2 + no network)
      -> <observation> 回填 -> 下一轮

- 严格分支不创建 AnalysisPlan，不预冻结积分，不返回计划卡。
- 代码执行只在 GCP A1 节点的隔离 session 内；Web 进程不执行生成代码。
- token 级 thinking 通过 SSE `a1` 事件实时推送；持久化时按轮合并，避免每 token 一行。

## GCP 部署

- 新 systemd 单元 `a1-chat.service`（User=ubuntu，Delegate=cpu memory pids）
- 启动脚本 `/usr/local/sbin/a1-chat-exec.sh`：创建并委派 `sandbox` cgroup，导出 `BIOMNI_SANDBOX_CGROUP_ROOT`
- 代码：`/opt/biogenius/app/services/biomni-worker/a1_chat_server.py`、`a1_chat_sessions.py`
- 环境：`/etc/biomni-worker/chat.env`（token、端口 18792、会话上限/空闲时间）
- nginx 8443 新增 `location /v1/chat/a1/` -> 127.0.0.1:18792，保留 Bearer 鉴权

## 验证证据（2026-11-05）

1. worker 直接执行：`x=40` 后第二次 `print(x+2)` 返回 42，证明 **namespace 持久**。
2. App 内 probe：`runStrictA1Turn` 返回 reply=42，rounds=2，events=thinking/execute/observation/thinking/solution。
3. 真实 SSE 对话（smoke 用户）：
   - SSE：60 个 `a1` 事件，reply=42，cards=[]，done
   - 回读：assistant.a1Events=5（thinking/execute/observation/thinking/solution），thinking=2，cards=0
   - 无计划卡、无预冻结
4. 公网 `/`、`/login`、`/workbench` 均 200。

## 关键修复

- **Session owner thread**：`A1SandboxSession` 用 bwrap `--die-with-parent`，PDEATHSIG 绑定到创建它的线程。HTTP handler 线程在响应后退出，沙箱随即被杀，第二次 execute 报 `sandbox_session_exited`。改为所有 create/execute/close 都在一个长驻 owner 线程执行后，跨请求 namespace 持久。
- **事件压缩**：SSE 保留逐 token 事件；持久化只存按轮合并的 thinking + execute/observation/solution，避免消息 payload 膨胀。

## 回滚

1. `sudo rsync -a --delete --exclude '/cache/' /opt/biogenius/releases/pre-strict-hotfix-<ts>/ /opt/biogenius/app/.next/`
2. `sudo sed -i '/^BIOGENIUS_AGENT_PROTOCOL=/d' /opt/biogenius/biogenius.env`
3. `sudo systemctl restart biogenius`
4. 需要时 `sudo systemctl stop a1-chat a1-chat.socket 2>/dev/null || true`

## 仍未完成

- 严格 A1 的 UI 真机截图/浏览器回归（代码与 SSE 已验证）
- 工具目录补齐（GPU/数据湖/外部服务保持 fail-closed）
- 严格分支合并回 main（main 工作区仍被其他会话占用）
- `/api/internal/a1-probe` 路由仍在产物中，但 probe token 已删除，路由返回 404；下次构建移除
