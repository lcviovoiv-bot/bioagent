/**
 * 结构列渲染器的接线层（CH-1 后半截）。
 *
 * 历史命名把它叫 "Indigo"：上游 Biomni 用 Ketcher/Indigo 做**编辑器**，但表格
 * 里的结构图实际走的是 RDKit 的调用链（见
 * `docs/biomni-parity/DEEP-DIVE-20261125-chemistry.md` 第 2.1 节与
 * `SPEC-20261125-chemistry-ui.md` 的「调用链」）：
 *
 *   get_mol(smiles) → is_valid() / get_num_atoms()
 *   → set_new_coords() → get_svg_with_highlights({width,height})
 *
 * ketcher-standalone 暴露的 Indigo StructService 全是异步接口，而
 * `render.ts` 的 `StructureRenderer` 是同步签名（「不要把 Promise 泄进表格
 * 渲染路径」）；同步的 `@rdkit/rdkit` 才是与契约一致、且 #727 已加入的依赖。
 *
 * 本模块只做四件事：
 *   1. 懒加载：第一次 `ensureStructureRenderer()` 才 `import()` WASM，首屏不背 7 MB；
 *   2. 幂等 + 串行：模块级 promise 链保证并发调用只初始化一次，单例不被重复创建；
 *   3. 失败降级：`*`（Markush 连接点）直接短路；解析失败、抛错、单次超 3 s
 *      一律返回 null，让单元格退回原文 + 原因；
 *   4. 诊断计数：`getStructureRendererStats()` 暴露失败/超时次数。
 *
 * 这里**不改变** `render.ts` 的对外契约（函数名、缓存 key、cap 500）；
 * 也不改变渲染器缺失时的退化行为。
 *
 * CSP：本仓库没有全局 Content-Security-Policy（只有 artifact / share 预览的
 * 单路由 CSP），WASM 从同源 `/_next/static` 拉取，因此本次**不需要**放宽任何
 * 策略。若将来加全局 CSP，需要 `script-src 'wasm-unsafe-eval'`（WebAssembly
 * 编译）与 `connect-src 'self'`（wasm 走同源 fetch）；RDKit 的 Embit glue 还会
 * 使用 `new Function`（见 `RDKit_minimal.js`），届时需单独评估 `'unsafe-eval'`，
 * 不能默认全开。
 */

import { setStructureRenderer, type StructureRenderer } from "./render";

/** 单次渲染的时间上限。 */
export const STRUCTURE_RENDER_TIMEOUT_MS = 3000;

/** 大于这个年龄的渲染结果视为超时（同步 WASM 调用无法抢占，只能事后丢弃）。 */
export type StructureRendererStats = {
  ready: boolean;
  initAttempts: number;
  initFailures: number;
  renders: number;
  failures: number;
  timeouts: number;
  starSkips: number;
  invalid: number;
  lastError: string | null;
};

/** RDKit 分子的最小句柄；测试可注入同名接口的假实现。 */
export interface StructureMoleculeHandle {
  isValid(): boolean;
  atomCount(): number;
  has2dCoords(): boolean;
  ensure2dCoords(): void;
  toSvg(width: number, height: number): string;
  dispose(): void;
}

/** 渲染引擎：把 SMILES 解析成分子句柄。解析失败返回 null。 */
export interface StructureRenderEngine {
  load(smiles: string): StructureMoleculeHandle | null;
}

type MutableStats = StructureRendererStats;

function createStats(): MutableStats {
  return {
    ready: false,
    initAttempts: 0,
    initFailures: 0,
    renders: 0,
    failures: 0,
    timeouts: 0,
    starSkips: 0,
    invalid: 0,
    lastError: null,
  };
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * 用给定引擎构造同步渲染函数。
 *
 * 渲染路径全部是同步调用，JS 单线程天然串行；`timeoutMs` 只能事后检查
 * （WASM 一旦开始执行无法被抢占），超时就丢弃结果走降级路径。
 */
export function createStructureRenderer(
  engine: StructureRenderEngine,
  options: {
    timeoutMs?: number;
    now?: () => number;
    stats?: StructureRendererStats;
  } = {},
): StructureRenderer {
  const timeoutMs = options.timeoutMs ?? STRUCTURE_RENDER_TIMEOUT_MS;
  const now = options.now ?? (() => Date.now());
  const stats = options.stats ?? createStats();

  return (smiles, { width, height }) => {
    const source = typeof smiles === "string" ? smiles.trim() : "";
    if (!source) return null;

    // `*` 是 Markush 连接点，画出来是悬空键，会误导；一律不出图。
    if (source.includes("*")) {
      stats.starSkips += 1;
      return null;
    }

    const started = now();
    let mol: StructureMoleculeHandle | null = null;
    try {
      mol = engine.load(source);
      if (!mol) {
        stats.invalid += 1;
        return null;
      }
      if (!mol.isValid() || mol.atomCount() <= 0) {
        stats.invalid += 1;
        return null;
      }
      if (!mol.has2dCoords()) mol.ensure2dCoords();

      const svg = mol.toSvg(width, height);
      if (now() - started > timeoutMs) {
        stats.timeouts += 1;
        return null;
      }
      if (typeof svg !== "string" || svg.trim().length === 0) {
        stats.invalid += 1;
        return null;
      }
      stats.renders += 1;
      return svg;
    } catch (error) {
      stats.failures += 1;
      stats.lastError = describeError(error);
      return null;
    } finally {
      try {
        mol?.dispose();
      } catch {
        // 释放失败不影响这一格的降级结果。
      }
    }
  };
}

type RdkitMol = {
  is_valid(): boolean;
  get_num_atoms(): number;
  has_coords(): number;
  set_new_coords(): void;
  get_svg_with_highlights(details: string): string;
  delete(): void;
};

type RdkitModule = {
  get_mol(input: string): RdkitMol | null;
};

/** 把 RDKit 的 Mol 适配成可测试的句柄。 */
export function rdkitEngine(rdkit: RdkitModule): StructureRenderEngine {
  return {
    load(smiles) {
      const mol = rdkit.get_mol(smiles);
      if (!mol) return null;
      return {
        isValid: () => mol.is_valid(),
        atomCount: () => mol.get_num_atoms(),
        has2dCoords: () => mol.has_coords() === 2,
        ensure2dCoords: () => mol.set_new_coords(),
        toSvg: (width, height) =>
          mol.get_svg_with_highlights(JSON.stringify({ width, height })),
        dispose: () => mol.delete(),
      };
    },
  };
}

type RdkitFactory = (options?: unknown) => Promise<unknown>;

/** 浏览器默认加载路径：与 `MoleculeDialog.tsx` 同款 locateFile。 */
async function defaultRdkitFactory(): Promise<unknown> {
  const rdkitModule = await import("@rdkit/rdkit");
  const factory =
    (rdkitModule as { default?: RdkitFactory }).default ??
    (rdkitModule as unknown as RdkitFactory);
  return factory({
    locateFile: () => new URL("@rdkit/rdkit/RDKit_minimal.wasm", import.meta.url).href,
  });
}

let initPromise: Promise<boolean> | null = null;
let stats: MutableStats = createStats();
let chain: Promise<unknown> = Promise.resolve();

/** 简单的 promise 链：所有初始化任务排队执行，不允许并发建单例。 */
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(task, task);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/**
 * 确保渲染器已注入。幂等：并发/重复调用共用同一个初始化 promise。
 *
 * 失败时返回 false 并清空缓存的 promise，允许下次挂载重试；失败期间
 * 表格仍是「原文 + 原因」的退化态，不会出现空白格。
 */
export function ensureStructureRenderer(
  factory: () => Promise<unknown> = defaultRdkitFactory,
): Promise<boolean> {
  if (initPromise) return initPromise;

  stats.initAttempts += 1;
  initPromise = enqueue(async () => {
    try {
      const instance = (await factory()) as RdkitModule;
      setStructureRenderer(createStructureRenderer(rdkitEngine(instance), { stats }));
      stats.ready = true;
      return true;
    } catch (error) {
      stats.initFailures += 1;
      stats.lastError = describeError(error);
      initPromise = null;
      return false;
    }
  });

  return initPromise;
}

/** 当前渲染器诊断快照（失败/超时计数）。 */
export function getStructureRendererStats(): StructureRendererStats {
  return { ...stats };
}

/** 关闭能力或测试隔离：清空初始化状态并移除已注入的渲染器（同时清 LRU）。 */
export function resetStructureRenderer(): void {
  initPromise = null;
  chain = Promise.resolve();
  stats = createStats();
  setStructureRenderer(null);
}
