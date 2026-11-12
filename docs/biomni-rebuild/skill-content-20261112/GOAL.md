# 目标：技能内容全覆盖深挖（101/101）

> 2026-11-12 建立，同日推进到第二层。本文档跨会话延续，每轮更新「现状」与「下一刀」。
> 逐技能台账：`COVERAGE.csv`（`scripts/skill_coverage_report.py` 可重算）。

## 一、目标与验收

`/skills/<id>` 的 Overview 与 Files 两个页签，数据全部来自可追溯的采集产物，不留占位与空态。

```text
正文：101/101 结构化 markdown（上游渲染的 HTML 还原，非推断）
文件树：101/101 包内清单
文件正文：包内文件可预览（当前采集到磁盘，未入包）
边界：确实不可达的单独列出，不计入"完成"但计入"已覆盖"
```

不接受：纯文本拼接冒充结构化正文、截图代替正文、用推断补写。

## 二、现状（2026-11-12 22:40）

```text
正文       captured-html 77 + rich-markdown 23 = 100 / 101
文件树     100 / 101          （1651 个文件节点，264 个目录）
包内正文   抓取中 → D:/Bioserver/_deepdive/capture-20261112/files
空          1 个：literature-preclinical
```

与 22:00 相比：空态 78 → 1；文件树 3 → 100。

### 为什么不是 101

`literature-preclinical` 在上游 112 条技能清单里不存在（100 system + 12 user）。
上游只有 `literature-review` / `literature-deep-review`，描述字段未返回、无法证实是同一技能的改名，
因此不做猜测映射，记为边界。

## 三、采集来源（重要，别再走错路）

```text
可用：D:/Bioserver/_wt/verified-20261110/docs/biomni-rebuild/biomni-full-audit-20261107/app/pages
      98 页 txt + png，纯文本（innerText 单行）
失效：build_skills.py 里写的 D:/Bioserver/_ui_capture/pages/
正解：登录态下走接口，不再依赖历史页面存档
```

### 接口（页面上下文 fetch，凭据不出浏览器）

```text
GET /v2/know-how/all-skills?include_user=true       技能清单（112 = 100 系统 + 12 用户）
GET /v2/know-how/skills/<skill_id>                  技能详情
GET /v2/know-how/skills/<skill_id>/files            包内文件清单（map: path -> {size,type,modified}）
GET /v2/know-how/skills/<skill_id>/files/<path>     单文件正文（text/markdown）
GET /v2/changelogs/latest                           更新日志（当前 1 条）
GET /v2/flags                                       运行时特性开关（26 条）
GET /v2/apps/available                              可用应用（2 个）
```

关键细节：

- 技能路由是 `/skills/skill_<32hex>`，**不是** slug；用 slug 会 404 并渲染成空态，容易误判"上游没内容"。
- `.prose` 有两个，取 innerText 最长的那个才是正文容器。
- 页签是受控组件，`el.click()` 无效，必须发 CDP `Input.dispatchMouseEvent`。
- 页面先渲染空态骨架、再拉数据，空态判定要留 ≥8s，否则会把"还没加载"记成"上游为空"。

## 四、已完成的工具链

```text
scripts/cdp_eval.py                 本地 CDP 求值（调试用）
scripts/cdp_capture_skills.py       正文抓取（78 页 → 77 ok）
scripts/cdp_capture_trees.py        文件树抓取（100 技能 → 100 ok）
scripts/capture_skill_files.py      包内文件正文批量抓取
scripts/capture_catalog_snapshot.py 产品面快照（changelog/flags/apps）
scripts/skill_md.py                 HTML → markdown（DOM 解析，守恒率 98–99.5%）
scripts/import_captured_bodies.py   正文入库 + detailId 回填
scripts/import_captured_trees.py    文件树入库
scripts/skill_coverage_report.py    台账重算
scripts/import_skill_bodies.py      早期纯文本兜底还原（已被 captured 取代）
```

## 五、增量盘点（2026-11-12 这一轮的差异）

```text
技能清单      上游 100 系统技能，本站 101 → 无新增，多出 1 个已下线的 preclinical
正文          +77（全部为 HTML 结构化还原）
文件树        +97（3 → 100）
包内文件正文  +1651 个文件的文本（抓取中）
运行时 flags  26 条（与审计时抓的 35 条 NEXT_PUBLIC_* 是不同平面，不是同一组的新旧版本）
changelog     1 条：「Edit slides and figures directly in Phylo」
apps          2 个：mjff-target-prioritization-v2、target-atlas-v2
```

## 六、下一刀

1. ~~**包内文件正文接入**~~ **已完成（2026-11-12 第二刀）**：`public/skill-files/<slug>.json`
   按技能切分，97 份 / 1524 个文件 / 21.6 MB，详情页点开文件时按需 fetch，不进 bundle。
   与文件树的路径匹配 1524 / 1551 = 98.3%，缺的 27 个是二进制（PDF、`.rpt`、`uv.lock`）。
2. **元信息补全**：`beta` 已核对一致（脚本报告 0 差异）；description 漂移 9 条已从上游同步
   （含 `BioAgent` → `Biomni` 的更名）。`default_message`（99 个有）、`entrypoint_version_id`、
   `save_count` 仍在快照里未入库。`save_count` 全为 0，无产品价值，建议不做。
3. **构建校验**：本机无 `node_modules`，`tsc` / `next build` 未跑，属未验证项。
   已做替代校验：`esbuild` 转译 `SkillDetailView.tsx` 通过；`tsx` 运行时加载索引、
   正文、文件树、文件正文 JSON 全部通过。


## 七、边界

- 不向占位页补写正文；上游没有的不编造
- 不把 txt 还原结果说成"上游原始 markdown"
- 不因 404 断言技能不可用；记录为边界
- 不提交 cookie / token / 预签名 URL / 他人 PII
- 12 个 user 技能属于账号私有，不纳入产品目录

## 八、证据

```text
D:/Bioserver/_deepdive/capture-20261112/
  skills-catalog.json      112 条名称 → id
  skills-full.json         112 条完整元数据
  *.html                   77 份正文（原始容器 HTML）
  trees/*.json             100 份文件树
  files/*.json             97 份技能包内文件正文（1524 个文件、21.6 MB）
  snapshot/*.json          changelog / flags / apps
public/skill-files/*.json  入库产物：按技能切分，详情页按需拉取
docs/biomni-rebuild/skill-content-20261112/
  COVERAGE.csv             逐技能状态
  captured-manifest.csv    77 份正文的守恒率/章节数/代码块数
  capture-targets.csv      本轮抓取目标
```
