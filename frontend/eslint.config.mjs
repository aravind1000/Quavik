import js from "@eslint/js";
import ts from "typescript-eslint";
import hooks from "eslint-plugin-react-hooks";
export default ts.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "test-results/**",
      "playwright-report/**",
      "public/vision/**",
      "public/practice/**",
      ".experiments/**",
    ],
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    files: ["practice/**/*.{js,mjs}"],
    languageOptions: {
      globals: {
        self: "readonly",
        parent: "readonly",
        window: "readonly",
        document: "readonly",
        location: "readonly",
        Worker: "readonly",
        Blob: "readonly",
        URL: "readonly",
        performance: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        console: "readonly",
        importScripts: "readonly",
        indexedDB: "readonly",
        fetch: "readonly",
        navigator: "readonly",
        Response: "readonly",
        Headers: "readonly",
        Request: "readonly",
      },
    },
  },
  {
    files: ["practice/worker.mjs"],
    languageOptions: {
      globals: {
        TextEncoder: "readonly",
        TextDecoder: "readonly",
      },
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { "react-hooks": hooks },
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "react-hooks/rules-of-hooks": "error",
    },
  },
  {
    files: ["*.ts", "*.mjs", "tests/**/*.ts", "scripts/**/*.mjs"],
    languageOptions: {
      globals: {
        process: "readonly",
        URL: "readonly",
        console: "readonly",
        fetch: "readonly",
        AbortSignal: "readonly",
        Buffer: "readonly",
      },
    },
  },
);
