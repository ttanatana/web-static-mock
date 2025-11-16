import crypto from "node:crypto";
import path from "node:path";

const PLACEHOLDER_BASE = "https://placeholder.local";
const MAX_SEGMENT_LENGTH = 120;
const HASH_LENGTH = 10;
const DEFAULT_FILE_NAME = "index.html";

type UrlPathToFilePathOptions = {
  includeHost?: boolean;
};

/**
 * URL から mock/ 以下で利用できるファイルパスへ変換する。
 * - ホスト名をディレクトリとして付与（必要に応じて省略）
 * - クエリパラメータを key=value 形式でディレクトリ化
 * - 拡張子が無い場合は index.html を補完
 */
export function urlPathToFilePath(target: string | URL, options?: UrlPathToFilePathOptions): string {
  const { url, includeHost: normalizedIncludeHost } = normalizeUrl(target);
  const includeHost = options?.includeHost ?? normalizedIncludeHost;
  const { directories, fileName } = splitPathname(url.pathname);
  const baseSegments = buildBaseSegments(url.hostname, directories, includeHost);
  const querySegments = buildQuerySegments(url.searchParams);
  const sanitizedSegments = sanitizeSegments([...baseSegments, ...querySegments]);
  const normalizedFileName = sanitizeFileName(fileName);
  return path.posix.join(...sanitizedSegments, normalizedFileName);
}

function normalizeUrl(target: string | URL): { url: URL; includeHost: boolean } {
  if (target instanceof URL) {
    return { url: target, includeHost: true };
  }

  try {
    const absolute = new URL(target);
    return { url: absolute, includeHost: true };
  } catch {
    const fallback = new URL(target, PLACEHOLDER_BASE);
    return { url: fallback, includeHost: false };
  }
}

function splitPathname(pathname: string): { directories: string[]; fileName: string } {
  if (!pathname || pathname === "/") {
    return { directories: [], fileName: DEFAULT_FILE_NAME };
  }

  const normalized = pathname.replace(/^\/+/u, "");
  if (!normalized) {
    return { directories: [], fileName: DEFAULT_FILE_NAME };
  }

  const segments = normalized.split("/").filter((segment) => segment.length > 0);
  if (segments.length === 0) {
    return { directories: [], fileName: DEFAULT_FILE_NAME };
  }

  const lastSegment = segments.at(-1) ?? "";
  if (lastSegment.includes(".")) {
    return { directories: segments.slice(0, -1), fileName: lastSegment };
  }

  return { directories: segments, fileName: DEFAULT_FILE_NAME };
}

function buildBaseSegments(hostname: string, directories: string[], includeHost: boolean): string[] {
  if (!includeHost) {
    return directories;
  }
  return [hostname, ...directories];
}

function buildQuerySegments(params: URLSearchParams): string[] {
  const entries: string[] = [];
  for (const [key, value] of params.entries()) {
    const encodedKey = encodeURIComponent(key);
    if (!value) {
      entries.push(encodedKey);
    } else {
      const encodedValue = encodeURIComponent(value);
      entries.push(`${encodedKey}=${encodedValue}`);
    }
  }
  return entries;
}

function sanitizeSegments(segments: string[]): string[] {
  return segments.filter((segment) => segment.length > 0).map((segment) => sanitizeSegment(segment));
}

function sanitizeSegment(segment: string): string {
  const normalized = segment.replaceAll("\\", "_");
  if (normalized.length <= MAX_SEGMENT_LENGTH) {
    return normalized;
  }

  const hash = crypto.createHash("sha256").update(normalized).digest("hex").slice(0, HASH_LENGTH);
  const headLength = Math.max(1, MAX_SEGMENT_LENGTH - HASH_LENGTH - 1);
  const head = normalized.slice(0, headLength);
  return `${head}_${hash}`;
}

function sanitizeFileName(fileName: string): string {
  if (fileName.length <= MAX_SEGMENT_LENGTH) {
    return fileName;
  }

  const ext = path.posix.extname(fileName);
  const basename = fileName.slice(0, fileName.length - ext.length);
  const shortenedBase = sanitizeSegment(basename);
  return `${shortenedBase}${ext}`;
}
