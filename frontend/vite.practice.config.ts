import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  root: resolve("practice"),
  publicDir: false,
  base: "/",
  worker: { format: "es" },
  build: {
    outDir: resolve("public/practice"),
    emptyOutDir: true,
    sourcemap: false,
  },
});
