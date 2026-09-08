"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";
import type { Doc } from "@/components/ops/types";
import { cn } from "@/lib/utils";

export const KNOWLEDGE_CATEGORY_FILTERS = ["全部", "试剂耗材", "分析测试", "通用"] as const;
export type KnowledgeCategoryFilter = (typeof KNOWLEDGE_CATEGORY_FILTERS)[number];
export type KnowledgeCategoryChoice = Exclude<KnowledgeCategoryFilter, "全部">;

export function KnowledgeSection({
  docs,
  docsLoading,
  docsError,
  categoryFilter,
  setCategoryFilter,
  pasteCategory,
  setPasteCategory,
  uploadCategory,
  setUploadCategory,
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
  categoryFilter: KnowledgeCategoryFilter;
  setCategoryFilter: (v: KnowledgeCategoryFilter) => void;
  pasteCategory: KnowledgeCategoryChoice;
  setPasteCategory: (v: KnowledgeCategoryChoice) => void;
  uploadCategory: KnowledgeCategoryChoice;
  setUploadCategory: (v: KnowledgeCategoryChoice) => void;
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
  const categoryChoices: KnowledgeCategoryChoice[] = ["试剂耗材", "分析测试", "通用"];

  return (
    <div>
      <SectionHeader
        title="知识库"
        description="按试剂耗材、分析测试、通用分类管理。政策/取样/开票可粘贴或上传（.md / .txt / .pdf / .docx / xlsx）。客服检索仍跨分类；本页筛选仅用于履约台浏览。"
      />

      <div className="space-y-6">
        <SettingsGroup title="粘贴写入">
          <SettingsRow
            title="标题与正文"
            description="写入后客服下一句就会检索到。分类会写入文件头 <!-- category: … -->。"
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
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] text-neutral-500">分类</span>
                <select
                  className="h-8 rounded-[7px] border-0 bg-white px-2 text-[13px] text-[#1c1c1e]"
                  value={pasteCategory}
                  onChange={(e) => setPasteCategory(e.target.value as KnowledgeCategoryChoice)}
                >
                  {categoryChoices.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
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
            description="支持多选 .md / .txt / .pdf / .docx / xlsx。未指定时按文件名推断，默认通用。"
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
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] text-neutral-500">分类</span>
                <select
                  className="h-8 rounded-[7px] border-0 bg-white px-2 text-[13px] text-[#1c1c1e]"
                  value={uploadCategory}
                  onChange={(e) => setUploadCategory(e.target.value as KnowledgeCategoryChoice)}
                >
                  {categoryChoices.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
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

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <h3 className="text-[13px] font-medium text-neutral-500">已入库文档</h3>
            <div className="flex flex-wrap gap-2">
              {KNOWLEDGE_CATEGORY_FILTERS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={cn(
                    "pressable h-8 rounded-[7px] px-3 text-[13px] font-medium transition-colors",
                    categoryFilter === c
                      ? "bg-[#007aff] text-white"
                      : "bg-[#e5e5ea] text-[#1c1c1e] hover:bg-[#d8d8de]",
                  )}
                  onClick={() => setCategoryFilter(c)}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
          <SettingsGroup>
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
                  description={`${d.category || "通用"} · ${d.file} · ${d.preview}`}
                />
              ))}
          </SettingsGroup>
        </div>
      </div>
    </div>
  );
}
