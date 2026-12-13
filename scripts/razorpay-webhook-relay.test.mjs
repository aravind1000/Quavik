import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { createRelay } from "./razorpay-webhook-relay.mjs";

const servers = [];
const signature = "ab".repeat(32);
const validHeaders = {
  "Content-Type": "application/json",
  "X-Razorpay-Signature": signature,
  "X-Razorpay-Event-Id": "evt_synthetic_123",
};
async function listen(server) {
  servers.push(server);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server.address().port;
}
async function fixture(handler, options = {}) {
  const upstream = http.createServer(handler);
  const upstreamPort = await listen(upstream);
  const relay = createRelay({ upstreamPort, ...options });
  const port = await listen(relay);
  return { upstream, upstreamPort, relay, port };
}
function send(
  port,
  {
    method = "POST",
    path = "/api/billing/webhook",
    body = Buffer.from('{"event":"synthetic"}'),
    headers = {},
    chunked = false,
  } = {},
) {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: "127.0.0.1",
        port,
        method,
        path,
        agent: false,
        headers: {
          ...validHeaders,
          ...(chunked
            ? { "Transfer-Encoding": "chunked" }
            : { "Content-Length": body.length }),
          ...headers,
        },
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.once("end", () =>
          resolve({
            status: response.statusCode,
            body: Buffer.concat(chunks),
            headers: response.headers,
          }),
        );
        response.once("error", reject);
      },
    );
    request.once("error", reject);
    request.setTimeout(3000, () =>
      request.destroy(new Error("Test request timed out.")),
    );
    request.end(body);
  });
}
function raw(port, text) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1");
    let result = "";
    socket.setTimeout(3000, () =>
      socket.destroy(new Error("Test socket timed out.")),
    );
    socket.once("connect", () => socket.write(text));
    socket.on("data", (chunk) => {
      result += chunk.toString();
    });
    socket.once("end", () => resolve(result));
    socket.once("error", reject);
  });
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise((resolve) => {
          server.closeAllConnections();
          server.close(resolve);
        }),
    ),
  );
});

test("forwards the exact raw bytes and only Razorpay verification headers to the fixed local webhook", async () => {
  let seen;
  const { port, upstreamPort } = await fixture((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      seen = {
        body: Buffer.concat(chunks),
        headers: request.headers,
        method: request.method,
        url: request.url,
      };
      response.writeHead(202, {
        "Content-Type": "application/json",
        "Set-Cookie": "must-not-leave-relay=secret",
        "X-Private": "hidden",
        Location: "https://elsewhere.example/",
      });
      response.end('{"received":true}');
    });
  });
  const body = Buffer.from('{\n  "event" : "synthetic", "label" : "café"\n}\n');
  const result = await send(port, {
    body,
    headers: {
      Host: "public-tunnel.example",
      Cookie: "private_session=secret",
      Authorization: "Bearer private",
      "X-Forwarded-For": "192.0.2.1",
      "X-Forwarded-Host": "private.example",
      Accept: "text/html",
    },
  });
  assert.equal(result.status, 202);
  assert.equal(result.body.toString(), '{"received":true}');
  assert.deepEqual(seen.body, body);
  assert.equal(seen.url, "/api/billing/webhook");
  assert.equal(seen.method, "POST");
  assert.equal(seen.headers.host, `127.0.0.1:${upstreamPort}`);
  assert.deepEqual(Object.keys(seen.headers).sort(), [
    "connection",
    "content-length",
    "content-type",
    "host",
    "x-razorpay-event-id",
    "x-razorpay-signature",
  ]);
  assert.equal(seen.headers["x-razorpay-signature"], signature);
  assert.equal(seen.headers["x-razorpay-event-id"], "evt_synthetic_123");
  assert.equal(Number(seen.headers["content-length"]), body.length);
  assert.equal(result.headers["set-cookie"], undefined);
  assert.equal(result.headers.location, undefined);
  assert.equal(result.headers["x-private"], undefined);
  assert.equal(result.headers["cache-control"], "no-store");
});

test("returns a genuine upstream rejection rather than a successful-looking response", async () => {
  const { port } = await fixture((_request, response) => {
    response.writeHead(400, { "Content-Type": "application/json" });
    response.end('{"message":"Invalid webhook signature"}');
  });
  const result = await send(port);
  assert.equal(result.status, 400);
  assert.deepEqual(JSON.parse(result.body), {
    message: "Invalid webhook signature",
  });
});

test("does not expose application routes, query variants, methods or absolute proxy targets", async () => {
  let calls = 0;
  const { port } = await fixture((_request, response) => {
    calls++;
    response.end("{}");
  });
  for (const path of [
    "/",
    "/api/admin/goodies/orders",
    "/api/health/ready",
    "/api/billing/webhook?debug=1",
    "/api/billing/webhook/",
    "http://127.0.0.1:8080/api/billing/webhook",
  ])
    assert.equal((await send(port, { path })).status, 404);
  for (const method of ["GET", "PUT", "DELETE", "OPTIONS"])
    assert.equal((await send(port, { method })).status, 405);
  assert.equal(calls, 0);
});

test("rejects missing, malformed, encoded or duplicate verification headers without forwarding", async () => {
  let calls = 0;
  const { port } = await fixture((_request, response) => {
    calls++;
    response.end("{}");
  });
  for (const headers of [
    { "X-Razorpay-Signature": "not-hex" },
    { "X-Razorpay-Event-Id": "" },
    { "X-Razorpay-Event-Id": "bad,event" },
    { "X-Razorpay-Event-Id": "a".repeat(201) },
    { "Content-Encoding": "gzip" },
    { "Content-Type": "text/plain" },
  ])
    assert.equal((await send(port, { headers })).status, 400);
  const duplicate = await raw(
    port,
    `POST /api/billing/webhook HTTP/1.1\r\nHost: local\r\nContent-Type: application/json\r\nContent-Length: 2\r\nX-Razorpay-Signature: ${signature}\r\nx-razorpay-signature: ${signature}\r\nX-Razorpay-Event-Id: evt_test\r\n\r\n{}`,
  );
  assert.match(duplicate, /^HTTP\/1\.1 400/);
  assert.equal(calls, 0);
});

test("rejects declared and chunked oversized bodies at the actual256KiB boundary", async () => {
  let calls = 0;
  const { port } = await fixture((_request, response) => {
    calls++;
    response.end("{}");
  });
  const body = Buffer.alloc(262145, "x");
  assert.equal((await send(port, { body })).status, 413);
  assert.equal((await send(port, { body, chunked: true })).status, 413);
  assert.equal(calls, 0);
});

test("times out an incomplete request body and never sends it to the backend", async () => {
  let calls = 0;
  const { port } = await fixture(
    (_request, response) => {
      calls++;
      response.end("{}");
    },
    { bodyMs: 50 },
  );
  const result = await new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/api/billing/webhook",
        method: "POST",
        headers: { ...validHeaders, "Content-Length": "100" },
      },
      (response) => {
        response.resume();
        response.once("end", () => {
          resolve(response.statusCode);
          request.destroy();
        });
      },
    );
    request.on("error", reject);
    request.write("{");
  });
  assert.equal(result, 408);
  assert.equal(calls, 0);
});

test("bounds upstream time and refuses oversized responses without fabricating success", async () => {
  const hanging = await fixture(() => {}, { upstreamMs: 50 });
  assert.equal((await send(hanging.port)).status, 504);
  const large = await fixture((_request, response) => {
    response.writeHead(200, { "Set-Cookie": "secret=yes" });
    response.end("x".repeat(8193));
  });
  const result = await send(large.port);
  assert.equal(result.status, 502);
  assert.ok(result.body.length < 8192);
  assert.equal(result.headers["set-cookie"], undefined);
});

test("reports connection errors generically without reflecting private request material", async () => {
  const { port } = await fixture((request) => request.socket.destroy());
  const result = await send(port, {
    body: Buffer.from('{"private":"must-not-be-reflected"}'),
  });
  assert.equal(result.status, 502);
  assert.match(result.body.toString(), /Webhook upstream connection failed/);
  assert.doesNotMatch(
    result.body.toString(),
    /must-not-be-reflected|abab|evt_/,
  );
});

test("limits genuine concurrent upstream work to four and releases slots when requests finish", async () => {
  const pending = [];
  let ready;
  const allStarted = new Promise((resolve) => {
    ready = resolve;
  });
  const { port } = await fixture((request, response) => {
    request.resume();
    pending.push(response);
    if (pending.length === 4) ready();
  });
  const first = Array.from({ length: 4 }, () => send(port));
  await allStarted;
  assert.equal((await send(port)).status, 503);
  pending.splice(0).forEach((response) => response.end('{"received":true}'));
  assert.deepEqual(
    (await Promise.all(first)).map((result) => result.status),
    [200, 200, 200, 200],
  );
});

test("applies a bounded request rate before contacting the upstream", async () => {
  let calls = 0;
  const { port } = await fixture(
    (_request, response) => {
      calls++;
      response.end("{}");
    },
    { requestsPerMinute: 2 },
  );
  assert.equal((await send(port)).status, 200);
  assert.equal((await send(port)).status, 200);
  assert.equal((await send(port)).status, 429);
  assert.equal(calls, 2);
});

test("refuses production, arbitrary destinations, loosened limits and non-loopback binding", () => {
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    assert.throws(() => createRelay(), /disabled in production/);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
  assert.throws(
    () => createRelay({ upstreamUrl: "https://elsewhere.example" }),
    /Unsupported relay options/,
  );
  assert.throws(
    () => createRelay({ bodyBytes: 262145 }),
    /Invalid relay test limit/,
  );
  const relay = createRelay();
  assert.throws(() => relay.listen(8787, "0.0.0.0"), /loopback/);
  assert.throws(() => relay.listen(8080, "127.0.0.1"), /loopback/);
});
