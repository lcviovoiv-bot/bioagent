# BioAgent × Biomni 工作台 UI 对齐核查（源码级）

> 日期：2026-12-06
> 对照：`biomni.phylo.bio/projects/<id>` 工作台 vs `bioagent.cloud/workbench/t/<id>`
> 方法：线上 CSS 产物反编译 + 工作台截图逐像素采样 + 本仓库源码逐行核对

---

## 1. 结论

版式、字号、衬线栈在源码里本来就是按 Biomni 写的（`globals.css:76-78` 的注释也写明「版式、字号、衬线标题不动，只换颜色」）。骨架尺寸一致（图标栏 88px、侧栏 482px、主区起点 570px @150% 缩放），下拉选中态同为 `bg-primary/40`。

**真正没落地的只有字体**：栈写了 Signifier / DieGrotesk，但字体文件没进主 shell 的 CSS 作用域，实际渲染回落到 Georgia + 系统无衬线。

---

## 2. 已对齐（勿重复改）

| 项 | 证据 |
|---|---|
| 图标栏 / 侧栏栅格 | `BiomniShell.tsx:1033` 注释「收起后只剩 60px rail」，与上游 88px@150% 一致 |
| 圆角 | `globals.css` `--radius: 0.5rem` |
| 下拉选中态 | `bg-primary/40`（上游同实现，仅主色不同） |
| 任务/云盘 50/50 分栏 | `BiomniShell.tsx:329` 注释「与存档 height:50% 一致」 |
| 项目标题字号/字重 | `BiomniShell.tsx:1079` `text-xl font-display font-normal`（上游 Signifier 400） |
| 配色 | `globals.css:79-124`（按产品决策保留 BioAgent 蓝） |

---

## 3. 待处理

### 3.1 `--font-sans` 自引用（本次已修）

```css
/* 修改前 */
--font-sans: var(--font-sans);
```

`@theme inline` 不会把该变量输出到 `:root`，自引用又解析不出有效栈，于是 `font-sans` / `font-heading` 全部失效，正文落到 Tailwind 兜底栈。改为显式栈（尾部与 Tailwind 默认一致，当前渲染不变；DieGrotesk 落地后自动生效）。

### 3.2 字体文件未接入主 shell（待决策）

- 文件已存在：`public/bioagent-apps/atlas/fonts/DieGrotesk-Regular.otf`、`Signifier-Regular.otf`、`Signifier-RegularItalic.otf`
- 但 `@font-face` 只在 `atlas-app.css` 里声明，主 shell（`globals.css`）没有，因此 `font-display` 命不中 Signifier。
- **风险**：现有 OTF 只有 400 一档，而主 shell 大量使用 500/600/700；全局接入会触发合成粗体，观感可能反而变差。建议等 DieGrotesk Variable（100–900）到位后再接，并做一次全站视觉回归。

### 3.3 三处产品化增强（非缺陷，需产品决策）

| 元素 | 位置 | 现状 |
|---|---|---|
| 更新日志铃铛 | `BiomniShell.tsx:1093` | `{!isCapturedShell ? <OrgChangelogBell /> : null}`，生产显示 |
| 云盘 搜索 / 上传 | `BiomniShell.tsx:1309` 起云盘块 | 一直渲染（上游只有宫格） |
| `Project results` 的 New 徽标 | 云盘 tab 区 | 一直渲染（上游无） |

`isCapturedShell`（`BiomniShell.tsx:274`）只服务 `_ui_capture/` 还原度截图，不是产品开关。

---

## 4. 复核

```bash
gh api repos/lcviovoiv-bot/bioagent/contents/src/app/globals.css --jq .content | base64 -d | sed -n '28,42p'
gh api repos/lcviovoiv-bot/bioagent/contents/src/components/workbench/biomni/BiomniShell.tsx \
  --jq .content | base64 -d | sed -n '1074,1082p'
```
