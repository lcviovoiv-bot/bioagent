# 「报告错误」功能逆向分析报告

> 目标站点：`https://biomni.phylo.bio`（Biomni，Next.js App Router）
> 分析方式：静态资源抓取 + chunk 反查 + 端点实测（只做只读分析，未登录、未提交任何真实内容）
> 分析时间：2026-11-03

---

## 0. 结论速览（TL;DR）

| 层 | 结论 |
|---|---|
| **入口** | 左侧 60px 竖栏底部「?」帮助按钮 → Radix 下拉菜单第 4 项「报告错误」。**仅当 `config.sentry` 存在时才渲染**。 |
| **前端** | 不是自研弹窗，而是 **`@sentry/react` 的 Feedback Widget**。点击时才动态 `import` 3 个 chunk（~170 KB），用 `getFeedback().createForm()` 现造一个表单挂到 DOM。只有 3 个文案被中文化，其余走 Sentry 英文默认值 → 所以界面是「中文标题 + 英文 Name/Email/Cancel」的混排。 |
| **传输** | 走 **同域隧道** `POST https://biomni.phylo.bio/monitoring`（`Sentry.init({ tunnel: "/monitoring" })`），Next.js 路由再转发到 Sentry 美国区 ingest。 |
| **后端** | **Biomni 没有自建工单表/接口**。数据落在 Sentry SaaS：org `4510194408554496` / project `4510194499387392`，以 `type:"feedback"` 事件 + `event.attachment` 形式入库，在 Sentry 的 **User Feedback** 面板查看。 |

一句话：**这是一个"零后端"的第三方 SaaS 嵌入式反馈组件**，工程成本几乎全在接入与本地化上。

---

## 1. 入口层（Entry）

### 1.1 位置与触发

```
左侧导航栏（w-[60px]）
 └─ mt-auto 区块
     ├─ 帮助按钮（HelpCircle 图标 + 文案「帮助」）
     │   └─ Radix DropdownMenu（side="right", align="start", w-48）
     │       ├─ 实时聊天（Pylon）      —— 仅 Pro / 试用
     │       ├─ 支持  mailto:support@phylo.bio  —— 非 Pro
     │       ├─ 加入 Slack             —— 非企业私有化部署
     │       ├─ 报告错误  ← 本文目标   —— 仅当 config.sentry 存在
     │       ├─ 文档  → docs.biomni.phylo.bio
     │       ├─ 观看教程（视频弹窗）
     │       └─ 最新动态（Changelog 弹窗）
     └─ 头像 / 用户菜单
```

菜单项渲染是**条件式**的，对应 `layout` chunk 里的：

```js
// 报告错误：eS 即 config.sentry，没有 DSN 就整项不渲染
eS && (
  <DropdownMenuItem onClick={ta} className="cursor-pointer">
    <BugIcon className="mr-2 h-4 w-4" />
    <span>{t('sidebar.reportBug')}</span>
  </DropdownMenuItem>
)
```

> 企业版/私有化部署可以通过下发空 `sentry` 配置直接"关掉"这个入口，不需要改代码。这是一个值得借鉴的设计。

### 1.2 点击后的入口函数（还原后）

```js
const openBugReport = async () => {
  const { openFeedbackForm } = await Promise
    .all([import(/* 262 */), import(/* 2384 */), import(/* 2076 */)])
    .then(m => m /* module 12076 */);

  await openFeedbackForm({
    formTitle:          t('sidebar.reportBug'),           // "报告错误"
    submitButtonLabel:  t('sidebar.submitBugReport'),     // "提交错误报告"
    messagePlaceholder: t('sidebar.reportBugPlaceholder'),// "请描述你遇到的问题..."
  });
};
```

对应 i18n 键（来自服务端下发的 messages，`sidebar` 命名空间）：

```json
"reportBug": "Report a bug",
"submitBugReport": "Submit Bug Report",
"reportBugPlaceholder": "Please describe the issue you encountered..."
```

**这就解释了两张截图的差异**：标题、提交按钮、输入框 placeholder 被翻译了；`Name` / `Email` / `Description (required)` / `Add a screenshot` / `Cancel` 没传，仍是组件默认英文。

### 1.3 懒加载的三个 chunk

| chunk id | 体积 | 作用 |
|---|---|---|
| `262` (`b7e9fd2f.*`) | ~121 KB | 截图渲染（html-to-image / foreignObject / toBlob）+ 反馈 UI 依赖 |
| `2384` (`46d77b26*`) | ~49.8 KB | Feedback Widget 组件本体（表单、主题、截图标注、错误文案） |
| `2076` (`b87ca08*`) | ~880 B | 胶水模块 `12076`：`addLazySentryIntegrations` / `openFeedbackForm` |

> 首屏不加载这 170 KB，只有点「报告错误」才拉——这是该入口唯一值得称道的性能处理。

---

## 2. 前端层（Frontend）

### 2.1 胶水模块 12076（原文还原）

```js
// module 12076
function addLazySentryIntegrations() {
  Sentry.addIntegration(replayIntegration({ maskAllText: true, blockAllMedia: true }));
  Sentry.addIntegration(feedbackIntegration({
    colorScheme: "system",
    autoInject: false,        // 不自动注入右下角悬浮按钮
    isEmailRequired: false,   // Email 选填
    showBranding: false,      // 去掉 "Powered by Sentry"
  }));
}

async function openFeedbackForm(opts) {
  const feedback = getFeedback();          // @sentry/react 的 feedback API
  if (!feedback) return;                   // 集成未就绪 → 静默失败
  const form = await feedback.createForm({
    ...opts,
    onFormClose: () => form.removeFromDom(),  // 关闭即销毁，不留残影
  });
  form.appendToDom();
  form.open();
}
```

关键点：
- `autoInject: false` → 没有自挂的悬浮按钮，入口完全由业务侧控制（就是那个菜单项）。
- `createForm()` + `appendToDom()` + `open()` → **每次点击新建一份 DOM**，关闭时 `removeFromDom()`。所以连点多次不会叠加多层遮罩。
- `getFeedback()` 返回空时直接 `return`，**没有任何用户提示**——集成没初始化成功时按钮表现为"点了没反应"。

### 2.2 表单结构

```js
<form class="form" onSubmit={...}>
  <fieldset class="form__right" data-sentry-feedback>
    {error && <div class="form__error-container">…</div>}

    <label for="name">Name</label>
    <input id="name" name="name" placeholder="Your Name" type="text" />

    <label for="email">Email</label>
    <input id="email" name="email" placeholder="your.email@example.org" type="email" />

    <label for="message">Description <span>(required)</span></label>
    <textarea id="message" name="message" rows="5" required
              placeholder="What's the bug? What did you expect?" />

    <label for="screenshot"><button type="button">Add a screenshot</button></label>

    <div class="btn-group">
      <button type="submit" class="btn btn--primary">提交错误报告</button>
      <button type="button" class="btn btn--default">Cancel</button>
    </div>
  </fieldset>
</form>
```

**校验逻辑**（前端唯一一道校验）：

```js
function validate(values, opt) {
  const missing = [];
  if (opt.isNameRequired  && !values.name)    missing.push(opt.nameLabel);
  if (opt.isEmailRequired && !values.email)   missing.push(opt.emailLabel);
  if (!values.message)                        missing.push(opt.messageLabel);
  return missing;   // 有缺项 → 顶部红字 "Please enter in the following required fields: …"
}
```

由于 `isEmailRequired: false`、`isNameRequired` 未传（默认 false）→ **实际只有 Description 必填**，与截图一致（只有 Description 后面带 `(required)`）。

### 2.3 截图能力

- 点击 `Add a screenshot` → 用 `html-to-image` 把当前页面 `document` 序列化成 SVG `foreignObject` → canvas → `outputBuffer.toBlob(cb, "image/png")` → 得到 `File`。
- 拿到图后进入**标注态**，提供三个动作：`Highlight`（框选高亮）、`Hide`（涂黑遮挡）、`Remove`（重截）。
- 提交时把该 `File` 放进 `attachments`。

> 注意：`Remove screenshot` 只是丢弃当前截图，不会自动重截；重截要点 `Add a screenshot`。

### 2.4 提交：构造一个 Sentry 事件，而不是调自家 API

```js
const feedbackEvent = {
  type: "feedback",
  level: "info",
  contexts: {
    feedback: {
      contact_email: email,
      name: name,
      message: message,
      url: getCurrentUrl(),        // 出问题时所在页面
      source: "widget",            // 来源标记：来自表单而非 SDK API
      associated_event_id: undefined,
    },
  },
  tags: {},                        // 业务侧未追加 tag
};

client.emit("beforeSendFeedback", feedbackEvent, { attachments, includeReplay: true });
scope.captureEvent(feedbackEvent, { attachments: [pngFile], includeReplay: true });
```

- `includeReplay: true` → 若该会话有 Session Replay，会把 `replay_id` 关联上，**排查时可以直接回放用户操作**。
- 发送后用 `afterSendEvent` 监听结果，`event_id` 匹配即视为完成。

### 2.5 失败处理（30s 超时 + 4 类错误）

| 条件 | 文案 |
|---|---|
| `message` 为空 | Unable to submit feedback with empty message |
| 没有 client（集成未初始化） | No client setup, cannot send feedback. |
| 30s 未收到 `afterSendEvent` | Unable to determine if Feedback was correctly sent. |
| HTTP 403 | …this domain is not in your list of allowed domains. |
| 其它（含广告拦截器） | …network issues, or you are using an ad-blocker. |

> 403 是 Sentry 侧的 **domain allowlist**（项目设置里限制可提交域名）。所以"换个域名部署后报错"是配置问题，不是代码问题。

---

## 3. 传输层（Transport）

### 3.1 全局初始化（`instrumentation-client` / `main-app` chunk）

```js
const cfg = getConfig().sentry;
if (cfg) {
  const isProd = cfg.environment === "production";
  Sentry.init({
    dsn: cfg.dsn,                       // https://b38ea7df…@o4510194408554496.ingest.us.sentry.io/4510194499387392
    environment: cfg.environment,
    tunnel: "/monitoring",              // ★ 同域隧道，绕开广告拦截
    initialScope: { tags: { "app.surface": "frontend" } },
    tracesSampleRate: isProd ? 0.1 : 1,
    replaysSessionSampleRate: 0.05 * !!isProd,
    replaysOnErrorSampleRate: 1,
    enableLogs: true,
    sendDefaultPii: !isProd,            // 生产关掉默认 PII
    beforeSend, beforeBreadcrumb,       // 按文件名/URL 规则过滤敏感事件
  });

  Promise.all([import(262), import(2384), import(2076)])
    .then(m => m.addLazySentryIntegrations());   // 空闲时预热，点击时更快
}
```

### 3.2 实际请求

因为 `tunnel` 存在，SDK 不再直连 ingest，而是：

```
POST https://biomni.phylo.bio/monitoring
     ?sentry_version=7
     &sentry_key=b38ea7df3756f96a59bd5026d0606a8b
     &sentry_client=sentry.javascript.react%2F<version>
Content-Type: application/x-sentry-envelope
```

Envelope 体（NDJSON，三段式）：

```
{"event_id":"…","dsn":"https://…@o4510194408554496.ingest.us.sentry.io/4510194499387392","sdk":{…}}
{"type":"feedback","length":N,"content_type":"application/json"}
{"type":"feedback","level":"info","contexts":{"feedback":{…}},"tags":{…},"timestamp":…}
{"type":"attachment","length":N,"filename":"…","attachment_type":"event.attachment","content_type":"image/png"}
<PNG 二进制>
```

### 3.3 隧道端点实测

```
GET  /monitoring  → 405 Method Not Allowed
POST /monitoring  → 200（内容非法也返回 200，由 Sentry 侧丢弃）
```

说明 Next.js 侧确实存在一个 `app/monitoring/route.ts` 风格的转发路由，且**不做内容校验**——这是官方 tunnel 方案的默认行为。

---

## 4. 后端层（Backend）

### 4.1 没有自建后端

- 代码里**搜不到**任何 `/api/…/feedback`、`/bug-report` 之类业务接口。
- `api.phylo.bio` 只承担业务 API（项目、任务、云盘等）；「报告错误」完全不经过它。
- 没有对应的库表、没有工单状态机、没有回复链路。

### 4.2 数据落地位置

| 项 | 值 |
|---|---|
| Sentry org | `o4510194408554496` |
| Sentry project | `4510194499387392` |
| 区域 | US（`ingest.us.sentry.io`） |
| 事件类型 | `feedback`（Sentry 的 User Feedback 数据类型） |
| 附件 | `attachment_type: "event.attachment"`，随 envelope 一起上传，挂在事件下 |
| 查看位置 | Sentry → Issues → **User Feedback**；或事件详情页的 Attachments |

`contexts.feedback` 里的 `url` 让 Sentry 能把反馈和同页面/同会话的错误事件聚合；配合 `replay_id` 形成"反馈 → 回放 → 报错"三段可追溯链路。

### 4.3 后续流转（推断）

代码中无可见配置，以下为合理推断，需登录 Sentry 后台核实：
- 新 feedback 事件触发 Alert Rule → 邮件 / Slack（菜单里有「加入 Slack」，但那是社区邀请链接，非内部通知渠道）；
- 附件留存期受项目 `Attachments` 保留策略约束（默认 90 天量级）。

### 4.4 与「消息级反馈」的区别（容易混淆）

| | 报告错误（本文） | 消息点赞/点踩 |
|---|---|---|
| 入口 | 帮助菜单 | 每条 Biomni 结果下方 👍👎 |
| 链路 | Sentry（第三方 SaaS） | `api.phylo.bio` 自建接口 |
| 存储 | Sentry User Feedback | 自有库 |
| 文案键 | `sidebar.reportBug*` | `feedbackDetailsLabel` / `feedbackTopicsLabel` / `feedbackSaveError` |

---

## 5. 值得注意的 3 个问题

1. **DSN 公钥 + tunnel 组合 = 可被脚本刷量**
   DSN public key 本就设计为公开，但配了 `tunnel: "/monitoring"` 后，请求变成同域 POST，**广告拦截器拦不住**，且 `/monitoring` 不做来源校验。任何人都能循环 POST 伪造 feedback 灌进项目，产生噪声与配额消耗。建议：隧道路由加同源校验 / 简单频率限制 / 人机校验。

2. **截图与 Replay 的隐私策略不一致**
   Replay 配了 `maskAllText: true, blockAllMedia: true`（全量脱敏），但**截图是原始像素**，只有用户手动 `Highlight`/`Hide` 才遮挡。用户一按「Add a screenshot」，页面上的姓名、邮箱、样本 ID 就原样上传了。至少应默认对输入框/头像区做模糊，或在提交前提示。

3. **静默失败**
   `getFeedback()` 为空、或 chunk 加载失败时，点击菜单**没有任何反馈**。建议加个 toast 兜底，否则用户会以为"报告错误"坏了。

---

## 6. 如果要自建等价功能（最小实现清单）

不想引第三方 SaaS 的话，等价能力只需：

```
前端
  1. 菜单项 → lazy import 弹窗组件（约 8 KB，无 Sentry 依赖）
  2. 表单：name / email / description(required) / 截图
  3. 截图：html-to-image + canvas 标注层（Highlight/Hide）
  4. 提交：POST /api/feedback（multipart 或先传对象存储拿 key）

后端
  1. POST /api/feedback  ← 鉴权、限流、字段校验（长度上限）
  2. 截图 → 对象存储（预签名 URL 直传更省带宽），落 key
  3. 写表 feedback(id, user_id, email, url, ua, description, screenshot_key, created_at, status)
  4. 通知：Slack webhook / 邮件；自动附带 user_id + 当前路由 + 最近 20 条 breadcrumb
  5. 后台列表页：筛选、状态流转、回复
```

**与现方案的成本对比**：现方案前端 ≈ 0 行业务代码（只有 3 个文案 + 1 个 onClick），但换来的是数据在第三方、无法做状态流转、无法关联自家用户表（只能靠 `sendDefaultPii: false` 下几乎无身份信息）。

---

## 附录：取证记录

| 资源 | 说明 |
|---|---|
| `/_next/static/chunks/app/(app)/layout-*.js` | 帮助菜单定义、`openBugReport` 调用点 |
| `/_next/static/chunks/main-app-*.js` | `Sentry.init`（含 `tunnel: "/monitoring"`、DSN） |
| `/_next/static/chunks/2384.*.js` | Feedback Widget 组件、表单、截图标注、错误文案 |
| `/_next/static/chunks/2076.*.js` | 模块 12076：`openFeedbackForm` / `addLazySentryIntegrations` |
| `/_next/static/chunks/262` (`b7e9fd2f.*`) | html-to-image / 截图渲染 |
| 首屏 RSC payload | i18n messages（`sidebar.reportBug` 等）、`apiUrl`、`sentry.dsn`、feature flags |
| `POST /monitoring` | 实测 200，确认隧道存在 |
