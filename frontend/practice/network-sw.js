"use strict";

// Each job owns a fresh hostname. This policy has no API, proxy or user-configured destinations.
const RUNTIME_ORIGIN = "https://cjrtnc.leaningtech.com";
const RUNTIME_PATHS = new Set([
  "/5.0/loader.js",
  "/5.0/cj3.js",
  "/5.0/cj3.wasm",
  "/5.0/cheerpOS.js",
  "/5.0/cj3n21.wasm",
  "/5.0/etc/users",
  "/5.0/etc/localtime",
  "/5.0/21/lib/modules",
  "/5.0/21/lib/ct.sym",
  "/5.0/21/lib/tzdb.dat",
  "/5.0/21/lib/jfxrt.jar",
  "/5.0/21/conf/security/java.security",
  "/5.0/21/jre/lib/cheerpj-handlers.jar",
  "/5.0/21/jre/lib/cheerpj-awt.jar",
  "/5.0/21/jre/lib/cheerpj-jsobject.jar",
]);
const LOCAL_PATHS = new Set([
  "/config.json",
  "/index.html",
  "/network-sw.js",
  "/health",
]);
const ACCEPT_TYPES = new Set([
  "*/*",
  "application/wasm",
  "application/octet-stream",
]);

function denied(status = 403) {
  return new Response(
    status === 403
      ? "Network request blocked by the local practice policy."
      : "The permitted local runtime asset is unavailable.",
    {
      status,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}

function permittedRequest(request) {
  try {
    const url = new URL(request.url);
    if (
      !["GET", "HEAD"].includes(request.method) ||
      request.body !== null ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !["http:", "https:"].includes(url.protocol) ||
      request.headers.has("authorization") ||
      request.headers.has("proxy-authorization") ||
      request.headers.has("cookie")
    )
      return null;

    // Encoded separators and ambiguous paths are unnecessary for the pinned static assets.
    if (
      !/^\/[A-Za-z0-9_./-]*$/.test(url.pathname) ||
      url.pathname.includes("//") ||
      url.pathname.split("/").some((part) => part === "." || part === "..")
    )
      return null;

    const local = url.origin === self.location.origin;
    if (
      local
        ? !LOCAL_PATHS.has(url.pathname) &&
          !url.pathname.startsWith("/assets/") &&
          !url.pathname.startsWith("/vendor/")
        : url.origin !== RUNTIME_ORIGIN || !RUNTIME_PATHS.has(url.pathname)
    )
      return null;

    const headers = new Headers();
    const accept = request.headers.get("accept");
    if (accept !== null) {
      const canonical = accept.trim().toLowerCase();
      if (!ACCEPT_TYPES.has(canonical)) return null;
      headers.set("Accept", canonical);
    }
    const range = request.headers.get("range");
    if (range !== null) {
      const match = /^bytes=(\d{1,12})-(\d{0,12})$/.exec(range);
      if (!match || (match[2] && Number(match[2]) < Number(match[1])))
        return null;
      headers.set("Range", range);
    }

    // Fetch rejects cross-origin no-cors requests with redirect:error before transport.
    // The pinned CDN supports CORS; use it so redirects can remain forbidden.
    // Keep local request modes, including navigation semantics, unchanged.
    // Credentials are always omitted, including browser resource requests initially using include.
    return new Request(request, {
      ...(!local ? { mode: "cors" } : {}),
      method: request.method,
      headers,
      credentials: "omit",
      redirect: "error",
      referrer: "",
      referrerPolicy: "no-referrer",
    });
  } catch {
    return null;
  }
}

async function route(request) {
  const safe = permittedRequest(request);
  if (!safe) return denied();
  try {
    const response = await fetch(safe);
    // No permitted asset may redirect, including a response handled by a browser cache.
    if (
      response.redirected ||
      response.type === "opaqueredirect" ||
      (response.status >= 300 && response.status < 400)
    )
      return denied(502);
    return response;
  } catch {
    return denied(502);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener("fetch", (event) => {
  event.respondWith(route(event.request));
});
