/**
 * Pre-ship probes for the pieces the checklist cannot verify from the repo:
 * whether the control plane is up, whether the service token is accepted, and
 * whether the public app actually answers.
 *
 * These run against a live deployment, so every probe is read-only and fails
 * closed: an unreachable or unexpected answer is a failure, never a warning.
 */

export type ShipProbeCheck = {
  id: string;
  description: string;
  ok: boolean;
  detail: string;
};

export type ShipPreflightConfig = {
  appUrl: string;
  controlUrl: string | null;
  serviceToken: string | null;
  timeoutMs?: number;
};

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const DEFAULT_TIMEOUT_MS = 10_000;

async function probe(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<{ status: number } | { error: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal, redirect: "manual" });
    return { status: response.status };
  } catch (error) {
    return { error: error instanceof Error ? error.message.slice(0, 120) : "transport_error" };
  } finally {
    clearTimeout(timer);
  }
}

export async function runShipPreflight(
  config: ShipPreflightConfig,
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: boolean; checks: ShipProbeCheck[] }> {
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const checks: ShipProbeCheck[] = [];
  const base = config.appUrl.replace(/\/+$/, "");

  // 1. The public app must answer.
  const home = await probe(fetchImpl, `${base}/`, { method: "GET" }, timeoutMs);
  checks.push({
    id: "app_home",
    description: "首页 200",
    ok: "status" in home && home.status === 200,
    detail: "status" in home ? String(home.status) : home.error,
  });

  // 2. The login page is what a locked-out operator uses first.
  const login = await probe(fetchImpl, `${base}/login`, { method: "GET" }, timeoutMs);
  checks.push({
    id: "app_login_page",
    description: "登录页 200",
    ok: "status" in login && login.status === 200,
    detail: "status" in login ? String(login.status) : login.error,
  });

  // 3. A wallet write must never be accepted without a session. This is the
  // money path, so a 200 here is a release blocker regardless of anything else.
  const anonWrite = await probe(
    fetchImpl,
    `${base}/api/wallet`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ amountFen: 1 }) },
    timeoutMs,
  );
  const anonRejected = "status" in anonWrite && anonWrite.status >= 400 && anonWrite.status < 500;
  checks.push({
    id: "app_anonymous_wallet_write_rejected",
    description: "匿名钱包写入被拒（4xx）",
    ok: anonRejected,
    detail: "status" in anonWrite ? String(anonWrite.status) : anonWrite.error,
  });

  // 4/5. Control plane, when configured.
  if (!config.controlUrl) {
    checks.push({
      id: "control_configured",
      description: "控制面地址已配置",
      ok: false,
      detail: "BIOGENIUS_CONTROL_URL is empty",
    });
  } else {
    const control = config.controlUrl.replace(/\/+$/, "");
    const health = await probe(fetchImpl, `${control}/health`, { method: "GET" }, timeoutMs);
    checks.push({
      id: "control_health",
      description: "控制面 /health 200",
      ok: "status" in health && health.status === 200,
      detail: "status" in health ? String(health.status) : health.error,
    });

    if (!config.serviceToken) {
      checks.push({
        id: "control_service_token",
        description: "服务令牌被控制面接受",
        ok: false,
        detail: "BIOGENIUS_CONTROL_SERVICE_TOKEN is empty",
      });
    } else {
      // 401/403 means the app cannot move money; 404 means the token was
      // accepted and the phone simply does not exist.
      const probeWallet = await probe(
        fetchImpl,
        `${control}/v1/internal/wallets/00000000000`,
        { method: "GET", headers: { "X-Biogenius-Service-Token": config.serviceToken } },
        timeoutMs,
      );
      const accepted = "status" in probeWallet && (probeWallet.status === 200 || probeWallet.status === 404);
      checks.push({
        id: "control_service_token",
        description: "服务令牌被控制面接受",
        ok: accepted,
        detail: "status" in probeWallet ? String(probeWallet.status) : probeWallet.error,
      });
    }
  }

  return { ok: checks.every((check) => check.ok), checks };
}
