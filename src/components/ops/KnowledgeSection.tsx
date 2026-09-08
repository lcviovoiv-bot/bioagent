"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";
import type { Doc } from "@/components/ops/types";

export function KnowledgeSection({
  docs,
  docsLoading,
  docsError,
  title,
  body,
  pasting,
  uploading,
  selectedFiles,
  uploadError,
  fileRef,
  setTitle,
  setBody,
  setSelectedFiles,
  setUploadError,
  onPaste,
  onUpload,
}: {
  docs: Doc[];
  docsLoading: boolean;
  docsError: string | null;
  title: string;
  body: string;
  pasting: boolean;
  uploading: boolean;
  selectedFiles: File[];
  uploadError: string | null;
  fileRef: React.RefObject<HTMLInputElement | null>;
  setTitle: (v: string) => void;
  setBody: (v: string) => void;
  setSelectedFiles: (files: File[]) => void;
  setUploadError: (v: string | null) => void;
  onPaste: () => void;
  onUpload: () => void;
}) {
  return (
    <div>
      <SectionHeader
        title="知识库"
        description="政策、取样、开票、分析测试说明可粘贴或上传（.md / .txt / .pdf / .docx / xlsx）。阿拉丁 Sheet1_001 已拆成知识库 Markdown，客服可按货号/名称检索；报价库存仍以商品目录为准。"
      />

      <div className="space-y-6">
        <SettingsGroup title="粘贴写入">
          <SettingsRow
            title="标题与正文"
            description="写入后客服下一句就会检索到。"
            control={
              <Button
                size="sm"
                className="pressable h-8 rounded-[7px] bg-[#007aff] px-3"
                onClick={onPaste}
                disabled={!title.trim() || !body.trim() || pasting}
              >
                {pasting ? "写入中…" : "写入知识库"}
              </Button>
            }
          >
            <div className="space-y-2">
              <Input
                className="rounded-[7px] bg-white"
                placeholder="标题，例如：色谱柱保养须知"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <Textarea
                rows={8}
                className="rounded-[7px] bg-white"
                placeholder="正文。可含取样要求、报价口径、品牌手册摘要等。"
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
            </div>
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup title="上传文件">
          <SettingsRow
            title="选择文件"
            description="支持多选 .md / .txt / .pdf / .docx / xlsx。"
            control={
              <Button
                size="sm"
                className="pressable h-8 rounded-[7px] bg-[#007aff] px-3"
                onClick={onUpload}
                disabled={uploading || !selectedFiles.length}
              >
                {uploading ? "上传中…" : "上传到知识库"}
              </Button>
            }
          >
            <div className="space-y-2">
              <Input
                ref={fileRef}
                type="file"
                className="rounded-[7px] bg-white"
                accept=".md,.txt,.pdf,.docx,.xlsx,.xls,text/markdown,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                multiple
                onChange={(e) => {
                  setSelectedFiles(Array.from(e.target.files ?? []));
                  setUploadError(null);
                }}
              />
              {selectedFiles.length > 0 && (
                <ul className="text-xs text-neutral-500">
                  {selectedFiles.map((f) => (
                    <li key={`${f.name}-${f.size}`}>
                      {f.name} · {(f.size / 1024).toFixed(1)} KB
                    </li>
                  ))}
                </ul>
              )}
              {uploadError && <p className="text-sm text-red-600">{uploadError}</p>}
            </div>
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup title="已入库文档">
          {docsLoading && <SettingsRow title="正在加载知识库…" />}
          {docsError && <SettingsRow title={docsError} description="请刷新重试。" />}
          {!docsLoading && !docsError && docs.length === 0 && (
            <SettingsRow title="暂无文档" description="粘贴或上传后会出现在这里。" />
          )}
          {!docsLoading &&
            !docsError &&
            docs.map((d) => (
              <SettingsRow
                key={d.id}
                title={d.title}
                description={`${d.file} · ${d.preview}`}
              />
            ))}
        </SettingsGroup>
      </div>
    </div>
  );
}
