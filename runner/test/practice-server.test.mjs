import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { practiceConfiguration, practiceHandler } from "../browser/server.mjs";

const production = {
  NODE_ENV: "production",
  PRACTICE_PUBLIC_ORIGIN: "https://practice.example.invalid",
  PRACTICE_PARENT_ORIGINS: "https://app.example.invalid",
};
function response() {
  return {
    status: 200,
    headers: {},
    body: undefined,
    setHeader(key, value) {
      this.headers[key] = value;
    },
    writeHead(status) {
      this.status = status;
    },
    end(body) {
      this.body = body;
    },
  };
}

test("native binds loopback, container-only wildcard binding requires an actual container marker", () => {
  assert.equal(
    practiceConfiguration({}, { inContainer: false }).bindAddress,
    "127.0.0.1",
  );
  assert.throws(
    () =>
      practiceConfiguration(
        { PRACTICE_BIND_ADDRESS: "0.0.0.0" },
        { inContainer: false },
      ),
    /container/,
  );
  assert.equal(
    practiceConfiguration(
      { PRACTICE_BIND_ADDRESS: "0.0.0.0" },
      { inContainer: true },
    ).bindAddress,
    "0.0.0.0",
  );
  for (const address of ["::", "localhost", "192.168.1.1", "0.0.0.0;echo bad"])
    assert.throws(() =>
      practiceConfiguration(
        { PRACTICE_BIND_ADDRESS: address },
        { inContainer: true },
      ),
    );
  assert.throws(() =>
    practiceConfiguration({
      PRACTICE_PUBLIC_ORIGIN: "http://sandbox.example.invalid",
    }),
  );
  assert.equal(
    practiceConfiguration({
      PRACTICE_PUBLIC_ORIGIN: "",
      PRACTICE_PARENT_ORIGINS: "",
    }).bindAddress,
    "127.0.0.1",
  );
});

test("production requires separate HTTPS DNS origins and never enables Java without acknowledgement", () => {
  assert.throws(() => practiceConfiguration({ NODE_ENV: "production" }));
  assert.throws(() => practiceConfiguration({ NODE_ENV: "prod" }));
  for (const value of [
    "http://practice.example.invalid",
    "https://127.0.0.1",
    "https://[::1]",
    "https://practice.localhost",
    "https://app.example.invalid",
    "https://practice.example.invalid/path",
    "https://user:secret@practice.example.invalid",
  ])
    assert.throws(
      () =>
        practiceConfiguration({ ...production, PRACTICE_PUBLIC_ORIGIN: value }),
      value,
    );
  assert.throws(() =>
    practiceConfiguration({
      ...production,
      PRACTICE_PARENT_ORIGINS: "http://app.example.invalid",
    }),
  );
  assert.throws(() =>
    practiceConfiguration({
      ...production,
      PRACTICE_PARENT_ORIGINS: "https://app.example.invalid;script-src *",
    }),
  );
  assert.equal(practiceConfiguration(production).javaEnabled, false);
  assert.equal(
    practiceConfiguration({
      ...production,
      PRACTICE_JAVA_LICENSE_ACKNOWLEDGED: "true",
    }).javaEnabled,
    true,
  );
  assert.throws(() =>
    practiceConfiguration({
      ...production,
      PRACTICE_JAVA_LICENSE_ACKNOWLEDGED: "yes",
    }),
  );
});

test("native aliases are explicit frame parents without changing production or custom allowlists", async () => {
  const development = practiceConfiguration({});
  assert.deepEqual(
    new Set(development.allowed),
    new Set([
      "http://127.0.0.1:5173",
      "http://localhost:5173",
      "http://127.0.0.1:4173",
      "http://localhost:4173",
      "http://localhost:8088",
      "http://127.0.0.1:8088",
    ]),
  );
  const handler = practiceHandler(
    resolve("../frontend/public/practice"),
    development,
  );
  const res = response();
  await handler({ method: "GET", url: "/health", headers: {} }, res);
  const framePolicy = res.headers["Content-Security-Policy"]
    .split("frame-ancestors ")[1]
    .split(";")[0];
  assert.deepEqual(
    new Set(framePolicy.split(" ")),
    new Set(development.allowed),
  );
  assert(!framePolicy.includes("*"));
  assert.deepEqual(practiceConfiguration(production).allowed, [
    "https://app.example.invalid",
  ]);
  assert.deepEqual(
    practiceConfiguration({ PRACTICE_PARENT_ORIGINS: "http://127.0.0.1:5173" })
      .allowed,
    ["http://127.0.0.1:5173"],
  );
});

test("static service rejects credentials, writes, query data and application API requests without executing code", async () => {
  const handler = practiceHandler(
    resolve("../frontend/public/practice"),
    practiceConfiguration(),
  );
  for (const headers of [
    { cookie: "SESSION=private" },
    { authorization: "Bearer private" },
  ]) {
    const res = response();
    await handler({ method: "GET", url: "/health", headers }, res);
    assert.equal(res.status, 400);
  }
  for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
    const res = response();
    await handler({ method, url: "/health", headers: {} }, res);
    assert.equal(res.status, 405);
  }
  for (const url of [
    "/api/auth/csrf",
    "/health?private=code",
    "/config.json?token=private",
    "/../backend/pom.xml",
    "/%2e%2e%2fbackend/pom.xml",
  ]) {
    const res = response();
    await handler({ method: "GET", url, headers: {} }, res);
    assert.equal(res.status, 404, url);
  }
});

test("health and config expose runtime capabilities only and preserve explicit parent CSP", async () => {
  const handler = practiceHandler(
    resolve("../frontend/public/practice"),
    practiceConfiguration(production),
  );
  const res = response();
  await handler({ method: "GET", url: "/health", headers: {} }, res);
  assert.equal(res.status, 200);
  const health = JSON.parse(res.body);
  assert.equal(health.verified, false);
  assert(!health.runtimes.includes("java"));
  assert(!JSON.stringify(health).includes("DATABASE"));
  assert(
    res.headers["Content-Security-Policy"].includes(
      "frame-ancestors https://app.example.invalid;",
    ),
  );
  const head = response();
  await handler({ method: "HEAD", url: "/config.json", headers: {} }, head);
  assert.equal(head.body, undefined);
});
