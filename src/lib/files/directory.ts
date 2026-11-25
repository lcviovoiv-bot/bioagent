/**
 * 文件目录面（对齐上游 `GET /v2/projects/{pid}/files/tree`）的纯函数部分。
 *
 * 只做两件事：
 *  1. 校验用户给的目录前缀与重命名目标 —— 拒绝绝对路径、`..`、控制字符，
 *     避免「树形浏览」变成一次路径穿越或隐藏产物复活入口。
 *  2. 把 `ProjectFile.relPath` 的剩余段聚合成嵌套树 —— 权限判定不在这一层，
 *     调用方必须逐条过 `resolveProjectFileAccess` 后再把可读行交进来。
 *
 * 路径口径：`relPath = <ownerUserId>/<projectId>/<subpath>`，树里的 `path` 一律是
 * 相对**项目根**的 `<subpath>`（与 `?path=` 同义），不暴露归属人 id。
 */
import { isHiddenRunArtifact } from "./hidden-artifacts";

/** 相对请求根的目录层数上限（文件名算最后一层）。 */
export const MAX_TREE_DEPTH = 8;
/** 单个目录节点最多返回的条目数（目录 + 文件合并计数）。 */
export const MAX_TREE_ENTRIES = 500;
/** 一次树查询最多读取的 ProjectFile 行数，超过即标记 truncated。 */
export const MAX_TREE_ROWS = 2000;
/** 批量删除一次最多接受的 id 数。 */
export const MAX_BULK_DELETE = 100;
/**
 * 一次目录重命名最多影响的行数（文件 + 目录行）。上游走 SSE 进度流，
 * 我方没有流式面：超过这个数就显式拒绝（`folder_rename_requires_stream`），
 * 绝不改一半 —— 半棵子树换了名字比直接拒绝更难收拾。
 */
export const MAX_FOLDER_RENAME_ROWS = 500;
/** 单段文件名长度上限（对齐主流文件系统 255 字节/字符的口径）。 */
export const MAX_FILE_NAME = 255;

export type TreePrefix = { ok: true; segments: string[] } | { ok: false; error: string };

/**
 * `?path=` 的校验。空串/缺省 = 项目根。只接受 `/` 分隔的相对目录前缀。
 * 空段（`a//b`、结尾斜杠）、`.`、`..`、反斜杠、盘符、控制字符一律拒绝。
 */
export function parseTreePrefix(raw: string | null): TreePrefix {
  const value = raw ?? "";
  if (!value) return { ok: true, segments: [] };
  if (value.length > 1024) return { ok: false, error: "invalid_path" };
  if (value.startsWith("/") || value.startsWith("\\")) return { ok: false, error: "invalid_path" };
  if (/^[A-Za-z]:/.test(value)) return { ok: false, error: "invalid_path" };
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return { ok: false, error: "invalid_path" };
  const segments = value.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    return { ok: false, error: "invalid_path" };
  }
  return { ok: true, segments };
}

/** 重命名目标：只允许 basename，目录部分由服务端保留。 */
export type FileNameCheck =
  | { ok: true; name: string }
  | { ok: false; error: "invalid_file_name" | "file_name_too_long" | "reserved_file_name" };

export function parseFileName(raw: unknown): FileNameCheck {
  if (typeof raw !== "string") return { ok: false, error: "invalid_file_name" };
  const name = raw;
  if (!name.trim()) return { ok: false, error: "invalid_file_name" };
  if (name.length > MAX_FILE_NAME) return { ok: false, error: "file_name_too_long" };
  // `/`、反斜杠会让 basename 变成路径；控制字符会破坏响应头与文件系统。
  if (/[\/\\\u0000-\u001f\u007f]/.test(name)) return { ok: false, error: "invalid_file_name" };
  if (name === "." || name === "..") return { ok: false, error: "invalid_file_name" };
  // 运行态笔记本对用户不可见，不能靠重命名把隐藏产物变出来。
  if (isHiddenRunArtifact(name)) return { ok: false, error: "reserved_file_name" };
  return { ok: true, name };
}

/** 目录重命名目标：与文件名同一套规则，错误码换成目录口径。 */
export type FolderNameCheck =
  | { ok: true; name: string }
  | { ok: false; error: "invalid_folder_name" | "folder_name_too_long" | "reserved_folder_name" };

export function parseFolderName(raw: unknown): FolderNameCheck {
  const parsed = parseFileName(raw);
  if (parsed.ok) return parsed;
  if (parsed.error === "file_name_too_long") return { ok: false, error: "folder_name_too_long" };
  if (parsed.error === "reserved_file_name") return { ok: false, error: "reserved_folder_name" };
  return { ok: false, error: "invalid_folder_name" };
}

/**
 * 把一条 relPath 归一成项目根下的段。第一段必须是归属人 id、第二段必须是
 * 当前项目 id，否则这条行不属于该项目视图（防御历史脏数据）。
 */
export function projectRelativeSegments(
  relPath: string,
  ownerUserId: string,
  projectId: string,
): string[] | null {
  const segments = relPath.replace(/\\/g, "/").split("/").filter(Boolean);
  if (segments.length < 3) return null;
  if (segments[0] !== ownerUserId || segments[1] !== projectId) return null;
  return segments.slice(2);
}

export type TreeRow = {
  id: string;
  name: string;
  relPath: string;
  kind: string;
  mime: string;
  size: bigint | number;
  createdAt: Date;
};

export type TreeNode = {
  name: string;
  path: string;
  kind: "dir" | "file";
  size?: number;
  mime?: string;
  fileId?: string;
  /** 库中只有 createdAt；这里取它作为节点时间，避免前端拿到一个不存在的字段。 */
  updatedAt?: string;
  children?: TreeNode[];
  truncated?: boolean;
};

export type TreeEntry = {
  /** 相对**请求根**（不是项目根）的段，最后一段是文件名或文件夹路径末段。 */
  segments: string[];
  row: TreeRow;
};

type DirNode = {
  name: string;
  path: string;
  dirs: Map<string, DirNode>;
  files: Map<string, { row: TreeRow; path: string }>;
  /** 显式 folder 行的展示名（relPath 末段是随机 id，不能拿来展示）。 */
  explicit?: TreeRow;
};

function newDir(name: string, path: string): DirNode {
  return { name, path, dirs: new Map(), files: new Map() };
}

function byName(a: { name: string }, b: { name: string }) {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

/**
 * 聚合。`entries` 已按权限过滤；`path` 是相对请求根的目录，用于拼节点路径。
 * 同一目录内先目录后文件、各自按名称升序；超过单层上限时截断并打标。
 */
export function buildFileTree(entries: TreeEntry[]): { nodes: TreeNode[]; truncated: boolean } {
  const root = newDir("", "");
  for (const { segments, row } of entries) {
    if (!segments.length) continue;
    let dir = root;
    for (let i = 0; i < segments.length - 1; i++) {
      const segment = segments[i];
      const path = segments.slice(0, i + 1).join("/");
      let next = dir.dirs.get(segment);
      if (!next) {
        next = newDir(segment, path);
        dir.dirs.set(segment, next);
      }
      dir = next;
    }
    const leaf = segments[segments.length - 1];
    if (row.kind === "folder") {
      // 文件夹行本身就是一个目录节点；末段是 id，展示名走 name 列。
      const path = segments.join("/");
      let node = dir.dirs.get(leaf);
      if (!node) {
        node = newDir(leaf, path);
        dir.dirs.set(leaf, node);
      }
      node.explicit = row;
    } else {
      dir.files.set(leaf, { row, path: segments.join("/") });
    }
  }

  const walk = (dir: DirNode): { nodes: TreeNode[]; truncated: boolean } => {
    let truncated = false;
    const dirs = [...dir.dirs.values()]
      .map((child) => {
        const built = walk(child);
        if (built.truncated) truncated = true;
        const name = child.explicit?.name || child.name;
        const node: TreeNode = {
          name,
          path: child.path,
          kind: "dir",
          children: built.nodes,
          ...(built.truncated ? { truncated: true } : {}),
          ...(child.explicit
            ? {
                fileId: child.explicit.id,
                mime: child.explicit.mime,
                updatedAt: child.explicit.createdAt.toISOString(),
              }
            : {}),
        };
        return node;
      })
      .sort(byName);

    const files = [...dir.files.values()]
      .map(({ row, path }) => {
        const name = row.name || path.split("/").pop() || "";
        const node: TreeNode = {
          name,
          path,
          kind: "file",
          size: typeof row.size === "bigint" ? Number(row.size) : row.size,
          mime: row.mime,
          fileId: row.id,
          updatedAt: row.createdAt.toISOString(),
        };
        return node;
      })
      .sort(byName);

    let merged = [...dirs, ...files];
    if (merged.length > MAX_TREE_ENTRIES) {
      merged = merged.slice(0, MAX_TREE_ENTRIES);
      truncated = true;
    }
    return { nodes: merged, truncated };
  };

  const built = walk(root);
  return { nodes: built.nodes, truncated: built.truncated };
}

/** 是否以给定前缀开头（逐段比较，避免 `out2` 命中 `out`）。 */
export function hasPrefix(segments: string[], prefix: string[]): boolean {
  if (prefix.length > segments.length) return false;
  return prefix.every((segment, index) => segments[index] === segment);
}
