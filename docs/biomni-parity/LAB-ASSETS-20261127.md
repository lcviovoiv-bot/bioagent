# 商业 Lab 客户端资产核验（2026-11-27）

- 对象：商业产品 **Biomni Lab**（`https://biomni.phylo.bio`，API `https://api.phylo.bio`）。
- 范围：本仓库里**已经保存到磁盘**的客户端构建产物、页面快照、抓包清单与哈希记录。
- 原则：有实体就列实体并给出 sha256（本轮自行计算）；只有清单没有实体就写「未保存」；不推测、不补空。
- 本文不报任何单一百分比。

---

## 一、已保存的资产（逐个列路径与 sha256）

哈希口径：`sha256sum <file>`，本轮在工作树内实算；标「清单记录」的是文件里自带、本轮未复算的哈希。

### A1. 页面级抓取（有实体）

| # | 路径 | 类型 | 规模 | sha256 | 来源与抓取时间 |
|---:|---|---|---|---|---|
| 1 | `docs/biomni-rebuild/phylo-lab-app-20261106/` | 页面快照集：`INDEX.json` + 每页 `.json`（url/title/可见文本）+ `.png` + `.txt` | 26 MB，761 文件 | `INDEX.json` = `17cdd829209206c0d76bfbf92fd72673ba76b5c59935a27631d237533a33f2bb`；`README.md` = `76c3d0f12d7931868ac358f04edaae19d348956fb98ac30c41fc8fa14b5231fd` | 自带 README：抓取日期 2026-11-06（Asia/Shanghai），只读，未建任务/未上传/未发布/未付费；257 条 JSON 页面记录、251 文本、251 截图、Skills 概览 101、Skills Files 101、任务详情 22、流水线详情 10 |
| 2 | `_ui_capture/` | 页面快照集：169 png + 158 html + 47 json + 抓取脚本 | 71 MB，500 文件 | `_ui_capture/pages/index.json` = `8647c82101fd82e3a0bafa62d1a0fd2173b7e801485cb340e7a544a3536b4e0e` | 自带 README：从本地采集器 `D:/Bioserver/_ui_capture/pages/` 同步，origin `https://biomni.phylo.bio`；index 记 `capturedAt 2026-11-05T07:47:26.797Z`、`pages: 110`、`totalOnDisk: 158`；文本已脱敏（邮箱/Token/cookie），PNG 是登录态截图 |
| 3 | `docs/biomni-rebuild/rea-20261102/09_归档/20261104/biomni_20261104_pages_source.zip` | **页面源码 + 前端 chunk 构建产物**：`pages/` 34 条（22 HTML + 11 PNG + 1 json）、`source/chunks/` **69 个 .js 实体** + `source/manifest.json`（逐 chunk 的 `name/size/sha256`） | 4,100,736 B，104 条目；chunk 解压后合计 5,820,510 B（5.55 MB） | 整个 zip = `2b86b6373747704f631abbe7356594e443480d788344f9ee830021a986bc0bca`；**本轮已逐个复算 69 个 chunk 的 sha256，与 `source/manifest.json` 记录 0 处不一致** | 文件名与内部路径标注 20261104；页面样例 `pages/biomni_phylo_bio_capabilities.*`、`..._projects_proj_8c9b116ac5_tasks_sess_fe126540427e.*` |

### A2. 前端构建产物（有实体）

| # | 路径 | 类型 | 规模 | sha256 | 来源 |
|---:|---|---|---|---|---|
| 4 | `docs/biomni-rebuild/rea-20261020/04_脚本/allsrc.js` | **商业站生产 bundle**（首行含 Sentry 注入：`_sentryDebugId = 8c2532d9-c62d-47f5-ab3a-8f75316b93a6`） | 9,447,614 B | `822f85b0e6fbdd37e377e864248f3c2fde0eb20fae283840c0ef508fab0587d9` | 多轮逆向报告注明来源 `D:/Bioserver/_rea_web/allsrc.js`（例：`docs/biomni-rebuild/rea-20261020/01_报告/Biomni_GPU契约与Grafana细节_第40轮_20261020.md:139`）。仓库副本**没有**记录与线上原始字节的对照哈希 |
| 5 | `docs/biomni-rebuild/rea-20261102/07_源码/20261105/start-flow-source.js` | **商业 chunk 摘录**（首行注明 `// excerpt from 7527-a7a41a31a82193dd.js`，内容是 `capability-card` 组件源码） | 3,725 B | `dc8105a6205eeb81b623b6df5fed400c929611525848d510210c5dcdfcfdf55c` | 同目录 README 记录该批抓取时间 2026-11-05 07:46 Asia/Shanghai |

### A3. 前端清单（只有 URL，无实体）

> 注意：**唯一有 chunk 实体的是 A1#3 的 20261104 zip（69 个）**。A3 两组清单来自 20261102 的另一次抓取，chunk 文件名里的 content hash 与 zip 内的 69 个不是同一批：
> `chunk_urls.txt` 44 个唯一名字、`deep_chunks.txt` 61 个，与 zip 交集分别为 23 / 32，`deep_chunks.txt` 有 29 个名字不在 zip 内
> （复算命令见第五节）。因此**不能**把 20261102 清单当成 20261104 zip 的索引。

| # | 路径 | 内容 | sha256 | 说明 |
|---:|---|---|---|---|
| 6 | `docs/biomni-rebuild/rea-20261102/03_前端逆向/chunk_urls.txt` | 首批加载 chunk URL（形如 `/_next/static/chunks/1059-022d18d54f514eff.js`），URL 内含 content hash | — （2,044 B） | 44 个唯一 chunk 名，**本体未保存**（其中 23 个能在 A1#3 zip 里找到同名字节） |
| 7 | `docs/biomni-rebuild/rea-20261102/03_前端逆向/deep_chunks.txt` | 深挖 chunk URL 清单（含 `2076.b87ca08797c75553.js` 这类点号命名） | `7ac90b58a63e5127a5af8c16631418c5ca5fda09de83895a239da555049da3b0` | 61 个唯一名字，其中 32 个在 zip 内、**29 个未保存实体** |
| 8 | `docs/biomni-rebuild/rea-20261102/03_前端逆向/{api_paths.txt,api_paths_full.txt,css_urls.txt,oss_tools_all.txt,商业流水线62个清单.txt}` | 从 bundle 提取的 API 路径、CSS URL、OSS 工具名、流水线清单 | — （未逐个算） | 派生清单，不是构建产物 |

### A4. 抓包与哈希清单（有哈希，无实体）

| # | 路径 | 内容 | sha256 | 实体状态 |
|---:|---|---|---|---|
| 9 | `docs/biomni-parity/evidence-20261124/deep-dive-manifest.json` | 对 `https://biomni.phylo.bio` 的公开静态资源抓取清单：`counts.html=18`、`counts.chunks=100`、`counts.chunks_lazy=74`、`total_bytes=25,205,831`，逐文件记 `path/bytes/sha256` | `6ca7da266aa731f6c44e689c08c8d325a0836dfe75f44402cd3e6a0953ff3550` | **未保存**：同目录只有 3 个 json，无 `html/`、无 `chunks/`（`ls docs/biomni-parity/evidence-20261124/html` → No such file or directory） |
| 10 | `docs/biomni-parity/evidence-20261124/auth-evidence.json` | 上游端点清单，`api_base=https://api.phylo.bio`，`captured_at=2026-11-24T12:55:15Z` | `0c5c9fc57b629e38f542c6970c86f392deac176394aa37a03bac8d37eed41bca` | 有实体（39,729 B） |
| 11 | `docs/biomni-rebuild/rea-20261102/07_源码/20261109/app-query-manifest.json` | 4 条 app-query 抓包记录：`requestSha256`/`responseSha256`/`responseBytes`（最大 7,729,908 B） | — （3,163 B） | **未保存**：`target-atlas-dashboard.json`、`mjff-dashboard.json` 等 4 个载荷在全仓 `find` 无结果；同目录只有 4 个摘要 json |
| 12 | `docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json` | **官方公开 API 契约**（`info.title = "Phylo API — V1"`，`openapi 3.1.0`，`/experimental/tasks` 等路径） | `c5314405639623f3797e1cc798e10f0fd758d8413f04acaafd3008abe319c1cb` | 有实体；这是**文档**不是源码 |

### A5. 截图（零散）

| # | 路径 | 说明 |
|---:|---|---|
| 13 | `docs/biomni-parity/evidence-20261125/01-library.png`、`02-rgroup-run.png`、`03-rgroup-table.png`、`04-markush.png` | 2026-11-25 的 4 张商业 UI 截图；无伴随 DOM/网络记录，只能看「长什么样」 |
| 14 | `docs/biomni-rebuild/biomni-full-audit-20261107/app/shots/` | 2026-11-07 审计截图集（`app/` 共 141 文件，5.4 MB） |

---

## 二、**不是**商业客户端资产（必须区分，否则会误当成商业实现证据）

| 路径 | 实际是什么 | 依据 |
|---|---|---|
| `docs/biomni-parity/evidence/freeze/harness/r4a-bundle-old.js`（`f7161919ea03210bad5ea8776e12de6e101523d3c27fb4347b6831f5098b10b1`）、`r4a-bundle-new.js`（`663d5399eb67cf0648c2b1c064f2c22634fa6dc63a6365c3cb02071c26482467`） | **我方**本地化注入修复前后的小 bundle（`r4_freeze_proof.mjs` 头注释：「旧版 vs 新版：本地化注入的收敛性对照」） | `docs/biomni-parity/evidence/freeze/harness/r4_freeze_proof.mjs:1-10` |
| `upstream/biomni/`、`docs/biomni-rebuild/rea-20261020/05_源码与平台内容/01_开源Biomni源码/Biomni-main/` | **开源** Biomni `400c1f36`（Apache-2.0），不是商业版 | `upstream/biomni/UPSTREAM-SOURCE.txt`；两份 `database.py` sha256 相同（`7c0f8f00…`） |
| `src/app/lab/page.tsx` | **我方**营销落地页（BIOAGENT 实验室 FAQ） | 文件内容 143 行，全为文案与 `Link`，无客户端逻辑 |
| `docs/biomni-rebuild/blog-archive/*.html` | 商业站**博客营销页**归档 | `biomni-lab-api.html`、`academic-lab-program.html` 等 |

---

## 三、能靠这些资产验证什么、不能验证什么

### 3.1 可以靠客户端资产验证（有实体或官方文档支撑）

| 可验证项 | 支撑资产 |
|---|---|
| 页面/路由结构、导航项、可见文案 | A1#1（257 条 URL+可见文本）、A1#2（110 条 slug+nodeCount+classCount）、A1#3（raw/rendered HTML） |
| 某个按钮/菜单是否存在、点击后进入哪个 URL | A1#1 `url` 字段、A1#3 rendered HTML、A5 截图 |
| 前端调用的 API 路径与 query 参数名 | A2#4 `allsrc.js`（报告记录提取了 165 个路径字符串，见 `Biomni_平台管理面计费面端点全景_第51轮_20261021.md:18`）、A3 清单 |
| 公开 API 的请求/响应 schema（V1） | A4#12 `openapi.json`（官方公开文档） |
| 某一时刻服务端返回的**公开** app-query 载荷形状（若有实体） | A4#11 清单（**但实体未保存，本轮不可验证**） |
| 首屏渲染结果与 DOM 变量（主题色、CSS 变量） | A1#2 `index.json` 的 `stylesheets`/`rootVars` 字段 |
| 静态资源版本（chunk 文件名里的 content hash） | A3 清单（能证明「当时引用的是哪个 hash 名字」，不能证明「内容是什么」） |
| **chunk 内容级**比对（仅限 20261104 zip 的 69 个） | A1#3：`source/manifest.json` 逐文件 sha256 + 本轮 69/69 复算一致；可直接读 `source/chunks/*.js` 验证组件/字符串 |

### 3.2 **不能**靠客户端资产声明一致（必须有权使用的服务端源码）

| 不可验证项 | 原因 | 现有资产为什么不够 |
|---|---|---|
| 权限模型（谁能读/写谁的会话、项目、分享） | 判定在服务端；客户端只展示结果 | A1 是登录态页面快照，看不到「另一个用户请求同一 URL 会得到 403」 |
| 计费与额度判定 | 服务端钱包/账本逻辑 | A2 bundle 只能看到调用 `/billing/*` 的路径名，看不到扣费规则 |
| 幂等、事务边界、并发锁 | 服务端行为 | 客户端资产里没有失败重试/唯一约束痕迹 |
| 数据库 schema 与迁移 | 服务端 | 唯一接近的是 `openapi.json` 的对外字段，不等于内部表结构 |
| 后台任务/工作流调度语义（重试、超时、优先级） | 服务端 | 客户端只看到 SSE 事件类型名 |
| 服务端校验规则全集与错误码全集 | 服务端 | 只能看到「触发过一次」的少数错误码（A4#10 抓到的） |
| Feature flag 的**默认值与判定规则** | 服务端下发 | 客户端只看到「本次会话被下发了什么」，看不到全量与默认值 |
| 隐藏逻辑（未在 UI 暴露的端点、管理面动作） | 客户端不打包或懒加载未触发 | A1#3 只有 69 个 chunk（且是 20261104 那次构建），A3 的 29 个 deep chunk 名与 A4#9 的 100 个 chunk **没有实体**，无法确证未保存部分里有什么 |

> 结论口径：本文所有资产最多支撑到「**界面与公开契约层面的形状一致**」。任何「行为一致」「语义一致」的声明，都必须以有权使用的服务端源码或可复现的黑盒实验（同输入同输出，含失败路径）为依据；仅凭客户端资产**不能**声明。

---

## 四、本轮「未保存」清单（明确缺失，不用推测填补）

1. `docs/biomni-parity/evidence-20261124/` 记录的 **18 个 HTML + 100 个 chunk 实体**（合计 25,205,831 B）——只有清单与 sha256，文件不在仓库。
2. **lazy chunk 实体**（74 个名字）——只有名字。
3. `docs/biomni-rebuild/rea-20261102/03_前端逆向/` 的 chunk 与 CSS：**29 个 deep chunk 名没有实体**（另 32 个可从 A1#3 zip 读到同名字节）；CSS 实体完全未保存，只有 `css_urls.txt`。
4. `docs/biomni-rebuild/rea-20261102/07_源码/20261109/` 的 4 个 app-query **响应载荷**（target-atlas-dashboard 等，最大 7.7 MB）——只有 manifest 里的 sha256。
5. 商业站**服务端源码**——仓库内不存在，且本轮未做任何获取尝试。
6. `allsrc.js` 与线上原始 bundle 的**字节级同一性证明**——仓库内无原始 sha 对照记录，只能证明「这份副本曾被用于多轮逆向」。

---

## 五、本轮未取证

1. **未复核清单里任一 sha256 是否与实体一致**：A4#9 的 118 个文件、A4#11 的 4 个载荷，实体都不在仓库，无法 `sha256sum` 校验。可复跑的命令（需实体先回填）：

   ```bash
   # 若把 evidence-20261124 的 html/ 与 chunks/ 放回原目录后
   python - <<'PY'
   import json,hashlib,pathlib
   m=json.load(open('docs/biomni-parity/evidence-20261124/deep-dive-manifest.json',encoding='utf-8'))
   bad=[]
   for f in m['files']:
       p=pathlib.Path('docs/biomni-parity/evidence-20261124')/f['path']
       if not p.exists(): bad.append(('missing',f['path'])); continue
       h=hashlib.sha256(p.read_bytes()).hexdigest()
       if h!=f['sha256']: bad.append(('mismatch',f['path']))
   print(len(m['files']),'checked;',len(bad),'problems'); print(bad[:5])
   PY
   ```

2. **未确认 `_ui_capture/` 的 158 个 html 与 `index.json` 的 110 条记录如何一一对应**：index 只记 slug，未记每个文件的 sha256，无法判断磁盘文件是否被后续覆盖。
3. **未确认 `phylo-lab-app-20261106` 的 257 条 JSON 是否包含重复页面**（同一 URL 多次抓取）：README 只给总数，未给去重后页面数。
4. **未验证 `openapi.json` 与线上当前版本是否一致**：抓取时间不明（在 2026-11-07 归档内），未重新拉取线上 `api-reference/openapi.json` 比对。
5. **未做任何新的商业站抓取**：本轮全程只读仓库内既有资产，没有访问 `biomni.phylo.bio` / `api.phylo.bio`（上游会话在 2026-11-24 已过期，见 A4#9 `method` 字段）。

本轮**已做**的校验（可复跑）：

```bash
# 1) 校验 20261104 zip 内 69 个 chunk 与 source/manifest.json 的 sha256 是否一致
python - <<'PY'
import zipfile, json, hashlib
z = zipfile.ZipFile('docs/biomni-rebuild/rea-20261102/09_归档/20261104/biomni_20261104_pages_source.zip')
m = json.loads(z.read('source/manifest.json'))
bad = [e['name'] for e in m
       if hashlib.sha256(z.read('source/chunks/' + e['name'])).hexdigest().upper() != e['sha256'].upper()]
print(len(m), 'chunks,', len(bad), 'mismatch', bad[:3])
PY
# 本轮输出：69 chunks, 0 mismatch []

# 2) 计算 20261102 清单与 zip 实体的交集
python - <<'PY'
import json, zipfile, re
z = zipfile.ZipFile('docs/biomni-rebuild/rea-20261102/09_归档/20261104/biomni_20261104_pages_source.zip')
have = {e['name'] for e in json.loads(z.read('source/manifest.json'))}
def names(p):
    s = open(p, encoding='utf-8').read()
    return {x.rsplit('/', 1)[-1] for x in re.findall(r'/_next/static/chunks/[^\s"]+', s)}
a = names('docs/biomni-rebuild/rea-20261102/03_前端逆向/chunk_urls.txt')
b = names('docs/biomni-rebuild/rea-20261102/03_前端逆向/deep_chunks.txt')
print('chunk_urls', len(a), 'deep', len(b), 'zip', len(have))
print('zip∩chunk_urls', len(have & a), 'zip∩deep', len(have & b), 'deep-only', len(b - have))
PY
# 本轮输出：chunk_urls 44 deep 61 zip 69 / zip∩chunk_urls 23 zip∩deep 32 deep-only 29
```
