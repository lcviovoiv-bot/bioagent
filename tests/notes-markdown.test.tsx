import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NotesMarkdown, initialNotesMode, notesStorageKey } from "../src/components/workbench/biomni/task/TaskDock";

/**
 * P2-4 `notes-heading-isolation`：笔记分区空态写着「支持 Markdown」，但面板里
 * 只有一个 textarea，`## ` 永远原样显示。这里锁住两件事：
 *
 * 1. 预览走和回答正文同一套 `mdComponents` —— `## 标题` 渲染成真正的 `<h2>`，
 *    `##` 字面量不再出现在输出里；
 * 2. 打开笔记时的默认视图：有内容先看排版，空白先进编辑。
 */

const html = (text: string) => renderToStaticMarkup(h(NotesMarkdown, { text }));

describe("notes markdown: headings render as headings", () => {
  it("turns `## ` into a real h2 and drops the literal hashes", () => {
    const out = html("## 结果速记\n\n差异基因 312 个。");
    assert.ok(out.includes("<h2"), "heading level 2 is emitted");
    assert.ok(out.includes("结果速记"));
    assert.ok(!out.includes("## 结果速记"), "literal `## ` must not survive");
  });

  it("keeps all three heading levels distinct", () => {
    const out = html("# 一\n\n## 二\n\n### 三");
    assert.ok(out.includes("<h1"));
    assert.ok(out.includes("<h2"));
    assert.ok(out.includes("<h3"));
  });

  it("renders lists, bold and inline code the same way the answer body does", () => {
    const out = html("- **FDR** 阈值\n- 运行 `DESeq2`");
    assert.ok(out.includes("<ul"), "bullets become a list");
    assert.ok(out.includes("<strong"), "**bold** becomes strong");
    assert.ok(out.includes("<code"), "`code` becomes code");
    assert.ok(!out.includes("- **FDR**"), "raw markdown list marker is gone");
  });

  it("keeps a GFM table as a table", () => {
    const out = html("| 样本 | 分组 |\n| --- | --- |\n| S1 | case |");
    assert.ok(out.includes("<table"), "pipe table becomes a table");
    assert.ok(out.includes("<th"), "header cell is a th");
  });

  it("does not invent markup for plain text", () => {
    const out = html("今天只是随手记一句。");
    assert.ok(out.includes("<p"), "plain paragraph");
    assert.ok(!out.includes("<h2"), "no phantom headings");
  });
});

describe("notes default view", () => {
  it("opens an existing note in preview", () => {
    assert.equal(initialNotesMode("## 已有笔记"), "preview");
  });

  it("opens an empty note in edit", () => {
    assert.equal(initialNotesMode(""), "edit");
    assert.equal(initialNotesMode("   \n\t "), "edit");
  });
});

describe("notes storage key stays per conversation", () => {
  it("namespaces by conversation id and survives odd ids", () => {
    assert.equal(notesStorageKey("abc"), "bioagent.notes.abc");
    assert.equal(notesStorageKey("a/b c"), `bioagent.notes.${encodeURIComponent("a/b c")}`);
    assert.notEqual(notesStorageKey("a/b"), notesStorageKey("a b"));
  });
});
