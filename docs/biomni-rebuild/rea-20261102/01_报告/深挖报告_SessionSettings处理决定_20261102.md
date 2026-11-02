# Session Settings 处理决定（2026-11-02）

## 结论

按保守策略处理：**不猜测写入，保留当前设置。**

## 当前 session 的可读设置

```text
session_mode: agent
auto_mode: true
model_profile: standard
auto_review_enabled: false
improve_experience_enabled: true
email_alert_mode: null
share_mode: public
```

## 为什么不改

1. `GET /v2/agent/{session}/settings` 返回 405，settings 只能 PATCH。
2. PATCH `{}` 返回 422：`At least one session setting must be provided`。
3. PATCH `{"auto_review_enabled": false}` 也返回 422，说明该字段不是这个端点接受的字段名。
4. 前端没有暴露 session settings 的字段级 UI/文案。
5. 该 session 已经 completed；对已完成会话改运行设置没有实际收益，反而可能改变后续行为。
6. 手动 review 已成功跑通，不需要为了“验证”而打开 auto review。

## 决定

```text
auto_mode: 保持 true
model_profile: 保持 standard
auto_review_enabled: 保持 false
improve_experience_enabled: 保持 true
email_alert_mode: 保持 null
share_mode: 保持 public
```

## 字段来源澄清

后续补充的合法字段：

```text
UpdateProfile / 机器人资料:
  name
  description
  title
  avatar_shape
  avatar_color
  hidden_from_sidebar
  notify_on_updates
  drafting_disabled

本机:
  profile.json
  settings.json（notifyOnAgentUpdates）
```

这些是 **profile / 本机设置** 字段，不是：

```text
PATCH /v2/agent/{session}/settings
```

的 body 字段。因此不把它们发到 session settings 端点。

已检查：

```text
C:\Users\LC\WorkBuddy
D:\Bioserver
C:\Users\LC\AppData\Roaming
```

未找到目标 `profile.json` / `settings.json`；只有其他应用配置。

## 如果要改

需要满足其一：

- 提供合法的 settings 字段名
- 从真正的设置面板抓一次 PATCH 请求
- 明确要改哪一项及目标值

在此之前不做推测性写入。
