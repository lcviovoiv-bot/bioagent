import React from "react";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ClarificationCardView,
  buildClarificationSubmission,
  clarificationAnswerSummary,
  clarificationAnswersComplete,
  clarificationCardFromCards,
  clarificationErrorMessage,
  clarificationUiStatus,
  newClarificationSubmissionId,
} from "../src/components/workbench/biomni/BiomniWorkbench";
import type {
  ClarificationCard,
  ClarificationState,
} from "../src/lib/agent/clarification-contract";

/**
 * WB-ACTIVE-UI-08：真实工作台动态澄清接线的前端纯函数 + SSR 范围验证。
 *
 * 这些断言只证明「纯逻辑正确」与「组件按状态渲染出正确 DOM」，不替代真实
 * 浏览器交互（浏览器走 Playwright+Chrome 证据）。后端协议（claim/幂等/恢复/
 * 409 语义）由 clarification-contract / clarification-state /
 * clarification-recovery / chat-clarification-api 套件覆盖，这里不重复。
 */

const SAMPLE_CARD: ClarificationCard = {
  kind: "clarification",
  version: 1,
  id: "cl_sample",
  title: "补充分析细节",
  description: "为了推进分析，请确认以下信息。",
  questions: [
    {
      id: "data_source",
      title: "数据来源",
      type: "single",
      required: true,
      allowCustomAnswer: true,
      options: [
        { id: "counts", label: "Counts 矩阵", description: "已对齐的表达计数表" },
        { id: "fastq", label: "FASTQ 原始数据", description: "测序原始读段" },
      ],
    },
    {
      id: "group_column",
      title: "样本分组列",
      type: "single",
      required: true,
      allowCustomAnswer: false,
      options: [
        { id: "tissue", label: "tissue", description: "组织类型列" },
        { id: "age", label: "age" },
      ],
    },
    {
      id: "notes",
      title: "备注",
      type: "text",
      required: false,
      allowCustomAnswer: false,
      options: [],
    },
  ],
};

function render(card: ClarificationCard, state?: ClarificationState) {
  return renderToStaticMarkup(
    <ClarificationCardView card={card} state={state} onSubmit={() => undefined} />,
  );
}

describe("clarificationCardFromCards — 损坏/畸形 payload 不抛出、不误认", () => {
  it("从 cards 数组里找到唯一澄清卡", () => {
    const card = clarificationCardFromCards([{ kind: "plan" }, SAMPLE_CARD]);
    assert.equal(card?.id, "cl_sample");
    assert.equal(card?.questions.length, 3);
  });

  it("非数组 / null / 缺 cards 一律返回 null", () => {
    assert.equal(clarificationCardFromCards(null), null);
    assert.equal(clarificationCardFromCards(undefined), null);
    assert.equal(clarificationCardFromCards({}), null);
    assert.equal(clarificationCardFromCards("cards"), null);
  });

  it("畸形澄清卡（缺 questions）不抛出、返回 null", () => {
    const malformed = { kind: "clarification", version: 1, id: "bad", title: "x" };
    assert.equal(clarificationCardFromCards([malformed]), null);
  });
});

describe("buildClarificationSubmission / clarificationAnswersComplete — 不发明协议", () => {
  it("构造完整提交并规范化答案", () => {
    const submission = buildClarificationSubmission(
      SAMPLE_CARD,
      [
        { questionId: "data_source", optionIds: ["counts"] },
        { questionId: "group_column", optionIds: ["tissue"] },
      ],
      "sub-1",
    );
    assert.ok(submission);
    assert.equal(submission!.cardId, "cl_sample");
    assert.equal(submission!.submissionId, "sub-1");
    assert.equal(submission!.answers.length, 2);
  });

  it("缺必答题返回 null（不可提交）", () => {
    const submission = buildClarificationSubmission(
      SAMPLE_CARD,
      [{ questionId: "data_source", optionIds: ["counts"] }],
      "sub-1",
    );
    assert.equal(submission, null);
    assert.equal(
      clarificationAnswersComplete(SAMPLE_CARD, [{ questionId: "data_source", optionIds: ["counts"] }]),
      false,
    );
  });

  it("伪造选项 id 返回 null", () => {
    const submission = buildClarificationSubmission(
      SAMPLE_CARD,
      [
        { questionId: "data_source", optionIds: ["invented"] },
        { questionId: "group_column", optionIds: ["tissue"] },
      ],
      "sub-1",
    );
    assert.equal(submission, null);
  });

  it("非法 submissionId 返回 null", () => {
    const submission = buildClarificationSubmission(
      SAMPLE_CARD,
      [
        { questionId: "data_source", optionIds: ["counts"] },
        { questionId: "group_column", optionIds: ["tissue"] },
      ],
      "bad id!",
    );
    assert.equal(submission, null);
  });

  it("答完所有必答题才算 complete（文本题可选）", () => {
    assert.equal(
      clarificationAnswersComplete(SAMPLE_CARD, [
        { questionId: "data_source", optionIds: ["counts"] },
        { questionId: "group_column", optionIds: ["tissue"] },
      ]),
      true,
    );
  });
});

describe("clarificationUiStatus — 服务端派生状态映射", () => {
  it("无状态/未知状态不猜测", () => {
    assert.equal(clarificationUiStatus(undefined), "none");
    assert.equal(clarificationUiStatus({ cardId: "c", status: "weird" as ClarificationState["status"] }), "none");
  });

  it("四种状态直通", () => {
    for (const status of ["pending", "processing", "submitted", "superseded"] as const) {
      assert.equal(clarificationUiStatus({ cardId: "c", status }), status);
    }
  });
});

describe("clarificationAnswerSummary / clarificationErrorMessage — 只读展示", () => {
  it("摘要映射题目标题 + 选项文案 + 自定义文本", () => {
    const summary = clarificationAnswerSummary(SAMPLE_CARD, [
      { questionId: "data_source", optionIds: ["counts"], text: "自己跑的" },
      { questionId: "group_column", optionIds: ["tissue"] },
    ]);
    assert.deepEqual(summary, [
      { questionId: "data_source", title: "数据来源", value: "Counts 矩阵、自己跑的" },
      { questionId: "group_column", title: "样本分组列", value: "tissue" },
    ]);
  });

  it("跳过未作答题目", () => {
    const summary = clarificationAnswerSummary(SAMPLE_CARD, [
      { questionId: "group_column", optionIds: ["age"] },
    ]);
    assert.equal(summary.length, 1);
    assert.equal(summary[0].value, "age");
  });

  it("错误信封优先 message，再按 code 兜底", () => {
    assert.equal(clarificationErrorMessage({ code: "clarification_conflict", message: "冲突了" }), "冲突了");
    assert.equal(clarificationErrorMessage({ code: "clarification_superseded" }), "该澄清卡已过期或已被新主题替代。");
    assert.equal(clarificationErrorMessage(null), "提交失败，请稍后重试。");
    assert.equal(clarificationErrorMessage("boom"), "提交失败，请稍后重试。");
  });
});

describe("newClarificationSubmissionId — 稳定且符合共享标识契约", () => {
  it("返回满足 identifier 正则的 id", () => {
    const id = newClarificationSubmissionId();
    assert.match(id, /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/);
  });
});

describe("ClarificationCardView — SSR 状态渲染", () => {
  it("pending：渲染题目/选项/提交按钮，必答未答时禁用，不显示已提交", () => {
    const html = render(SAMPLE_CARD, { cardId: "cl_sample", status: "pending" });
    assert.match(html, /data-clarification-status="pending"/);
    assert.match(html, /补充分析细节/);
    assert.match(html, /数据来源/);
    assert.match(html, /Counts 矩阵/);
    assert.match(html, /样本分组列/);
    assert.match(html, /提交/);
    assert.match(html, /请先回答所有带 \* 的必答题/);
    assert.doesNotMatch(html, /已提交/);
    assert.doesNotMatch(html, /正在处理/);
    // 必答未答 → 提交按钮 disabled
    assert.match(html, /disabled=""/);
  });

  it("pending：按 questions 顺序编号，渲染 option.description，并暴露 Submit 标签", () => {
    const html = render(SAMPLE_CARD, { cardId: "cl_sample", status: "pending" });
    assert.match(html, /1\.\s*数据来源/);
    assert.match(html, /2\.\s*样本分组列/);
    assert.match(html, /3\.\s*备注/);
    assert.match(html, /已对齐的表达计数表/);
    assert.match(html, /测序原始读段/);
    assert.match(html, /组织类型列/);
    assert.match(html, /type="radio"/);
    assert.match(html, /其他/);
    assert.match(html, /aria-label="Submit"/);
    assert.match(html, />提交</);
  });

  it("processing：保持禁用、不显示已提交、明确「处理中」", () => {
    const html = render(SAMPLE_CARD, { cardId: "cl_sample", status: "processing", submissionId: "sub-1" });
    assert.match(html, /data-clarification-status="processing"/);
    assert.match(html, /回答已接收，正在处理/);
    assert.doesNotMatch(html, />已提交</);
    assert.doesNotMatch(html, />提交</);
  });

  it("processing：展示已保存的只读回答，仅允许匹配快照重试", () => {
    const retrySubmission = { cardId: "cl_sample", submissionId: "sub-1", answers: [
      { questionId: "data_source", optionIds: ["counts"] },
      { questionId: "group_column", optionIds: ["tissue"] },
      { questionId: "notes", optionIds: [], text: "保留的备注" },
    ] };
    const html = render(SAMPLE_CARD, { cardId: "cl_sample", status: "processing", submissionId: "sub-1", retrySubmission });
    assert.match(html, /重试处理/);
    assert.match(html, /保留的备注/);
    assert.doesNotMatch(html, />已提交</);
    const wrongId = render(SAMPLE_CARD, { cardId: "cl_sample", status: "processing", submissionId: "other", retrySubmission });
    assert.doesNotMatch(wrongId, /重试处理|保留的备注/);
  });

  it("submitted：只读展示规范化答案与「已提交」徽标，无提交按钮", () => {
    const html = render(SAMPLE_CARD, {
      cardId: "cl_sample",
      status: "submitted",
      submissionId: "sub-1",
      answers: [
        { questionId: "data_source", optionIds: ["counts"] },
        { questionId: "group_column", optionIds: ["tissue"] },
      ],
    });
    assert.match(html, /data-clarification-status="submitted"/);
    assert.match(html, /已提交/);
    assert.match(html, /数据来源：/);
    assert.match(html, /Counts 矩阵/);
    assert.match(html, /样本分组列：/);
    assert.match(html, /tissue/);
    assert.doesNotMatch(html, />提交</);
  });

  it("superseded：显示过期提示、不可提交", () => {
    const html = render(SAMPLE_CARD, { cardId: "cl_sample", status: "superseded" });
    assert.match(html, /data-clarification-status="superseded"/);
    assert.match(html, /已过期或已被新主题替代/);
    assert.doesNotMatch(html, />提交</);
  });

  it("text 题渲染 textarea；multiple 渲染选项组", () => {
    const multipleCard: ClarificationCard = {
      kind: "clarification",
      version: 1,
      id: "cl_multi",
      title: "多选",
      questions: [
        {
          id: "samples",
          title: "样本",
          type: "multiple",
          required: true,
          allowCustomAnswer: false,
          options: [
            { id: "a", label: "A" },
            { id: "b", label: "B" },
          ],
        },
        { id: "note", title: "说明", type: "text", required: false, allowCustomAnswer: false, options: [] },
      ],
    };
    const html = render(multipleCard, { cardId: "cl_multi", status: "pending" });
    assert.match(html, /<textarea/);
    assert.match(html, />A</);
    assert.match(html, />B</);
  });
});
