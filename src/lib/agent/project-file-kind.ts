import { isFastqFilename } from "@/lib/files";

/** File roles require a compatible format; output figures/logs are never matrices. */
export function classifyProjectFile(name: string, kind: string):
  "pdf" | "document" | "fastq" | "de" | "counts" | "metadata" | "table" | "other" {
  const lower = name.toLowerCase();
  if (lower.endsWith(".pdf")) return "pdf";
  if (/\.(docx?|xlsx?|pptx?)$/.test(lower)) return "document";
  if (isFastqFilename(name)) return "fastq";
  if (!/\.(tsv|csv|txt)$/.test(lower)) return "other";
  if (/deg|deseq|edger|limma|diff|vsd|volcano|lfc/.test(lower)) return "de";
  if (kind === "counts" || /count|expr|matrix|tpm|fpkm|cpm/.test(lower)) return "counts";
  if (kind === "metadata" || /meta|sample|design|group|分组|样本信息/.test(lower)) return "metadata";
  return "table";
}
