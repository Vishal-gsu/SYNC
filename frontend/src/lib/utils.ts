import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Dynamically resolves the configured base path from environment variables (e.g. /sync).
 * Checks FRONTEND_BASE_PATH, NEXT_PUBLIC_BASE_PATH, and BASE_PATH in precedence order.
 */
export function getBasePath(): string {
  const rawBasePath =
    process.env.NEXT_PUBLIC_BASE_PATH ??
    process.env.FRONTEND_BASE_PATH ??
    process.env.BASE_PATH ??
    "";
  if (!rawBasePath) {
    return "";
  }
  const stripped = rawBasePath.trim().replace(/^\/+|\/+$/g, "");
  return stripped ? `/${stripped}` : "";
}

/**
 * Dynamically resolves the API base URL from env or basePath.
 * Eliminates having to hardcode /sync or /sync81 across components.
 */
export function getApiBaseUrl(): string {
  const custom = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (custom && custom.trim()) {
    return custom.trim().replace(/\/+$/, "");
  }
  const base = getBasePath();
  return base ? `${base}/api` : "/api";
}

/**
 * Prepends the dynamic base path to an internal route.
 */
export function getAppUrl(path: string = "/"): string {
  const basePath = getBasePath();
  const trimmed = (path || "/").trim();
  const cleanPath = "/" + trimmed.replace(/^\/+/, "");
  if (!basePath) return cleanPath;
  return `${basePath}${cleanPath === "/" ? "" : cleanPath}`;
}

/**
 * Builds an API endpoint URL incorporating the dynamic base path.
 */
export function getApiUrl(path: string): string {
  const basePath = getBasePath();
  const trimmed = (path || "").trim();
  const cleanPath = "/" + trimmed.replace(/^\/+/, "");
  if (!basePath) return cleanPath;
  return `${basePath}${cleanPath}`;
}

