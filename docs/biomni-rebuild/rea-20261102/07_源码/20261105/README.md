# 2026-11-05 源码增量：literature skills

## 来源

```text
old: D:\Bioserver\_rea_web\skills_full\entrypoints\*.md
     上一轮已保存的 skill 正文快照（2026-11-04 之前）
new: GET https://api.phylo.bio/v2/know-how/skills/{skill_id}
     2026-11-05 07:46 Asia/Shanghai
```

旧版本 API：

```text
GET /v2/know-how/skills/{id}/versions/{old_id} → 404
GET /v2/know-how/skills/{id}?version_id={old_id} → 200，但返回当前版本
```

所以旧正文来自本地历史快照，不是线上旧版本接口。

## 文件

```text
literature-review.old.md
literature-review.new.md
literature-preclinical.old.md
literature-preclinical.new.md
literature_skills.diff
```

## 变化

两个 skill 都把引用流程改为：

```text
[@N] 草稿
→ phylo-cite format review.draft.md review.md
→ [1]、[2] + References
→ PDF 从已编号的 review.md 生成
```

不是简单的文字润色。

## 哈希

```text
literature-review.old.md   5DF686DD68714292…
literature-review.new.md   6A030F66EE258E02…
literature-preclinical.old.md  C61A549F3C821662…
literature-preclinical.new.md  FF82E8727EFC4ECA…
```

## 说明

- 这两个是系统 skill 的公开正文，不包含账号数据。
- 未包含 Cookie、Token、预签名 URL。
- `literature_skills.diff` 是 unified diff，可直接复核。
- 前端 chunk 本轮没有声明变化；本轮实际源码增量是上述两个 skill 正文。
