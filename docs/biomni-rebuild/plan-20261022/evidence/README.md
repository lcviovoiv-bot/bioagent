# 本轮审查反例

两个 `.ts.txt` 文件是刻意复现缺陷的探针，不是产品通过测试；后缀防止文档PR的TypeScript编译把尚未集成的模块当成已有源码。只使用假凭据值，无网络或生产操作。

重放方法：从固定 #187 SHA 创建临时副本，按16记录的18个精确PR SHA提取各changed src/tests并覆盖到临时副本；不要改其他agent工作树。保留副本自己的tsconfig，使用已有node_modules。在副本根目录放探针并改其import为 `./src/`，然后运行已有 `node node_modules/tsx/dist/cli.mjs review-probes.ts` 与 `platform-probes.ts`。输出与16中的probes比较。新HEAD可能已修，旧反例不再复现时应按新SHA更新结论。

合同回归命令：已有tsx `--import ./scripts/test-env.ts --test --test-concurrency=1` 加16中17个精确测试文件；本轮285项通过。组合模块只验证相容子集，不证明18个PR已合并、每个HEAD独立通过或真实系统端到端完成。
