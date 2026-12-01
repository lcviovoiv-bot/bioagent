/**
 * 云存储导入的契约层 —— 1:1 对齐 Biomni 商业版 `module 17709`（见
 * `INV-03.md` §1 E1-1 / E1-6）。
 *
 * 三条不能改的形状：
 *  1. `POST /import` 只返回 `{ import_id }`。前端拿到后立刻用它替换
 *     `pending-<ts>` 会话 id 并开始 3000ms 轮询；多一个字段就会让
 *     「先本地乐观插入、再换 id」这条路径分叉。
 *  2. 连接态只有 `connected: boolean`，**没有** `requires_reauthorization`。
 *     上游在云存储域从未出现该字段（INV-03 §E1-2：全 56 chunk 仅 1 次命中，
 *     且属 MCP 域）。引入它会让前后端语义不对齐。
 *  3. `imports/active` 的 `import_id` 是**可选**的：不传即返回当前用户全部
 *     活跃导入。这是「导入到一半切页/刷新」唯一的恢复路径。
 */

export const CLOUD_PROVIDER_IDS = ["google_drive", "dropbox", "box", "s3"] as const;

export type CloudProviderId = (typeof CLOUD_PROVIDER_IDS)[number];

/** 上游前端硬限制（`module 7583` @2356）：100 个文件 / 单文件 100 GiB。 */
export const MAX_IMPORT_FILES = 100;
export const MAX_IMPORT_FILE_BYTES = 100 * 1024 ** 3;
/** 链接导入上限 20 条（上游 @26419 `i.length>=20`）。 */
export const MAX_LINK_IMPORTS = 20;
/**
 * 列桶上限必须由服务端强制分页。上游默认 `max_keys=5e4`，一次调用可能拉
 * 5 万条对象元数据（INV-03 §4.8「不要照抄的坑」）。
 */
export const MAX_BUCKET_KEYS = 1000;
export const DEFAULT_BUCKET_KEYS = 200;

export type CloudProviderDescriptor = {
  id: CloudProviderId;
  label: string;
  /** 该 provider 是否配置了 OAuth 客户端（未配置时 `auth-url` 无法签名）。 */
  oauth: boolean;
};

export const CLOUD_PROVIDERS: readonly CloudProviderDescriptor[] = [
  { id: "google_drive", label: "Google Drive", oauth: true },
  { id: "dropbox", label: "Dropbox", oauth: true },
  { id: "box", label: "Box", oauth: true },
  { id: "s3", label: "S3 / 预签名链接", oauth: false },
];

export function isCloudProvider(value: unknown): value is CloudProviderId {
  return typeof value === "string" && (CLOUD_PROVIDER_IDS as readonly string[]).includes(value);
}

export function providerLabel(id: CloudProviderId): string {
  return CLOUD_PROVIDERS.find((provider) => provider.id === id)?.label ?? id;
}

/** `GET /connections` 的元素形状（上游 `b6`）。 */
export type CloudConnectionView = {
  provider: CloudProviderId;
  connected: boolean;
  account_email: string;
};

/**
 * 导入文件状态。上游只显式判断 `"completed"`，其余值透传显示
 * （INV-03 §3 未知 #5），因此这里保持「不认识的转发、认识的不说谎」。
 */
export type CloudImportFileStatus = "pending" | "downloading" | "completed" | "failed" | "skipped";

export type CloudImportFileView = {
  name: string;
  status: CloudImportFileStatus;
  /** 0..100，整数；下游 UI 直接画进度条。 */
  percent: number;
  file_id: string;
  s3_path: string;
  size: number;
  folder_name: string;
};

export type CloudImportJobView = {
  import_id: string;
  done: boolean;
  files: CloudImportFileView[];
};

/** 轮询快照（`QX`）。`done` 由服务端算，不让前端自己推导。 */
export function toImportView(job: {
  id: string;
  files: CloudImportFileView[];
  errors: string[];
}): CloudImportJobView {
  const done = job.files.every((file) => file.status === "completed" || file.status === "failed" || file.status === "skipped");
  return { import_id: job.id, done, files: job.files };
}

/** 链接形态判定（上游 `@24700` 附近：hostname + `X-Amz-*` query）。 */
export type CloudLinkKind = "google_drive" | "dropbox" | "s3_presigned" | "s3_bucket" | "unknown";

export function classifyCloudLink(raw: string): CloudLinkKind {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "unknown";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "unknown";
  const host = url.hostname.toLowerCase();
  const signed = url.searchParams.has("X-Amz-Signature") || url.searchParams.has("X-Amz-Algorithm");
  if (signed) return "s3_presigned";
  if (host === "drive.google.com" || host === "docs.google.com") return "google_drive";
  if (host === "dropbox.com" || host === "www.dropbox.com" || host.endsWith(".dropboxusercontent.com")) return "dropbox";
  // 无签名的对象路径（`s3://` 已在上面被 scheme 拒绝）落到「桶」分支：
  // 上游用同一套 `s3_bucket` 语义处理「列桶 → 选对象 → 导入」。
  if (/^(s3|cos|oss)[.-]/.test(host) || host.endsWith(".amazonaws.com") || host.endsWith(".myqcloud.com")) {
    return "s3_bucket";
  }
  return "unknown";
}
