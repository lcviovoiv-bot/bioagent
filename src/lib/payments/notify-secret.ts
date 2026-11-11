import { productionRuntime } from "@/lib/runtime-env";

export const DEV_PAY_NOTIFY_SECRET = "biogenius-dev-pay-notify";
const DEFAULT_SECRETS = new Set([DEV_PAY_NOTIFY_SECRET, "admin123", "demo1234"]);

export function configuredNotifySecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const dedicated = env.PAYMENT_NOTIFY_SECRET?.trim();
  if (productionRuntime(env)) {
    const upload = env.OBJECT_STORE_UPLOAD_SECRET?.trim();
    return dedicated && dedicated !== upload && !DEFAULT_SECRETS.has(dedicated) ? dedicated : null;
  }
  const secret = (env.PAYMENT_NOTIFY_SECRET || env.OBJECT_STORE_UPLOAD_SECRET || "").trim();
  if (secret && secret !== DEV_PAY_NOTIFY_SECRET) return secret;
  return env.BIOGENIUS_TEST_MODE === "1" || env.NODE_ENV === "test" ? DEV_PAY_NOTIFY_SECRET : null;
}
