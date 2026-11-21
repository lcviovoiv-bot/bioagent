"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleHelp,
  FlaskConical,
  LayoutDashboard,
  Paperclip,
  Search,
  Send,
  Shuffle,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { BrandMark } from "@/components/brand/brand-mark";
import { ComposerAddMenu } from "@/components/workbench/ComposerAddMenu";
import { ComposerTypeahead, useComposerTypeahead } from "@/components/workbench/ComposerTypeahead";
import { DRAFT_CONVERSATION_ID, stashDraftTurn } from "@/components/workbench/biomni/task/draft";
import { authHeaders } from "@/lib/client-auth";
import { cleanDisplayName } from "@/lib/display-name";
import { cn } from "@/lib/utils";
import { T, useI18n } from "@/lib/i18n";
import { describeDuplicates, uploadFiles, type ListedFile, type UploadedFile } from "@/lib/uploads/client";
import { extractClipboardImageFiles, isImageAttachmentName } from "@/lib/uploads/paste-image";
import { MAX_SMILES_LENGTH, moleculePromptBlock, sanitizeSmiles } from "@/lib/runtime/molecule-input";

/* 复刻 /new：落地页 —— 问候 + 大输入卡 + BioAgent 应用 + Explore capabilities */

const APPS = [
  { id: "mjff", label: "MJFF T2T Parkinson’s Atlas" },
  { id: "target-atlas", label: "Target Atlas (beta)" },
];

const CAPABILITIES = [
  {
    id: "sgrna-crispr-design",
    tag: "Molecular Design",
    beta: false,
    title: "sgRNA / CRISPR design",
    desc: "Design guides for knockout, CRISPRa, or CRISPRi.",
    kind: "Skill",
    skillId: "sgrna-design",
    skillTitle: "sgRNA Design",
    prompt: "Design sgRNA guides for knockout, CRISPRa, or CRISPRi against my target genes, with off-target checks and ranking.",
  },
  {
    id: "binder-antibody-design",
    tag: "Molecular Design",
    beta: false,
    title: "Binder & antibody design",
    desc: "De-novo binder / antibody design (RFdiffusion / RFantibody).",
    kind: "Skill",
    skillId: "binder-antibody-design",
    prompt: "Design a de-novo binder or antibody for my target using RFdiffusion / RFantibody workflows and summarize developability.",
  },
  {
    id: "protein-structure-prediction",
    tag: "Molecular Design",
    beta: false,
    title: "Protein structure prediction",
    desc: "Predict 3D structure (AlphaFold / Boltz / Chai / ESMFold).",
    kind: "Skill",
    skillId: "protein-structure-prediction",
    prompt: "Predict 3D structure for my protein sequences with AlphaFold / Boltz / Chai / ESMFold and summarize confidence.",
  },
  {
    id: "cell-therapy-car-design",
    tag: "Molecular Design",
    beta: false,
    title: "Cell-therapy / CAR design",
    desc: "CAR construct design and cell-therapy screen readout analysis.",
    kind: "Skill",
    skillId: "cell-therapy-car-design",
    prompt: "Design a CAR construct and analyze cell-therapy screen readout for my target.",
  },
  {
    id: "admet-docking",
    tag: "Drug Discovery",
    beta: false,
    title: "ADMET & docking",
    desc: "Predict ADMET properties and dock small molecules (AutoDock Vina).",
    kind: "Skill",
    skillId: "admet-docking",
    prompt: "Predict ADMET properties and dock my small molecules with AutoDock Vina.",
  },
  {
    id: "create-your-own-skill",
    tag: "General",
    beta: false,
    title: "Create your own skill",
    desc: "Package and share reusable skills and workflows for your team.",
    kind: "Skill",
    skillId: "",
    prompt: "Help me package a reusable skill or workflow for my team.",
  },
  {
    id: "cell-cell-communication",
    tag: "Transcriptomics",
    beta: false,
    title: "Cell–cell communication",
    desc: "Ligand–receptor interaction networks from scRNA-seq.",
    kind: "Skill",
    skillId: "cell-cell-communication",
    prompt: "Infer ligand-receptor interaction networks from my scRNA-seq dataset.",
  },
  {
    id: "wet-lab-adaptyv",
    tag: "General",
    beta: false,
    title: "Wet-lab characterization (Adaptyv)",
    desc: "Order and read out protein binding / expression assays via Adaptyv Bio.",
    kind: "Skill",
    skillId: "wet-lab-adaptyv",
    prompt: "Order and read out protein binding / expression assays via Adaptyv Bio.",
  },

  {
    id: "antibody-developability-humanization",
    tag: "Molecular Design",
    beta: true,
    title: "Antibody developability & humanization",
    desc: "Liability, immunogenicity, and humanization assessment for antibody and nanobody sequences.",
    kind: "Skill",
    skillId: "antibody-developability-humanization",
    prompt: "Assess developability and humanization for my antibody or nanobody sequences, including sequence liabilities, immunogenicity, CDR grafting and humanization scoring.",
  },
  {
    id: "pooled-crispr-screens",
    tag: "Transcriptomics",
    beta: true,
    title: "Pooled CRISPR screens",
    desc: "Perturb-seq / CROP-seq single-cell screen analysis.",
    kind: "Skill",
    skillId: "pooled-crispr-screens",
    prompt: "Analyze a pooled CRISPR screen with single-cell RNA-seq readout (Perturb-seq or CROP-seq), link guides to transcriptional phenotypes and summarize the results.",
  },
  {
    id: "signature-reversal-lincs",
    tag: "MULTI-OMICS",
    beta: true,
    title: "Signature reversal (connectivity map)",
    desc: "Find perturbations that reverse a disease signature (LINCS L1000).",
    kind: "Skill",
    skillId: "signature-reversal-lincs",
    prompt: "Find perturbations that reverse my disease expression signature using LINCS L1000 connectivity mapping, with reproducibility and control checks.",
  },
  {
    id: "survival-and-clinical-outcomes",
    tag: "Multi-omics",
    title: "Survival & clinical outcomes",
    desc: "Kaplan–Meier, Cox regression, and risk stratification.",
    kind: "Skill",
    skillId: "survival-analysis-clinical",
    prompt:
      "Run a survival analysis on breast cancer clinical data to identify prognostic factors and stratify patients by risk. Generate a PDF report with an intro, methods, results, conclusions and figures from all of the analyses you perform.",
  },
  {
    id: "tissue-expression-specificity-safety",
    tag: "DRUG DISCOVERY",
    title: "Tissue expression specificity & safety",
    desc: "Target expression across tissues (GTEx / HPA) for specificity and on-target safety.",
    kind: "Skill",
    skillId: "tissue-expression-specificity",
    prompt:
      "Assess tissue-expression specificity and on-target safety risk for a target across GTEx and the Human Protein Atlas, flagging tissues with high baseline expression. Generate a PDF report with an intro, methods, results, conclusions and figures from all of the analyses you perform.",
  },
  {
    id: "target-prioritization",
    tag: "DRUG DISCOVERY",
    title: "Target prioritization (scRNA-seq)",
    desc: "End-to-end disease analysis with genetic evidence to prioritize targets.",
    kind: "Skill",
    skillId: "scrna-disease-drug-discovery",
    prompt:
      "Run an end-to-end scRNA-seq disease drug discovery analysis on GSE195452 systemic sclerosis skin biopsies with genetic evidence integration to identify and prioritize therapeutic targets. Perform differential expression, pathway analysis, ligand-receptor interactions, genetic target evidence from Open Targets and GeneBass, and multi-omics target prioritization. Generate a PDF report with intro, methods, results, conclusions and figures.",
  },
  {
    id: "gene-constraint-analysis",
    tag: "GENOMICS & GENETICS",
    title: "Gene constraint analysis",
    desc: "Flag loss-of-function intolerant genes with gnomAD LOEUF and pLI.",
    kind: "Skill",
    skillId: "genetic-constraint-gating",
    prompt:
      "Flag which of my candidate genes are loss-of-function intolerant using gnomAD constraint metrics (LOEUF and pLI). Generate a PDF report with an intro, methods, results, conclusions and figures from all of the analyses you perform.",
  },
  {
    id: "wes-variant-calling",
    tag: "GENOMICS & GENETICS",
    title: "WES variant calling",
    desc: "Call germline variants with GATK and DeepVariant.",
    kind: "Skill",
    skillId: "variant-calling-from-sequencing",
    prompt:
      "Call germline variants from a whole-exome sequencing dataset using GATK and DeepVariant, and produce an annotated VCF. Generate a PDF report with an intro, methods, results, conclusions and figures from all of the analyses you perform.",
  },
  {
    id: "sarek-variant-pipeline",
    tag: "GENOMICS & GENETICS",
    title: "Sarek variant pipeline",
    desc: "Run nf-core/sarek with samplesheet validation and plan approval.",
    kind: "Pipeline",
    skillId: "",
    prompt:
      "Run nf-core/sarek on my uploaded sequencing data for variant calling. Build and validate the samplesheet, asking me whether this is germline or tumor/normal and for missing patient/sample labels, genome reference, or variant caller. Show me the configured pipeline plan and expected outputs for approval before running it, then summarize the variant calls and QC.",
  },
  {
    id: "variant-calling-from-sequencing",
    tag: "GENOMICS & GENETICS",
    title: "Variant calling from sequencing",
    desc: "Call variants from FASTQ / BAM (GATK / DeepVariant) to VCF.",
    kind: "Skill",
    skillId: "variant-calling-from-sequencing",
    prompt:
      "Call variants from my sequencing data (FASTQ or BAM) using GATK and DeepVariant, and produce an annotated VCF. Generate a PDF report with an intro, methods, results, conclusions and figures from all of the analyses you perform.",
  },
  {
    id: "experimental-design-statistics",
    tag: "EXPERIMENTAL DESIGN",
    title: "Experimental design & statistics",
    desc: "Power analysis, sample size, batch design, multiple-testing correction.",
    kind: "Skill",
    skillId: "experimental-design-statistics",
    prompt:
      "Design my experiment and the statistical analysis: power analysis, sample size, batch design and multiple-testing correction. Generate a PDF report with an intro, methods, results, conclusions and figures from all of the analyses you perform.",
  },
];

/** 能力卡片中文文案；键为卡片 id，缺省时回落到英文原文。 */
const CAPABILITY_ZH: Record<string, { tag: string; title: string; desc: string }> = {
  "sgrna-crispr-design": {
    tag: "分子设计",
    title: "sgRNA / CRISPR 设计",
    desc: "为 knockout、CRISPRa 或 CRISPRi 设计向导。",
  },
  "binder-antibody-design": {
    tag: "分子设计",
    title: "结合物与抗体设计",
    desc: "从头结合物 / 抗体设计（RFdiffusion / RFantibody）。",
  },
  "antibody-developability-humanization": {
    tag: "分子设计",
    title: "抗体可开发性与人源化",
    desc: "评估抗体与纳米抗体序列的风险位点、免疫原性与人源化程度。",
  },
  "pooled-crispr-screens": {
    tag: "转录组学",
    title: "混合 CRISPR 筛选",
    desc: "Perturb-seq / CROP-seq 单细胞筛选分析。",
  },
  "signature-reversal-lincs": {
    tag: "多组学",
    title: "特征逆转（连接图谱）",
    desc: "寻找能逆转疾病表达特征的扰动（LINCS L1000）。",
  },
  "survival-and-clinical-outcomes": {
    tag: "多组学",
    title: "生存与临床结局",
    desc: "Kaplan–Meier、Cox 回归与风险分层。",
  },
  "tissue-expression-specificity-safety": {
    tag: "药物发现",
    title: "组织表达特异性与安全性",
    desc: "看靶点在各组织（GTEx / HPA）的表达，评估特异性与在靶安全性。",
  },
  "target-prioritization": {
    tag: "药物发现",
    title: "靶点优先级（scRNA-seq）",
    desc: "结合遗传证据做端到端疾病分析，排出靶点优先级。",
  },
  "gene-constraint-analysis": {
    tag: "基因组与遗传学",
    title: "基因约束分析",
    desc: "用 gnomAD 的 LOEUF 与 pLI 标出功能缺失不耐受的基因。",
  },
  "wes-variant-calling": {
    tag: "基因组与遗传学",
    title: "全外显子变异检测",
    desc: "用 GATK 与 DeepVariant 检出胚系变异。",
  },
  "sarek-variant-pipeline": {
    tag: "基因组与遗传学",
    title: "Sarek 变异流程",
    desc: "跑 nf-core/sarek，含 samplesheet 校验与计划确认。",
  },
  "variant-calling-from-sequencing": {
    tag: "基因组与遗传学",
    title: "测序数据变异检测",
    desc: "从 FASTQ / BAM 检出变异（GATK / DeepVariant），输出 VCF。",
  },
  "experimental-design-statistics": {
    tag: "实验设计",
    title: "实验设计与统计",
    desc: "把握度分析、样本量、批次设计与多重检验校正。",
  },
};

/** 2026-11-09 target state: these three cards are the /new default；其余卡片（含三张必留卡片）保留在数据里，可通过搜索/随机到达。 */
const DEFAULT_CAPABILITY_IDS = [
  "sgrna-crispr-design",
  "binder-antibody-design",
  "survival-and-clinical-outcomes",
] as const;

function highlightMatch(text: string, query: string) {
  const needle = query.trim();
  if (!needle) return text;
  const lowerText = text.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let index = lowerText.indexOf(lowerNeedle);
  let key = 0;
  while (index !== -1) {
    if (index > cursor) parts.push(<span key={key++}>{text.slice(cursor, index)}</span>);
    parts.push(<mark key={key++} className="rounded-[2px] bg-yellow-200/80 text-inherit">{text.slice(index, index + needle.length)}</mark>);
    cursor = index + needle.length;
    index = lowerText.indexOf(lowerNeedle, cursor);
  }
  if (cursor < text.length) parts.push(<span key={key++}>{text.slice(cursor)}</span>);
  return parts;
}

export function NewTaskView({ nickname, appsCollapsed = false, showCapabilities = true }: { nickname?: string; appsCollapsed?: boolean; showCapabilities?: boolean }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale } = useI18n();
  const [value, setValue] = useState("");
  const [autoMode, setAutoMode] = useState(true);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const uploadInFlight = useRef(false);

  function onUploadingChange(active: boolean) {
    uploadInFlight.current = active;
    setUploading(active);
  }
  const [query, setQuery] = useState("");
  const [appRowOpen, setAppRowOpen] = useState(!appsCollapsed);
  const [capOpen, setCapOpen] = useState(showCapabilities);
  const [capSeed, setCapSeed] = useState(0);
  const [nick, setNick] = useState(nickname || "");
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  /** 附件清单（「+」菜单与文件选择器由 ComposerAddMenu 提供） */
  const [attachedFiles, setAttachedFiles] = useState<Pick<ListedFile, "id" | "name">[]>([]);
  const [selectedSkill, setSelectedSkill] = useState<{ id: string; name: string } | null>(null);
  const [model, setModel] = useState<"standard" | "max">("standard");
  const [modelOpen, setModelOpen] = useState(false);
  // 首轮要跳到草稿路由跑流式：提前取回它的 chunk，点发送后几乎是瞬时切页。
  useEffect(() => {
    router.prefetch(`/workbench/t/${DRAFT_CONVERSATION_ID}`);
  }, [router]);
  const { typeaheadProps, onTextareaKeyDown, syncCaret, focusComposerTrigger } = useComposerTypeahead({
    value,
    onChange: setValue,
    textareaRef: areaRef,
    onAttachSkill: setSelectedSkill,
    onNavigate: (href) => router.push(href),
    disabled: sending,
    side: "up",
  });
  const [moleculeOpen, setMoleculeOpen] = useState(false);
  const [moleculeValue, setMoleculeValue] = useState("");
  const [moleculeError, setMoleculeError] = useState("");

  useEffect(() => {
    const prompt = searchParams.get("prompt");
    if (prompt) setValue(prompt);
    // Biomni parity: a skill page's "Open in chat" opens a task with that skill
    // attached. The binding travels as a URL param so the entry exists at all —
    // the audit measured 0/101 skill pages offering one.
    const skill = searchParams.get("skill");
    if (skill) setSelectedSkill({ id: skill, name: searchParams.get("skillName") || skill });
  }, [searchParams]);

  useEffect(() => {
    if (nickname) return;
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/auth/me", { headers: authHeaders() });
        if (!res.ok) return;
        const me = await res.json();
        if (alive) setNick(me?.user?.nickname ?? "");
      } catch {
        /* 昵称取不到就用默认称呼 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [nickname]);

  // 显示名清洗：去掉多余空白与 CJK 字间空格（"测 试" → "测试"）。
  const name = cleanDisplayName(nick) || "C";
  const greeting = locale === "en" ? `Hello, ${name}` : `你好，${name}`;

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(96, Math.min(260, el.scrollHeight))}px`;
  }, [value]);

  useEffect(() => {
    areaRef.current?.focus();
    // The captured pipeline "运行此流水线" link carries a prompt plus the
    // nf-core pipeline metadata; prefill it without overwriting a typed draft.
    const prompt = new URLSearchParams(window.location.search).get("prompt");
    if (prompt) setValue((current) => current || prompt);
  }, []);

  const addAttachedFiles = useCallback((files: UploadedFile[]) => {
    const records = files.flatMap(({ id, name: fileName, storedName }) => id ? [{ id, name: storedName || fileName }] : []);
    if (!records.length) return;
    setAttachedFiles((prev) => Array.from(new Map([...prev, ...records].map((file) => [file.id, file])).values()));
    requestAnimationFrame(() => areaRef.current?.focus());
  }, []);

  const pasteImages = useCallback(
    async (clipboardData: DataTransfer | null) => {
      const images = extractClipboardImageFiles(clipboardData);
      if (!images.length || sending || uploadInFlight.current) return false;
      onUploadingChange(true);
      const toastId = toast.loading(locale === "en" ? `Uploading ${images.length} image(s)…` : `正在上传 ${images.length} 张图片…`);
      try {
        const result = await uploadFiles(images);
        if (result.uploaded.length) {
          addAttachedFiles(result.uploaded);
          toast.success(
            locale === "en" ? `Uploaded ${result.uploaded.length} image(s)` : `已上传 ${result.uploaded.length} 张图片`,
            { id: toastId },
          );
          const dup = describeDuplicates(result.uploaded);
          if (dup) toast.info(dup);
          // Same cloud-drive refresh signal as the task composer paste path.
          window.dispatchEvent(new Event("bioagent:files-changed"));
        }
        if (result.failed.length) {
          toast.error(result.failed.slice(0, 3).map((file) => file.error).join(locale === "en" ? "; " : "；"), { id: toastId });
        }
        if (!result.uploaded.length && !result.failed.length) toast.dismiss(toastId);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : locale === "en" ? "Upload failed" : "上传失败", { id: toastId });
      } finally {
        onUploadingChange(false);
      }
      return true;
    },
    [addAttachedFiles, locale, sending],
  );

  const goTo = useCallback(
    (href: string) => {
      router.push(href);
    },
    [router],
  );

  const send = useCallback(() => {
    const typed = (areaRef.current?.value ?? value).trim();
    if (sending || uploadInFlight.current) return;
    if (!typed && !attachedFiles.length) return;
    const prompt = typed || (isImageAttachmentName(attachedFiles[0]?.name || "") ? "请查看附件中的图片。" : "请查看附件。");
    if (!prompt) return;
    // 跳转不等 agent：这一轮交给任务页用 SSE 跑（见 task/draft.ts）。
    // 技能与附件单独传参，不再拼进 query —— 用户在任务页看到的应该就是自己写的原文。
    stashDraftTurn({
      query: prompt,
      attachments: attachedFiles.map(({ id, name }) => ({ id, name })),
      ...(selectedSkill ? { skills: [selectedSkill.id] } : {}),
      modelTier: model,
    });
    setSending(true);
    setAttachedFiles([]);
    setSelectedSkill(null);
    router.push(`/workbench/t/${DRAFT_CONVERSATION_ID}`);
  }, [attachedFiles, model, router, selectedSkill, sending, value]);

  const searching = Boolean(query.trim());
  const defaultCapabilities = DEFAULT_CAPABILITY_IDS.map((id) =>
    CAPABILITIES.find((c) => c.id === id),
  ).filter((c): c is (typeof CAPABILITIES)[number] => Boolean(c));
  const filtered = (searching ? CAPABILITIES : defaultCapabilities).filter((c) => {
    if (!searching) return true;
    const q = query.trim().toLowerCase();
    const zh = CAPABILITY_ZH[c.id];
    return (
      c.title.toLowerCase().includes(q) ||
      c.desc.toLowerCase().includes(q) ||
      c.tag.toLowerCase().includes(q) ||
      (zh &&
        (zh.title.toLowerCase().includes(q) ||
          zh.desc.toLowerCase().includes(q) ||
          zh.tag.toLowerCase().includes(q)))
    );
  });
  // 随机时从完整目录抽取，保证三张必留卡片仍然可达；默认/搜索保持目标三张。
  const rotated = (
    capSeed === 0 || searching
      ? filtered
      : [...CAPABILITIES].sort(() => Math.random() - 0.5)
  ).slice(0, 3);

  // Capture landing shows English capability cards even on zh pages.
  const localizedRotated = rotated;

  return (
    <div className="flex h-full flex-col bg-background">
      {/* 面包屑占位（实测 opacity-0，视觉上不出现；accessible name 仍要对齐 capture） */}
      <div className="pointer-events-none flex flex-shrink-0 items-center gap-2 px-4 pb-4 pt-5 opacity-0 transition-opacity">
        <button type="button" className="flex items-center gap-2 text-muted-foreground">
          <div className="flex flex-col items-start">
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground">项目</span>
            <span className="max-w-[300px] truncate font-display text-xl font-normal">Quick Tasks</span>
          </div>
        </button>
      </div>

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className="flex flex-1 flex-col overflow-y-auto px-6">
          <div className="mx-auto w-full max-w-[768px] space-y-6 pt-[62px]">
            {/* 问候 */}
            <div className="mb-8 text-left">
              <div className="mb-2 flex items-center gap-3">
                <BrandMark size={38} />
                <h1 className="text-[30px] font-bold leading-tight">{greeting}</h1>
              </div>
              <p className="mb-3 text-sm text-muted-foreground">
                <T>{"我是 BioAgent，您的虚拟研究协作者——专为推理、计算和迭代而设计。"}</T></p>
            </div>

            {/* 输入卡 */}
            <div className="relative overflow-visible rounded-2xl border border-border/60 bg-background shadow-lg">
              {moleculeOpen ? (
                <div className="mx-4 mt-3 rounded-md border border-border bg-muted/40 p-2" data-molecule-input="true">
                  <div className="mb-1 text-[11px] font-medium text-foreground/80">{locale === "en" ? "Molecule SMILES" : "分子 SMILES"}</div>
                  <textarea
                    value={moleculeValue}
                    onChange={(event) => {
                      setMoleculeValue(event.target.value);
                      setMoleculeError("");
                    }}
                    rows={2}
                    maxLength={MAX_SMILES_LENGTH}
                    aria-label="SMILES"
                    placeholder={locale === "en" ? "e.g. CCO or c1ccccc1" : "例如 CCO 或 c1ccccc1"}
                    className="w-full resize-none rounded border border-border bg-background px-2 py-1 font-mono text-xs outline-none focus:ring-1 focus:ring-ring"
                  />
                  {moleculeError ? <p className="mt-1 text-[11px] text-destructive">{moleculeError}</p> : null}
                  <div className="mt-1 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setMoleculeOpen(false);
                        setMoleculeError("");
                      }}
                      className="rounded px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      {locale === "en" ? "Cancel" : "取消"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const parsed = sanitizeSmiles(moleculeValue);
                        if (!parsed.ok) {
                          setMoleculeError(
                            locale === "en"
                              ? parsed.error === "empty"
                                ? "Enter a SMILES string"
                                : parsed.error === "too_long"
                                  ? "SMILES is too long"
                                  : "SMILES has invalid characters"
                              : parsed.error === "empty"
                                ? "请输入 SMILES"
                                : parsed.error === "too_long"
                                  ? "SMILES 过长"
                                  : "SMILES 含非法字符",
                          );
                          return;
                        }
                        const block = moleculePromptBlock(parsed.smiles);
                        setValue((current) => (current.trim() ? `${current.replace(/\s+$/, "")}\n\n${block}` : block));
                        setMoleculeOpen(false);
                        setMoleculeValue("");
                        setMoleculeError("");
                      }}
                      className="rounded bg-primary px-2 py-1 text-[11px] font-medium text-primary-foreground hover:bg-primary/90"
                    >
                      {locale === "en" ? "Insert" : "插入"}
                    </button>
                  </div>
                </div>
              ) : null}
              {selectedSkill ? (
                <div className="flex flex-wrap gap-1.5 px-4 pt-3">
                  <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-[#d9dc9a] bg-[#DBE7FE] px-2 py-0.5 text-[11px] text-[#2F4C8F]">
                    <FlaskConical className="h-3 w-3 shrink-0" />
                    <span className="truncate" title={selectedSkill.id}>{selectedSkill.id}</span>
                    <button
                      type="button"
                      aria-label={`移除技能 ${selectedSkill.id}`}
                      onClick={() => setSelectedSkill(null)}
                      className="ml-0.5 rounded-full p-0.5 hover:bg-[#C7D7FF]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                </div>
              ) : null}
              {attachedFiles.length ? (
                <div className="flex flex-wrap gap-1.5 px-4 pt-3">
                  {attachedFiles.map(({ id, name }) => (
                    <span
                      key={id}
                      className="inline-flex max-w-full items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] text-sky-800 dark:border-sky-800/60 dark:bg-sky-950/40 dark:text-sky-200"
                    >
                      <Paperclip className="h-3 w-3 shrink-0" />
                      <span className="truncate" title={name}>{name}</span>
                      <button
                        type="button"
                        aria-label={`移除 ${name}`}
                        disabled={sending}
                        onClick={() => setAttachedFiles((prev) => prev.filter((file) => file.id !== id))}
                        className="ml-0.5 rounded-full p-0.5 hover:bg-sky-100 dark:hover:bg-sky-900/60"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
              <div className="relative w-full">
                <ComposerTypeahead {...typeaheadProps} />
                {!value && (
                  <div className="pointer-events-none absolute left-4 top-4 text-base text-muted-foreground">
                    <T>{"今天我能帮您处理什么生物医学任务？"}</T></div>
                )}
                <textarea
                  ref={areaRef}
                  value={value}
                  onChange={(e) => {
                    setValue(e.target.value);
                    syncCaret(e.target.selectionStart ?? e.target.value.length);
                  }}
                  onPaste={(e) => {
                    const images = extractClipboardImageFiles(e.clipboardData);
                    if (!images.length) return;
                    e.preventDefault();
                    void pasteImages(e.clipboardData);
                  }}
                  onClick={() => syncCaret()}
                  onKeyUp={() => syncCaret()}
                  onSelect={() => syncCaret()}
                  onKeyDown={(e) => {
                    if (onTextareaKeyDown(e)) return;
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                  className="w-full resize-none overflow-y-auto whitespace-pre-wrap break-words bg-transparent px-4 pb-2 pt-4 text-base leading-normal outline-none"
                  style={{ minHeight: 169 }}
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-3 pb-3">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <ComposerAddMenu
                    onAttachFileRecords={addAttachedFiles}
                    onUploadingChange={onUploadingChange}
                    onAttachSkill={(skill) => setSelectedSkill(skill)}
                    onComposerTrigger={focusComposerTrigger}
                    onDrawMolecule={() => {
                      setMoleculeOpen(true);
                      setMoleculeError("");
                    }}
                    onNavigate={goTo}
                    size="sm"
                    disabled={sending}
                  />
                  {uploading && <span role="status" className="text-xs text-muted-foreground">{locale === "en" ? "Uploading…" : "上传中…"}</span>}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={autoMode}
                      aria-label="自动"
                      onClick={() => setAutoMode((v) => !v)}
                      className={cn(
                        "relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors",
                        autoMode ? "bg-primary" : "bg-input",
                      )}
                    >
                      <span
                        className={cn(
                          "pointer-events-none block h-3 w-3 rounded-full bg-background shadow-sm transition-transform",
                          autoMode ? "translate-x-3" : "translate-x-0",
                        )}
                      />
                    </button>
                    <span className="text-sm text-muted-foreground"><T>{"自动"}</T></span>
                    <span
                      title="自动回答澄清问题并批准计划审核。"
                      className="inline-flex h-4 w-4 cursor-pointer items-center justify-center text-muted-foreground/70 hover:text-muted-foreground"
                    >
                      <CircleHelp className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                  <div className="relative">
                    <button
                      type="button"
                      aria-haspopup="menu"
                      aria-expanded={modelOpen}
                      onClick={() => setModelOpen((open) => !open)}
                      className="flex h-7 items-center gap-1 rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <span className="truncate">{model === "max" ? "Max" : locale === "en" ? "Standard" : "标准"}</span>
                      <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                    </button>
                    {modelOpen ? (
                      <div role="menu" className="absolute bottom-full right-0 z-50 mb-2 w-56 rounded-xl border border-border bg-popover p-1.5 shadow-xl">
                        {(["standard", "max"] as const).map((tier) => (
                          <button
                            key={tier}
                            type="button"
                            role="menuitemradio"
                            aria-checked={model === tier}
                            onClick={() => { setModel(tier); setModelOpen(false); }}
                            className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-sm hover:bg-accent"
                          >
                            <span>{tier === "max" ? "Max" : locale === "en" ? "Standard" : "标准"}</span>
                            {model === tier ? <Check className="h-4 w-4" /> : null}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    aria-label="发送"
                    disabled={sending || uploading || (!value.trim() && attachedFiles.length === 0)}
                    onClick={() => void send()}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Send className="h-4 w-4 stroke-[3]" />
                  </button>
                </div>
              </div>
            </div>

            <div className="-mt-2.5 flex justify-end">
              <button
                type="button"
                data-testid="machine-indicator"
                className="text-xs text-muted-foreground"
              >
                我在
                <span className="text-foreground underline decoration-dotted underline-offset-4">
                  自动扩展的机器
                </span>
                上运行您的分析。
              </button>
            </div>

            {/* BioAgent 应用 */}
            <section className="-mt-1.5 space-y-2.5">
              <div className="flex min-h-8 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAppRowOpen((v) => !v)}
                  className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-foreground"
                >
                  <ChevronDown
                    className={cn("h-3 w-3 transition-transform", !appRowOpen && "-rotate-90")}
                  />
                  <LayoutDashboard className="h-3.5 w-3.5" />
                  BioAgent apps
                </button>
              </div>

              {appRowOpen && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {APPS.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      aria-label={a.label}
                      onClick={() => router.push(`/workbench/apps/${a.id}`)}
                      className="flex items-center gap-2.5 rounded-lg border border-border/50 bg-background px-3 py-2.5 text-left transition-colors hover:bg-muted/50"
                    >
                      <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-md bg-muted">
                        <LayoutDashboard className="h-[15px] w-[15px] text-muted-foreground" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] font-semibold text-foreground">
                          {a.label}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Explore capabilities */}
            {showCapabilities ? <div className="space-y-3">
              <div className="flex min-h-8 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCapOpen((v) => !v)}
                  className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-foreground"
                >
                  <ChevronDown
                    className={cn("h-3 w-3 transition-transform", !capOpen && "-rotate-90")}
                  />
                  Explore BioAgent Capabilities
                </button>
                <div className={cn("relative ml-auto w-full max-w-[180px]", !capOpen && "hidden")}>
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={locale === "en" ? "Search..." : "搜索…"}
                    aria-label={locale === "en" ? "Search capabilities" : "搜索能力"}
                    className="w-full rounded-full border border-border/60 bg-background py-1.5 pl-8 pr-7 text-xs outline-none transition-colors focus:border-border"
                  />
                </div>
                <button
                  type="button"
                  aria-label="随机"
                  onClick={() => setCapSeed((n) => n + 1)}
                  className={cn("flex h-7 w-7 flex-none items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground", !capOpen && "hidden")}
                >
                  <Shuffle className="h-3.5 w-3.5" />
                </button>
              </div>

              {capOpen && (
                <>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {localizedRotated.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setValue(c.prompt);
                          setSelectedSkill(c.skillId ? { id: c.skillId, name: c.title } : null);
                          requestAnimationFrame(() => areaRef.current?.focus());
                        }}
                        className="group flex min-h-[118px] flex-col gap-1.5 rounded-lg border border-border/50 bg-background p-3.5 text-left transition-colors hover:bg-muted/50"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[9.5px] uppercase tracking-wider text-muted-foreground">
                            {c.tag}
                          </span>
                          {c.beta ? <span className="rounded-full border border-[#D3E2FF] bg-[#EDF3FE] px-1.5 py-px text-[9px] leading-none text-[#4868B2]">Beta</span> : null}
                        </div>
                        <span className="line-clamp-2 text-sm font-semibold leading-tight">
                          {highlightMatch(c.title, query)}
                        </span>
                        <p className="line-clamp-2 text-xs leading-snug text-muted-foreground">
                          {c.desc}
                        </p>
                        <div className="mt-auto flex h-5 items-center justify-between gap-2">
                          <span className="flex items-center gap-1 text-xs font-medium text-foreground">
                            {locale === "en" ? "Start" : "开始"}
                            <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground transition-colors group-hover:text-foreground" />
                          </span>
                          <span
                            title={"skillTitle" in c && typeof c.skillTitle === "string" ? c.skillTitle : undefined}
                            className="inline-flex max-w-[55%] flex-none items-center gap-1 rounded-full border border-border bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                          >
                            <FlaskConical className="h-2.5 w-2.5 flex-none" />
                            <span className="truncate">{locale === "en" ? c.kind : c.kind === "Skill" ? "技能" : c.kind === "Pipeline" ? "流程" : c.kind}</span>
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>

                  <div className="text-right">
                    <button
                      type="button"
                      onClick={() => router.push("/capabilities")}
                      className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                    >
                      Browse all capabilities
                      <span>→</span>
                    </button>
                  </div>
                </>
              )}
            </div> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
