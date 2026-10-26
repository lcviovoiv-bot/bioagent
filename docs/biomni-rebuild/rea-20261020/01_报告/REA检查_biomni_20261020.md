# REA 检查报告：https://biomni.phylo.bio/new

检查时间：2026-10-20 · 工具：REA `rea-agents v6.7.0` + Chrome 155（CDP 被动观察）
证据目录：`D:\Bioserver\_rea_web\`

## 1. 结论

`biomni.phylo.bio/new` **未授权访问一律被挡**：请求会 302 到独立登录域，
最终落地的是 WorkOS AuthKit 托管登录页。真正的 Biomni 应用内容在登录后才可见，
本次检查**只拿到了登录页这一层**。

| 项 | 值 |
| --- | --- |
| 请求 URL | `https://biomni.phylo.bio/new` |
| 实际落地 | `https://signin.phylo.bio/?client_id=...&redirect_uri=...&state=...` |
| 页面标题 | `登录` |
| 认证方案 | WorkOS AuthKit（托管登录，`/apps/hosted-authkit/production/`） |
| 前端栈 | Next.js（App Router）+ webpack chunk，另有 WorkOS 托管样式 |
| 观察窗内网络请求 | 1（页面已加载完，加载期请求不在窗口内） |
| 脚本资源 | 33 个，合计约 2.6 MB |

## 2. 重定向与 OAuth 参数

```
https://biomni.phylo.bio/new
   ↓ 302
https://signin.phylo.bio/?client_id=client_01KEFGHEBJP3XMFBQ0TR34DW77
                        &redirect_uri=https://api.phylo.bio/v2/auth/workos/callback
                        &state=QE1GJ-WWxjWc78yiRArQBpvMpE616OpITdePOBb1Jpo
                        &authorization_session_id=01M5BKV3BS76HNH2Y881RXVXS0
```

- `client_01K...` 是 **WorkOS** 的 Client ID 格式，回调打到 `api.phylo.bio/v2/auth/workos/callback`。
- 也就是说：身份由 WorkOS 托管，业务 API 在 `api.phylo.bio`。

## 3. 登录页结构（REA 可访问性树实拍）

```
[RootWebArea] 登录
  [image]     Logo
  [StaticText] 还没有账户？   [link] 注册
  [link]     服务条款   [StaticText] 和   [link] 隐私政策
  [textbox]  邮箱
  [button]   使用电子邮件继续
  [StaticText] 或
  [link]     使用 Google 继续      ← /api/login?provider=GoogleOAuth&state=...
```

关键 DOM URL：

| 元素 | URL |
| --- | --- |
| Google 登录入口 | `https://signin.phylo.bio/api/login?provider=GoogleOAuth&state=<state>` |
| 注册 | `https://signin.phylo.bio/sign-up?state=<state>&redirect_uri=...` |
| 表单 action | 节点 54（REA 记 `unsupported`，未展开） |

## 4. 前端技术栈（33 个资源抽样）

全部来自 `https://signin.phylo.bio/apps/hosted-authkit/production/_next/...`：

- Next.js App Router chunk：`app/(main)/(root)/(sign-in)/page-*.js`、`layout-*.js`
- webpack 运行时：`chunks/webpack-*.js`、`main-app-*.js`、`polyfills-*.js`
- 体积最大的几个：`9911-*.js` 627 KB、`9994-*.js` 202 KB、`b098b0ab-*.js` 201 KB、
  `4232-*.js` 145 KB、`5550.*.js` 242 KB
- 样式：`css/9fb259290da2b1b8.css` **718 KB**（托管 AuthKit 的完整样式）
- 字体：`media/0336a89fb4e7fc1d-s.p.woff2` 352 KB

结论：这是 **WorkOS 官方托管登录页**，不是 Phylo/Biomni 自己写的页面，
所以从这里读不到 Biomni 的业务逻辑——只能确认它的认证供应商和回调地址。

## 5. 证据文件

| 文件 | 大小 | 内容 |
| --- | --- | --- |
| `page-observation.json` | 75 KB | 12 s 观察窗：网络、可访问性树、控制台、storage key |
| `page-scripts.json` | 1.75 MB | 33 个脚本的源码与来源归属 |
| `targets.json` | — | CDP 目标枚举 |
| `cdp-version.json` | — | Chrome/155.0.8059.85 |

证据身份：`predicate_type = rea.web-page-inspection`，`confidence = observed`。

## 6. 过程踩坑（可复用经验）

1. **环境里的 `HTTP_PROXY` 会打死 REA**。本机 `HTTP_PROXY=http://127.0.0.1:50788`，
   REA 连 `127.0.0.1:9222` 也被送进代理，报 `endpoint_unreachable`。
   运行时必须 `env -u HTTP_PROXY -u http_proxy -u HTTPS_PROXY -u https_proxy`。
2. **`--allowed-origins` 只接受单个精确源**，不做逗号切分。传
   `"https://a.com,https://b.com"` 会被当成一整个非法值报 `invalid_value`。
   更麻烦的是：REA 默认允许的源是**最初请求的** `biomni.phylo.bio`，
   而页面重定向到了 `signin.phylo.bio`，于是 11 个资源、14 条元数据被判
   `disallowed_origin`，观察窗直接 `target_not_allowed`。**跨源重定向必须显式放行落地域**。
3. **观察窗在 REA 挂载后才开始**，页面加载期的请求一律抓不到
   （证据里写明 `prior network and console activity is unavailable`）。
4. **`analyze-web-bundle` 会 OOM**：默认 2 GB 堆在 52 秒时崩。加
   `NODE_OPTIONS=--max-old-space-size=8192` 也没在 90 s 内跑完，已跳过。
5. **无头 Chrome 一次性**：`--headless=new` 带 URL 时加载完就退出；不带 URL 也在约 15 s 后退出。
   实际可行的做法是**在单次 shell 调用内完成"启动 → 抓证 → 收尾"**。

## 7. 下一步：拿到登录后的页面

Google OAuth 必须真人过 consent，且**当前环境下 agent 启动的进程会在工具调用结束时被回收**，
浏览器活不到下一轮。已备好一键脚本 `D:\Bioserver\_rea_web\login_and_capture.ps1`：

```powershell
powershell -ExecutionPolicy Bypass -File D:\Bioserver\_rea_web\login_and_capture.ps1
```

脚本会：开一个带调试端口的独立 Chrome（新配置目录，不影响你正在用的浏览器）→
等你点「使用 Google 继续」并登录完 → 回车 → 自动定位已认证页面并跑 REA 抓证，
产物写入 `D:\Bioserver\_rea_web\login-*.json`。

**备选方案（无需交互式登录）**：在你自己的浏览器里登录后导出 HAR，再用
`rea inspect-web-network-capture` 离线分析。这条路径也不需要浏览器常驻，
而且可以放到天河上跑。

> 合规提示：本次只分析了未登录即可见的登录页，未尝试绕过任何认证。
> 登录后抓证的前提是你拥有该账号的访问权限。
