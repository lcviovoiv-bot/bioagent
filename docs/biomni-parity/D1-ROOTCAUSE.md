# D1 根因：技能详情页首屏正文被 Suspense 边界接管

复测条目：`/skills/<slug>` 详情页永远停在「正在加载技能…」，控制台无 JS 报错。
定位时间：2026-11-23；基线 `main@97c15a82`；产线 `https://bioagent.cloud`（NEXT `WnvLu8nFEoJUx5rm1HUE7`）。

## 一句话结论

服务端渲染从来没有失败过，正文一直都在 —— 它被塞进了 `<div hidden id="S:1">`，
只有在响应**最末尾的两个内联脚本** `$RS("S:1","P:1")` + `$RC("B:0","S:0")` 执行后才看得见。
这两个脚本之所以存在，唯一原因是该路由挂了路由级 `loading.tsx`（即整页被包进一个流式 Suspense 边界）。
删掉它之后正文直接内联进首屏 HTML，正文可见性不再依赖任何尾部脚本，同时 `notFound()` / `permanentRedirect()` 恢复真实的 404 / 308 语义。

## 现场证据

### 1. 服务端输出是对的：正文在 HTML 里，只是被 hidden 藏着

`curl https://bioagent.cloud/skills/rnaseq-fastq-to-counts`（96 412 B，HTTP 200）：

```
<script>push([0])</script>
<script>push([1,"…整份 RSC 载荷…"])</script>                 ← 载荷里 SkillDetailView 的 props 齐全
<div hidden id="S:1">…整页正文，含侧栏与 skill 正文…</div>      ← 61 KB
<script>$RS("S:1","P:1")</script>                            ← 把正文搬回 P:1 占位
<script>$RC("B:0","S:0")</script>                            ← 移除外层 hidden 壳
```

同一份 HTML 的 `<div hidden id="S:0"><template id="P:1"></template><!--$--><!--/$--></div>`
就是 `loading.tsx` 造出来的外层边界；`<!--$?--><template id="B:0"></template>`
后面紧跟的 `<main data-testid="skill-loading">正在加载技能…</main>` 是它的 fallback。

- 兜底文案出现 1 次、`$RS(` 1 次、`$RC(` 1 次、`id="S:1"` 1 次 —— 正常形态；
- 把这份 HTML 交给真实 Chrome **不执行 hydration**（`page.setContent`，chunk 全部 404）时，
  正文照样可见（`h1 = "Bulk RNA-seq: FASTQ → DE-ready count matrix"`，body 12 989 字符），
  说明内联交换脚本本身是有效的。

### 2. 产线 101 个 slug 全量扫了一遍：99 个正常，1 个是「200 + 纯骨架」

```
while read slug; do curl -s -o page.html -w "%{http_code}" .../skills/$slug; grep -c '$RC(' page.html; done
→ http 200 × 100，with $RC 99，without $RC 1
```

唯一命中 `$RC=0` 的是旧别名 `phylo-create-skill`（`ALIASES` 里唯一一条，指向 `bioagent-create-skill`）。
它是另一种形态：

| 请求 | 状态 | 正文 | `$RC` | `id="S:1"` | 可见文本 |
|---|---|---|---|---|---|
| `/skills/rnaseq-fastq-to-counts` | 200 | 在 hidden 里 | 1 | 1 | 正文（脚本执行后） |
| `/skills/phylo-create-skill` | **200** | **不存在** | 0 | 0 | **只有「正在加载技能…」** |
| `/skills/definitely-not-a-skill-xyz` | **200** | 不存在 | 0 | 0 | **只有「正在加载技能…」** |

别名/404 两条分支的 full payload 里只有一个错误记录：

```
7:E{"digest":"NEXT_REDIRECT;replace;/skills/bioagent-create-skill;308;"}
```

也就是 `permanentRedirect()` / `notFound()` 是在**兜底壳已经 flush 之后**才抛的：
HTTP 状态改不了（只能 200），边界也不会有完成片段，服务端给出的就是一个纯骨架。
真实浏览器靠 hydration 里的客户端路由把它兜回 308 / 404，**但这份响应本身没有任何可读内容**。

### 3. 只要尾部脚本缺失，就是「永久骨架 + 零报错」——复测截图的形态

用 `route.fulfill` 把产线 HTML 在 `$RS=function` 处截断（73 428 / 74 522 B，模拟网关缓冲、
HTML 后处理或传输中断）后重放：

- DOM 形态与复测证据完全一致：`id="S:1"` 在、`$RC` 0 次、导航/侧栏都在、正文不可见、**控制台无 error**；
- 但 JS 正常时 React 会报一次 `React error #419` 并靠载荷自愈，正文仍然渲染出来。

结论：**「永远卡住」只可能来自「正文可见性依赖尾部激活脚本」这个结构**，
而不是来自数据、鉴权或 RSC 载荷；一旦客户端 JS 没能接管（关闭 JS、chunk 404、hydration 失败、
脚本被裁掉），这个结构就退化成永久加载态。

### 4. 关闭 JS 的实测（最直接的可复现证据）

```
NOJS: { loadingVisible: true, h1: "Bulk RNA-seq: …", bodyLen: 7, preview: "正在加载技能…" }
```

`h1` 在 DOM 里，但 body 可见文本只有 7 个字符 —— 正文全部躺在 hidden 容器里。
这就是「技能详情页只有加载态」的最小复现。

## 修法：删除 `src/app/skills/[id]/loading.tsx`

- 该文件是这条路由唯一的 Suspense 边界来源（全仓库仅此一处引用 `SkillLoading`，无测试依赖）；
- 删掉后整页一次性 SSR，正文不再进 hidden 容器，**首屏可见性与 `$RS`/`$RC` 无关**；
- `notFound()` / `permanentRedirect()` 不再有「已经 flush 过兜底」的前置条件，恢复真实 404 / 308；
- 代价：从 `/skills` 点进详情时不再有骨架过渡（本地 SQLite 单行查询，等待极短）。

为什么不是另外两种修法：

- `export const dynamic = "force-dynamic"`：这条路由本来就没有 `generateStaticParams`，
  已经是按请求动态渲染（产线 `Cache-Control: private, no-cache, no-store`），加了不改变边界结构，
  尾部脚本照样是正文可见的唯一依赖；
- 把 `loading.tsx` 换成「服务端可渲染的最小骨架」：边界还在，正文还在 hidden 容器里，
  别名/404 仍然是 200 空壳，只是把兜底文案换成静态的 —— 症状会被掩盖，根因没动。

## 验收

主理人独立复核（`npx next build` BUILD_ID `R9ZpLO0GL-trH_kMsj-oS` 产物 + `next start`）：

```
GET /skills/rnaseq-fastq-to-counts   200   93 450 B   skill-loading=0  S:1=0  $RS=0  $RC=0  正文直出
GET /skills/phylo-create-skill       308   Location: /skills/bioagent-create-skill
GET /skills/definitely-not-a-skill-xyz 404
```

也就是说：正文不再进 hidden 容器，别名恢复 308、未知 slug 恢复真 404（修复前两者都是
`200` + 纯骨架）。

```bash
# 1) 本地产线构建（.next 需先删干净，本机 safe-delete 挂载会拦 Turbopack 的批量删除）
rm -rf .next && npx next build
DATABASE_URL="file:E:/workbuddy/_tmp/d1-db.sqlite" npx next start --port 43199

# 2) 正文内联、不再需要激活脚本
curl -s http://127.0.0.1:43199/skills/rnaseq-fastq-to-counts | grep -c 'data-testid="skill-loading"'   # → 0
curl -s http://127.0.0.1:43199/skills/rnaseq-fastq-to-counts | grep -c 'DE-ready count matrix'         # → ≥1
curl -s http://127.0.0.1:43199/skills/rnaseq-fastq-to-counts | grep -c '\$RS('                        # → 0

# 3) 别名 / 未知 slug 拿到真实状态码
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:43199/skills/phylo-create-skill            # → 308
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:43199/skills/definitely-not-a-skill-xyz    # → 404
```

实测输出（修复后，`BUILD_ID` 见 `.next/BUILD_ID`）：

```
200 96252  skills/rnaseq-fastq-to-counts   RC=0 RS=0 S1=0 skill-loading=0  正文直出
308 15435  skills/phylo-create-skill       → /skills/bioagent-create-skill
404 15426  skills/nope-xyz
```

- 关闭 JS 的真实 Chrome：`loadingVisible=false`、`bodyLen=12880`、正文/侧栏/「已启用」全部可读（修复前是 `bodyLen=7`、只有「正在加载技能…」）；
- 正常水合的 Chrome：同上，控制台无 error；
- 客户端导航用的 RSC 载荷 `?_rsc=` 返回 200，含 `"markdown"` 与正文标题；
- `npx tsc --noEmit` 退出码 0；
- `npx tsx --import ./scripts/test-env.ts --test tests/skill-detail-no-loading-shell.test.ts` → 3 tests / 3 pass。

产线复核（部署后一行；修复前会同时命中 `skill-loading` 与正文标题）：

```bash
curl -s https://bioagent.cloud/skills/rnaseq-fastq-to-counts \
  | grep -o 'skill-loading\|Bulk RNA-seq: FASTQ' | sort | uniq -c
# 期望只剩「Bulk RNA-seq: FASTQ」一行，没有 skill-loading
```

## 剩余疑点

- **「任意 slug 永远卡住」没能完整复现**：产线当前产物下，99 个官方 slug 无论整页加载还是从列表点进去，
  正文都能渲染；截断/失败态也都能被 hydration 自愈。已确证的是「现象的唯一可能来源」和「别名/404 的 200 空壳」，
  没有抓到复测当时那一次的具体成因（网关截断、chunk 丢失、或抓的是流式中间态，三者形态一致）。
- 本次修复消除的是**这一类**失效（正文依赖尾部激活脚本），而不是某一个不可再生的单次网络故障。
- `SkillLoading.tsx` 现在没有任何引用点，暂时保留（组件本身无副作用），后续可单独清理。
