# HE-01R 交付证据：只读盘点工具修复（Hermes）

- owner：Hermes Agent（由 WorkBuddy 代执行本轮）
- 独占工作树：`E:\BioGenius\BioGenius_HE01R`（git worktree，实体在 E 盘）
- 分支：`hermes/biomni-he01r-readonly-provenance-20261022`
- base：`46cdce9bac5763b630f72ee41fd63c2261d41d52`（`git cat-file -e` 通过）
- 目标 PR base：`codex/biomni-wb01-integration-20261022`
- 独占文件：`scripts/biomni-audit/airway-input-inventory.py`、`tests/test_airway_input_inventory.py`、`docs/biomni-rebuild/evidence/hermes/`。主控 plan 目录未修改。

## 六项修复 → 实现位置

### 1. 输出别名/覆盖与原子排他创建
- `main()` 输出门禁重写：`--out` 必须**全新安全文件**——`lexists` 拒绝（含悬空符号链接）；路径任一组件是符号链接即拒绝（`_is_symlink_anywhere`）；与 `--counts`/`--metadata` 做 realpath+inode 同文件判定（`_same_file`，覆盖绝对/相对/链接拼写）；`--counts` 与 `--metadata` 互为同文件也拒绝。
- `_emit` 改 `os.open(O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW)` 原子排他创建 + fsync；失败即清理，不留半文件。stdout 仍是默认且首选通道（docstring 固化）。
- 成功与失败都证明输入 hash 不变：测试断言成功运行后输入字节不变、拒绝后输入字节不变（`test_input_bytes_unchanged_after_successful_run` / `test_relative_out_alias…` / `test_hardlinked_output_alias_is_refused`）。

### 2. 敏感路径覆盖真实解析路径与链接组件
- `_refuse_if_sensitive` 现在同时匹配：原字符串、`realpath` 全路径、解析路径的**每一级组件**。测试：`fake-credentials-store/innocent_counts.csv`（合成敏感目录名）被拒；经符号链接进入 `fake-token-vault` 的输入被拒（本机无符号链接权限时如实 skip）。未触碰任何真实 SSH/token/key 文件。

### 3. gzip 双层指标
- 新增 `_metrics()`：`raw_bytes/raw_sha256` = 磁盘上收到的原始字节（.gz 即压缩字节）；`content_bytes/content_sha256` = 实际解析的逻辑明文流。`sha256/bytes` 保留为逻辑层兼容别名，`metrics_note` 固化字段含义。
- 测试：重压缩同一逻辑数据（level 1 vs 9）→ `raw_sha256` 不同、`content_sha256` 相同。保持流式与资源边界（1MB 分块）。

### 4. 声明 ≠ 验证
- `_classify_source` 重写：`version/license/acquisition` 改为 `declared_*` 声明字段 + `provenance_declaration_complete`；**不存在任何把 `provenance_verified` 置真的代码路径**（需独立可信来源清单 + 已验证环境，字段显式为 `None`）；`verification: "unverified"` 恒定；`production_ready` 恒 False 且附 `production_ready_note`。测试断言 `validated:false` 时无任何 ready/verified 字段为 true。

### 5. 样本门禁进入总体拒绝
- `build_report` 新增 cross-input 门禁：`sample_alignment.misaligned` → `structural_errors` + `status="rejected_by_gate"`；`expected_pairs` 与 `paired_units` 不符 → 同上；`--strict` 下 exit 2。配对成员/组别错误原本已在 metadata errors 中，现随 structural_errors 汇聚。64102×8×4 仍只是待核目标，不做任何截取/填充。

### 6. stdlib csv 引号处理
- 新增 `_csv_rows()`（`csv.reader`）替换 counts/metadata 的裸 `split`：引号内分隔符、引号数字按单字段解析。行终止符保留传给 csv（`_HashingLineReader.read_lines` 调整），未闭合引号导致的**跨行塌缩**被显式记录为 parse error（`spans multiple lines`），绝不静默修复。
- 测试：引号逗号字段不裂列、引号数字按整数分类、坏引号塌缩被记录、TSV 引号内 tab 不裂基因 id。原有拒绝 pickle/联网/写回/敏感路径的边界全部保留（`test_no_network_imports` 仍通过）。

## 命令与退出码（本机实跑）

```
python -B -m unittest discover -s tests -p test_airway_input_inventory.py -v
→ Ran 41 tests — OK (skipped=3)；exit 0
  （原 20 项全部保留并通过；新增 21 项；3 项 symlink 用例因本机账号无
  SeCreateSymbolicLinkPrivilege 如实 skip，不是失败）
```

## QC-02：部署与环境回执（天河 25.8.100.23）

探测时间 2026-10-23 02:2x（Asia/Shanghai），全部只读：

| 探测 | 命令 | 原始结果 |
| --- | --- | --- |
| ICMP | `ping -n 2 -w 3000 25.8.100.23` | 100% 丢失（ICMP 被防火墙拦截，不代表端口不可达） |
| TCP/SSH | `ssh -o BatchMode=yes -o ConnectTimeout=8 25.8.100.23` | **TCP 可达**：收到 ED25519 host key（已写入本机 known_hosts），随后 `Permission denied (publickey,password)` |
| 指定用户 | `ssh hnyy_lc@25.8.100.23`（BatchMode） | 同样 `Permission denied (publickey,password)` |
| 本机凭据面 | `ls ~/.ssh` | 仅 `known_hosts`，**无任何私钥**，ssh-agent 无连接 |

结论：**网络路径已恢复（ln3 的 22 端口可达），但本工作树没有 `csns-th` 别名对应的私钥，认证无法完成。** 工作目录、commit/tree、部署方式、运行用户、容器/cgroup/namespace/网络限制/只读挂载/进程树清理能力等元数据**全部未验收**（environment_unverified）。不下结论、不写"已实测"。

恢复验收所需（交主控/用户）：提供装载 `csns-th` 别名与 `hnyy_lc` 私钥的环境（或在授予本机密钥后），执行以下只读探针并回传原始输出：

```
ssh -o BatchMode=yes csns-th 'hostname; whoami; uname -sr; echo HOME=$HOME; \
  df -h /vol8 | tail -1; command -v yhqueue || echo no-yhqueue; \
  nproc; cat /proc/self/cgroup | head -5; command -v systemd-run || echo no-systemd-run; \
  ls -ld /vol8/*/ 2>/dev/null | head -5'
```

在拿到上述输出前，QC-02 保持未验收状态；不提交生产 submit、不安装、不修改服务、不做大计算。

## 未做范围

- 真实 Airway 数据（64102×8×4）仍无合法来源与独立清单，报告字段保持 `input_missing/source_unverified/environment_unverified` 语义。
- symlink 相关 3 项测试在本机 skip；建议在 POSIX 或开发者模式环境补跑以获得完整覆盖。
- 科学结论：本轮全部是合成小数据的结构测试，不构成任何生物学结果。
