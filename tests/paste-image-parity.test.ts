import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import {
  asPastedImageFile,
  extractClipboardImageFiles,
  isImageAttachmentName,
  isPasteImageFile,
  pastedImageFileName,
  pastedImageTimestamp,
} from "../src/lib/uploads/paste-image";
import { messageAttachments, shapeMessage } from "../src/lib/agent/chat-message-view";
import { formatVisionSkipNotice, visionUserContent, type AttachmentImagePart } from "../src/lib/agent/attachment-images";
import { buildLlmRequestBody, type LlmConfig, type LlmMessage } from "../src/lib/agent/llm-client";

test("pasted-image naming matches Biomni pasted-image-YYYY-MM-DD_HH-mm-ss-SSS.png", () => {
  const date = new Date(2026, 10, 12, 0, 30, 44, 967);
  assert.equal(pastedImageTimestamp(date), "2026-11-12_00-30-44-967");
  const file = asPastedImageFile(new File([Uint8Array.from([1, 2, 3])], "blob", { type: "image/png" }), date);
  assert.equal(file.name, "pasted-image-2026-11-12_00-30-44-967.png");
  assert.equal(pastedImageFileName(file, date), file.name);
});

test("clipboard extraction renames png/jpeg and ignores non-images", () => {
  const png = new File([Uint8Array.from([1])], "x.bin", { type: "image/png" });
  const txt = new File(["hello"], "notes.txt", { type: "text/plain" });
  assert.equal(isPasteImageFile(png), true);
  assert.equal(isPasteImageFile(txt), false);
  assert.equal(isImageAttachmentName("pasted-image-2026-11-12_00-30-44-967.png"), true);
  assert.equal(isImageAttachmentName("airway_rawcounts.csv"), false);

  const items = [
    {
      kind: "file" as const,
      getAsFile: () => png,
    },
    {
      kind: "string" as const,
      getAsFile: () => null,
    },
  ];
  const data = {
    items,
    files: [png, txt] as unknown as FileList,
  } as unknown as DataTransfer;
  const out = extractClipboardImageFiles(data);
  assert.equal(out.length, 1);
  assert.match(out[0].name, /^pasted-image-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}-\d{3}\.png$/);
});

test("messageAttachments + shapeMessage expose image preview href", () => {
  const payload = JSON.stringify({
    attachmentIds: ["file_1"],
    attachments: [
      {
        id: "file_1",
        name: "pasted-image-2026-11-12_00-30-44-967.png",
        sizeBytes: 1200,
        relPath: "user_1/project_1/in/pasted-image-2026-11-12_00-30-44-967.png",
      },
    ],
  });
  const shaped = messageAttachments(payload, "user_1");
  assert.equal(shaped.length, 1);
  assert.equal(shaped[0].name, "pasted-image-2026-11-12_00-30-44-967.png");
  assert.equal(
    shaped[0].href,
    "/api/files/user_1/project_1/in/pasted-image-2026-11-12_00-30-44-967.png",
  );

  const message = shapeMessage(
    {
      id: "m1",
      role: "user",
      content: "看看这张图",
      payload,
      createdAt: new Date("2026-11-12T00:30:44.967Z"),
    },
    undefined,
    { userId: "user_1" },
  );
  assert.equal(message.attachments[0]?.href, shaped[0].href);
});

test("vision skip notice names every dropped image and stays empty otherwise", () => {
  assert.equal(formatVisionSkipNotice([]), "");
  const notice = formatVisionSkipNotice([
    { id: "1", name: "umap.png", reason: "单张上限 4.0MB（当前 12.3MB），请压缩后重新上传" },
    { id: "2", name: "", reason: "附件不存在或不属于当前项目" },
  ]);
  // 用户必须能在正文里看到「哪张没被看到、为什么」，否则界面上的缩略图会让人
  // 以为模型读过它。
  assert.match(notice, /^【附图提示】\n/);
  assert.match(notice, /- umap\.png：单张上限 4\.0MB（当前 12\.3MB），请压缩后重新上传，本轮回答没有看到它。/);
  assert.match(notice, /- 附件：附件不存在或不属于当前项目，本轮回答没有看到它。/);
});

test("visionUserContent builds OpenAI image_url parts", () => {  const images: AttachmentImagePart[] = [
    {
      id: "img1",
      name: "pasted-image.png",
      mime: "image/png",
      size: 4,
      dataUrl: "data:image/png;base64,aaaa",
    },
  ];
  const content = visionUserContent("为什么聚类分散？", images);
  assert.ok(Array.isArray(content));
  assert.deepEqual(content[0], { type: "text", text: "为什么聚类分散？" });
  assert.deepEqual(content[1], {
    type: "image_url",
    image_url: { url: "data:image/png;base64,aaaa", detail: "high" },
  });
});

test("buildLlmRequestBody wires contentParts as OpenAI multimodal content", () => {
  const config: LlmConfig = {
    provider: "openai-compatible",
    model: "vision-model",
    source: "Custom",
    temperature: 0.2,
    baseUrl: "http://127.0.0.1:9",
    apiKey: "test",
    timeoutMs: 1000,
    anthropicVersion: "2023-06-01",
  };
  const parts = [
    { type: "text" as const, text: "describe" },
    { type: "image_url" as const, image_url: { url: "data:image/png;base64,xx", detail: "high" as const } },
  ];
  const messages: LlmMessage[] = [
    {
      role: "user",
      content: "describe",
      contentParts: parts,
    },
  ];
  const body = buildLlmRequestBody(config, messages);
  assert.deepEqual(body.messages, [{ role: "user", content: parts }]);
});

test("upload client keeps relPath and emits mid-flight progress for direct paste", () => {
  const client = readFileSync(join(process.cwd(), "src/lib/uploads/client.ts"), "utf8");
  assert.match(client, /relPath\?: string/);
  assert.match(client, /percent: 12/);
  assert.match(client, /percent: 90/);
  const shell = readFileSync(join(process.cwd(), "src/components/workbench/biomni/task/TaskShell.tsx"), "utf8");
  assert.match(shell, /file\.relPath/);
  assert.match(shell, /apiFilesHref\(userId, relPath\)/);
  const newTask = readFileSync(join(process.cwd(), "src/components/workbench/biomni/NewTaskView.tsx"), "utf8");
  assert.match(newTask, /bioagent:files-changed/);
  const engine = readFileSync(join(process.cwd(), "src/lib/agent/engine.ts"), "utf8");
  // Loop 传输没有输入暂存，图片字节根本不在沙箱里。这一段文案的作用是让模型
  // 先知道自己看不到图——否则它会「打开」一个不存在的路径，或者凭文件名编出
  // 图像内容，两种都比承认看不到更糟。
  // 这里钉的是三件事而不是整句措辞：标出哪些附件是图片、明说字节不在执行环境、
  // 禁止声称看过。文案改写过两次，钉整句只会让守卫随措辞漂移而不是随意图漂移。
  assert.match(engine, /【本轮图片附件】/);
  assert.match(engine, /图像内容既不在执行环境里，也没有作为视觉输入提供/);
  assert.match(engine, /不要声称已经看过或描述过图中内容/);
  // 反向钉住：不允许再出现「请打开 {relPath} 并视觉解读」这种做不到的指令。
  assert.doesNotMatch(engine, /请打开并视觉解读/);
  const replay = readFileSync(join(process.cwd(), "src/lib/agent/chat-turn-replay.ts"), "utf8");
  assert.match(replay, /attachmentIds/);
});

test("composer shell wires paste upload and attachment chip markers", () => {
  const source = readFileSync(join(process.cwd(), "src/components/workbench/biomni/shell.tsx"), "utf8");
  assert.match(source, /extractClipboardImageFiles/);
  assert.match(source, /onPaste=/);
  assert.match(source, /data-testid="composer-attachments"/);
  assert.match(source, /data-attachment-kind/);
});

test("UploadProgressPanel uses primary progress bar and image icon path", () => {
  const source = readFileSync(join(process.cwd(), "src/components/workbench/UploadProgressPanel.tsx"), "utf8");
  assert.match(source, /isImageAttachmentName/);
  assert.match(source, /bg-primary/);
  assert.doesNotMatch(source, /bg-\[#88B1FF\]/);
});

test("kernel input facts mention staged images for vision parsing", () => {
  const source = readFileSync(join(process.cwd(), "src/lib/agent/biomni/a1-kernel-transport.ts"), "utf8");
  assert.match(source, /KERNEL_FACTS_IMAGE_EXTENSIONS/);
  assert.match(source, /本轮挂载的图片附件/);
  assert.match(source, /视觉解读/);
});

test("chat message row renders openable image thumbnails into FilePreview", () => {
  const chat = readFileSync(join(process.cwd(), "src/components/workbench/biomni/task/ChatColumn.tsx"), "utf8");
  assert.match(chat, /data-testid="user-attachment-images"/);
  assert.match(chat, /onPreviewAttachment/);
  assert.match(chat, /\?inline=1/);
  assert.match(chat, /data-attachment-image/);
  const shell = readFileSync(join(process.cwd(), "src/components/workbench/biomni/task/TaskShell.tsx"), "utf8");
  assert.match(shell, /FilePreview/);
  assert.match(shell, /setPreviewFile/);
  assert.match(shell, /previewAttachment/);
  assert.match(shell, /onPreviewAttachment=\{previewAttachment\}/);
});
