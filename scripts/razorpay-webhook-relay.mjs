import http from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const WEBHOOK = "/api/billing/webhook";
const LIMITS = Object.freeze({
  bodyBytes: 262144,
  responseBytes: 8192,
  bodyMs: 5000,
  headersMs: 5000,
  upstreamMs: 24000,
  concurrency: 4,
  requestsPerMinute: 120,
});
class RelayFailure extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function bounded(value, maximum) {
  if (value === undefined) return maximum;
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum)
    throw new Error("Invalid relay test limit.");
  return value;
}
function reply(response, status, body) {
  if (response.destroyed || response.writableEnded) return;
  const bytes = Buffer.isBuffer(body)
    ? body
    : Buffer.from(JSON.stringify({ error: body }));
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": bytes.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    Connection: "close",
  });
  response.end(bytes);
}
function headersOf(request, maxBodyBytes) {
  if (request.rawHeaders.length > 80)
    throw new RelayFailure(400, "Invalid webhook headers.");
  const names = new Set();
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    const name = request.rawHeaders[index].toLowerCase();
    if (names.has(name))
      throw new RelayFailure(400, "Invalid webhook headers.");
    names.add(name);
  }
  if (
    request.headers["content-encoding"] !== undefined ||
    request.headers.expect !== undefined ||
    request.headers.trailer !== undefined ||
    request.headers.upgrade !== undefined
  )
    throw new RelayFailure(400, "Invalid webhook headers.");
  const type = request.headers["content-type"];
  const signature = request.headers["x-razorpay-signature"];
  const eventId = request.headers["x-razorpay-event-id"];
  if (
    typeof type !== "string" ||
    !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(type) ||
    typeof signature !== "string" ||
    !/^[a-f0-9]{64}$/i.test(signature) ||
    typeof eventId !== "string" ||
    !/^[A-Za-z0-9_-]{1,200}$/.test(eventId)
  )
    throw new RelayFailure(400, "Invalid webhook headers.");
  const declared = request.headers["content-length"];
  if (declared !== undefined) {
    if (typeof declared !== "string" || !/^(0|[1-9][0-9]*)$/.test(declared))
      throw new RelayFailure(400, "Invalid webhook headers.");
    if (Number(declared) > maxBodyBytes)
      throw new RelayFailure(413, "Webhook body exceeds the relay limit.");
  }
  if (
    request.headers["transfer-encoding"] !== undefined &&
    request.headers["transfer-encoding"] !== "chunked"
  )
    throw new RelayFailure(400, "Invalid webhook headers.");
  return { signature, eventId };
}
function readBody(request, signal, maximum, timeoutMs) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let length = 0,
      finished = false;
    const timer = setTimeout(
      () => finish(new RelayFailure(408, "Webhook body timed out.")),
      timeoutMs,
    );
    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      request.off("data", data);
      request.off("end", end);
      request.off("aborted", aborted);
      request.off("error", aborted);
      signal.removeEventListener("abort", aborted);
      if (error) {
        chunks.length = 0;
        reject(error);
      } else resolveBody(Buffer.concat(chunks, length));
    }
    function data(chunk) {
      length += chunk.length;
      if (length > maximum)
        finish(new RelayFailure(413, "Webhook body exceeds the relay limit."));
      else chunks.push(chunk);
    }
    function end() {
      if (request.rawTrailers.length)
        finish(new RelayFailure(400, "Invalid webhook headers."));
      else finish();
    }
    function aborted() {
      finish(new RelayFailure(400, "Webhook request was interrupted."));
    }
    request.on("data", data);
    request.once("end", end);
    request.once("aborted", aborted);
    request.once("error", aborted);
    signal.addEventListener("abort", aborted, { once: true });
    if (signal.aborted) aborted();
  });
}
function forward(body, auth, signal, port, maximum, timeoutMs) {
  return new Promise((resolveResponse, reject) => {
    let done = false;
    const upstream = http.request(
      {
        hostname: "127.0.0.1",
        port,
        method: "POST",
        path: WEBHOOK,
        agent: false,
        signal,
        maxHeaderSize: 8192,
        headers: {
          "X-Razorpay-Signature": auth.signature,
          "X-Razorpay-Event-Id": auth.eventId,
          "Content-Type": "application/json",
          "Content-Length": body.length,
        },
      },
      (response) => {
        const chunks = [];
        let length = 0;
        if (
          response.headers["content-encoding"] &&
          response.headers["content-encoding"] !== "identity"
        ) {
          fail(
            new RelayFailure(
              502,
              "Webhook upstream returned an unsupported response.",
            ),
          );
          response.destroy();
          return;
        }
        response.on("data", (chunk) => {
          length += chunk.length;
          if (length > maximum) {
            fail(
              new RelayFailure(
                502,
                "Webhook upstream response exceeds the relay limit.",
              ),
            );
            response.destroy();
          } else chunks.push(chunk);
        });
        response.once("end", () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolveResponse({
            status: response.statusCode,
            body: Buffer.concat(chunks, length),
          });
        });
        response.once("error", () =>
          fail(new RelayFailure(502, "Webhook upstream connection failed.")),
        );
        response.once("aborted", () =>
          fail(
            new RelayFailure(502, "Webhook upstream response was interrupted."),
          ),
        );
      },
    );
    const timer = setTimeout(
      () => fail(new RelayFailure(504, "Webhook upstream timed out.")),
      timeoutMs,
    );
    function fail(error) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      upstream.destroy();
      reject(error);
    }
    upstream.once("error", () =>
      fail(new RelayFailure(502, "Webhook upstream connection failed.")),
    );
    upstream.end(body);
  });
}

/** Test options can only lower limits or choose another loopback port; the CLI has no target override. */
export function createRelay(options = {}) {
  if (process.env.NODE_ENV === "production")
    throw new Error("The development webhook relay is disabled in production.");
  if (
    !options ||
    typeof options !== "object" ||
    Array.isArray(options) ||
    Object.keys(options).some(
      (key) => !["upstreamPort", ...Object.keys(LIMITS)].includes(key),
    )
  )
    throw new Error("Unsupported relay options.");
  const port = options.upstreamPort ?? 8080;
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid loopback test port.");
  const limits = Object.fromEntries(
    Object.entries(LIMITS).map(([key, maximum]) => [
      key,
      bounded(options[key], maximum),
    ]),
  );
  let active = 0,
    windowStarted = Date.now(),
    count = 0;
  const server = http.createServer(
    {
      maxHeaderSize: 8192,
      headersTimeout: limits.headersMs,
      requestTimeout: limits.bodyMs + limits.upstreamMs + 1000,
      connectionsCheckingInterval: Math.min(250, limits.headersMs),
      keepAliveTimeout: 1,
    },
    async (request, response) => {
      const now = Date.now();
      if (now - windowStarted >= 60000) {
        count = 0;
        windowStarted = now;
      }
      if (++count > limits.requestsPerMinute) {
        reply(response, 429, "Webhook relay rate limit reached.");
        request.resume();
        return;
      }
      if (request.url !== WEBHOOK) {
        reply(response, 404, "Not found.");
        request.resume();
        return;
      }
      if (request.method !== "POST") {
        reply(response, 405, "Method not allowed.");
        request.resume();
        return;
      }
      if (active >= limits.concurrency) {
        reply(response, 503, "Webhook relay is busy.");
        request.resume();
        return;
      }
      active++;
      const controller = new AbortController();
      const disconnected = () => {
        if (!response.writableFinished) controller.abort();
      };
      response.once("close", disconnected);
      try {
        const auth = headersOf(request, limits.bodyBytes);
        const body = await readBody(
          request,
          controller.signal,
          limits.bodyBytes,
          limits.bodyMs,
        );
        const result = await forward(
          body,
          auth,
          controller.signal,
          port,
          limits.responseBytes,
          limits.upstreamMs,
        );
        if (!controller.signal.aborted)
          reply(response, result.status, result.body);
      } catch (error) {
        if (!controller.signal.aborted)
          reply(
            response,
            error instanceof RelayFailure ? error.status : 502,
            error instanceof RelayFailure
              ? error.message
              : "Webhook relay failed.",
          );
        request.resume();
      } finally {
        active--;
        response.off("close", disconnected);
      }
    },
  );
  // Inspect all parsed header names ourselves rather than silently truncating duplicates.
  server.maxHeadersCount = 0;
  server.maxRequestsPerSocket = 1;
  server.on("clientError", (_error, socket) => {
    if (!socket.destroyed && socket.writable)
      socket.end(
        "HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
      );
    else socket.destroy();
  });
  server.on("checkContinue", (_request, response) =>
    reply(response, 400, "Invalid webhook headers."),
  );
  server.on("checkExpectation", (_request, response) =>
    reply(response, 400, "Invalid webhook headers."),
  );
  server.on("upgrade", (_request, socket) =>
    socket.end(
      "HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
    ),
  );
  server.on("connect", (_request, socket) =>
    socket.end(
      "HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
    ),
  );
  const listen = server.listen.bind(server);
  server.listen = (listenPort = 8787, host = "127.0.0.1", callback) => {
    if (
      host !== "127.0.0.1" ||
      (listenPort !== 8787 &&
        !(options.upstreamPort !== undefined && listenPort === 0))
    )
      throw new Error(
        "The webhook relay can listen only on its loopback development port.",
      );
    return listen(listenPort, "127.0.0.1", callback);
  };
  return server;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    if (process.argv.length !== 2)
      throw new Error("The relay does not accept command-line configuration.");
    const server = createRelay();
    server.once("error", () => {
      console.error("Webhook relay could not start.");
      process.exitCode = 1;
    });
    server.listen(8787, "127.0.0.1", () =>
      console.info(
        "Development webhook relay ready on 127.0.0.1:8787; only POST /api/billing/webhook is forwarded.",
      ),
    );
    const expiry = setTimeout(
      () => {
        server.close();
        server.closeAllConnections();
      },
      2 * 60 * 60 * 1000,
    );
    expiry.unref();
    const stop = () => {
      clearTimeout(expiry);
      server.close();
      server.closeAllConnections();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch {
    console.error("Webhook relay startup refused.");
    process.exitCode = 1;
  }
}
