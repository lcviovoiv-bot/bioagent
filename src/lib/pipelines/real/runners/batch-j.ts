import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { parseTinySbml, solveBoundedSteadyState, stoichiometryOf } from "@/lib/analysis/tiny-fba";
import { runCrisprEditAnalysis } from "@/lib/pipelines/real/runners/light-extra";
import { readFasta, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner, type RunnerContext, type RunnerSuccess } from "@/lib/pipelines/real/types";

const AA = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG";
const BASE = "TCAG";

function modeOf(params: Record<string, unknown>): string {
  return String(params.mode ?? params.analysis ?? params.kind ?? "").trim();
}

function namesOf(ctx: RunnerContext): string[] {
  return [...ctx.inputs.keys()];
}

export function tinyLpEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.BIOGENIUS_FBA_LP !== "0";
}

function codonAmino(codon: string): string {
  const i = BASE.indexOf(codon[0] || "");
  const j = BASE.indexOf(codon[1] || "");
  const k = BASE.indexOf(codon[2] || "");
  if (i < 0 || j < 0 || k < 0) return "";
  return AA[i * 16 + j * 4 + k] || "";
}

function refuseOther(ctx: RunnerContext, allowed: RegExp, message: string) {
  const extra = namesOf(ctx).filter((name) => !allowed.test(name));
  if (extra.length) throw new RunnerUserError(`${message}不接受 ${extra[0]}。`);
}

export const fbaRunner: RealRunner = {
  pipelineId: "fba-metabolic-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "小型 SBML 的有界线性规划；无 COBRApy" }],
  demoFiles: [{ src: "data/demo/skus/fba-metabolic-v1/model.sbml", dest: "model.sbml" }],
  async run(ctx) {
    if (/perturb|signal|ode|dimer|renin|cobra|knock|simul/i.test(modeOf(ctx.params))) {
      throw new RunnerUserError("通量平衡只解小型化学计量 SBML。信号网络、扰动、基因敲除和 COBRApy 未接通。");
    }
    if (!tinyLpEnabled()) {
      throw new RunnerUserError("简单 LP 求解器未启用（BIOGENIUS_FBA_LP=0）。已拒绝，不会返回占位通量。");
    }
    refuseOther(ctx, /^model\.(sbml|xml)$/i, "通量平衡只接受一个小型 SBML。");
    const xml = ctx.inputs.get("model.sbml") || ctx.inputs.get("model.xml");
    if (!xml) throw new RunnerUserError("需要 model.sbml。不是信号网络表，也不是基因组规模模型。");
    const model = parseTinySbml(xml);
    if (!model) {
      throw new RunnerUserError("SBML 含速率规则、事件，或缺少每个反应的有限上下界。这类模型已拒绝，不会改用动力学仿真。");
    }
    const stoich = stoichiometryOf(model);
    if (!stoich) {
      throw new RunnerUserError("模型超过进程内上限（12 个反应、8 个内部代谢物、24 个物种）。基因组规模 FBA 已拒绝。");
    }
    if (!stoich.c.some((value) => value !== 0)) {
      throw new RunnerUserError("SBML 没有通量目标。不会默认一个生物量反应。");
    }
    const solved = solveBoundedSteadyState(stoich.S, stoich.c, stoich.lower, stoich.upper);
    if (solved.status !== "optimal") {
      throw new RunnerUserError(`简单 LP 未能求解（${solved.status}）。不会返回占位通量。`);
    }
    const rows = stoich.ids.map((id, i) => [id, solved.flux[i].toFixed(6), stoich.lower[i].toFixed(4), stoich.upper[i].toFixed(4), String(stoich.c[i])]);
    ctx.log(`[fba] solver=in-process-simplex reactions=${stoich.ids.length} objective=${solved.objective.toFixed(4)}`);
    return {
      logs: [],
      summary: `小型 SBML 的有界线性规划已解出，目标值 ${solved.objective.toFixed(4)}，反应 ${stoich.ids.length} 个。`,
      method: "稳态 Sv=0，通量夹在各自上下界内，用两阶段单纯形最大化线性目标。边界物种不进入化学计量矩阵。",
      limitations: "不是 COBRApy、OptKnock 或动力学仿真。没有 scipy 时仍只用这段进程内单纯形；模型更大、无界、含速率规则或求解失败时直接拒绝。BIOGENIUS_FBA_LP=0 也会拒绝。",
      outputs: [
        { id: "fba.fluxes", filename: "fluxes.tsv", kind: "table", contents: tsv(["reaction", "flux", "lower", "upper", "objective"], rows) },
        { id: "fba.objective", filename: "objective.tsv", kind: "table", contents: tsv(["objective", "status", "reactions"], [[solved.objective.toFixed(6), solved.status, String(stoich.ids.length)]]) },
      ],
    };
  },
};

export const synbioCircuitRunner: RealRunner = {
  pipelineId: "synbio-circuit-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "短 DNA 的 GC 与密码子计数" }],
  demoFiles: [{ src: "data/demo/skus/synbio-circuit-v1/sequences.fasta", dest: "sequences.fasta" }],
  async run(ctx) {
    if (/simul|sbml|circuit|optim|bifurc|barcode|组装/i.test(modeOf(ctx.params))) {
      throw new RunnerUserError("合成生物学回路这里只统计短序列的 GC 和密码子。SBML 仿真、密码子优化和条形码测序已拒绝。编辑结局请改用 crispr-edit-v1。");
    }
    for (const name of namesOf(ctx)) {
      if (/\.(sbml|xml|fastq|fq|bam|gb|genbank)(\.gz)?$/i.test(name)) {
        throw new RunnerUserError(`不接受 ${name}。全回路 SBML 仿真已拒绝；短扩增子编辑仍走 crispr-edit-v1。`);
      }
    }
    const fastaText = ctx.inputs.get("sequences.fasta") || ctx.inputs.get("sequences.fa");
    const tableText = ctx.inputs.get("sequences.tsv");
    if (!fastaText && !tableText) throw new RunnerUserError("需要 sequences.fasta 或 sequences.tsv（id, sequence）。");
    if (fastaText && tableText) throw new RunnerUserError("请只提交一种序列文件。");
    const records = fastaText ? readFasta(fastaText) : readSequenceTable(tableText || "");
    if (records.length > 32) throw new RunnerUserError(`序列 ${records.length} 条，上限 32。`);
    let total = 0;
    const perSeq: string[][] = [];
    const counts = new Map<string, number>();
    let used = 0;
    for (const rec of records) {
      const seq = rec.seq.toUpperCase().replace(/U/g, "T").replace(/\s+/g, "");
      if (!/^[ACGTN]+$/.test(seq)) throw new RunnerUserError(`序列 ${rec.id} 不是 DNA。不做密码子优化，也不输出改造后的序列。`);
      if (seq.length > 900) throw new RunnerUserError(`序列 ${rec.id} 长 ${seq.length} bp，上限 900。`);
      total += seq.length;
      let gc = 0;
      let ambiguous = 0;
      for (let i = 0; i + 2 < seq.length; i += 3) {
        const codon = seq.slice(i, i + 3);
        if (codon.includes("N")) {
          ambiguous += 1;
          continue;
        }
        counts.set(codon, (counts.get(codon) || 0) + 1);
        used += 1;
      }
      for (const base of seq) if (base === "G" || base === "C") gc += 1;
      const denom = seq.replace(/N/g, "").length || 1;
      perSeq.push([rec.id, String(seq.length), (gc / denom).toFixed(4), String(Math.floor(seq.length / 3)), String(ambiguous)]);
    }
    if (total > 8_000) throw new RunnerUserError(`序列合计 ${total} bp，上限 8000。`);
    if (!used) throw new RunnerUserError("没有完整的无歧义密码子。");
    const codonRows = [...counts.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([codon, count]) => [codon, codonAmino(codon), String(count), (count / used).toFixed(4)]);
    ctx.log(`[synbio] sequences=${records.length} bp=${total} codons=${used}`);
    return {
      logs: [],
      summary: `${records.length} 条短 DNA，合计 ${total} bp，统计了 ${used} 个密码子。`,
      method: "从第 1 位起按阅读框计数 64 种密码子的出现次数，并计算去 N 后的 GC。",
      limitations: "不是密码子优化、基因回路 SBML 仿真或条形码组装。不返回重新设计的序列。crispr-edit-v1 仍单独负责短扩增子编辑结局。超过 32 条、单条 900 bp 或合计 8000 bp 会拒绝。",
      outputs: [
        { id: "synbio.sequences", filename: "sequence_stats.tsv", kind: "table", contents: tsv(["id", "length", "gc", "codons", "ambiguous_codons"], perSeq) },
        { id: "synbio.codons", filename: "codons.tsv", kind: "table", contents: tsv(["codon", "aa", "count", "fraction"], codonRows) },
      ],
    };
  },
};

function readSequenceTable(text: string): { id: string; seq: string }[] {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  if (lines.length < 2) throw new RunnerUserError("sequences.tsv 需要表头和至少一行。");
  const header = lines[0].split("\t").map((cell) => cell.toLowerCase());
  const idCol = header.findIndex((cell) => cell === "id" || cell === "name");
  const seqCol = header.findIndex((cell) => cell === "sequence" || cell === "seq");
  if (idCol < 0 || seqCol < 0) throw new RunnerUserError("sequences.tsv 需要 id 与 sequence 列。");
  return lines.slice(1).map((line) => {
    const cells = line.split("\t");
    return { id: cells[idCol] || "seq", seq: cells[seqCol] || "" };
  });
}

const BIOENG_MODES = /^(crispr|edit|outcome|edits)?$/i;

export const bioengineeringRunner: RealRunner = {
  pipelineId: "bioengineering-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "只复用短扩增子编辑结局" }],
  demoFiles: [
    { src: "data/demo/skus/crispr-edit-v1/reference.fasta", dest: "reference.fasta" },
    { src: "data/demo/skus/crispr-edit-v1/clones.tsv", dest: "clones.tsv" },
  ],
  async run(ctx) {
    const mode = modeOf(ctx.params);
    if (!BIOENG_MODES.test(mode)) {
      throw new RunnerUserError("生物工程只复用短扩增子编辑结局。钙成像、迁移、释药、肌纤维、神经轨迹和全细胞 ODE 已拒绝。");
    }
    refuseOther(ctx, /^(reference\.(fasta|fa)|clones\.tsv)$/i, "生物工程只接受 reference.fasta 与 clones.tsv。");
    const result = await runCrisprEditAnalysis(ctx);
    ctx.log("[bioengineering] reused crispr-edit outcomes");
    return {
      ...result,
      limitations: `${result.limitations} 本 SKU 不单独做向导设计或全基因组脱靶；其他生物工程模式全部拒绝。crispr-edit-v1 仍是独立入口。`,
    };
  },
};

const SYNTAX_PY = `
import ast, json, sys
path = sys.argv[1]
src = open(path, encoding="utf-8").read()
try:
    tree = ast.parse(src)
except SyntaxError as exc:
    print(json.dumps({"ok": False, "error": "line %s: %s" % (exc.lineno, exc.msg)}))
    raise SystemExit(0)
calls = []
def dotted(node):
    # ast.unparse needs Python 3.9; compute nodes can ship 3.7, where the
    # fallback name "Attribute" hid every hardware call such as lh.aspirate.
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        base = dotted(node.value)
        return (base + "." if base else "") + node.attr
    if isinstance(node, ast.Call):
        return dotted(node.func)
    return ""
class Visitor(ast.NodeVisitor):
    def visit_Call(self, node):
        calls.append(dotted(node.func) or type(node.func).__name__)
        self.generic_visit(node)
Visitor().visit(tree)
print(json.dumps({"ok": True, "calls": calls[:80]}))
`;

export const liquidHandlerRunner: RealRunner = {
  pipelineId: "lab-liquid-handler-v1",
  deps: [
    { id: "node", kind: "node", required: true, purpose: "编排语法检查" },
    { id: "python3", kind: "python", required: true, command: "python3", purpose: "只用 ast.parse，不执行脚本" },
  ],
  demoFiles: [{ src: "data/demo/skus/lab-liquid-handler-v1/protocol.py", dest: "protocol.py" }],
  async run(ctx) {
    if (/^(1|true|yes|run|execute)$/i.test(String(ctx.params.execute ?? ctx.params.hardware ?? ctx.params.run ?? ""))) {
      throw new RunnerUserError("液体工作站只检查 Python 语法。不会执行脚本，也不会连接移液器、串口或其他硬件。");
    }
    refuseOther(ctx, /^protocol\.py$/i, "液体工作站只接受 protocol.py。");
    const script = ctx.inputs.get("protocol.py");
    if (!script) throw new RunnerUserError("需要 protocol.py。不接受已经编译的协议或机器指令。");
    if (script.includes("\0")) throw new RunnerUserError("protocol.py 不是文本。已拒绝。");
    if (script.length > 32_000) throw new RunnerUserError("脚本超过 32000 字符。已拒绝，不会送到工作站。");
    const path = join(ctx.workDir, "in", "protocol.py");
    const ran = spawnSync("python3", ["-c", SYNTAX_PY, path], { encoding: "utf8", timeout: 5_000 });
    if (ran.error || ran.status === null) {
      throw new RunnerUserError("python3 未能做语法检查。已拒绝，没有执行脚本。");
    }
    let payload: { ok?: boolean; error?: string; calls?: string[] };
    try {
      payload = JSON.parse((ran.stdout || "").trim().split("\n").pop() || "");
    } catch {
      throw new RunnerUserError("语法检查没有返回结果。已拒绝，没有执行脚本。");
    }
    if (!payload.ok) throw new RunnerUserError(`Python 语法无效：${payload.error || "parse error"}。脚本未执行。`);
    const calls = payload.calls || [];
    const hardware = calls.filter((name) => /aspirat|dispens|pick_up|drop_tip|serial|usb|robot/i.test(name));
    ctx.log(`[liquid] syntax=ok calls=${calls.length} hardware_mentions=${hardware.length} executed=no`);
    return {
      logs: [],
      summary: hardware.length
        ? `语法通过。脚本里有 ${hardware.length} 处硬件调用字样，这些调用没有执行。`
        : "语法通过。没有执行脚本，也没有连接硬件。",
      method: "用 Python ast.parse 检查语法，并列出函数调用名。进程不会 import 或 exec 用户脚本。",
      limitations: "不连接 PyLabRobot、移液工作站、串口或夹爪。请求 execute / hardware 时直接拒绝。语法错误不会被当成通过。",
      outputs: [
        {
          id: "liquid.syntax",
          filename: "syntax.tsv",
          kind: "table",
          contents: tsv(["check", "detail"], [
            ["syntax", "ok"],
            ["executed", "no"],
            ["hardware", hardware.length ? hardware.join(",") : "none"],
          ]),
        },
      ],
    };
  },
};

const IMAGE_FILE = /\.(svs|ndpi|tif|tiff|png|jpe?g|bmp|ome|pt|onnx|ckpt|pth|h5|zarr)(\.gz)?$/i;

function numericGrid(text: string): number[][] | null {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return null;
  const rows = lines.map((line) => line.split(/[\t ,]+/));
  if (rows.some((row) => row.some((cell) => cell === "" || !Number.isFinite(Number(cell))))) return null;
  const width = rows[0].length;
  if (width < 1 || rows.some((row) => row.length !== width)) return null;
  return rows.map((row) => row.map((cell) => Number(cell)));
}

export const pathologyImageRunner: RealRunner = {
  pipelineId: "pathology-image-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "小型 mask 或测量表计数" }],
  demoFiles: [{ src: "data/demo/skus/pathology-image-v1/mask.tsv", dest: "mask.tsv" }],
  async run(ctx): Promise<RunnerSuccess> {
    if (/weight|nnunet|gpu|slide|wsi|segment/i.test(modeOf(ctx.params))) {
      throw new RunnerUserError("病理影像这里只统计小型数值 mask 或测量表。切片金字塔、分割权重和 GPU 模型已拒绝。");
    }
    for (const name of namesOf(ctx)) {
      if (IMAGE_FILE.test(name) || name.includes("\0")) {
        throw new RunnerUserError(`不接受 ${name}。不读取全切片图像，也不加载权重。`);
      }
    }
    const maskText = ctx.inputs.get("mask.tsv");
    if (maskText) {
      if (namesOf(ctx).some((name) => name !== "mask.tsv")) {
        throw new RunnerUserError("有 mask.tsv 时不要同时上传其他文件。");
      }
      const grid = numericGrid(maskText);
      if (!grid) throw new RunnerUserError("mask.tsv 需要矩形数值网格，不能带表头。");
      if (grid.length > 256 || grid[0].length > 256) {
        throw new RunnerUserError(`mask 为 ${grid.length} × ${grid[0].length}，上限 256 × 256。`);
      }
      let positive = 0;
      let sum = 0;
      for (const row of grid) {
        for (const value of row) {
          sum += value;
          if (value > 0) positive += 1;
        }
      }
      const cells = grid.length * grid[0].length;
      ctx.log(`[pathology] mask=${grid.length}x${grid[0].length} positive=${positive}`);
      return {
        logs: [],
        summary: `mask ${grid.length} × ${grid[0].length}，阳性像素 ${positive}，占比 ${(positive / cells).toFixed(4)}。`,
        method: "把数值网格里大于 0 的格子计为阳性，并求总和与占比。",
        limitations: "不是 nnU-Net、microCT 形态计量或全切片图像。超过 256×256、或上传图像/权重文件时拒绝。",
        outputs: [
          {
            id: "pathology.mask",
            filename: "mask_stats.tsv",
            kind: "table",
            contents: tsv(["rows", "cols", "positive", "fraction", "sum"], [[String(grid.length), String(grid[0].length), String(positive), (positive / cells).toFixed(6), sum.toFixed(4)]]),
          },
        ],
      };
    }
    const tableText = ctx.inputs.get("regions.tsv") || ctx.inputs.get("measurements.tsv");
    if (!tableText) throw new RunnerUserError("需要 mask.tsv，或 regions.tsv / measurements.tsv（id, value）。");
    refuseOther(ctx, /^(regions|measurements)\.tsv$/i, "病理影像只接受小型表或 mask。");
    const lines = tableText.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
    if (lines.length < 2 || lines.length > 5_001) throw new RunnerUserError("测量表需要表头，且不超过 5000 行。");
    const header = lines[0].split("\t").map((cell) => cell.toLowerCase());
    const idCol = header.findIndex((cell) => ["id", "region", "name"].includes(cell));
    const valueCol = header.findIndex((cell) => ["value", "area", "pixels", "count"].includes(cell));
    if (idCol < 0 || valueCol < 0) throw new RunnerUserError("测量表需要 id 与 value（或 area）列。");
    const values: number[] = [];
    for (const line of lines.slice(1)) {
      const cells = line.split("\t");
      const value = Number(cells[valueCol]);
      if (!Number.isFinite(value)) continue;
      values.push(value);
    }
    if (!values.length) throw new RunnerUserError("测量表没有数值。");
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    ctx.log(`[pathology] regions=${values.length}`);
    return {
      logs: [],
      summary: `${values.length} 个区域，均值 ${mean.toFixed(4)}，最小 ${Math.min(...values).toFixed(4)}，最大 ${Math.max(...values).toFixed(4)}。`,
      method: "对已给出的区域测量值做计数、求和、均值、最小和最大。",
      limitations: "不分割图像，不读 SVS/NDPI，不加载 GPU 权重。",
      outputs: [
        {
          id: "pathology.regions",
          filename: "region_stats.tsv",
          kind: "table",
          contents: tsv(
            ["n", "sum", "mean", "min", "max"],
            [[String(values.length), values.reduce((sum, value) => sum + value, 0).toFixed(4), mean.toFixed(4), Math.min(...values).toFixed(4), Math.max(...values).toFixed(4)]],
          ),
        },
      ],
    };
  },
};
