import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(root, "public/vision");
await mkdir(resolve(output, "wasm"), { recursive: true });
const manifest = JSON.parse(
  await readFile(resolve(output, "assets.json"), "utf8"),
);
const verifyOnly = process.argv.includes("--verify");
for (const asset of manifest.assets) {
  const filename = asset.file;
  const destination = resolve(output, filename);
  let bytes;
  try {
    bytes = await readFile(destination);
  } catch {
    if (verifyOnly)
      throw new Error(
        `Missing local vision asset: ${filename}. Run npm run vision:prepare.`,
      );
    if (asset.packageFile)
      bytes = await readFile(
        resolve(
          root,
          "node_modules/@mediapipe/tasks-vision",
          asset.packageFile,
        ),
      );
    else {
      const response = await fetch(asset.source, {
        signal: AbortSignal.timeout(45000),
      });
      if (!response.ok)
        throw new Error(`Vision asset download failed: ${response.status}`);
      bytes = Buffer.from(await response.arrayBuffer());
    }
    if (createHash("sha256").update(bytes).digest("hex") !== asset.sha256)
      throw new Error(`Vision asset integrity failed: ${filename}`);
    await writeFile(destination, bytes);
  }
  if (createHash("sha256").update(bytes).digest("hex") !== asset.sha256)
    throw new Error(`Vision asset integrity failed: ${filename}`);
  console.log(`Verified ${filename} (${bytes.length} bytes)`);
}
