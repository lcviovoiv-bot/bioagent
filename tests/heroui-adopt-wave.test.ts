import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_NAME_ZH, SLOGAN_ZH, TAGLINE_ZH } from "../src/lib/brand";

const root = process.cwd();

function read(rel: string) {
  return readFileSync(join(root, rel), "utf8");
}

describe("HeroUI ADOPT wave (workbench hybrid)", () => {
  it("keeps muted Typography mapped to muted-foreground", () => {
    const css = read("src/app/globals.css");
    assert.match(css, /\.typography--color-muted[\s\S]*muted-foreground/);
    assert.match(css, /--background:\s*#ffffff/);
    assert.match(css, /--accent:\s*#0284c7/);
  });

  it("ADOPTs brand + SLOGAN Typography in workbench header", () => {
    const wb = read("src/components/workbench/Workbench.tsx");
    assert.match(wb, /from "@heroui\/react"/);
    assert.match(wb, /Typography\.Heading/);
    assert.match(wb, /PRODUCT_NAME_ZH/);
    assert.match(wb, /SLOGAN_ZH/);
    // Header renders the slogan as the single title line (brand mark dropped
    // from the top bar; account/wallet entries live in the profile card).
    assert.match(wb, /Typography\.Heading[\s\S]{0,120}\{SLOGAN_ZH\}/);
  });

  it("composes the ZH slogan from the brand name + tagline", () => {
    // The app title reads 智生云算：AI 智能体驱动的生信分析平台.
    assert.ok(SLOGAN_ZH.startsWith(PRODUCT_NAME_ZH), "slogan must lead with the brand name");
    assert.equal(SLOGAN_ZH, `${PRODUCT_NAME_ZH}：${TAGLINE_ZH}`);

    // The login card already prints the product name as its headline, so it
    // shows the tagline alone — rendering SLOGAN_ZH there would print 智生云算
    // twice inside one card.
    const login = read("src/app/login/page.tsx");
    assert.match(login, /TAGLINE_ZH/);
    assert.doesNotMatch(login, /SLOGAN_ZH/);
  });

  it("collapses the 分析项目 sidebar group by default", () => {
    const wb = read("src/components/workbench/Workbench.tsx");
    // The group header doubles as a disclosure toggle whose body is unmounted
    // while closed, and the group opts into the collapsed default so the rail
    // opens as a short, scannable list.
    assert.match(wb, /function CollapsibleSidebarGroup\(/);
    assert.match(wb, /defaultOpen = false/);
    assert.match(wb, /\{open \? <div>\{children\}<\/div> : null\}/);
    assert.match(wb, /<CollapsibleSidebarGroup label="分析项目" count=\{filteredPlans\.length\}>/);
    assert.match(wb, /<\/CollapsibleSidebarGroup>/);
    // 数据集 keeps the plain label — only the projects group folds.
    assert.match(wb, /<SidebarGroupLabel>数据集<\/SidebarGroupLabel>/);
  });

  it("keeps the left rail header icon-only (no clipped brand text)", () => {
    const wb = read("src/components/workbench/Workbench.tsx");
    // panelLeft glyph stands in for the brand mark; the slogan survives only
    // as a tooltip so the header cannot render truncated text.
    assert.match(wb, /title=\{SLOGAN_ZH\}[\s\S]{0,200}<Icon\.panelLeft \/>/);
  });

  it("ADOPTs Chat shell Typography + Button/Input; keeps send logic", () => {
    const chat = read("src/components/workbench/ChatPane.tsx");
    assert.match(chat, /from "@heroui\/react"/);
    assert.match(chat, /\bButton\b/);
    assert.match(chat, /\bInput\b/);
    assert.match(chat, /Typography\.Paragraph|Typography\.Prose/);
    assert.match(chat, /ScrollShadow/);
    // Send logic moved to the SSE thinking-process stream (BioMaster parity);
    // the chat turn is still issued by the client, just via /api/chat/stream.
    assert.match(chat, /streamZhisheng|"\/api\/chat"|\/api\/chat/);
    assert.match(chat, /onPress/);
  });

  it("Chat panes auto-scroll to the newest message", () => {
    const chat = read("src/components/workbench/ChatPane.tsx");
    // The list viewport is a ref onto HeroUI ScrollShadow's div.
    assert.match(chat, /listRef\s*=\s*useRef<HTMLDivElement>/);
    assert.match(chat, /<ScrollShadow[\s\S]{0,120}ref=\{listRef\}/);
    assert.match(chat, /onScroll=\{handleScroll\}/);
    // Appending a message or a progress stage scrolls the viewport to the end.
    assert.match(chat, /\}, \[messages, progress\]\)/);
    assert.match(chat, /scrollTo\(\{\s*top:\s*el\.scrollHeight/);
    // Sending re-pins, so a manual scroll-up cannot strand the new message.
    assert.match(chat, /pinnedRef\.current\s*=\s*true/);
  });

  it("ADOPTs Jobs shell Chip/Card/EmptyState; KEEP revise native button", () => {
    const jobs = read("src/components/workbench/JobsPane.tsx");
    assert.match(jobs, /from "@heroui\/react"/);
    assert.match(jobs, /\bChip\b/);
    assert.match(jobs, /\bCard\b/);
    assert.match(jobs, /\bEmptyState\b/);
    assert.match(jobs, /Typography/);
    assert.match(jobs, /修订并再确认/);
    // revise CTA stays native <button>, not HeroUI Button
    assert.match(jobs, /<button[\s\S]*修订并再确认/);
    assert.doesNotMatch(jobs, /<Button[\s\S]*修订并再确认/);
  });

  it("ADOPTs Plan titles/muted Typography; KEEP confirm + upload + checkbox", () => {
    const plan = read("src/components/workbench/PlanPane.tsx");
    assert.match(plan, /from "@heroui\/react"/);
    assert.match(plan, /Typography\.Heading/);
    assert.match(plan, /FileUploader/);
    assert.match(plan, /type="checkbox"/);
    assert.match(plan, /\/api\/plans\/\$\{plan\.id\}\/confirm/);
    assert.match(plan, /bg-emerald-600/);
    assert.doesNotMatch(plan, /from "@heroui\/react".*Button|Button.*from "@heroui\/react"/);
    // confirm remains native button
    assert.match(plan, /<button[\s\S]*CONFIRM_COPY\.approveButton|CONFIRM_COPY\.approveButton/);
  });

  it("does not invent a second type scale in globals", () => {
    const css = read("src/app/globals.css");
    assert.doesNotMatch(css, /--heroui-font-size|--type-scale/);
  });
});
