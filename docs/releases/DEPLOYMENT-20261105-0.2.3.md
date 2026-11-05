# 部署记录 · 2026-11-05 · 0.2.3（修 /admin/dashboard 的 500）

同日第三次发布，只为一个线上故障：超级管理员打开 https://bioagent.cloud/admin/dashboard
拿到 500，浏览器显示「This page couldn't load / A server error occurred」。

## 1. 根因

生产日志（`journalctl -u biogenius`，10:16:25 / 10:16:34 / 10:25:01 三次）只有一行：

```
⨯ TypeError: Cannot convert argument to a ByteString because the character at index 284
  has a value of 30452 which is greater than 255.
    at y (.next/server/chunks/ssr/_1mi1hhe._.js:28:4925) { digest: '1553942175' }
```

该 chunk 就是 `app/admin/layout.tsx`。原实现把所有 cookie 拼回请求头：

```ts
const cookie = store.getAll().map((e) => `${e.name}=${e.value}`).join("; ");
const admin = await resolveAdmin(new Request("http://internal.invalid/admin", { headers: { cookie } }));
```

`cookies()` 交出的值已经做过百分号解码，于是任何带中文的 cookie（`%E7%9B%B4` → 直）在
回填进 `cookie` 头时抛 ByteString TypeError，布局整页 500，`/admin/*` 全中。
30452 就是「直」的码位。

复现（故障期）：`curl -H 'Cookie: stray=%E7%9B%B4%E6%8E%A5' https://bioagent.cloud/admin/dashboard` → **500**。
无 cookie 时是 200（登录屏），所以冒烟里 `/admin/dashboard` 一直是绿的，问题只在**带中文 cookie 的真实浏览器**上出现。

## 2. 改动（2 个文件）

| 文件 | 改动 |
|---|---|
| `src/lib/auth.ts` | 抽出 `resolveAdminToken(token)`；`resolveAdmin(req)` 保留原签名，改为解析出 token 后转调 |
| `src/app/admin/layout.tsx` | 只读 `zs_ops` 一枚 cookie 并按值解析，不再拼 `cookie` 头、不再造 `internal.invalid` 的 Request |

语义不变：没有会话 → 登录屏；不是 super → 同一登录屏并提示；是 super → 外壳 + 页面。
只是把「重新序列化请求头」这一步彻底去掉了。

## 3. 目标与版本

| 项 | 值 |
|---|---|
| 目标主机 | `ubuntu@1.117.65.211` |
| 应用目录 | `/opt/biogenius/app` |
| 版本 / tag | `0.2.3` / `v0.2.3`（提交 `ffc5e51ddc7fe54b33100f4e78d39e89857fbdf3`） |
| 源码 | `main@a337e54a`（本地 main = 线上 0.2.2 源码）+ 本修复；分支 `release/20261105-0.2.3-admin-cookie` |
| BUILD_ID | `tMl8NcuwLXRh9dks0QBsU` |
| 产物 | 3225 文件 / 187.9 MB / 0 软链；tar.gz 46.6 MB，sha256 `dfa37001c5c253629caebf41f8655f3c558ac98e60a5b6c112a6f3bc7e21ef61` |
| 回滚点 | `/opt/biogenius/releases/pre-0.2.3-20261105-104641`（199M，旧 BUILD_ID `Z4jz2pXQOaxwd7m7jVw7D` = 0.2.2） |
| 数据库 / 环境变量 / 依赖 | 无变更，产物-only 落位 |

## 4. 门禁

| 门禁 | 结果 |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` | exit 0 |
| `tests/auth.test.ts`、`signed-session.test.ts`、`admin-entry-reality-20261030.test.ts`、`ops-admin-authz.test.ts` | 29 例 29 通过、0 失败 |
| `release-provenance.mjs build` | `source=ffc5e51d… build=tMl8NcuwLXRh9dks0QBsU` |
| 远端 `sha256sum` | 与本地一致 |

## 5. 冒烟（阻断式）

| 检查 | 结果 |
|---|---|
| 公网 `/`、`/login`、`/api/bioskills`、`/admin/dashboard` | 200 / 200 / 200 / 200 |
| **回归用例**：`Cookie: stray=%E7%9B%B4%E6%8E%A5` → `/admin/dashboard` | **200**（故障期 500） |
| 多 cookie（`zs_ops` + 中文 + 其它） | 200 |
| `POST /api/auth/login`（demo） | 200 |
| `POST /api/ops/login`（admin）→ 带真实 ops 会话 + 中文 cookie 取 `/admin/dashboard` | 200，正文含「客户管理」，登录屏标记 0 处 |
| `POST /api/ops/logout` | 200（验证完即注销该会话） |
| `Cannot find module`（重启后） | 0 |
| journal `⨯` / Error（重启后） | 0 |
| 四个 unit | `biogenius`、`biogenius-gateway`、`biogenius-broker`、`biogenius-agent-worker` 全 active |

结论：`SMOKE_PASS`。

## 6. 回滚

```bash
sudo rsync -a --delete --exclude '/cache/' \
  /opt/biogenius/releases/pre-0.2.3-20261105-104641/ /opt/biogenius/app/.next/
sudo chown -R biogenius:biogenius /opt/biogenius/app/.next
echo 9a17fa3c4afc581204f775bdab5c5443ed669499 | sudo tee /opt/biogenius/app/VERSION
sudo systemctl restart biogenius
```

回滚后 `BUILD_ID` 应回到 `Z4jz2pXQOaxwd7m7jVw7D`。

## 7. 未做 / 后续

- 分支与 tag 只在本地：`main` 仍是 `a337e54a`，尚未把本修复并回 `main`、也未推送 `origin`。
- 未查清用户浏览器里是哪一枚 cookie 带中文。修复后不再依赖这一点（布局只读 `zs_ops`），
  但如果还要追来源，应从浏览器 `document.cookie` 取一份基线再比对。
- 冒烟清单已加入「带非 ASCII cookie 请求 `/admin/dashboard`」，建议后续每次发版都跑。
