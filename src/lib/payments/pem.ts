/**
 * PEM 兜底工具。
 *
 * 运维场景：systemd 的 EnvironmentFile 不支持多行值，商户后台下载的证书/密钥却都是
 * 多行 PEM。所以运维习惯把密钥粘成一行，这里统一把它还原成合法 PEM。
 *
 * 支持三种输入：
 *   1. 正常多行 PEM            → 保留原始标签，按 64 列重新折行（等价、合法）
 *   2. 单行完整 PEM（含头尾）   → 保留原始标签（PUBLIC KEY / CERTIFICATE / RSA ...）
 *   3. 只有 base64 密钥体       → 按调用方给的 kind 补头尾
 *
 * 注意：第 3 种只适用于「公钥/私钥体」。平台**证书**的体不是公钥体，必须带
 * `-----BEGIN CERTIFICATE-----` 头，否则会被当成公钥体而解析失败。
 */
export type PemKind = "PUBLIC KEY" | "RSA PUBLIC KEY";

/** 已知 PEM 标签：压成一行时常把标签里的空格也删掉（BEGINCERTIFICATE），这里还原。 */
const PEM_LABELS = [
  "PUBLIC KEY",
  "RSA PUBLIC KEY",
  "CERTIFICATE",
  "PRIVATE KEY",
  "RSA PRIVATE KEY",
  "ENCRYPTED PRIVATE KEY",
] as const;

function canonicalLabel(raw: string) {
  const compact = raw.replace(/\s+/g, "").toUpperCase();
  return PEM_LABELS.find((label) => label.replace(/\s+/g, "") === compact) ?? raw.trim();
}

export function wrapPem(raw: string, kind: PemKind): string {
  const compact = raw.replace(/\s+/g, "");
  const labeled = /^-----BEGIN([A-Z0-9 ]+?)-----(.+)-----END([A-Z0-9 ]+?)-----$/.exec(compact);
  if (labeled && labeled[2] && labeled[1].toUpperCase() === labeled[3].toUpperCase()) {
    return rewrap(canonicalLabel(labeled[1]), labeled[2]);
  }
  // 裸密钥体：按调用方给的类型补头尾。注意证书体不是公钥体，别走这条分支。
  return rewrap(kind, compact.replace(/-----[^-]+-----/g, ""));
}

function rewrap(label: string, body: string) {
  const lines = body.match(/.{1,64}/g) || [body];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----`;
}
