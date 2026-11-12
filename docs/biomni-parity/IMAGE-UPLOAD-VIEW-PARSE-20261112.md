# Image upload / view / parse — Biomni parity (2026-11-12)

Goal: BioAgent matches Biomni Lab for **paste upload**, **preview**, and **vision parse**.

## Biomni reference (user capture)

Composer chip `pasted-image-YYYY-MM-DD_HH-mm-ss-SSS.png`, floating Uploading panel (~90%), drive “User uploads” listing, and chat attachment thumbnails that open for viewing. Agent answers reference plot content (vision).

## BioAgent mapping (this branch)

| Capability | Implementation |
|---|---|
| Paste naming | `src/lib/uploads/paste-image.ts` → `pasted-image-…` |
| Upload + progress | `uploadFiles` keeps `relPath`; `UPLOAD_PROGRESS` → `UploadProgressPanel` (floating BR) |
| Composer chip | Attachment chip in composer shell (`data-attachment-chip`) |
| View / open | Message attachment `href` → `/api/files/…`; middle-column `FilePreview` |
| Replay | `chat-turn-replay` matches `attachmentIds` for image-only turns |
| Parse (vision) | `loadAttachmentImages` + `contentParts` / kernel facts for staged images |

## Automated gate

```text
npx tsx --import ./scripts/test-env.ts --test tests/paste-image-parity.test.ts
# 10/10 pass (2026-11-12 Asia/Shanghai)
```

Covers: Biomni filename, clipboard extract, preview href, multimodal `contentParts`, mid-flight progress, composer paste wiring, UploadProgressPanel chrome, kernel vision facts, chat thumbnail → FilePreview open path.

## Residual

- Live end-to-end paste in a signed-in project still needs a manual Lab session (auth + storage).
- Task-page pixel gate is tracked on `cursor/task-page-pixel-d0f4` (#634), separate from this functional image PR.
