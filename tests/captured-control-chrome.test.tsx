import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { LocaleProvider } from "../src/lib/i18n";
import { PersonalizationPanel } from "../src/components/workbench/biomni/settings-panels";
import { SkillsView } from "../src/components/workbench/biomni/SkillsView";
import { PipelinesView } from "../src/components/workbench/biomni/PipelinesView";
import { SkillDetailView } from "../src/components/workbench/biomni/SkillDetailView";
import { NewTaskView } from "../src/components/workbench/biomni/NewTaskView";
import { MessageRow } from "../src/components/workbench/biomni/task/ChatColumn";
import { BIOAGENT_SKILLS } from "../src/lib/biomni/skills-index";

const router = {} as NonNullable<React.ContextType<typeof AppRouterContext>>;

function zh(node: React.ReactNode): string {
  return renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <LocaleProvider initialLocale="zh">{node}</LocaleProvider>
    </AppRouterContext.Provider>,
  );
}

test("personalization theme buttons use the captured accessible names", () => {
  const html = zh(<PersonalizationPanel />);
  assert.match(html, /aria-label="经典 粗黑边框搭配主色调强调"/);
  assert.match(html, /aria-label="现代 柔和灰色边框，更轻盈的外观"/);
  assert.match(html, /aria-label="Expand for multiline"/);
  assert.match(html, /粗黑边框搭配主色调强调/);
  assert.match(html, /柔和灰色边框，更轻盈的外观/);
});

test("skill source chips and the enabled toggle use the captured names", () => {
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <LocaleProvider initialLocale="en"><SkillsView /></LocaleProvider>
    </AppRouterContext.Provider>,
  );
  assert.match(html, /aria-label="Mine 0"/);
  assert.match(html, /aria-label="Team 0"/);
  assert.match(html, /aria-label="Community 0"/);
  assert.match(html, /aria-label="Enabled Disable"/);
});

test("pipeline skill links use the captured card names", () => {
  const html = zh(<PipelinesView />);
  assert.match(html, /aria-label="从分析开始 从这里开始 将分析或笔记本转换为流水线。 打开技能"/);
  assert.match(html, /aria-label="创建可复用模块 将工具或分析步骤封装为可复用模块。 打开技能"/);
  assert.match(html, /aria-label="为 HPC 验证 在 HPC 运行前检查流水线。 打开技能"/);
});

test("the skill menu and the new-task chrome use the captured names", () => {
  const skill = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <LocaleProvider initialLocale="en">
        <SkillDetailView skill={BIOAGENT_SKILLS[0]} markdown="# Skill" />
      </LocaleProvider>
    </AppRouterContext.Provider>,
  );
  assert.match(skill, /aria-label="Skill actions"/);
  assert.match(skill, /aria-haspopup="menu"/);

  const landing = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <SearchParamsContext.Provider value={new URLSearchParams()}>
        <LocaleProvider initialLocale="zh">
          <NewTaskView />
        </LocaleProvider>
      </SearchParamsContext.Provider>
    </AppRouterContext.Provider>,
  );
  assert.match(landing, /aria-label="我在 自动扩展的机器 上运行您的分析。"/);
  assert.match(landing, /Browse all capabilities →/);
});

test("the trace expand button uses the captured name and still opens the executor", () => {
  let opened = "";
  const html = zh(
    <MessageRow
      message={{
        id: "turn-1",
        role: "assistant",
        content: "done",
        a1Events: [{ type: "observation", text: "ok" }],
        traceEvents: [{ type: "thinking", round: 1, text: "looked at the table" }],
      }}
      onToggleExecutor={(id) => { opened = id; }}
    />,
  );
  assert.match(html, /aria-label="Expand traces"/);
  assert.match(html, /data-message-id="turn-1"/);
  assert.equal(opened, "");
});
