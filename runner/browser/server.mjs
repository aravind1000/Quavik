import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isIP } from "node:net";

const defaultParents =
  "http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:4173,http://localhost:4173,http://localhost:8088,http://127.0.0.1:8088";
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".zip": "application/zip",
};

function origin(value, httpsOnly) {
  const parsed = new URL(value);
  if (
    parsed.origin !== value ||
    parsed.username ||
    parsed.password ||
    !["http:", "https:"].includes(parsed.protocol) ||
    (httpsOnly && parsed.protocol !== "https:")
  )
    throw new Error("Explicit valid practice origins required");
  return parsed;
}

export function validatePracticeOrigin(value, production) {
  const parsed = origin(value, production),
    hostname = parsed.hostname;
  if (
    isIP(hostname.replace(/^\[|\]$/g, "")) ||
    hostname.includes(":") ||
    hostname.length > 200 ||
    !hostname.includes(".") ||
    !hostname
      .split(".")
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    (production && hostname.endsWith(".localhost"))
  )
    throw new Error(
      "Practice requires a DNS hostname suitable for distinct per-job subdomains",
    );
  if (parsed.protocol !== "https:" && !hostname.endsWith(".localhost"))
    throw new Error(
      "HTTP practice origins are limited to local development hostnames",
    );
  return parsed;
}

export function practiceConfiguration(env = process.env, options = {}) {
  const mode = String(env.NODE_ENV || "development").toLowerCase();
  if (!["development", "production", "test"].includes(mode))
    throw new Error("Invalid practice deployment mode");
  const production = mode === "production";
  const port = Number(env.PRACTICE_PORT ?? 5174);
  const bindAddress = env.PRACTICE_BIND_ADDRESS ?? "127.0.0.1";
  const inContainer =
    options.inContainer ??
    (process.platform === "linux" &&
      (existsSync("/.dockerenv") || existsSync("/run/.containerenv")));
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error("Invalid practice port");
  if (
    !["127.0.0.1", "0.0.0.0"].includes(bindAddress) ||
    (bindAddress === "0.0.0.0" && !inContainer)
  )
    throw new Error(
      "Practice binds loopback unless running inside a container",
    );
  const allowed = [
    ...new Set(
      (env.PRACTICE_PARENT_ORIGINS || (production ? "" : defaultParents))
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
  if (!allowed.length)
    throw new Error("Explicit practice parent origins required");
  const parents = allowed.map((item) => origin(item, production));
  const publicValue =
    env.PRACTICE_PUBLIC_ORIGIN ||
    (production ? "" : "http://practice.localhost:5174");
  if (!publicValue)
    throw new Error("Production requires an explicit HTTPS practice origin");
  const publicOrigin = validatePracticeOrigin(publicValue, production);
  const hostname = publicOrigin.hostname;
  if (
    parents.some(
      (parent) =>
        parent.hostname === hostname ||
        parent.hostname.endsWith("." + hostname),
    )
  )
    throw new Error(
      "Practice must use a separate cookieless hostname from its parent",
    );
  const acknowledgement = env.PRACTICE_JAVA_LICENSE_ACKNOWLEDGED ?? "false";
  if (!["true", "false"].includes(acknowledgement))
    throw new Error(
      "Practice Java license acknowledgement must be true or false",
    );
  return {
    production,
    port,
    bindAddress,
    allowed,
    publicOrigin: publicOrigin.origin,
    javaEnabled: !production || acknowledgement === "true",
  };
}

export function practiceHandler(root, configuration) {
  const { allowed, javaEnabled } = configuration;
  return async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=()",
    );
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' blob: https://cjrtnc.leaningtech.com/5.0/; connect-src 'self' https://cjrtnc.leaningtech.com/5.0/; worker-src 'self' blob:; style-src https://cjrtnc.leaningtech.com/5.0/ 'unsafe-inline'; frame-src https://cjrtnc.leaningtech.com/5.0/; frame-ancestors ${allowed.join(" ")}; form-action 'none'; base-uri 'none'; object-src 'none'`,
    );
    res.setHeader("Cache-Control", "no-store");
    if (req.headers.cookie || req.headers.authorization) {
      res.writeHead(400);
      res.end("Practice must use a cookieless hostname.");
      return;
    }
    if (!["GET", "HEAD"].includes(req.method)) {
      res.writeHead(405);
      res.end();
      return;
    }
    try {
      const url = new URL(req.url, configuration.publicOrigin);
      if (url.search || url.hash || url.username || url.password)
        throw new Error("Denied");
      if (url.pathname === "/health" || url.pathname === "/config.json") {
        res.setHeader("Content-Type", "application/json");
        const body =
          url.pathname === "/health"
            ? {
                status: "UP",
                runtimes: [
                  "javascript",
                  "typescript",
                  "python",
                  "sql",
                  ...(javaEnabled ? ["java"] : []),
                ],
                verified: false,
              }
            : { javaEnabled };
        res.end(req.method === "HEAD" ? undefined : JSON.stringify(body));
        return;
      }
      const decoded = decodeURIComponent(url.pathname);
      if (
        decoded.includes("\\") ||
        decoded.includes("\0") ||
        decoded.split("/").includes("..") ||
        decoded.startsWith("/api")
      )
        throw new Error("Denied");
      const file = await realpath(
        resolve(root, "." + (decoded === "/" ? "/index.html" : decoded)),
      );
      if (!file.startsWith(root + sep) || !(await stat(file)).isFile())
        throw new Error("Denied");
      res.setHeader(
        "Content-Type",
        types[extname(file)] ?? "application/octet-stream",
      );
      res.setHeader(
        "Cache-Control",
        decoded.startsWith("/assets/") || decoded.startsWith("/vendor/")
          ? "public, max-age=3600"
          : "no-store",
      );
      res.end(req.method === "HEAD" ? undefined : await readFile(file));
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const configuration = practiceConfiguration();
  const root = await realpath(
    resolve(import.meta.dirname, "../../frontend/public/practice"),
  );
  const server = createServer(practiceHandler(root, configuration));
  server.listen(configuration.port, configuration.bindAddress, () =>
    console.log(
      `Browser practice static service on ${configuration.bindAddress}:${configuration.port} (no API or application credentials)`,
    ),
  );
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => server.close());
}
