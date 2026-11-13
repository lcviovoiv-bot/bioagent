/**
 * Plan helpers for scripts/parity-runtime-controls.mjs.
 *
 * Kept out of the runner so they can be tested without a browser. Two things
 * live here because getting them wrong produces *evidence* that looks fine and
 * is wrong:
 *
 *  - `isAuthRedirect`: a capture that lands on /login must never be folded into
 *    "this page was captured and lacks the control". It is "we were not allowed
 *    in", which is a different status from both present and absent.
 *  - `parseCookieJar` / `cookiesFor`: a session handed to the runner has to hit
 *    the origin it belongs to and nothing else; leaking a bioagent.cloud cookie
 *    into another host (or missing it because of a leading dot) both silently
 *    produce empty captures.
 */

const AUTH_PATHS = ["/login", "/register", "/forgot-password", "/auth", "/signin", "/sign-in"];

/** Trailing slashes and empty paths are noise; `/x/` and `/x` are one route. */
export function normPath(value) {
  if (!value) return "/";
  const path = value.replace(/\/+$/, "");
  return path === "" ? "/" : path;
}

/**
 * True when the browser was bounced to a gate instead of the requested page.
 * Callers must record no controls in that case.
 */
export function isAuthRedirect(wantedPath, finalPath, finalUrl = "") {
  const landed = normPath(finalPath || safePath(finalUrl));
  const wanted = normPath(wantedPath);
  if (landed === wanted) return false;
  if (AUTH_PATHS.some((p) => landed === p || landed.startsWith(p + "/"))) return true;
  // The gate can redirect onward with `?next=`; the path is the signal, not the query.
  const next = queryValue(finalUrl, "next") || queryValue(finalUrl, "redirect");
  return Boolean(next) && landed !== wanted;
}

function safePath(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
}

function queryValue(url, key) {
  try {
    return new URL(url).searchParams.get(key) || "";
  } catch {
    return "";
  }
}

/**
 * Cookie export in either shape people actually have:
 *  - JSON array ({name,value,domain,path,secure,httpOnly}, DevTools / Playwright)
 *  - Netscape cookies.txt (what `curl --cookie-jar` and browser extensions write)
 * Returns [] rather than throwing: an empty jar must fail as "no session", not
 * as a crash halfway through a plan.
 */
export function parseCookieJar(text) {
  const raw = (text || "").replace(/^\uFEFF/, "").trim();
  if (!raw) return [];
  if (raw.startsWith("[") || raw.startsWith("{")) {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.cookies) ? parsed.cookies : [];
    return list
      .filter((c) => c && typeof c.name === "string" && typeof c.value === "string")
      .map((c) => ({
        name: c.name,
        value: c.value,
        domain: c.domain || "",
        path: c.path || "/",
        secure: Boolean(c.secure),
        httpOnly: Boolean(c.httpOnly),
      }));
  }
  const out = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const parts = line.split("\t");
    if (parts.length < 7) continue;
    const [domain, , path, secure, , name, ...rest] = parts;
    const value = rest.join("\t");
    if (!name) continue;
    out.push({
      name,
      value,
      domain,
      path: path || "/",
      secure: String(secure).toUpperCase() === "TRUE",
      httpOnly: false,
    });
  }
  return out;
}

/**
 * Cookies that belong to `origin`, with `.example.com` and `example.com` both
 * matching `https://example.com`. Host-only cookies never cross a subdomain.
 */
export function cookiesFor(jar, origin) {
  let host;
  try {
    host = new URL(origin).hostname;
  } catch {
    return [];
  }
  return jar.filter((c) => {
    if (!c.domain) return false;
    const domain = c.domain.replace(/^\./, "").toLowerCase();
    if (c.domain.startsWith(".")) return host === domain || host.endsWith("." + domain);
    return host === domain;
  });
}

/**
 * A step is one interaction needed to reach the state the reference captured:
 * the modules tab, a drill-down, a panel. `click` takes a CSS selector, which
 * is locale-independent — text matching breaks the moment the UI is translated.
 */
export function normalizeActions(page) {
  const list = Array.isArray(page && page.actions) ? page.actions : [];
  return list
    .map((step, index) => {
      if (!step || typeof step !== "object") return null;
      const click = typeof step.click === "string" ? step.click.trim() : "";
      const clickText = typeof step.clickText === "string" ? step.clickText.trim() : "";
      if (!click && !clickText) return null;
      return {
        index,
        click,
        clickText,
        waitMs: Number.isFinite(step.waitMs) ? step.waitMs : 600,
        note: typeof step.note === "string" ? step.note : "",
      };
    })
    .filter(Boolean);
}
