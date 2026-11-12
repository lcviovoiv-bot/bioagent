/**
 * 问卷组件静态渲染测试（node:test + react-dom/server renderToString）。
 *
 * 仓库没有 jsdom / @testing-library/react / vitest，因此这里只能做 SSR 静态渲染
 * 断言（题目/选项/必填星号/推荐标签/只读已答态/已过期态）。交互行为
 * （选择、提交、双发守卫、失败重试保留输入、同内容 submissionId 复用、跨会话
 * 迟到响应）由 `clarification-client.test.ts` 的纯函数 + 契约测试覆盖，
 * 未用真实浏览器验证 —— 回执中如实标注，不以 fixture 冒充真实后端验收。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement as h } from "react";

import { ClarificationQuestionnaire } from "@/components/workbench/ClarificationQuestionnaire";
import type { ClarificationCard, ClarificationState } from "@/lib/agent/clarification-contract";

const CARD: ClarificationCard = {
  kind: "clarification",
  version: 1,
  id: "card-1",
  title: "RNA-seq 缺什么？",
  description: "请补充以下信息",
  questions: [
    {
      id: "source",
      title: "数据来源",
      type: "single",
      required: true,
      allowCustomAnswer: false,
      options: [
        { id: "counts", label: "counts 矩阵", description: "已整理的表达矩阵" },
        { id: "fastq", label: "FASTQ", recommended: true, description: "原始测序读段" },
      ],
    },
    {
      id: "goal",
      title: "分析目标",
      type: "single",
      required: false,
      allowCustomAnswer: true,
      options: [
        { id: "de", label: "差异表达", description: "比较两组差异基因" },
      ],
    },
    {
      id: "note",
      title: "补充说明",
      type: "text",
      required: false,
      allowCustomAnswer: true,
      options: [],
    },
  ],
};

function render(
  card: ClarificationCard,
  state?: ClarificationState | null,
  extra?: { unknown?: boolean; onResync?: () => void },
) {
  return renderToStaticMarkup(
    h(ClarificationQuestionnaire, {
      card,
      state: state ?? null,
      unknown: extra?.unknown,
      onResync: extra?.onResync,
      onSubmit: async () => {},
    }),
  );
}

test("pending 卡片渲染题目、选项、必填星号与推荐标签", () => {
  const html = render(CARD);
  assert.match(html, /RNA-seq 缺什么/);
  assert.match(html, /数据来源/);
  assert.match(html, /counts 矩阵/);
  assert.match(html, /FASTQ/);
  assert.match(html, /\*/); // 必填星号
  assert.match(html, /推荐/); // recommended 标签
  assert.match(html, /提交/); // 提交按钮
});

test("pending 卡片按顺序编号并渲染 option.description 与 Submit 标签", () => {
  const html = render(CARD);
  assert.match(html, /1\.\s*数据来源/);
  assert.match(html, /2\.\s*分析目标/);
  assert.match(html, /3\.\s*补充说明/);
  assert.match(html, /已整理的表达矩阵/);
  assert.match(html, /原始测序读段/);
  assert.match(html, /比较两组差异基因/);
  assert.match(html, /其他/);
  assert.match(html, /aria-label="Submit"/);
  assert.match(html, />提交</);
});

test("text 问题渲染 textarea", () => {
  const html = render(CARD);
  assert.match(html, /<textarea/);
});

test("submitted 状态渲染只读已答（不出现提交按钮）", () => {
  const state: ClarificationState = {
    cardId: "card-1",
    status: "submitted",
    submissionId: "attempt-1",
    answers: [{ questionId: "source", optionIds: ["counts"] }],
  };
  const html = render(CARD, state);
  assert.match(html, /已提交/);
  assert.doesNotMatch(html, />提交</);
});

test("superseded 状态渲染已过期标记且只读", () => {
  const state: ClarificationState = { cardId: "card-1", status: "superseded" };
  const html = render(CARD, state);
  assert.match(html, /已过期/);
  assert.doesNotMatch(html, />提交</);
});

test("processing 状态给处理中反馈且不可再提交（答案已被认领）", () => {
  const state: ClarificationState = { cardId: "card-1", status: "processing", submissionId: "attempt-1" };
  const html = render(CARD, state);
  assert.match(html, /处理中/);
  assert.match(html, /处理中不可修改/);
  assert.doesNotMatch(html, />提交</);
  assert.doesNotMatch(html, /已提交/); // 不得把 processing 说成已完成
});

test("未知状态（GET 未确认）不冒充 pending：标记待同步并提供重新同步", () => {
  const html = render(CARD, null, { unknown: true, onResync: () => {} });
  assert.match(html, /状态待同步/);
  assert.match(html, /重新同步/);
  assert.doesNotMatch(html, />提交</);
});

test("未同步过的 live 卡片仍按 pending 可提交", () => {
  const html = render(CARD, null);
  assert.match(html, /提交/);
  assert.doesNotMatch(html, /状态待同步/);
});
