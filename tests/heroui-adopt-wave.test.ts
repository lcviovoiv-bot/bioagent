import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_NAME_ZH, SLOGAN_ZH, TAGLINE_ZH } from "../src/lib/brand";

/**
 * WB2B — the old HeroUI ADOPT wave gate, re-anchored on the native stand-ins.
 * Every behavioural commitment survives; the only thing that changed is WHERE
 * the primitives come from (@heroui/react → workbench native-ui).
 */
const root = process.cwd();

function read(rel: string) {
  return readFileSync(join(root, rel), "utf8");
}

const NATIVE_IMPORT = /from "\.\/native-ui"/;

describe("native workbench wave (post-HeroUI)", () => {
  it("maps muted text to muted-foreground through the native stand-ins", () => {
    const native = read("src/components/workbench/native-ui.tsx");
    assert.match(native, /muted: "text-muted-foreground"/);
    const css = read("src/app/globals.css");
    assert.match(css, /--background:\s*#ffffff/);
    assert.match(css, /--accent:\s*#ebeef2/); // DeepSeek Harness neutral surface.
  });

  it("keeps brand + SLOGAN Typography in the workbench header", () => {
    const wb = read("src/components/workbench/Workbench.tsx");
    assert.match(wb, NATIVE_IMPORT);
    assert.match(wb, /Typography\.Heading/);
    assert.match(wb, /PRODUCT_NAME_ZH/);
    assert.match(wb, /SLOGAN_ZH/);
    assert.match(wb, /Typography\.Heading[\s\S]{0,120}\{SLOGAN_ZH\}/);
  });

  it("composes the ZH slogan from the brand name + tagline", () => {
    assert.ok(SLOGAN_ZH.startsWith(PRODUCT_NAME_ZH), "slogan must lead with the brand name");
    assert.equal(SLOGAN_ZH, `${PRODUCT_NAME_ZH}：${TAGLINE_ZH}`);
    const authShell = read("src/components/auth/auth-shell.tsx");
    assert.match(authShell, /<BrandLogo\b/);
    assert.doesNotMatch(authShell, /SLOGAN_ZH/);
  });

  it("keeps the 分析项目 sidebar group collapsible and open by default", () => {
    const wb = read("src/components/workbench/Workbench.tsx");
    assert.match(wb, /function CollapsibleSidebarGroup\(/);
    assert.match(wb, /defaultOpen = false/);
    assert.match(wb, /\{open \? <div>\{children\}<\/div> : null\}/);
    assert.match(wb, /<CollapsibleSidebarGroup label="分析项目" count=\{filteredTasks\.length\} defaultOpen>/);
    assert.match(wb, /<\/CollapsibleSidebarGroup>/);
    assert.match(wb, /<SidebarGroupLabel><T>\{"数据集"\}<\/T><\/SidebarGroupLabel>/);
  });

  it("keeps the left rail header icon-only (no clipped brand text)", () => {
    const wb = read("src/components/workbench/Workbench.tsx");
    assert.match(wb, /title=\{SLOGAN_ZH\}[\s\S]{0,200}<Icon\.panelLeft \/>/);
  });

  it("Chat shell keeps Button/Input/Typography/ScrollShadow through the native stand-ins; send logic unchanged", () => {
    const chat = read("src/components/workbench/ChatPane.tsx");
    assert.match(chat, NATIVE_IMPORT);
    assert.doesNotMatch(chat, /@heroui/);
    assert.match(chat, /\bButton\b/);
    assert.match(chat, /\bInput\b/);
    assert.match(chat, /Typography\.Paragraph/);
    assert.match(chat, /ScrollShadow/);
    assert.match(chat, /streamZhisheng|"\/api\/chat"|\/api\/chat/);
    // The old HeroUI onPress prop is preserved by the native Button stand-in.
    assert.match(chat, /onPress/);
  });

  it("Chat auto-scrolls on user turns only, never on assistant replies", () => {
    const chat = read("src/components/workbench/ChatPane.tsx");
    // The list viewport ref now sits on the native ScrollShadow's div.
    assert.match(chat, /listRef\s*=\s*useRef<HTMLDivElement>/);
    assert.match(chat, /<ScrollShadow[\s\S]{0,120}ref=\{listRef\}/);
    assert.match(chat, /scrollTo\(\{\s*top:\s*el\.scrollHeight/);
    assert.match(chat, /last\?\.role !== "user"\) return/);
    assert.match(chat, /\}, \[messages\]\)/);
    assert.doesNotMatch(chat, /\[messages, progress\]/);
    assert.doesNotMatch(chat, /pinnedRef/);
  });

  it("renders the chat catalog card collapsed by default", () => {
    const chat = read("src/components/workbench/ChatPane.tsx");
    assert.match(chat, /function PipelineCards\(/);
    assert.match(chat, /const \[open, setOpen\] = useState\(false\)/);
    assert.match(chat, /分析项目目录/);
    assert.match(chat, /aria-expanded=\{open\}/);
    assert.match(chat, /<PipelineCards[\s\S]{0,120}items=\{catalogItems\}/);
    assert.match(chat, /\{open \? \([\s\S]{0,400}groupCatalogItemsByDomain\(items\)/);
  });

  it("Jobs shell keeps Chip/Card/EmptyState; the revise CTA stays native", () => {
    const jobs = read("src/components/workbench/JobsPane.tsx");
    assert.match(jobs, NATIVE_IMPORT);
    assert.doesNotMatch(jobs, /@heroui/);
    assert.match(jobs, /\bChip\b/);
    assert.match(jobs, /\bCard\b/);
    assert.match(jobs, /\bEmptyState\b/);
    assert.match(jobs, /Typography/);
    assert.match(jobs, /修订并再确认/);
    assert.match(jobs, /<button[\s\S]*修订并再确认/);
    assert.doesNotMatch(jobs, /<Button[\s\S]*修订并再确认/);
  });

  it("Plan keeps Heading titles/muted text; confirm + upload + checkbox unchanged", () => {
    const plan = read("src/components/workbench/PlanPane.tsx");
    assert.match(plan, NATIVE_IMPORT);
    assert.doesNotMatch(plan, /@heroui/);
    assert.match(plan, /Typography\.Heading/);
    assert.match(plan, /FileUploader/);
    assert.match(plan, /type="checkbox"/);
    assert.match(plan, /\/api\/plans\/\$\{plan\.id\}\/confirm/);
    assert.match(plan, /bg-emerald-600/);
  });

  it("does not invent a second type scale in globals", () => {
    const css = read("src/app/globals.css");
    assert.doesNotMatch(css, /--heroui-font-size|--type-scale/);
  });
});
