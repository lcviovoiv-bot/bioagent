export type DepKind = "data" | "binary" | "python" | "r" | "node";

export type DeclaredDep = {
  id: string;
  kind: DepKind;
  required: boolean;
  /** Repo-relative path for kind=data. */
  path?: string;
  /** Executable name for binary / python / r probes. */
  command?: string;
  purpose: string;
};

export type RunnerOutput = {
  /** Stable id, e.g. enrichment.ora */
  id: string;
  filename: string;
  contents: string;
  kind: "table" | "figure" | "text";
};

export type RunnerSuccess = {
  logs: string[];
  outputs: RunnerOutput[];
  /** Markdown body inserted under 结果摘要. */
  summary: string;
  method: string;
  limitations: string;
};

export class RunnerUserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunnerUserError";
  }
}

export type RunnerContext = {
  pipelineId: string;
  workDir: string;
  params: Record<string, unknown>;
  /** filename -> utf8 contents of files under workDir/in */
  inputs: Map<string, string>;
  log: (line: string) => void;
};

export type RealRunner = {
  pipelineId: string;
  /** Declared tools and reference data. Required entries are checked at startup and submit. */
  deps: DeclaredDep[];
  /** Filenames copied from the repo when the customer chooses demo data. */
  demoFiles: { src: string; dest: string }[];
  run(ctx: RunnerContext): Promise<RunnerSuccess>;
};
