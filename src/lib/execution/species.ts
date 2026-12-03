/**
 * Reference genome build recorded for a run.
 * Params win when the caller set them. An empty reference column
 * (legacy rows after the additive ALTER) does not hide the value in paramsJson.
 */
export function referenceField(column: string | null | undefined, param: unknown): string {
  const fromParam = typeof param === "string" ? param.trim() : "";
  if (fromParam) return fromParam;
  return (column ?? "").trim();
}
