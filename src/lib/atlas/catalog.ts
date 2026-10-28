/** Product metadata only; no licensed data or scoring method is connected. */
export const ATLAS_APPS = {
  "target-atlas": { name: "Target Atlas" },
  mjff: { name: "MJFF T2T Parkinson's Atlas" },
} as const;
export function atlasApp(id: string) {
  return Object.hasOwn(ATLAS_APPS, id) ? ATLAS_APPS[id as keyof typeof ATLAS_APPS] : null;
}
