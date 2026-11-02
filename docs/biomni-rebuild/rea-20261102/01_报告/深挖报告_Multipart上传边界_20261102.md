# 深挖报告 · Multipart 上传边界（2026-11-02）

## 目标

确认大文件是否切换到 multipart，并验证 part URL 获取、abort、清理；不实际上传大文件内容。

## 60MB

```text
POST /v2/files/upload/batch
size = 62,914,560
→ upload_type: simple
→ upload_id: null
→ part_size: null
```

## 5GB

```text
POST /v2/files/upload/batch
size = 5,368,709,120
→ upload_type: multipart
→ upload_id: 有
→ part_size: 33,554,432 (32 MiB)
→ upload_url: 无
→ upload_fields: 无
```

## part URLs

```text
POST /v2/files/multipart/part-urls
{
  upload_id,
  file_id,
  part_numbers:[1]
}
→ 200
keys: ["part_urls","expires_at"]
part_urls 是 object
expires_at: 有
```

未保存/打印任何预签名 URL。

## Abort

```text
POST /v2/files/multipart/abort
{file_id, upload_id}
→ 200 {"success":true}
```

## 清理

```text
DELETE /v2/files/{file_id}
→ 200 {"success":true,"message":"File deleted"}
```

## 结论

- 60MB 仍然 simple
- 5GB 切换为 multipart
- multipart 的 `part_size` 为 32MiB
- multipart 初始化不返回 upload_url/fields
- 需要先取 `part_urls` 再逐片 PUT/complete
- abort 和删除均可用
- 未上传实际大文件，未保留凭据

## 未做

- 未 PUT 分片
- 未 complete multipart
- 未测试断点续传/重试
- 未确定精确切换阈值（60MB < 阈值 ≤ 5GB）

## 待补

- 精确 multipart 阈值
- 分片 PUT + ETag + complete
- 大文件限额/校验
