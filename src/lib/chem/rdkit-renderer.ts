/**
 * 结构列渲染器的接线层（CH-1 后半截）。
 *
 * 引擎：RDKit（`@rdkit/rdkit`），不是 Indigo。上游 Biomni 用 Ketcher/Indigo 做
 * **结构编辑器**，但表格里的结构图走 RDKit 的调用链（见
 * `docs/biomni-parity/DEEP-DIVE-20261125-chemistry.md` 第 2.1 节与
 * `SPEC-20261125-chemistry-ui.md` 的「调用链」）：
 *
 *   get_mol(smiles) → is_valid() / get_num_atoms()
 *   → set_new_coords() → get_svg_with_highlights({width,height})
 *
 * 不用 Indigo 的原因：ketcher-standalone 暴露的 StructService 全是 Promise，
 * 而 `render.ts` 的 `StructureRenderer` 是同步签名（「不要把 Promise 泄进表格
 * 渲染路径」）。`@rdkit/rdkit` 的方法在 WASM 初始化后就是同步的，与契约一致，
 * 且 #727 已把它加入直接依赖。
 *
 * 本模块只做四件事：
 *   1. 懒加载：第一次 `ensureStructureRenderer()` 才 `import()` WASM，首屏不背 7 MB；
 *   2. 幂等 + 串行：模块级 promise 链保证并发调用只初始化一次，单例不被重复创建；
 *   3. 失败降级：含 `*`（Markush/R 基连接点）的 SMILES 现在照常交给 RDKit
 *      画（上游不拦，INV-01 §8 决策）；只有真的画不出来时才由 `render.ts`
 *      记为 `unsupported`。解析失败、非法、空 SVG、抛错一律返回 null，让
 *      单元格退回原文 + 原因；
 *   4. 诊断：`getStructureRendererStats()` 暴露失败计数与**实测渲染耗时**
 *      （last / max / slow）。同步 WASM 调用无法被抢占，所以这里**不假装**
 *      有超时中断；慢渲染只计数，是否切换「后台预热 + 只读缓存」由实测 p95
 *      决定。
 *
 * 实测（160x120，18 个可渲染分子 × 20 次 = 360 次真正进入 RDKit 的同步渲染，
 * Node 22 / Windows）：min 0.159 / median 0.919 / p95 5.572 / max 11.03 ms；
 * 最大的 paclitaxel 中位 6.342 ms。远低于 50 ms 判据，所以保留同步直渲，
 * 不做后台预热。`*` 与非法输入在契约层短路，不计入这张耗时分布。
 *
 * 这里**不改变** `render.ts` 的对外契约（函数名、缓存 key；容量已按上游
 * 对齐为 2000，见 `STRUCTURE_RENDER_CACHE_LIMIT`）；也不改变渲染器缺失时的
 * 退化行为。
 *
 * CSP：本仓库没有全局 Content-Security-Policy（只有 artifact / share 预览的
 * 单路由 CSP），WASM 从同源 `/_next/static` 拉取，因此本次**不需要**放宽任何
 * 策略。若将来加全局 CSP，最小放行是 `script-src 'wasm-unsafe-eval'`
 * （WebAssembly 编译）与 `connect-src 'self'`（wasm 走同源 fetch），不要上升到
 * `'unsafe-eval'` 全开。注意 RDKit 的 Embit glue 内部有 `new Function`
 * （见 `RDKit_minimal.js`），真要加 CSP 时必须单独验证，不能默认全开。
 */

import { setStructureRenderer, type StructureRenderer } from "./render";

/** 慢渲染诊断阈值；与 PR 里 p95 < 50 ms 的判据一致。 */
export const STRUCTURE_RENDER_SLOW_MS = 50;

/**
 * 键长（像素）。上游把 `fixedBondLength` 钉死成 25（INV-01 E3：
 * `get_svg_with_highlights(JSON.stringify({width,height,fixedBondLength:25}))`），
 * 好处是同一分子的不同瓦片尺寸下键长观感一致，不随 viewBox 缩放漂移。
 */
export const STRUCTURE_FIXED_BOND_LENGTH = 25;

/**
 * `get_mol` 的解析选项。上游是 `JSON.stringify({removeHs:true})`（INV-01 §2.3a），
 * 显式去掉隐式氢，否则立体化学与键角会被氢原子挤变形。
 */
export const RDKIT_MOL_OPTIONS = JSON.stringify({ removeHs: true });

/** 渲染器诊断快照。 */
export type StructureRendererStats = {
  ready: boolean;
  initAttempts: number;
  initFailures: number;
  renders: number;
  failures: number;
  invalid: number;
  /** 最近一次成功渲染的同步耗时（ms）。 */
  lastRenderMs: number;
  /** 历史最大同步耗时（ms）。 */
  maxRenderMs: number;
  /** 超过 `STRUCTURE_RENDER_SLOW_MS` 的渲染次数。 */
  slowRenders: number;
  lastError: string | null;
};

/** RDKit 分子的最小句柄；测试可注入同名接口的假实现。 */
export interface StructureMoleculeHandle {
  isValid(): boolean;
  atomCount(): number;
  has2dCoords(): boolean;
  ensure2dCoords(): void;
  toSvg(width: number, height: number): string;
  /** 规范化 SMILES（编辑闭环里用于「保留 SMILES 展示」）。 */
  toSmiles?(): string;
  /** V2000 molblock（`.mol` 往返的落盘格式）。 */
  toMolblock?(): string;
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
    invalid: 0,
    lastRenderMs: 0,
    maxRenderMs: 0,
    slowRenders: 0,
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
 * 渲染路径全部是同步调用，JS 单线程天然串行；同步 WASM 调用一旦开始就
 * 无法抢占，所以这里**不做假超时**：慢渲染照常返回结果，只记录耗时供诊断。
 * 若实测 p95 超过 `STRUCTURE_RENDER_SLOW_MS`，再切「后台预热 + 只读缓存」。
 */
export function createStructureRenderer(
  engine: StructureRenderEngine,
  options: {
    slowMs?: number;
    now?: () => number;
    stats?: StructureRendererStats;
  } = {},
): StructureRenderer {
  const slowMs = options.slowMs ?? STRUCTURE_RENDER_SLOW_MS;
  const now = options.now ?? (() => Date.now());
  const stats = options.stats ?? createStats();

  return (smiles, { width, height }) => {
    const source = typeof smiles === "string" ? smiles.trim() : "";
    if (!source) return null;

    // 含 `*`（Markush / R 基 / 聚合物连接点）的 SMILES **不再在这里短路**：
    // RDKit 把 `*` 当合法 dummy atom 照画，上游也没有这层拦截（INV-01 E4）。
    // 画不出来时由 `render.ts` 统一降级为 `unsupported`。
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
      const elapsed = now() - started;
      if (typeof svg !== "string" || svg.trim().length === 0) {
        stats.invalid += 1;
        return null;
      }
      stats.renders += 1;
      stats.lastRenderMs = elapsed;
      if (elapsed > stats.maxRenderMs) stats.maxRenderMs = elapsed;
      if (elapsed > slowMs) stats.slowRenders += 1;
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

/** RDKit MinimalLib 里本模块用到的子集。 */
export type RdkitMol = {
  is_valid(): boolean;
  get_num_atoms(): number;
  has_coords(): number;
  set_new_coords(): void;
  get_svg_with_highlights(details: string): string;
  get_smiles(): string;
  get_molblock(): string;
  delete(): void;
};

export type RdkitModule = {
  get_mol(input: string, details?: string): RdkitMol | null;
};

/** 把 RDKit 的 Mol 适配成可测试的句柄。 */
export function rdkitEngine(rdkit: RdkitModule): StructureRenderEngine {
  return {
    load(smiles) {
      const mol = rdkit.get_mol(smiles, RDKIT_MOL_OPTIONS);
      if (!mol) return null;
      return {
        isValid: () => mol.is_valid(),
        atomCount: () => mol.get_num_atoms(),
        has2dCoords: () => mol.has_coords() === 2,
        ensure2dCoords: () => mol.set_new_coords(),
        toSvg: (width, height) =>
          mol.get_svg_with_highlights(
            JSON.stringify({ width, height, fixedBondLength: STRUCTURE_FIXED_BOND_LENGTH }),
          ),
        toSmiles: () => mol.get_smiles(),
        toMolblock: () => mol.get_molblock(),
        dispose: () => mol.delete(),
      };
    },
  };
}

/**
 * 把 molfile（Ketcher `getMolfile("v2000")` 的产物）归一化成
 * `{ smiles, molblock }`，对齐上游 `module-72607.normalize`：
 *
 *   get_mol(input, {removeHs:true}) → is_valid / atoms>0
 *   → has_coords()!==2 ? set_new_coords() → get_smiles() / get_molblock()
 *
 * 解析不了返回 null（上游此时给用户 "Draw a valid structure first."）。
 * 入参既可以是 molfile 也可以是 SMILES —— RDKit 两种都收，这正是「打开附件」
 * 与「保存草稿」走同一个归一化入口的原因。
 */
export function normalizeStructure(
  rdkit: RdkitModule,
  input: string,
): { smiles: string; molblock: string } | null {
  const source = typeof input === "string" ? input.trim() : "";
  if (!source) return null;
  const mol = rdkit.get_mol(source, RDKIT_MOL_OPTIONS);
  if (!mol) return null;
  try {
    if (!mol.is_valid() || mol.get_num_atoms() <= 0) return null;
    if (mol.has_coords() !== 2) mol.set_new_coords();
    const smiles = mol.get_smiles();
    const molblock = mol.get_molblock();
    if (!smiles || !molblock) return null;
    return { smiles, molblock };
  } catch {
    return null;
  } finally {
    try {
      mol.delete();
    } catch {
      /* 释放失败不影响归一化结果 */
    }
  }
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
/** 初始化成功后的模块实例；编辑闭环（`normalizeStructure`）要复用它，不再建第二份 WASM。 */
let instance: RdkitModule | null = null;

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
      const loaded = (await factory()) as RdkitModule;
      instance = loaded;
      setStructureRenderer(createStructureRenderer(rdkitEngine(loaded), { stats }));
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

/**
 * 取已初始化的 RDKit 实例（编辑闭环复用同一个 WASM 实例）。
 *
 * 与 `ensureStructureRenderer()` 共用同一条初始化链：调用它不会建第二份实例，
 * 失败时抛错由调用方决定降级文案。
 */
export async function ensureRdkit(
  factory: () => Promise<unknown> = defaultRdkitFactory,
): Promise<RdkitModule> {
  const ok = await ensureStructureRenderer(factory);
  if (!ok || !instance) throw new Error("rdkit_unavailable");
  return instance;
}

/** 已初始化的实例；未初始化返回 null（不触发加载）。 */
export function getLoadedRdkit(): RdkitModule | null {
  return instance;
}

/** 关闭能力或测试隔离：清空初始化状态并移除已注入的渲染器（同时清 LRU）。 */
export function resetStructureRenderer(): void {
  initPromise = null;
  chain = Promise.resolve();
  stats = createStats();
  instance = null;
  setStructureRenderer(null);
}
