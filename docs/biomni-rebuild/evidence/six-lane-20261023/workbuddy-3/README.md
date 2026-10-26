# WorkBuddy-3 证据：参考库元数据登记与管理 API 安全投影

本目录记录 WB-REF-03（10 类参考资源逐项登记、`/api/ops/references/[resourceId]` 白名单安全投影、错误处理稳定化）实现与自测证据。本轮由 QA 工程师临时顶替工程师角色完成实现后自测。

## 交付内容

- `src/lib/references/registry.ts` — 新增 `projectReferenceManifest`（白名单投影）、`referenceErrorStatus`（稳定状态映射）、增强 `listReferenceInventory`（逐项登记 family / usageClueCount / status / registryRootConfigured）。
- `src/app/api/ops/references/[resourceId]/route.ts` — 成功路径改用投影，错误路径只返回稳定 code + 稳定 status，不再回传 `error.message` 或任何路径/来源/owner/文件信息。
- `src/app/api/ops/references/route.ts` — 审查确认无内部路径泄露，本轮未改动。
- `tests/reference-registry.test.ts` — 新增投影白名单、状态映射、inventory 逐项登记共 4 个用例（原 5 个保留）。
- `tests/reference-admin-api.test.ts` — 新增 14 个管理 API 安全投影/负例用例（合成临时 registry root + 隔离 SQLite，不访问真实参考库）。

## 变更点

### 1. 10 类资源逐项登记（原硬伤：`versions: []` 且全部 `availability: "unverified"`）

`listReferenceInventory()` 保留诚实原则（不伪造 versions / checksum / tool 验证），但每项新增可观测事实：

- `family`（蛋白结构/设计/语言模型/抗体/比对/注释/质量/结构变异等）
- `usageClueCount`（捕获的使用线索数量）
- `status` = `unverified`
- `registryRootConfigured`（是否配置了 `BIOMNI_REFERENCE_REGISTRY_ROOT`）
- 仍返回 `versions: []` 与 `availability: "unverified"`，绝不伪造任何"已验证"状态。

### 2. 管理 API 白名单安全投影（核心缺陷修复）

`projectReferenceManifest(manifest, manifestSha256)` 只返回：

- `manifestSha256`、`resourceId`、`version`、`family`
- `validation.state`、`license.status`
- `fileCount`（files 数量）、`totalBytes`（files 总字节数）

**绝不返回**：`hostDirectory`、`source.uri`、`ownerScope`、`files[].path`、`files[].sha256`。route 成功响应为 `{ manifest: 投影, admin }`。

### 3. 错误处理稳定化

`[resourceId]/route.ts` 的 catch 只返回 `{ error: code, code }`，不再返回 `error.message`（可能含路径/堆栈）。状态映射：

| code | status |
|------|--------|
| registry_unavailable | 503 |
| resource_mismatch / version_mismatch / invalid_version | 400 |
| not_available / gpu_not_validated / checksum_mismatch / file_mismatch / manifest_hash_mismatch / invalid_manifest | 409 |
| path_escape / symlink_forbidden / missing_file | 404（不泄露是否存在） |
| 未知 code | 500 |

### 4. manifest/版本/hash/字节一致性负例

覆盖：非法 resourceId→404、路径穿越→path_escape(404)、链接逃逸→symlink_forbidden(404)、缺失文件→missing_file(404)、manifest hash 不匹配→manifest_hash_mismatch(409)、字节数/校验不匹配→file_mismatch/checksum_mismatch(409)、未完成校验→not_available(409)、version 非 SAFE_SEGMENT→invalid_version(400)。全部用合成临时 registry root（fixture），不访问真实参考库。

### 5. 兼容现有生产调用签名

`validateReferenceVersion` / `preflightReferenceBindings` / `parseReferenceManifest` 签名与返回类型未改动（readonly-mount / Nextflow / biomni tools / hpc jobs / agent-runs approve 等消费者不受影响）。本轮为**新增**投影函数 + inventory 增强 + route 改用投影。

## 测试命令与结果

```
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/reference-registry.test.ts
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/reference-admin-api.test.ts
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/readonly-mount.test.ts tests/mount-preflight.test.ts tests/reference-nextflow.test.ts tests/genome-reference.test.ts
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/agent-runtime.test.ts
```

- reference-registry：**9/9** 通过
- reference-admin-api：**14/14** 通过
- 相关回归（readonly-mount / mount-preflight / reference-nextflow / genome-reference）：**47/47** 通过
- agent-runtime（agent-runs approve 消费者回归）：**4/4** 通过

## 类型检查

```
node node_modules/typescript/bin/tsc --noEmit --incremental false
```

exit 0，无类型错误。

## 边界（未做，属后续）

- 未改 HPC 调度、schema、auth、CI、package.json；未安装依赖；未下载参考库；未扫描生产大目录；未读密钥；未改 HPC 挂载或注册记录。
- 未推送、未建 PR、未合并（按要求只提交到分支）。
