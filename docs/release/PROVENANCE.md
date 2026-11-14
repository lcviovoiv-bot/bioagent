# Release provenance

> 照 `upstream/biomni/UPSTREAM-SOURCE.txt` 的范式：把真实 SHA 写成人可读的文本，
> **git 是权威，本文件是镜像**。任何门禁都不得把本文件当作真值来源。

Last updated: 2026-11-14

---

## 线上（production）

| 项 | 值 | 读取方式 |
|---|---|---|
| Host | `ubuntu@1.117.65.211` | `BIOGENIUS_RELEASE_HOST` |
| App root | `/opt/biogenius/app` | — |
| **Live commit** | `a8de06d604237d5ce2de062f8e98cc90a0648e43` | `git -c safe.directory=/opt/biogenius/app -C /opt/biogenius/app rev-parse HEAD` |
| 提交标题 | `Merge pull request #621 from lcviovoiv-bot/codex/composer-plus-menu` | — |
| BUILD_ID | `rFw5y20InRUnAVaQhUYFp` | `cat /opt/biogenius/app/.next/BUILD_ID` |
| `VERSION` 文件 | `1c499d4cdb7bd990d1fceb6bd8f24e0ecd260525` | ⚠️ **陈旧**，GitHub `422 No commit found`，**不可作为真值** |

一条命令复现：

```bash
node -e "import('./deploy/tencent-cloud/release-provenance.mjs').then(m=>console.log(m.resolveDeployedSha(process.cwd(),['--deployed','ssh'])))" \
  # 需要 BIOGENIUS_RELEASE_SSH_IDENTITY=/path/to/key.pem
```

自 2026-11-14 起，该命令读产机 **git HEAD**，并在 `VERSION` 与之不一致时打印
`release_version_file_stale`（git 胜出）。

---

## 远端分支（GitHub: lcviovoiv-bot/BioGenius）

| 分支 | Tip | 说明 |
|---|---|---|
| `main`（默认） | `a78608716ada7e0ef956a9dd74130dff584f1f86` | 比线上**新 81 个提交** |
| 线上 `a8de06d6` | — | 是 `main` 的祖先（`ahead 81 / behind 0`） |

---

## 本地工作副本

| 项 | 值 |
|---|---|
| 路径 | `E:/BioGenius-captured-replay-20261109` |
| 分支 | `feat/biomni-captured-replay-20261109` |
| HEAD | `85bdf8cce25d553afbb99d95ebeecf80797eebec` |
| 相对线上 | **落后 484 个提交** |
| 相对 main | 落后 565 个提交 |
| 克隆类型 | **shallow**（4 个 graft 点） |

### 由此产生的硬结论

`assertDeployedIsAncestor(HEAD, a8de06d6)` **必然失败**——不是数据错误，是基线错误：
HEAD 是 `a8de06d6` 的祖先，不是反过来。

修复路径：把基线换到 `main`（或 `a8de06d6` 之后的提交），再搬运产物。详见 `DECISIONS-20261114.md` D01。

### 浅克隆注意

本机是 shallow 仓库，`git cat-file -e <远端 SHA>` 会失败，**但这不代表该 SHA 不存在**。
祖先判定必须走 GitHub compare API：

```bash
gh api "repos/lcviovoiv-bot/BioGenius/compare/a8de06d6...85bdf8cc" --jq '{status,ahead:.ahead_by,behind:.behind_by}'
# => {"status":"behind","ahead":0,"behind":484}
```

门禁已针对此新增 `release_deployed_sha_not_fetched` 错误码，与真正的
`release_deployed_sha_unknown` 区分开。

---

## 已确认不存在的 SHA（不要再引用）

| SHA | 出处 | 核验 |
|---|---|---|
| `cb7279ca` | 方案「线上保持 cb7279ca」 | `gh api .../commits/cb7279ca` → 422 |
| `1c499d4c` | 产机 `VERSION` | 同上 → 422 |
| `0868e84d` | 方案「本地 0868e84d」 | 本机与远端均无此对象 |

---

## 维护规则

1. 改 `VERSION` 前必须先确认它等于产机 `git rev-parse HEAD`。
2. 本文件只在**线上 SHA 变化**时更新，且必须附一条可复跑命令的输出。
3. 门禁永远读 git；本文件落后不会造成错误结论，只会让人误读。
