import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "browser-practice-development-readiness",
      async configureServer(server) {
        if (server.config.env.VITE_PRACTICE_ORIGIN) return;
        try {
          const response = await fetch("http://127.0.0.1:5174/health", {
            signal: AbortSignal.timeout(1500),
            credentials: "omit",
            redirect: "error",
          });
          const health = response.ok ? await response.json() : null;
          const parents =
            response.headers
              .get("Content-Security-Policy")
              ?.match(/(?:^|;)\s*frame-ancestors\s+([^;]+)/)?.[1]
              .trim()
              .split(/\s+/) ?? [];
          if (
            health?.status !== "UP" ||
            health.verified !== false ||
            !Array.isArray(health.runtimes) ||
            !health.runtimes.includes("javascript") ||
            !parents.includes("http://127.0.0.1:5173") ||
            !parents.includes("http://localhost:5173")
          )
            throw new Error("Practice service unavailable");
        } catch {
          server.config.logger.warn(
            "Browser code execution is unavailable or its origin policy is outdated: start or restart the separate service with npm run practice:serve in frontend. The learning application can still run.",
          );
        }
      },
    },
  ],
  worker: { format: "es" },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    headers: { "Referrer-Policy": "no-referrer" },
    // These assets are generated separately; watching large WASM copies causes
    // Windows EBUSY errors during builds. Their editable sources remain watched.
    watch: {
      ignored: ["**/public/practice/**", "**/public/vision/**"],
    },
    proxy: {
      "/api": {
        target: process.env.API_PROXY_TARGET || "http://127.0.0.1:8080",
        changeOrigin: false,
        ws: true,
      },
    },
  },
  preview: {
    headers: {
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; frame-src 'self' http://*.practice.localhost:5174; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      "Permissions-Policy": "camera=(self), microphone=(self), geolocation=()",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  },
  build: { chunkSizeWarningLimit: 1000 },
  test: {
    environment: "jsdom",
    // Bound concurrent DOM/editor fixtures instead of relaxing interaction deadlines.
    maxWorkers: 2,
    setupFiles: ["./src/test-setup.ts"],
    exclude: ["tests/**", "node_modules/**"],
  },
});
