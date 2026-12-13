export class ApiError extends Error {
  status: number;
  details: unknown;
  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}
let csrf: { token: string; headerName: string } | undefined;
export async function refreshCsrf() {
  let res: Response;
  try {
    res = await fetch("/api/auth/csrf", {
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new ApiError(
      "Cannot connect to the server. Your edits remain in this browser session; reconnect and retry.",
      0,
    );
  }
  if (!res.ok)
    throw new ApiError(
      "Could not establish a secure session. Please retry.",
      res.status,
    );
  csrf = await res.json();
  return csrf;
}
export async function api<T = any>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET") {
    const token =
      path === "/auth/login"
        ? await refreshCsrf()
        : (csrf ?? (await refreshCsrf()));
    if (token) headers[token.headerName] = token.token;
  }
  let res: Response;
  try {
    res = await fetch("/api" + path, {
      method,
      headers,
      credentials: "same-origin",
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(35000),
    });
  } catch (error) {
    if (
      error instanceof DOMException &&
      ["TimeoutError", "AbortError"].includes(error.name)
    )
      throw new ApiError(
        "The request timed out. It may have reached the server. Check its status before retrying.",
        0,
      );
    throw new ApiError(
      "Cannot connect to the server. Your edits are still on this page. Check your connection and retry.",
      0,
    );
  }
  let text: string;
  try {
    text = await res.text();
  } catch {
    throw new ApiError(
      "The response was interrupted. Check the server status before retrying a saved change.",
      0,
    );
  }
  let data: any;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    throw new ApiError(
      "The server returned an unexpected response. Please retry.",
      res.status,
    );
  }
  if (res.status === 401) csrf = undefined;
  if (!res.ok)
    throw new ApiError(
      data?.message ?? data?.error ?? `Request failed (${res.status}).`,
      res.status,
      data,
    );
  if (["/auth/login", "/auth/logout", "/auth/reset-password"].includes(path))
    csrf = undefined;
  if (method !== "GET" && !path.startsWith("/auth/"))
    window.dispatchEvent(
      new CustomEvent("quavik:learning-activity", { detail: { path } }),
    );
  return data as T;
}
