/**
 * 上游 Biomni 7 个 CLI 工具的运行时归属。
 *
 * 上游 `biomni_env/cli_tools_config.json` 里只有"怎么下载、二进制叫什么、怎么读版本"，
 * 从来没有说"这 7 个工具归哪个运行时环境"。SKU 目录（`control/internal/catalog/skus.json`）
 * 也没有 `env` 字段，所以这 7 条在一段时间里既不在任何 env 的可寻址工具集里，也不在
 * 任何 SKU 的依赖声明里 —— 对照表把它记成 P1 缺口。
 *
 * 本模块只做两件事：
 *   1. 把上游那 7 条原样暴露成可查询的数据（值不改，只把 snake_case 换成 camelCase）；
 *   2. 补上平台侧的 `runtimeEnv` / `installedBy` / `runtimeNotes`，回答"归哪个环境"
 *      以及"哪个镜像里其实没有它"。
 *
 * 刻意**不**做的事：不根据 env 名推断"工具一定可执行"。`cliToolsForEnv("ngs-cli")`
 * 返回的是**声明归属**，不是"该镜像里已有这个二进制"的断言。要看后者请读
 * `runtimeNotes`（例如 ngs-cli 镜像只装了 fastp/FastQC/MultiQC/STAR/samtools，
 * 不含 BWA）。
 */

import cliToolsJson from "./env-cli-tools.json";

/** 能声明这 7 个 CLI 归属的两个运行时环境（与 `pipelines/catalog.ts` 的 `RuntimeEnvName` 同名）。 */
export type BiomniCliRuntimeEnv = "ngs-cli" | "env-biomni";

/** 上游 downloads 对象：三个平台键，`macos_intel` 在 MUSCLE 上不存在。 */
export interface BiomniCliDownloads {
  linux?: string;
  macos_intel?: string;
  macos_arm64?: string;
}

export interface BiomniCliTool {
  /** 平台侧稳定 slug（上游没有 id，这里派生一次并固定下来，避免每次由 name 现算）。 */
  id: string;
  /** 上游显示名，大小写敏感，与 `cli_tools_config.json` 的 `name` 完全相同。 */
  name: string;
  /** 上游安装函数名 `install_*`，对应 `install_cli_tools.sh` 里的分支。 */
  functionName: string;
  description: string;
  website: string;
  downloads: BiomniCliDownloads;
  /** 上游 `binary_path`：可能是裸名，也可能带 `bin/` 前缀。 */
  binaryPath: string;
  /** 上游 `version_command`：可能是空串，也可能是需要 shell 管道的复合命令。 */
  versionCommand: string;
  /**
   * 声明归属（catalog 面向用户的那一侧）。
   * 注意：这是"归属"，不是"该镜像里已经有这个二进制"。
   */
  runtimeEnv: BiomniCliRuntimeEnv;
  /** 真实安装位置：上游 `install_cli_tools.sh` 把二进制放在这里。 */
  installedBy: BiomniCliRuntimeEnv;
  /** 边界说明：哪个镜像其实没有这个工具、哪个 SKU 明确不跑它、上游自己缺什么包。 */
  runtimeNotes: string;
}

/** 上游来源信息（对应 `software-commercial-exclusions.json` 里 `source` 的风格）。 */
export interface BiomniCliToolSource {
  upstream: string;
  sha: string;
  snapshotSha: string;
  file: string;
  sha256: string;
  vendored: string;
  installsVia: string;
  note: string;
}

export interface BiomniCliToolCatalog {
  source: BiomniCliToolSource;
  tools: BiomniCliTool[];
}

/** 上游这 7 条 CLI 的条数。写死成常量，让调用方能在不读文件的情况下校验完整性。 */
export const BIOMNI_CLI_TOOL_COUNT = 7 as const;

/** 本模块能回答的两个运行时环境。顺序即 `cliToolsForEnv` 的合法入参顺序。 */
export const BIOMNI_CLI_RUNTIME_ENVS: readonly BiomniCliRuntimeEnv[] = ["ngs-cli", "env-biomni"];

/**
 * 读取随仓库入库的 CLI 目录。
 *
 * 每次调用都从模块级常量返回一份**新数组**（元素仍是只读对象），避免调用方 `push`
 * 把全局目录改脏；JSON 本身在模块加载时只解析一次。
 */
const CATALOG = cliToolsJson as unknown as BiomniCliToolCatalog;

/** 上游来源信息，供需要打印溯源的地方（文档生成、诊断输出）使用。 */
export function biomniCliToolSource(): BiomniCliToolSource {
  return { ...CATALOG.source };
}

/**
 * 7 个上游 CLI 的全量目录。
 *
 * 顺序与上游 `cli_tools_config.json` 的 `tools` 数组一致，不做字母序重排 ——
 * 上游顺序本身是给人看的安装顺序，重排会让 diff 噪音变大。
 */
export function biomniCliTools(): readonly BiomniCliTool[] {
  return CATALOG.tools.map((tool) => ({ ...tool, downloads: { ...tool.downloads } }));
}

/**
 * 按上游显示名取单条。
 *
 * 大小写敏感，与上游 JSON 一致：传 `"bwa"` 拿不到，必须传 `"BWA"`。这样调用方
 * 不会因为"顺手小写化"而误以为命中了别的东西。
 */
export function cliToolByName(name: string): BiomniCliTool | undefined {
  const hit = CATALOG.tools.find((tool) => tool.name === name);
  return hit ? { ...hit, downloads: { ...hit.downloads } } : undefined;
}

/** 按平台 slug 取单条（`plink2`、`iqtree`、`gcta`、`bwa`、`fasttree`、`muscle`、`homer`）。 */
export function cliToolById(id: string): BiomniCliTool | undefined {
  const hit = CATALOG.tools.find((tool) => tool.id === id);
  return hit ? { ...hit, downloads: { ...hit.downloads } } : undefined;
}

/**
 * 某个运行时环境**声明归属**的 CLI 工具集。
 *
 * 两个 env 都返回 7 条，但含义不同：
 *   - `"env-biomni"`：这 7 个二进制确实由 `install_cli_tools.sh` 装在这里；
 *   - `"ngs-cli"`：这是 catalog 侧声明的归属环境（NGS 编排入口），但镜像里只装了
 *     fastp/FastQC/MultiQC/STAR/samtools。每条工具的 `runtimeNotes` 写明了这条边界。
 *
 * 除这两个 env 之外的环境没有归属，一律返回空数组 —— 不要用"名字里带 ngs 就算"这种
 * 模糊匹配去猜。
 */
export function cliToolsForEnv(env: BiomniCliRuntimeEnv): readonly BiomniCliTool[] {
  return biomniCliTools().filter((tool) => tool.runtimeEnv === env || tool.installedBy === env);
}

/**
 * 该工具在给定环境里是否**声明可用**（不检查磁盘）。
 *
 * 用于"能不能向用户宣称这个 env 支持这个工具"的判断；真实可执行性必须靠
 * `versionCommand` 探测，不要拿这个布尔值当运行结果。
 */
export function cliToolDeclaredInEnv(tool: BiomniCliTool, env: BiomniCliRuntimeEnv): boolean {
  return tool.runtimeEnv === env || tool.installedBy === env;
}

/**
 * 版本探测命令的 argv 形态。
 *
 * 上游的 `version_command` 有两种形态：裸参数（`--version`）和需要 shell 的复合命令
 * （`-help | head -n 2`）。前者可以直接 spawn（`[binaryPath, ...argv]`），后者必须
 * 交给 shell。这里把判断收口，调用方不要自己 `split(" ")` —— 那会把管道拆成参数。
 */
export function cliVersionProbe(
  tool: BiomniCliTool,
): { mode: "spawn"; argv: string[] } | { mode: "shell"; command: string } | { mode: "none" } {
  const command = tool.versionCommand.trim();
  if (!command) return { mode: "none" };
  // 管道、重定向、命令拼接、变量展开、通配符 —— 都只能由 shell 解释。
  if (/[|&;<>()$`*?]/.test(command)) {
    return { mode: "shell", command: `${tool.binaryPath} ${command}` };
  }
  return { mode: "spawn", argv: command.split(/\s+/).filter((part) => part.length > 0) };
}
