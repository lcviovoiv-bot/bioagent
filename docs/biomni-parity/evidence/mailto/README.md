# 品牌邮箱改写验证 harness

验证 `localize-frame.ts` 的 `rewriteBrandMailto` 把上游 beta 提示里的联系邮箱换成
`SUPPORT_MAILTO`（`src/lib/brand.ts`），且 `zh` 下把链接后的 `.` 换成 `。`。上游
bundle 一个字节都不改。

结论与实测数字见 `../../ATLAS-BETA-MAILTO-20261118.md`。

## 用例

四个：`zh` / `en` × 同步渲染 / 延后 900 ms 渲染。延后那一组用来确认
`MutationObserver` 能兜住首屏之后才出现的提示。

判据：每组的 `Runtime.evaluate` 与 `Page.captureScreenshot` 都 < 2 s（冻结判据），
且 `mailHref` / `mailText` / 链接后标点符合预期、`upstreamLeft` 为 0。

## 运行

脚本默认 `BUNDLE` 指向 `evidence/r5-bundle-mailto.js`（原工作区布局）。归档后位置变了，
用环境变量指定：

```bash
# 1) 用当前源码构建待验证的 bundle
node node_modules/esbuild/bin/esbuild src/components/workbench/biomni/atlas/localize-frame.ts \
  --bundle --format=iife --global-name=LF --outfile=/tmp/r5-bundle-mailto.js

# 2) 跑验证（脚本自己起静态服务 + 拉起 headless Chrome）
BUNDLE=/tmp/r5-bundle-mailto.js \
  node docs/biomni-parity/evidence/mailto/harness/r5-mailto-verify.mjs
```

`fixtures/r5-mailto/` 的相对位置与脚本的 `FIXTURE_DIR` 默认值（`r5-mailto`）一致，
无需额外设置。截图与结果写入脚本工作目录的 `evidence/`。
