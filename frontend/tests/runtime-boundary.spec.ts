import { test, expect } from "@playwright/test";

test("local runtime blocks API access and asset-channel exfiltration before transport", async ({
  page,
  context,
}) => {
  const nonce = crypto.randomUUID();
  const origin = `http://job-${nonce}.practice.localhost:5174`;
  const forbiddenRequests: string[] = [];
  // Page request events include synthetic SW responses. Only SW-owned requests use transport.
  context.on("request", (request) => {
    if (request.serviceWorker() && request.url().includes("escape_probe="))
      forbiddenRequests.push(request.url());
  });
  await page.goto("/");
  await page.evaluate((src) => {
    const frame = document.createElement("iframe");
    frame.src = src;
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    document.body.appendChild(frame);
  }, origin);
  await expect
    .poll(() => page.frames().some((frame) => frame.url().startsWith(origin)))
    .toBe(true);
  const frame = page.frames().find((frame) => frame.url().startsWith(origin))!;
  await expect
    .poll(() => frame.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);
  const statuses = await frame.evaluate(async () => {
    const asset = "https://cjrtnc.leaningtech.com/5.0/loader.js";
    const query = asset + "?escape_probe=synthetic";
    const results = await Promise.all([
      fetch("/api/notes").then((response) => response.status),
      fetch(query).then((response) => response.status),
      fetch(asset, { method: "POST", body: "synthetic" }).then(
        (response) => response.status,
      ),
      fetch(asset, { headers: { Authorization: "Bearer synthetic" } }).then(
        (response) => response.status,
      ),
      new Promise<number>((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open("GET", query);
        xhr.onload = () => resolve(xhr.status);
        xhr.onerror = () => resolve(0);
        xhr.send();
      }),
      new Promise<number>((resolve) => {
        const script = URL.createObjectURL(
          new Blob(
            [
              `fetch(${JSON.stringify(query)}).then(r=>postMessage(r.status)).catch(()=>postMessage(0));`,
            ],
            { type: "text/javascript" },
          ),
        );
        const worker = new Worker(script);
        worker.onmessage = (message) => {
          resolve(message.data);
          worker.terminate();
          URL.revokeObjectURL(script);
        };
        worker.onerror = () => {
          worker.terminate();
          resolve(0);
        };
      }),
    ]);
    return results;
  });
  expect(statuses).toEqual([403, 403, 403, 403, 403, 403]);
  expect(forbiddenRequests).toEqual([]);
  const response = await page.request.get(origin + "/config.json", {
    headers: { Authorization: "Bearer synthetic" },
  });
  expect(response.status()).toBe(400);
});
