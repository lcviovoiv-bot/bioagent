# 深挖报告 · HPC 容器 Provenance（2026-11-02）

## 目标

从 5 条历史 HPC pipeline run 的 `info.provenance` 中提取容器镜像，确认能否映射到 51 个平台模块。

## 5 条 run

| run | status | pipeline | containers |
|---|---|---|---:|
| ff022398 | completed | nf-core/fetchngs | 3 |
| ddfee583 | failed | null | 0 |
| 589ab090 | completed | null | 0 |
| da277b08 | failed | null | 0 |
| c4d4a175 | failed | null | 0 |

## fetchngs 容器

```text
SRA_FASTQ_FTP
  970835057079.dkr.ecr.us-west-2.amazonaws.com/phylo-hpc-tools/nf-core-mirror@sha256:6dec0b38...

FASTQDL
  quay.io/biocontainers/fastq-dl@sha256:9a3fc95f...

SRATOOLS_FASTERQDUMP
  970835057079.dkr.ecr.us-west-2.amazonaws.com/phylo-hpc-tools/nf-core-mirror@sha256:9ce11ac0...
```

## 结论

- 只有 fetchngs 保留了容器 provenance
- 其余 4 条 run 没有 containers
- 容器是 process 级，不是 module 级
- 只能覆盖 fetchngs 的 3 个 process
- 无法用现有历史 run 映射 51 个模块的容器
- 要拿全 51 个模块的容器/资源，需要新执行对应 pipeline，或平台提供 pipeline 级镜像清单

## 边界

- 未启动新 HPC run（避免额度）
- 未推断未运行模块的容器
- 未把 ECR 镜像地址写入代码

## 待补

- 新 run 的 provenance
- process -> module 映射
- CPU/内存/时间资源
- 平台镜像白名单/限制
