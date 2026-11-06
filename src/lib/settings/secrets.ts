import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";
import { SettingsHttpError } from "./http";

/**
 * Integration API keys are sealed with AES-256-GCM before they reach SQLite.
 * The key material never lives in the database: set BIOGENIUS_SETTINGS_SECRET
 * (32+ characters) in the deployment environment. Without it the save/test
 * routes fail closed with `settings_secret_unavailable`.
 */
const SECRET_ENV = "BIOGENIUS_SETTINGS_SECRET";
const MIN_SECRET_LENGTH = 32;
const VERSION = "v1";

export function settingsSecretConfigured(): boolean {
  return (process.env[SECRET_ENV] ?? "").trim().length >= MIN_SECRET_LENGTH;
}

function settingsKey(): Buffer {
  const raw = (process.env[SECRET_ENV] ?? "").trim();
  if (raw.length < MIN_SECRET_LENGTH) throw new SettingsHttpError(503, "settings_secret_unavailable");
  return createHash("sha256").update(`biogenius/settings/v1/${raw}`, "utf8").digest();
}

export function sealSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", settingsKey(), iv);
  const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [
    VERSION,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    data.toString("base64url"),
  ].join(".");
}

export function openSecret(sealed: string): string | null {
  const parts = sealed.split(".");
  if (parts.length !== 4 || parts[0] !== VERSION) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", settingsKey(), Buffer.from(parts[1], "base64url"));
    decipher.setAuthTag(Buffer.from(parts[2], "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
