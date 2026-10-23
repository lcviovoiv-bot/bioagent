/**
 * 技能包文件树 —— 由 _ui_capture/pages/pipelines__skill_*__files.html 解析而来。
 *
 * 只收录三个流水线入口技能（其余技能的文件清单未在采集中导出）。
 * 大小保持采集页上的显示值（KB/MB），不做单位换算，便于与上游对照。
 */

export type SkillPackageNode = {
  name: string;
  kind: "dir" | "file";
  /** 包内相对路径，例如 templates/pipeline/main.nf */
  path: string;
  /** 文件后缀（不含点），目录为空 */
  ext?: string;
  /** 采集页显示的体积文本，例如 30.0 KB */
  size?: string;
  children?: SkillPackageNode[];
};

export const SKILL_PACKAGES: Record<string, SkillPackageNode[]> = {
  "pipeline-from-analysis": [
    { name: "references", kind: "dir", path: "references", children: [
      { name: "step-mapping.md", kind: "file", path: "references/step-mapping.md", ext: "md", size: "11.9 KB" },
    ] },
    { name: "scripts", kind: "dir", path: "scripts", children: [
      { name: "compose.py", kind: "file", path: "scripts/compose.py", ext: "py", size: "30.0 KB" },
      { name: "extract_trace.py", kind: "file", path: "scripts/extract_trace.py", ext: "py", size: "21.2 KB" },
      { name: "render_configs.py", kind: "file", path: "scripts/render_configs.py", ext: "py", size: "8.1 KB" },
      { name: "timings.py", kind: "file", path: "scripts/timings.py", ext: "py", size: "4.5 KB" },
    ] },
    { name: "SKILL.md", kind: "file", path: "SKILL.md", ext: "md", size: "14.2 KB" },
    { name: "templates", kind: "dir", path: "templates", children: [
      { name: "pipeline", kind: "dir", path: "templates/pipeline", children: [
        { name: "main.nf", kind: "file", path: "templates/pipeline/main.nf", ext: "nf", size: "195 B" },
        { name: "modules", kind: "dir", path: "templates/pipeline/modules", children: [
          { name: "local", kind: "dir", path: "templates/pipeline/modules/local", children: [
            { name: "software_versions", kind: "dir", path: "templates/pipeline/modules/local/software_versions", children: [
              { name: "environment.yml", kind: "file", path: "templates/pipeline/modules/local/software_versions/environment.yml", ext: "yml", size: "69 B" },
              { name: "main.nf", kind: "file", path: "templates/pipeline/modules/local/software_versions/main.nf", ext: "nf", size: "715 B" },
              { name: "meta.yml", kind: "file", path: "templates/pipeline/modules/local/software_versions/meta.yml", ext: "yml", size: "306 B" },
            ] },
          ] },
        ] },
        { name: "subworkflows", kind: "dir", path: "templates/pipeline/subworkflows", children: [
          { name: "local", kind: "dir", path: "templates/pipeline/subworkflows/local", children: [
            { name: "samplesheet_fastq", kind: "dir", path: "templates/pipeline/subworkflows/local/samplesheet_fastq", children: [
              { name: "main.nf", kind: "file", path: "templates/pipeline/subworkflows/local/samplesheet_fastq/main.nf", ext: "nf", size: "857 B" },
            ] },
          ] },
        ] },
        { name: "workflows", kind: "dir", path: "templates/pipeline/workflows", children: [
          { name: "pipeline.nf", kind: "file", path: "templates/pipeline/workflows/pipeline.nf", ext: "nf", size: "821 B" },
        ] },
      ] },
    ] },
  ],
  "pipeline-module-author": [
    { name: "references", kind: "dir", path: "references", children: [
      { name: "nf-core-index.json", kind: "file", path: "references/nf-core-index.json", ext: "json", size: "1.7 MB" },
      { name: "nf-core-module-conventions.md", kind: "file", path: "references/nf-core-module-conventions.md", ext: "md", size: "3.4 KB" },
      { name: "offline-and-registry.md", kind: "file", path: "references/offline-and-registry.md", ext: "md", size: "7.7 KB" },
    ] },
    { name: "scripts", kind: "dir", path: "scripts", children: [
      { name: "check_ext_args.py", kind: "file", path: "scripts/check_ext_args.py", ext: "py", size: "5.0 KB" },
      { name: "check_wiring.py", kind: "file", path: "scripts/check_wiring.py", ext: "py", size: "17.6 KB" },
      { name: "dependency_metadata.py", kind: "file", path: "scripts/dependency_metadata.py", ext: "py", size: "557 B" },
      { name: "find_container.py", kind: "file", path: "scripts/find_container.py", ext: "py", size: "8.8 KB" },
      { name: "lint_module.py", kind: "file", path: "scripts/lint_module.py", ext: "py", size: "7.9 KB" },
      { name: "module_flags.py", kind: "file", path: "scripts/module_flags.py", ext: "py", size: "9.2 KB" },
      { name: "nfcore_github.py", kind: "file", path: "scripts/nfcore_github.py", ext: "py", size: "8.8 KB" },
      { name: "nfcore_index.py", kind: "file", path: "scripts/nfcore_index.py", ext: "py", size: "12.0 KB" },
      { name: "registry.py", kind: "file", path: "scripts/registry.py", ext: "py", size: "4.9 KB" },
      { name: "scaffold_local_module.py", kind: "file", path: "scripts/scaffold_local_module.py", ext: "py", size: "9.4 KB" },
      { name: "smoke_local_module.py", kind: "file", path: "scripts/smoke_local_module.py", ext: "py", size: "4.7 KB" },
      { name: "validate_local_scripts.py", kind: "file", path: "scripts/validate_local_scripts.py", ext: "py", size: "15.9 KB" },
      { name: "vendor_nfcore.py", kind: "file", path: "scripts/vendor_nfcore.py", ext: "py", size: "8.1 KB" },
    ] },
    { name: "SKILL.md", kind: "file", path: "SKILL.md", ext: "md", size: "14.2 KB" },
  ],
  "pipeline-hpc-validate": [
    { name: "scripts", kind: "dir", path: "scripts", children: [
      { name: "concordance.py", kind: "file", path: "scripts/concordance.py", ext: "py", size: "10.8 KB" },
      { name: "preflight.py", kind: "file", path: "scripts/preflight.py", ext: "py", size: "11.9 KB" },
      { name: "submission.py", kind: "file", path: "scripts/submission.py", ext: "py", size: "7.6 KB" },
    ] },
    { name: "SKILL.md", kind: "file", path: "SKILL.md", ext: "md", size: "15.4 KB" },
  ],
};

/** 展平成一维，便于默认选中 SKILL.md 与统计文件数。 */
export function flattenPackage(nodes: SkillPackageNode[]): SkillPackageNode[] {
  return nodes.flatMap((n) => [n, ...(n.children ? flattenPackage(n.children) : [])]);
}

export function packageFileCount(nodes: SkillPackageNode[]): number {
  return flattenPackage(nodes).filter((n) => n.kind === "file").length;
}
