# 深挖报告 · 失败 run 与 resubmit 语义（2026-11-03）

> 轮次 48｜7 条 run 中 3 条 failed，此前从未分析过失败原因，也没验证过 resubmit。
> 本次回测发现两件事：**失败原因不可从 API 取得**，以及 **resubmit 会复用原 run 的命名空间**。

## 目标

1. 确认 failed run 是否提供失败原因（error / failure_reason / 退出码）。
2. 确认 `resubmitted_from` 字段的实际语义。

## 实测

### 三条 failed run 的共同特征

| run_id | created | completed | 时长 | resources | pipeline_url | params |
|---|---|---|---|---|---|---|
| ddfee583 | 2026-10-20T07:08:00Z | 07:10:32Z | 2m32s | 2C / 4G / 1h | null | null |
| da277b08 | 2026-10-20T09:27:32Z | 09:29:24Z | 1m51s | 2C / 4G / 1h | null | null |
| c4d4a175 | 2026-10-20T09:29:54Z | 09:30:08Z | **14s** | 2C / 4G / 1h | null | `{}` |

三条全部：`pipeline_url=null`、`revision=null`、`params` 为 null 或空对象、
资源为平台最小档 2C/4G/1h。即**没有绑定任何 pipeline 的空提交**。

### 失败原因不可得

`info` 返回的字段全集：

```text
run_id, status, pipeline_url, pipeline_name, created_at, completed_at,
revision, profile, resources, nextflow_run_name, nextflow_session_id,
params, user_config, resubmitted_from, resume_count, provenance
```

**没有 error / error_message / failure_reason / exit_code 任何一个**。

配套端点同样为空：

```text
/logs?tail=5   → 200，logs: []      （0 行）
/tasks         → 200，tasks: []     （0 个）
/reports       → 200，reports: {}   （0 键）
```

所以对 failed run 而言，可观测面只剩：`status` + 起止时间 + 资源档位。
**失败原因在 API 层完全不可见**——这是真实的能力边界，且与"接口 404"不同，
是"接口正常但无诊断数据"。

### resubmit 语义

`c4d4a175` 的 `info`：

```text
resubmitted_from     da277b08-40ad-4dff-9699-c130067dea02
resume_count         0
nextflow_run_name    phylo_da277b08-40ad-4dff-9699-c130067dea02   ← 复用原 run
nextflow_session_id  da277b08-40ad-4dff-9699-c130067dea02          ← 复用原 run
run_id               c4d4a175-26db-432b-a692-7d1604e5af8d          ← 新 run_id
```

结论：

1. resubmit 生成**新的 run_id**，但 `nextflow_run_name` 与 `nextflow_session_id`
   沿用被重提交的那条 run，即 Nextflow 侧的运行命名空间不重置。
2. `resume_count=0` 表示这次不是 resume（续跑缓存），而是**重新提交**。
   `resubmitted_from` 与 `resume_count` 是两个独立维度：
   前者标记血缘，后者标记是否走 `-resume`。
3. `c4d4a175` 只活了 14 秒，比它重提交的源 run（1m51s）更短——
   说明重提交没有继承源 run 的任何已完成的中间产物。

## 状态/字段

```text
resubmitted_from   源 run_id；非重提交时为 null
resume_count       走 Nextflow -resume 的次数；本次均为 0
nextflow_run_name  重提交时复用源 run 的名称
nextflow_session_id 重提交时复用源 run 的 session
```

## 结论

1. failed run **不暴露失败原因**，`info` 无 error 字段，logs/tasks/reports 全空。
   要诊断只能靠 run 之前的上下文（提交时的消息、params），或从平台外部观察。
2. 三条 failed run 都是"无 pipeline 的空提交"，失败发生在绑定 pipeline 之前，
   所以没有任何 task 产生——这解释了 tasks 为 0，而不是调度失败。
3. resubmit = 新 run_id + 复用 nextflow 命名空间 + 不继承中间产物。

## 边界

- 未主动制造一次带 pipeline 的失败 run（会消耗额度），因此"pipeline 绑定后失败"
  的诊断面是否同样为空，未验证。
- 未验证 `resume_count > 0` 的路径。

## 未做

- 未关联会话消息时间线来还原这三次空提交的触发原因。
- 未测试 resubmit 对 completed run 的行为。

## 证据

```text
D:\Bioserver\_rea_web\probe_failed_runs.js   3 条 failed run 的 info 全量回测
D:\Bioserver\_rea_web\probe_all_runs.js      7 条 run × 4 端点
```
