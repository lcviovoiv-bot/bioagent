# 深挖报告 · Deck Packed 格式验证（2026-11-02）

## 目标

尝试构造带 Phylo deck player 标记的 `.deck.html`，确认是否足以触发 deck 渲染。

## 构造

```html
<!doctype html>
<html>
<head>
<meta name="phylo-player-version" content="1.6.0">
</head>
<body>
<section data-slide-id="1">
  <h1>Deepdive Deck</h1>
  <p>packed render test</p>
</section>
<!-- phylo-player:end -->
</body>
</html>
```

## 上传

```text
batch 200
S3 POST 204
complete 200
filename: deepdive-deck-render.deck.html
size: 213 B
```

## 预览结果

```text
Deck preview unavailable
This file does not contain the Phylo deck player.
Reload preview
```

## 结论

- 仅加 `<!-- phylo-player:end -->` 标记不够
- 仅加 `phylo-player-version` meta 也不够
- 预览器要求文件里包含真正的 Phylo deck player bundle/脚本
- 手写 `.deck.html` 不能靠一个 marker 变成 packed deck
- 需要官方打包器生成完整 HTML

## 清理

```text
DELETE /v2/files/821e553d-...
→ 200 File deleted
```

## 边界

- 已确认 marker 的存在
- 已确认 marker 单独无效
- 未生成官方 packed bundle
- 未验证多页/翻页/全屏/导出

## 待补

- 官方 Phylo deck player 打包流程
- packed deck 的完整脚本结构
- 多页/全屏/导出
