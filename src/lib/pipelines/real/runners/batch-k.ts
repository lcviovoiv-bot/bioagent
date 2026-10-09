import { refuseBlockedMethod, requestedMethod } from "@/lib/pipelines/real/methods";
import { headerIndex, parseTable, requireInput, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner, type RunnerContext } from "@/lib/pipelines/real/types";

/**
 * Why sandbox-96 cannot open a session.
 * Missing queue or hourly billing is needs_env. A configured switch with no
 * allocator in this process is needs_feature. Neither path writes a session.
 */
export function sandbox96Blocker(env: NodeJS.ProcessEnv = process.env): string {
  const queue = String(env.BIOGENIUS_INTERACTIVE_QUEUE || "").trim();
  const billing = String(env.BIOGENIUS_HOURLY_BILLING || "").trim() === "1";
  const missing: string[] = [];
  if (!queue) missing.push("BIOGENIUS_INTERACTIVE_QUEUE（interactive_queue，needs_env）");
  if (!billing) missing.push("BIOGENIUS_HOURLY_BILLING=1（hourly_billing，needs_env）");
  if (missing.length) {
    return `96 核交互沙箱尚未接通：${missing.join("、")}。作业失败（needs_env），不会创建占位会话，也不会按小时记成一次成功。`;
  }
  return `已看到交互队列 ${queue} 和按时计费开关，但本进程没有 96 核会话分配器（needs_feature）。作业失败，不返回占位会话，也不按小时记成一次成功。`;
}

const MAX_EDGE = 64;
const MAX_PIXELS = 4096;

const VOLUME_NAME = /\.(nii|dcm|png|jpe?g|tiff?|svs|mha|nrrd|czi)(\.gz)?$/i;

const BLOCKED_IMAGING: Record<string, string> = {
  nnunet: "本进程不调用 nnU-Net，也不加载 GPU 权重。",
  "nn-unet": "本进程不调用 nnU-Net，也不加载 GPU 权重。",
  nn_unet: "本进程不调用 nnU-Net，也不加载 GPU 权重。",
  unet: "本进程不调用 U-Net，也不加载 GPU 权重。",
  cellpose: "本进程不调用 Cellpose。",
  stardist: "本进程不调用 StarDist。",
  registration: "配准未实现。",
  rigid: "刚体配准未实现。",
  affine: "仿射配准未实现。",
  deformable: "形变配准未实现。",
  ants: "配准未实现。",
  elastix: "配准未实现。",
  gpu: "本进程不加载 GPU 权重。",
  segment: "全分割需要模型，本进程不提供。",
  segmentation: "全分割需要模型，本进程不提供。",
  full: "全分割需要模型，本进程不提供。",
};

const THRESHOLD_ONLY = new Set(["threshold"]);

export function bioimagingGpuWeightsConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(String(env.BIOGENIUS_NNUNET_WEIGHTS || env.BIOGENIUS_BIOIMAGING_WEIGHTS || "").trim());
}

export function bioimagingFullSegRefusal(env: NodeJS.ProcessEnv = process.env): string {
  if (bioimagingGpuWeightsConfigured(env)) {
    return "检测到 BIOGENIUS_NNUNET_WEIGHTS 或 BIOGENIUS_BIOIMAGING_WEIGHTS，但本进程不加载这些权重，也不调用 nnU-Net 或配准。作业失败，不返回占位分割。";
  }
  return "没有 GPU 权重（未设置 BIOGENIUS_NNUNET_WEIGHTS）。本进程不调用 nnU-Net，也不做刚体、仿射或形变配准。作业失败，不返回占位分割。";
}

function refuseVolumes(ctx: RunnerContext) {
  for (const name of ctx.inputs.keys()) {
    if (VOLUME_NAME.test(name)) {
      throw new RunnerUserError(
        `${bioimagingFullSegRefusal()} 不解析 ${name}。阈值原型只接受不超过 ${MAX_EDGE}×${MAX_EDGE} 的 image.tsv，且 method 必须是 threshold。`,
      );
    }
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function fmt(value: number): string {
  return Number.isFinite(value) ? value.toFixed(4) : "";
}

type PixelGrid = {
  width: number;
  height: number;
  values: number[][];
};

function gridFromTable(text: string): PixelGrid {
  const table = parseTable(text);
  const xi = headerIndex(table.header, ["x"]);
  const yi = headerIndex(table.header, ["y"]);
  const vi = headerIndex(table.header, ["intensity", "value", "gray", "signal"]);
  if (xi >= 0 && yi >= 0 && vi >= 0) {
    if (table.rows.length > MAX_PIXELS) {
      throw new RunnerUserError(`强度点 ${table.rows.length} 个，阈值原型上限 ${MAX_PIXELS}。`);
    }
    let maxX = 0;
    let maxY = 0;
    const points: { x: number; y: number; value: number }[] = [];
    for (const row of table.rows) {
      const x = Number(row[xi]);
      const y = Number(row[yi]);
      const value = Number(row[vi]);
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || !Number.isFinite(value)) continue;
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      points.push({ x, y, value });
    }
    if (!points.length) throw new RunnerUserError("image.tsv 没有可用的 x、y、intensity。");
    const width = maxX + 1;
    const height = maxY + 1;
    if (width > MAX_EDGE || height > MAX_EDGE || width * height > MAX_PIXELS) {
      throw new RunnerUserError(`强度图 ${width}×${height}，阈值原型上限 ${MAX_EDGE}×${MAX_EDGE}。`);
    }
    const values = Array.from({ length: height }, () => Array.from({ length: width }, () => Number.NaN));
    for (const point of points) values[point.y][point.x] = point.value;
    return { width, height, values };
  }

  if (table.header.length < 2 || table.rows.length < 1) {
    throw new RunnerUserError("image.tsv 需要数值矩阵，或 x、y、intensity 列。");
  }
  const width = table.header.length - 1;
  const height = table.rows.length;
  if (width > MAX_EDGE || height > MAX_EDGE || width * height > MAX_PIXELS) {
    throw new RunnerUserError(`强度图 ${width}×${height}，阈值原型上限 ${MAX_EDGE}×${MAX_EDGE}。`);
  }
  const values = table.rows.map((row) =>
    Array.from({ length: width }, (_, j) => {
      const n = Number(row[j + 1]);
      return Number.isFinite(n) ? n : Number.NaN;
    }),
  );
  return { width, height, values };
}

export const bioimagingSegRunner: RealRunner = {
  pipelineId: "bioimaging-seg-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "不超过 64×64 的强度表阈值原型" }],
  demoFiles: [{ src: "data/demo/skus/bioimaging-seg-v1/image.tsv", dest: "image.tsv" }],
  async run(ctx) {
    refuseVolumes(ctx);
    const method = requestedMethod(ctx.params);
    if (method !== "threshold") {
      if (method && BLOCKED_IMAGING[method]) {
        throw new RunnerUserError(`${bioimagingFullSegRefusal()} ${BLOCKED_IMAGING[method]}`);
      }
      refuseBlockedMethod(ctx.params, BLOCKED_IMAGING, THRESHOLD_ONLY);
      throw new RunnerUserError(
        `${bioimagingFullSegRefusal()} 若只要小图阈值原型，请设 method=threshold，并上传不超过 ${MAX_EDGE}×${MAX_EDGE} 的 image.tsv。`,
      );
    }
    const src = requireInput(
      ctx.inputs,
      ["image.tsv", "pixels.tsv", "intensity.tsv"],
      "阈值原型需要 image.tsv（数值强度表）。没有 GPU 权重时不做全分割。",
    );
    const grid = gridFromTable(src.text);
    const finite: number[] = [];
    for (const row of grid.values) {
      for (const value of row) if (Number.isFinite(value)) finite.push(value);
    }
    if (finite.length < 4) throw new RunnerUserError("可用像素少于 4 个，无法做阈值原型。");
    const requested = Number(ctx.params.threshold);
    const threshold = Number.isFinite(requested) ? requested : median(finite);
    const min = Math.min(...finite);
    const max = Math.max(...finite);
    const mean = finite.reduce((sum, value) => sum + value, 0) / finite.length;
    let foreground = 0;
    const maskRows: string[][] = [];
    for (let y = 0; y < grid.height; y++) {
      const cells = [String(y)];
      for (let x = 0; x < grid.width; x++) {
        const value = grid.values[y][x];
        const on = Number.isFinite(value) && value >= threshold ? 1 : 0;
        foreground += on;
        cells.push(String(on));
      }
      maskRows.push(cells);
    }
    const fraction = foreground / finite.length;
    ctx.log(`[bioimaging] ${grid.width}x${grid.height} threshold=${fmt(threshold)} foreground=${foreground} weights=not-loaded`);
    const maskHeader = ["y", ...Array.from({ length: grid.width }, (_, x) => `x${x}`)];
    return {
      logs: [],
      summary: `${grid.width}×${grid.height} 的强度表里，${foreground} 个像素不低于阈值 ${fmt(threshold)}（占 ${fmt(fraction)}）。这是阈值原型，不是训练好的分割。`,
      method: "对有限强度取阈值（未给定 threshold 时用中位数）。大于等于阈值记为前景。不读取权重文件。",
      limitations:
        "这是固定阈值原型，不是 nnU-Net，未加载 GPU 权重，也不是刚体、仿射或形变配准。不解析 NIfTI、DICOM 或病理切片。超过 64×64 会拒绝。设置了权重路径也不会在本进程加载模型。",
      outputs: [
        {
          id: "bioimaging.mask",
          filename: "mask.tsv",
          kind: "table",
          contents: tsv(maskHeader, maskRows),
        },
        {
          id: "bioimaging.stats",
          filename: "mask_stats.tsv",
          kind: "table",
          contents: tsv(
            ["width", "height", "n_pixels", "n_foreground", "fraction", "threshold", "min", "max", "mean"],
            [[grid.width, grid.height, finite.length, foreground, fmt(fraction), fmt(threshold), fmt(min), fmt(max), fmt(mean)]],
          ),
        },
      ],
    };
  },
};

export const sandbox96Runner: RealRunner = {
  pipelineId: "sandbox-96",
  deps: [{ id: "node", kind: "node", required: true, purpose: "交互队列与按时计费齐全后仍因缺少会话分配器而失败" }],
  demoFiles: [],
  async run() {
    throw new RunnerUserError(sandbox96Blocker());
  },
};
