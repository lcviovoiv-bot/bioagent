"use client";

/**
 * 分子结构编辑器弹窗（Ketcher standalone，对齐上游模块 2190）。
 *
 * 上游链路（INV-01 §2.3d/§2.3e）：
 *   Editor(lazy) → 用户改结构 → `ketcher.getMolfile("v2000")`
 *     → RDKit `normalize` → `{smiles, molblock}`
 *     → `Save changes` / `Add as new molecule`（两个动作必须分列）
 *
 * 本组件承载**两种**调用现场，共用同一套 Ketcher 配置与归一化链路：
 *
 *   1. `MoleculeDrawProps`（绘制上传）：编排器「Draw molecule」→ 画完把结构落成
 *      文件交给 `onAdd(file)` 上传。与上游一致：`getMolfile("v2000")` 取坐标稿，
 *      RDKit 归一化后落 `.smi`（上游 `molecule-<uuid8>.smi`，INV-01 E8）。
 *      这里用 `.smi` 而不是 `.mol`，是因为上传白名单 `OK_UPLOAD_EXTS`
 *      （`src/lib/uploads/strategy.ts`，归 A06）当前只放行 `.smi`；等 A06 放行
 *      `.mol` 后把 `DRAW_FILE_FORMAT` 改成 `"mol"` 即可，无需改调用方。
 *
 *   2. `MoleculeEditProps`（回溯编辑）：从 `StructureTable` 单元格 / 附件卡片
 *      打开 → `snapshot.molblock` 回填画布 → 提交 `replace` / `add`，由调用方
 *      决定写回文件（`.mol`，含 2D 坐标）还是只改表格。
 *
 * 四件必须对齐的事：
 *   - **原样**复刻编辑器配置：`staticResourcesUrl:""`、隐藏 recognize/miew/help/
 *     about/fullscreen、`disableMacromoleculesEditor:true`、`[ketcher]` 日志前缀
 *     （配置在 `@/lib/chem/ketcher-config`，纯 TS、可单测）；
 *   - 打开时把 `snapshot.molblock` 灌回画布（`.mol` 往返的「回填」一半）；
 *   - 提交时导出 **V2000 molfile**（含 2D 坐标），同时保留 RDKit 归一化出的
 *     SMILES 供表格展示；
 *   - `Keep values` 侧栏：默认全不勾，`Keep all` 可一键全勾（上游 `ElComponent`）。
 *
 * 为什么不用 `getSmiles()` 落盘：`.smi` 丢坐标，重新打开要重算布局，往返一次
 * 结构就漂一次。molfile 是唯一能「打开即原样」的格式。
 */

import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from "react";
import { StandaloneStructServiceProvider } from "ketcher-standalone";
import "ketcher-react/dist/index.css";
import {
  KETCHER_DIALOG_COPY,
  KETCHER_EDITOR_OPTIONS,
  KETCHER_LOG_PREFIX,
  ketcherDialogTitle,
  readKetcherMolfile,
  type KetcherLike,
} from "@/lib/chem/ketcher-config";
import { moleculeFileNameFor } from "@/lib/chem/mol-roundtrip";
import {
  createMoleculeDraft,
  keepAllFields,
  setDraftMolblock,
  submitMoleculeEdit,
  toggleKeepField,
  type MoleculeCommit,
  type MoleculeEditAction,
  type MoleculeEditDraft,
  type MoleculeEditError,
  type MoleculeSnapshot,
  type MoleculeStructure,
} from "@/lib/chem/mol-roundtrip";
import { ensureRdkit, normalizeStructure } from "@/lib/chem/rdkit-renderer";

/** 画布 props 的本地类型：ketcher-react 的类型导出不稳定，这里只声明用到的面。 */
type KetcherCanvasProps = {
  staticResourcesUrl?: string;
  structServiceProvider?: unknown;
  buttons?: unknown;
  disableMacromoleculesEditor?: boolean;
  errorHandler?: (message: string) => void;
  onInit?: (ketcher: KetcherLike & { setMolecule?: (input: string) => Promise<void> }) => void;
};

/**
 * 画布必须客户端懒加载：`ketcher-react` 在模块顶层就会碰 `window`/Worker，
 * SSR 一导入就炸。`ssr:false` 让它只在浏览器 chunk 里出现。
 */
const KetcherCanvas = dynamic(
  async () => {
    const mod = await import("ketcher-react");
    return { default: mod.Editor as unknown as ComponentType<KetcherCanvasProps> };
  },
  {
    ssr: false,
    loading: () => <KetcherPlaceholder />,
  },
);

function KetcherPlaceholder() {
  return (
    <div
      data-testid="ketcher-loading"
      className="flex h-[420px] w-full items-center justify-center rounded-md border border-border bg-muted/30 text-xs text-muted-foreground"
    >
      正在加载结构编辑器…
    </div>
  );
}

/**
 * 绘制上传：编排器「Draw molecule」的既有契约（`ComposerAddMenu` 在用）。
 *
 * `onAdd` 收到的是可直接上传的 `File`；返回 `false` 表示上传被拒（例如白名单
 * 不认该后缀），此时弹窗保留现场让用户重试，不关窗。
 */
export type MoleculeDrawProps = {
  english?: boolean;
  onCancel: () => void;
  onAdd: (file: File) => boolean | Promise<boolean>;
  open?: never;
  snapshot?: never;
  initialSmiles?: never;
  onClose?: never;
  onSubmit?: never;
};

/** 回溯编辑：`.mol` 往返闭环。 */
export type MoleculeEditProps = {
  open: boolean;
  /** 打开现场：行号、结构列、初值 molblock、其余字段（供 Keep values）。 */
  snapshot: MoleculeSnapshot;
  /** 首次打开时展示的 SMILES（可为空：只认 molblock 就够）。 */
  initialSmiles?: string | null;
  onClose: () => void;
  onSubmit: (commit: MoleculeCommit) => void | Promise<void>;
  english?: boolean;
  onCancel?: never;
  onAdd?: never;
};

export type MoleculeDialogProps = MoleculeDrawProps | MoleculeEditProps;

/** 绘制模式没有「结构列 / 行号」，用一个空现场复用同一套状态机。 */
const DRAW_SNAPSHOT: MoleculeSnapshot = {
  rowIndex: 0,
  column: "",
  fieldName: "",
  molblock: "",
  record: [],
};

/**
 * 绘制结果落盘格式。上游是 `.smi`；`.mol` 需要调用方先放行上传白名单
 * （`OK_UPLOAD_EXTS`，A06），所以默认留在 `.smi`。
 */
const DRAW_FILE_FORMAT = "smi" as const;

/** 无坐标的 `.smi` 用 `chemical/x-daylight-smiles`，浏览器与后端都不猜。 */
const SMI_MIME = "chemical/x-daylight-smiles";

function isEditProps(props: MoleculeDialogProps): props is MoleculeEditProps {
  return "snapshot" in props && props.snapshot != null;
}

/**
 * 弹窗本体。编辑模式 `open=false` 时直接不渲染，避免每个表格单元都挂一棵
 * Ketcher；绘制模式由调用方条件挂载，恒为打开态。
 */
export function MoleculeDialog(props: MoleculeDialogProps) {
  const editing = isEditProps(props);
  const snapshot = editing ? props.snapshot : DRAW_SNAPSHOT;
  const initialSmiles = editing ? (props.initialSmiles ?? null) : null;
  const open = editing ? props.open : true;

  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const [draft, setDraft] = useState(() =>
    createMoleculeDraft(snapshot, { smiles: initialSmiles }),
  );
  const [busy, setBusy] = useState<MoleculeEditAction | null>(null);
  const ketcherRef = useRef<KetcherLike | null>(null);

  // 换了一行 / 换了文件：整块状态重置，别把上一行的 keep 勾选带过来。
  useEffect(() => {
    setDraft(createMoleculeDraft(snapshot, { smiles: initialSmiles }));
    setBusy(null);
  }, [initialSmiles, snapshot]);

  const title = useMemo(() => {
    if (editing) return ketcherDialogTitle(snapshot);
    return props.english ? KETCHER_DIALOG_COPY.titleAdd : "添加分子";
  }, [editing, props.english, snapshot]);

  const description = editing
    ? snapshot.record.length > 0
      ? KETCHER_DIALOG_COPY.descriptionReplaceOrAdd
      : KETCHER_DIALOG_COPY.descriptionAdd
    : props.english
      ? "Draw a structure to add to the file"
      : "在画布上绘制结构，再把它加到当前文件";

  const handleClose = useCallback(() => {
    if (editing) props.onClose();
    else props.onCancel();
  }, [editing, props]);

  const handleInit = useCallback(
    (ketcher: KetcherLike & { setMolecule?: (input: string) => Promise<void> }) => {
      ketcherRef.current = ketcher;
      void (async () => {
        try {
          if (snapshot.molblock) await ketcher.setMolecule?.(snapshot.molblock);
        } catch (error) {
          console.error(KETCHER_LOG_PREFIX, error);
        }
      })();
    },
    [snapshot.molblock],
  );

  const handleError = useCallback((message: string) => {
    console.error(KETCHER_LOG_PREFIX, message);
  }, []);

  /**
   * 取回 molblock 并归一化。两个模式共用：绘制模式拿 `smiles` 落 `.smi`，
   * 编辑模式拿 `{smiles, molblock}` 落 `.mol`。
   */
  const readStructure = useCallback(async (): Promise<
    | { ok: false; error: MoleculeEditError; draft: MoleculeEditDraft }
    | {
        ok: true;
        draft: MoleculeEditDraft;
        normalize: (input: string) => MoleculeStructure | null;
      }
  > => {
    const ketcher = ketcherRef.current;
    if (!ketcher) return { ok: false, error: "empty_structure", draft };
    const molblock = await readKetcherMolfile(ketcher);
    if (!molblock) return { ok: false, error: "empty_structure", draft };

    const withCanvas = setDraftMolblock(draft, molblock);
    let rdkit: Awaited<ReturnType<typeof ensureRdkit>> | null = null;
    try {
      rdkit = await ensureRdkit();
    } catch (error) {
      console.error(KETCHER_LOG_PREFIX, error);
    }
    if (!rdkit) return { ok: false, error: "invalid_structure", draft: withCanvas };

    const rdkitModule = rdkit;
    return {
      ok: true,
      draft: withCanvas,
      normalize: (input: string) => normalizeStructure(rdkitModule, input),
    };
  }, [draft]);

  const handleSubmit = useCallback(
    async (action: MoleculeEditAction) => {
      setBusy(action);
      try {
        const read = await readStructure();
        if (!read.ok) {
          setDraft({ ...read.draft, error: read.error });
          return;
        }
        const { draft: withCanvas, normalize } = read;
        const result = submitMoleculeEdit(withCanvas, action, normalize);
        if (!result.ok) {
          setDraft({ ...withCanvas, error: result.error });
          return;
        }
        setDraft(withCanvas);
        if (editing) {
          await props.onSubmit(result.commit);
        } else {
          const file = structureFile(result.commit);
          const added = await props.onAdd(file);
          if (!added) setDraft({ ...withCanvas, error: "invalid_structure" });
        }
      } catch (error) {
        console.error(KETCHER_LOG_PREFIX, error);
        setDraft((current) => ({ ...current, error: "invalid_structure" }));
      } finally {
        setBusy(null);
      }
    },
    [draft, editing, props, readStructure],
  );

  if (!open) return null;

  const errorText =
    draft.error === "invalid_structure" || draft.error === "empty_structure"
      ? editing
        ? KETCHER_DIALOG_COPY.invalidStructure
        : props.english
          ? KETCHER_DIALOG_COPY.invalidStructure
          : "请先画出一个有效结构。"
      : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="molecule-dialog-title"
        data-testid="molecule-dialog"
        data-mode={editing ? "edit" : "draw"}
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-border bg-background shadow-xl"
      >
        <header className="flex items-start justify-between gap-4 border-b border-border px-4 py-3">
          <div>
            <h2 id="molecule-dialog-title" className="text-sm font-medium">
              {title}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            ×
          </button>
        </header>

        <div className="flex min-h-0 flex-1">
          <div className="min-h-0 min-w-0 flex-1 overflow-hidden p-2" data-testid="ketcher-host">
            {mounted ? (
              <KetcherCanvas
                staticResourcesUrl={KETCHER_EDITOR_OPTIONS.staticResourcesUrl}
                structServiceProvider={
                  // provider 只在浏览器里建：它背后是 Indigo 的 Worker。
                  providerSingleton()
                }
                buttons={KETCHER_EDITOR_OPTIONS.buttons}
                disableMacromoleculesEditor={KETCHER_EDITOR_OPTIONS.disableMacromoleculesEditor}
                errorHandler={handleError}
                onInit={handleInit}
              />
            ) : (
              <KetcherPlaceholder />
            )}
          </div>

          {snapshot.record.length > 0 ? (
            <aside
              data-testid="molecule-keep-values"
              className="w-64 shrink-0 overflow-auto border-l border-border p-3"
            >
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-medium">{KETCHER_DIALOG_COPY.keepTitle}</h3>
                <button
                  type="button"
                  className="text-[11px] text-primary hover:underline"
                  onClick={() => setDraft((current) => keepAllFields(current))}
                >
                  {KETCHER_DIALOG_COPY.keepAll}
                </button>
              </div>
              <p className="mb-2 text-[11px] leading-snug text-muted-foreground">
                {KETCHER_DIALOG_COPY.keepHint}
              </p>
              <ul className="flex flex-col gap-1.5">
                {snapshot.record.map((field) => (
                  <li key={field.index}>
                    <label className="flex items-start gap-1.5 text-[11px] text-foreground">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-3 w-3"
                        checked={draft.keep.includes(field.index)}
                        onChange={() =>
                          setDraft((current) => toggleKeepField(current, field.index))
                        }
                      />
                      <span className="flex flex-col">
                        <span className="font-medium">{field.name}</span>
                        <span className="break-all text-muted-foreground">{field.value}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </aside>
          ) : null}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
          <span className="text-[11px] text-destructive" role="status" aria-live="polite">
            {errorText ?? ""}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleClose}
              className="h-8 rounded-md border border-border px-3 text-xs hover:bg-accent"
            >
              Cancel
            </button>
            {editing ? (
              <>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleSubmit("add")}
                  className="h-8 rounded-md border border-border px-3 text-xs hover:bg-accent disabled:opacity-50"
                >
                  {KETCHER_DIALOG_COPY.saveAsNew}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleSubmit("replace")}
                  className="h-8 rounded-md bg-primary px-3 text-xs text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                >
                  {busy === "replace" ? "Saving…" : KETCHER_DIALOG_COPY.saveInPlace}
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleSubmit("add")}
                className="h-8 rounded-md bg-primary px-3 text-xs text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {props.english ? "Add" : "添加到消息"}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

/** 把提交结果落成可上传的 `File`（绘制模式用）。 */
function structureFile(commit: MoleculeCommit): File {
  return new File([`${commit.structure.smiles}\n`], moleculeFileNameFor(DRAW_FILE_FORMAT, uid()), {
    type: SMI_MIME,
  });
}

/** 8 位随机串；`crypto.randomUUID` 在非安全上下文不可用，退回 `getRandomValues`。 */
function uid(): string {
  const globalCrypto = typeof globalThis === "object" ? globalThis.crypto : undefined;
  if (globalCrypto && typeof globalCrypto.randomUUID === "function") return globalCrypto.randomUUID();
  if (globalCrypto && typeof globalCrypto.getRandomValues === "function") {
    const bytes = globalCrypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  return `${Date.now()}${Math.random().toString(16).slice(2)}`;
}

/**
 * Standalone provider 单例。
 *
 * 它内部会 `new IndigoService`，构造很轻（Worker 在 `createStructService()` 时才建），
 * 但仍只在浏览器里创建 —— 服务端渲染一份没有意义，也容易在测试环境炸。
 */
let provider: StandaloneStructServiceProvider | null = null;
function providerSingleton(): StandaloneStructServiceProvider {
  if (!provider) provider = new StandaloneStructServiceProvider();
  return provider;
}

export default MoleculeDialog;
