import type { DatasetObject } from "@prisma/client";

export type PlacementDecision = {
  location: "local" | "hpc" | "object";
  queue: string;
  reason: string;
  transferRequired: boolean;
  estimatedTransferBytes: string;
};

export function choosePlacement(
  objects: Pick<DatasetObject, "uri" | "sizeBytes">[],
  input: { preferredQueue?: string; hpcAvailable?: boolean } = {},
): PlacementDecision {
  const hpcBytes = objects
    .filter((object) => object.uri.startsWith("hpc://"))
    .reduce((sum, object) => sum + object.sizeBytes, BigInt(0));
  const totalBytes = objects.reduce((sum, object) => sum + object.sizeBytes, BigInt(0));
  if (hpcBytes > BigInt(0) && input.hpcAvailable !== false) {
    return {
      location: "hpc",
      queue: input.preferredQueue || "normal",
      reason: "input data is already registered on HPC",
      transferRequired: false,
      estimatedTransferBytes: "0",
    };
  }
  if (totalBytes >= BigInt(5_000_000_000) && input.hpcAvailable !== false) {
    return {
      location: "hpc",
      queue: input.preferredQueue || "normal",
      reason: "large input favors data-local HPC execution",
      transferRequired: true,
      estimatedTransferBytes: totalBytes.toString(),
    };
  }
  return {
    location: "object",
    queue: input.preferredQueue || "local",
    reason: "small or non-HPC input uses object-backed execution",
    transferRequired: false,
    estimatedTransferBytes: "0",
  };
}
