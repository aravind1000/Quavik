import { mkdir, copyFile, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
const root = resolve(import.meta.dirname, "..");
const out = resolve(root, "public/practice/vendor");
const versions = {
  "quickjs-emscripten": "0.32.0",
  "sql.js": "1.15.2",
  pyodide: "314.0.7",
};
for (const [name, expected] of Object.entries(versions)) {
  const installed = JSON.parse(
    await readFile(resolve(root, "node_modules", name, "package.json"), "utf8"),
  );
  if (installed.version !== expected)
    throw new Error(`Runtime ${name} must be pinned to ${expected}.`);
}
await mkdir(resolve(root, "public/practice"), { recursive: true });
await copyFile(
  resolve(root, "practice/network-sw.js"),
  resolve(root, "public/practice/network-sw.js"),
);
await mkdir(resolve(out, "pyodide"), { recursive: true });
const assets = [
  [
    "@jitl/quickjs-wasmfile-release-sync/dist/emscripten-module.wasm",
    "quickjs.wasm",
  ],
  ["sql.js/dist/sql-wasm-browser.wasm", "sql-wasm-browser.wasm"],
  ...[
    "pyodide.mjs",
    "pyodide.asm.mjs",
    "pyodide.asm.wasm",
    "python_stdlib.zip",
    "pyodide-lock.json",
  ].map((file) => [`pyodide/${file}`, `pyodide/${file}`]),
];
const integrity = [];
for (const [source, destination] of assets) {
  const path = resolve(root, "node_modules", source);
  await copyFile(path, resolve(out, destination));
  integrity.push({
    file: destination,
    sha256: createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  });
}
await copyFile(
  resolve(root, "node_modules/@jitl/quickjs-wasmfile-release-sync/LICENSE"),
  resolve(out, "LICENSE-quickjs"),
);
await copyFile(
  resolve(root, "node_modules/sql.js/LICENSE"),
  resolve(out, "LICENSE-sqljs"),
);
for (const file of ["LICENSE-pyodide", "LICENSE-python"])
  await copyFile(resolve(root, "practice/licenses", file), resolve(out, file));
await writeFile(
  resolve(out, "THIRD-PARTY-NOTICES.json"),
  JSON.stringify(
    [
      {
        name: "quickjs-emscripten and QuickJS",
        version: versions["quickjs-emscripten"],
        license: "MIT",
        source: "https://github.com/justjake/quickjs-emscripten",
        notice: "LICENSE-quickjs",
      },
      {
        name: "sql.js",
        version: versions["sql.js"],
        license: "MIT",
        source: "https://github.com/sql-js/sql.js/tree/v1.15.2",
        notice: "LICENSE-sqljs",
      },
      {
        name: "Pyodide",
        version: versions.pyodide,
        license: "MPL-2.0",
        source: "https://github.com/pyodide/pyodide/tree/314.0.7",
        notice: "LICENSE-pyodide",
        changes:
          "Unmodified runtime distribution; no third-party Python packages installed.",
      },
      {
        name: "CPython",
        version: "3.14.2",
        source: "https://github.com/python/cpython/tree/v3.14.2",
        notice: "LICENSE-python",
      },
      {
        name: "CheerpJ",
        version: "5.0",
        source: "https://cheerpj.com",
        distribution:
          "Loaded on demand from official CDN; not redistributed by this build. Production requires eligible licensing.",
      },
    ],
    null,
    2,
  ) + "\n",
);
const py = JSON.parse(
  await readFile(resolve(root, "node_modules/pyodide/package.json"), "utf8"),
);
await writeFile(
  resolve(out, "runtime-assets.json"),
  JSON.stringify(
    { quickjs: "0.32.0", python: py.version, sql: "1.15.2", assets: integrity },
    null,
    2,
  ) + "\n",
);
console.log(`Prepared ${assets.length} pinned local runtime assets.`);
