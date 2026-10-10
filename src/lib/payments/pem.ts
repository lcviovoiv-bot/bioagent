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

export function wrapPem(raw: string, kind: PemKind): string {
  // 标签必须在**原始**字符串里取：一旦先压掉空白，"BEGIN PUBLIC KEY" 会变成
  // "BEGINPUBLICKEY"，再按空格切就取不到正确的标签。
  const header = /-----BEGIN ([A-Z0-9 ]+?)-----/.exec(raw);
  const footer = /-----END ([A-Z0-9 ]+?)-----/.exec(raw);
  const body = raw.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const label = header && footer && header[1] === footer[1] ? header[1] : kind;
  return rewrap(label, body);
}

function rewrap(label: string, body: string) {
  const lines = body.match(/.{1,64}/g) || [body];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----`;
}
