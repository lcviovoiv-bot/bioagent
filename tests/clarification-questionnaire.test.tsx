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
        { id: "counts", label: "counts 矩阵" },
        { id: "fastq", label: "FASTQ", recommended: true },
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

function render(card: ClarificationCard, state?: ClarificationState | null) {
  return renderToStaticMarkup(
    h(ClarificationQuestionnaire, {
      card,
      state: state ?? null,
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
