# 深挖报告 · Multipart 阈值收敛（2026-11-02）

## 目标

在 60MB–5GB 之间缩小 multipart 切换阈值；只初始化/abort，不上传内容。

## 结果

| 文件大小 | upload_type | part_size |
|---|---|---|
| 60 MB | simple | null |
| 100 MB | simple | null |
| 200 MB | multipart | 32 MiB |
| 500 MB | multipart | 32 MiB |
| 1 GB | multipart | 32 MiB |
| 2 GB | multipart | 32 MiB |
| 4 GB | multipart | 32 MiB |

## 结论

- 100MB 仍 simple
- 200MB 已 multipart
- 切换阈值位于 **100MB–200MB** 之间
- 进入 multipart 后 `part_size=33,554,432`
- 所有测试记录已 abort/删除
- 未上传实际文件内容
- 未保留 upload_id / 预签名 URL

## 精确阈值

尚未定位到单一 MB 边界；如需可继续在 100–200MB 之间二分。

## 未做

- 未上传分片
- 未 complete multipart
- 未测试大文件校验/配额
