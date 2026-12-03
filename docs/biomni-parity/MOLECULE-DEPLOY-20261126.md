# 分子编辑器：部署与依赖须知（2026-11-26）

本文对应录屏对齐批次里的「绘制分子」入口。改动把工作台里旧的纯文本框 SMILES 输入
替换为 Ketcher 画布，并明确「编辑用 Indigo、保存用 RDKit」的分工。

## 1. 依赖与版本

| 包 | 版本 | 作用 |
| --- | --- | --- |
| `ketcher-react` | 3.18.0 | React 画布组件（`Editor`） |
| `ketcher-core` | 3.18.0 | `Ketcher` 实例类型（`getMolfile` 等） |
| `ketcher-standalone` | 3.18.0 | `StandaloneStructServiceProvider`，浏览器内跑 Indigo WASM，无需后端化学服务 |
| `@rdkit/rdkit` | 2026.9.2 | 保存时把 molfile 转成 SMILES（RDKit MinimalLib + WASM） |

这四项都在 `package.json` 的 `dependencies` 里，且是**精确版本**，升级需要同时复验
SMILES 输出与画布行为。

## 2. 资产如何加载

- `src/components/workbench/ComposerAddMenu.tsx` 用 `next/dynamic` + `ssr: false` 懒加载
  `MoleculeDialog`：只有用户点「绘制分子」时才下载 Ketcher 相关 chunk，首屏不受影响。
- `MoleculeDialog` 在模块顶层创建 `new StandaloneStructServiceProvider()`，并以
  `staticResourcesUrl=""` 传给 `Editor`。空串表示化学资源与页面同源，由打包产物提供，
  不依赖外部 CDN。
- 样式来自 `ketcher-react/dist/index.css`，随组件 chunk 一起加载。
- `buttons` 只保留最小集合：隐藏 recognize / miew / help / about / fullscreen，
  `disableMacromoleculesEditor` 关闭大分子模式，与录屏一致。
- RDKit 是**第二次懒加载**：`loadChemistry()` 在用户点「添加」时才 `initRDKit(...)`，
  且 `locateFile` 指向 `@rdkit/rdkit/RDKit_minimal.wasm`（`import.meta.url` 解析）。
  画布打开本身不需要 RDKit WASM。

## 3. Indigo 与 RDKit 的分工

| 阶段 | 引擎 | 说明 |
| --- | --- | --- |
| 编辑 / 画布交互 | Indigo（`ketcher-standalone`，WASM） | 结构编辑、隐式氢、画布渲染全部在浏览器完成，不经过服务端 |
| 保存 | RDKit（`@rdkit/rdkit`，WASM） | `getMolfile("v2000")` → `get_mol(molfile, {removeHs:true})` → 校验 `is_valid()` 与原子数 → 缺二维坐标时 `set_new_coords()` → `get_smiles()` |

任何一侧换实现都会改变 SMILES 的规范化结果（例如末端 O 改成 N 后应为 `CCN`），
所以两段逻辑不要合并成「都用 Indigo」或「都用 RDKit」。

## 4. 文件契约（附件）

- 文件名：`molecule-<8 位随机十六进制>.smi`（`crypto.randomUUID().slice(0, 8)`）。
- 内容：`SMILES + "\n"`，UTF-8。验收样例：乙醇导入画布后把末端 O 改为 N，保存文件
  字节应为 `CCN\n`（4 字节）。
- MIME：`chemical/x-daylight-smiles`（`new File([...], name, { type })`）。
- 扩展名白名单：`src/lib/uploads/strategy.ts` 的 `OK_UPLOAD_EXTS` 增加 `.smi`；
  没有这一项，直传会在服务端被 `暂不支持该扩展名` 拒绝。
- 上传走现有 `/api/files` 直传通道，不新增接口；附件 ID 随 `/api/chat` 或
  `/api/chat/stream` 的 `attachmentIds` 进入本轮。

## 5. 构建体积与部署注意

- Ketcher（含 Indigo WASM）与 RDKit WASM 都是大资产，但都在动态 chunk 里：
  - 首屏只增加 `ComposerAddMenu` 的一个 `import()` 引用；
  - RDKit WASM 直到点「添加」才请求。
- 发布构建前建议跑一次 `BIOMNI_RELEASE_WEBPACK=1 npx next build`，确认：
  1. `RDKit_minimal.wasm` 被输出且路径可解析（检查 `.next/static/chunks` 或资产清单）；
  2. Ketcher 的 worker/WASM 资源在 standalone 部署目录里存在；
  3. 没有把整包打进首屏 chunk（看 build 输出的 First Load JS）。
- `next.config.ts` 当前没有 `output: "standalone"` 之外的额外拷贝步骤；若改用容器
  部署，需确保 `.next/static` 与 `public` 完整拷贝，否则画布会白屏但页面不报错。

## 6. CSP（当前未启用，后续加时必读）

仓库现在**没有**下发 `Content-Security-Policy`，所以本次不需要改 CSP。
如果以后在 `next.config.ts` 或反代加 CSP，至少要放开：

- `script-src 'wasm-unsafe-eval'`：Indigo/RDKit 的 WASM 实例化；
- `worker-src 'self' blob:`：Ketcher standalone 的 worker；
- `connect-src 'self'`：同源加载 `.wasm` / 资源。

否则表现为「对话框打开但画布一直转圈」，且控制台出现 WASM 编译被拒的报错。

## 7. 参考文档（均已验证可访问）

- Ketcher 仓库：<https://github.com/epam/ketcher>
- Ketcher standalone 包说明：<https://github.com/epam/ketcher/tree/master/packages/ketcher-standalone>
- Indigo 仓库：<https://github.com/epam/Indigo>
- RDKit 官方文档：<https://www.rdkit.org/docs/>
- RDKit JS 绑定（`@rdkit/rdkit` 来源）：<https://github.com/rdkit/rdkit-js>
- Next.js 动态导入（`next/dynamic`）：<https://nextjs.org/docs/app/guides/lazy-loading>
- CSP `script-src`（含 `wasm-unsafe-eval`）：<https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src>

## 8. 验收对照

| 判据 | 状态 |
| --- | --- |
| 空画布点「添加」给出校验提示，不产生文件 | 待线上复验（组件无单测，走 RDKit 校验分支） |
| 导入乙醇→末端 O 改 N→添加，存储字节为 `CCN\n`，MIME 为 `chemical/x-daylight-smiles` | 线上待复验（需要浏览器 WASM 运行时） |
| 首屏不加载 Ketcher/RDKit 大包 | 构建产物层面待复验（`next build` 的 chunk 清单） |
