/**
 * Species / genome build stored on a plan.
 * Params win when the caller set them. An empty AnalysisPlan.species column
 * (legacy rows after the additive ALTER) does not hide the copy in paramsJson.
 */
export function planReferenceField(column: string | null | undefined, param: unknown): string {
  const fromParam = typeof param === "string" ? param.trim() : "";
  if (fromParam) return fromParam;
  return (column ?? "").trim();
}
