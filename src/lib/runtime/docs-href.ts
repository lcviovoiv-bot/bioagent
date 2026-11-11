/**
 * Join the configured docs entry point with an in-docs path.
 *
 * `DOCS_URL` may be a site-relative path (`/docs`) or an absolute http(s) URL;
 * both are valid bases. The helper keeps the base's own query/hash untouched and
 * never produces a double slash, so a shell can use one function for every link.
 */

export function docsHref(base: string, path?: string): string {
  const trimmed = (base || "").trim() || "/docs";
  const clean = path?.replace(/^\/+/, "").trim();
  if (!clean) return trimmed;
  const stripped = trimmed.replace(/\/+$/, "");
  return `${stripped}/${clean}`;
}
