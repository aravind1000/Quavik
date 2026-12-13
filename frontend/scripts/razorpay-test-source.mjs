// Isolated browser QA protocol fixture. Never loaded by the application build.
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { URLSearchParams } from "node:url";
import {
  createSubscriptionFixture,
  SubscriptionFixtureError,
  subscriptionWebhook,
} from "./razorpay-subscription-fixture.mjs";

const port = 5140;
const apiOrigin = "http://127.0.0.1:8081";
const uiOrigin = "http://127.0.0.1:4173";
const checkoutOrigin = "http://payment-qa.localhost:5140";
if (
  process.env.QUAVIK_PAYMENTS_QA !== "true" ||
  process.env.QA_API_URL !== apiOrigin ||
  process.env.UI_BASE_URL !== uiOrigin
) {
  throw new Error(
    "Payment protocol fixture requires explicit disposable QA origins",
  );
}
const key = "rzp_test_QuavikBrowserQa";
const secret = "quavik-browser-qa-api-secret-not-a-real-key";
const webhookSecret = "quavik-browser-qa-webhook-secret-not-a-real-key";
const controlSecret = "quavik-browser-qa-control-not-a-production-secret";
const basic = `Basic ${Buffer.from(`${key}:${secret}`).toString("base64")}`;
const links = new Map();
const payments = new Map();
const refunds = new Map();
const events = new Map();
let next = Date.now();
const now = () => Math.floor(Date.now() / 1000);
const hmac = (body, value) =>
  createHmac("sha256", value).update(body).digest("hex");
const recurring = createSubscriptionFixture({
  now,
  sequence: () => next++,
  payments,
  events,
  deliver,
  uiOrigin,
});
function same(a, b) {
  const left = Buffer.from(a ?? "");
  const right = Buffer.from(b ?? "");
  return left.length === right.length && timingSafeEqual(left, right);
}
function reply(res, status, body, headers = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    ...headers,
  });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}
async function read(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32_768) throw new Error("Request too large");
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return req.headers["content-type"]?.startsWith(
    "application/x-www-form-urlencoded",
  )
    ? Object.fromEntries(new URLSearchParams(raw))
    : raw
      ? JSON.parse(raw)
      : {};
}
async function deliver(event) {
  const raw = JSON.stringify(event.body);
  const webhookPath = event.webhookPath ?? "/api/billing/webhook";
  if (!["/api/billing/webhook", subscriptionWebhook].includes(webhookPath))
    throw new Error("Unsupported test webhook path");
  const response = await fetch(`${apiOrigin}${webhookPath}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Razorpay-Signature": hmac(raw, webhookSecret),
      "X-Razorpay-Event-Id": event.id,
    },
    body: raw,
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { received: false };
  }
  return { status: response.status, data };
}
async function capture(link) {
  if (!payments.has(link.paymentId)) {
    payments.set(link.paymentId, {
      id: link.paymentId,
      entity: "payment",
      amount: link.amount,
      currency: link.currency,
      status: "captured",
      captured: true,
      amount_refunded: 0,
      refund_status: null,
      order_id: `order_Qa${link.sequence}`,
      invoice_id: `inv_Qa${link.sequence}`,
      notes: { ...link.notes },
      created_at: now(),
    });
    link.status = "paid";
    link.amount_paid = link.amount;
    link.payments = [
      {
        payment_id: link.paymentId,
        amount: link.amount,
        status: "captured",
        created_at: now(),
      },
    ];
  }
  const event = {
    id: `evt_QuavikPaid${link.sequence}`,
    body: {
      entity: "event",
      account_id: "acc_QuavikBrowserQa",
      event: "payment_link.paid",
      contains: ["payment_link", "payment"],
      created_at: now(),
      payload: {
        payment_link: { entity: publicLink(link) },
        payment: { entity: payments.get(link.paymentId) },
      },
    },
  };
  events.set(event.id, JSON.parse(JSON.stringify(event)));
  return { eventId: event.id, ...(await deliver(event)) };
}
function publicLink(link) {
  const publicFields = { ...link };
  delete publicFields.sequence;
  delete publicFields.paymentId;
  return publicFields;
}
function checkoutHtml(link) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Local Razorpay protocol fixture</title><link rel="icon" href="data:,"><style>body{font:16px/1.5 system-ui;max-width:640px;margin:48px auto;padding:20px;color:#171717;background:#fff}button{padding:12px 20px;font:inherit}strong{display:block;margin:12px 0}</style></head><body><h1>Local payment protocol fixture</h1><p>TEST ONLY. This is not Razorpay and no money will move.</p><strong>${link.amount} ${link.currency} subunits</strong><form method="post" action="/qa/checkout/${link.id}"><button>Complete synthetic payment</button></form></body></html>`;
}
const server = createServer(async (req, res) => {
  try {
    if (
      req.socket.remoteAddress !== "127.0.0.1" &&
      req.socket.remoteAddress !== "::ffff:127.0.0.1"
    )
      return reply(res, 403, { error: "Loopback only" });
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const recoveryQuery =
      url.pathname === "/v1/payment_links" &&
      req.method === "GET" &&
      /^[0-9a-f-]{36}$/.test(url.searchParams.get("reference_id") ?? "") &&
      url.searchParams.get("count") === "100" &&
      [...url.searchParams].length === 2;
    const refundsQuery =
      /^\/v1\/payments\/pay_[A-Za-z0-9]+\/refunds$/.test(url.pathname) &&
      req.method === "GET" &&
      url.search === "?count=100";
    if (
      (url.search &&
        !recoveryQuery &&
        !refundsQuery &&
        !recurring.validQuery(url, req.method)) ||
      url.hash
    )
      return reply(res, 400, { error: "Queries are not supported" });
    const path = url.pathname;
    if (path === "/qa/health" && req.method === "GET")
      return reply(res, 200, {
        qaOnly: true,
        realProvider: false,
        provider: "RAZORPAY_PROTOCOL_FIXTURE",
      });
    const subscriptionCheckout =
      /^\/qa\/subscription-checkout\/(sub_[A-Za-z0-9]+)(?:\/(authenticate|charge))?$/.exec(
        path,
      );
    if (subscriptionCheckout) {
      if (req.method === "GET" && !subscriptionCheckout[2])
        return reply(res, 200, recurring.html(subscriptionCheckout[1]), {
          "Content-Type": "text/html; charset=utf-8",
          "Referrer-Policy": "same-origin",
          "Content-Security-Policy":
            "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        });
      if (req.method === "POST" && subscriptionCheckout[2]) {
        if (req.headers.origin !== checkoutOrigin)
          return reply(res, 403, { error: "Same-origin form required" });
        const body = await read(req);
        if (Object.keys(body).length)
          return reply(res, 400, {
            error: "Unsupported synthetic authorization fields",
          });
        const result = await recurring[subscriptionCheckout[2]](
          subscriptionCheckout[1],
        );
        if (result.status !== 200)
          return reply(res, 502, {
            error: "Application did not accept the signed subscription event",
            result,
          });
        return reply(res, 303, "", {
          Location: `/qa/subscription-checkout/${subscriptionCheckout[1]}`,
        });
      }
      return reply(res, 405, {
        error: "Unsupported hosted subscription method",
      });
    }
    const checkout = /^\/qa\/checkout\/(plink_[A-Za-z0-9]+)$/.exec(path);
    if (checkout) {
      const link = links.get(checkout[1]);
      if (!link) return reply(res, 404, { error: "Unknown synthetic link" });
      if (req.method === "GET")
        return reply(res, 200, checkoutHtml(link), {
          "Content-Type": "text/html; charset=utf-8",
          // A same-origin POST needs its real Origin; cross-origin callbacks
          // still receive no Referer and application cookies stay off this host.
          "Referrer-Policy": "same-origin",
          "Content-Security-Policy":
            "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self' http://127.0.0.1:4173/billing/return; frame-ancestors 'none'; base-uri 'none'",
        });
      if (req.method === "POST") {
        if (req.headers.origin !== checkoutOrigin)
          return reply(res, 403, { error: "Same-origin form required" });
        await read(req);
        const result = await capture(link);
        if (result.status !== 200)
          return reply(res, 502, {
            error: "Application did not accept signed protocol event",
            result,
          });
        const callback = new URL(link.callback_url);
        callback.searchParams.set("razorpay_payment_id", link.paymentId);
        callback.searchParams.set("razorpay_payment_link_id", link.id);
        callback.searchParams.set(
          "razorpay_payment_link_reference_id",
          link.reference_id,
        );
        callback.searchParams.set("razorpay_payment_link_status", "paid");
        callback.searchParams.set(
          "razorpay_signature",
          hmac(
            `${link.id}|${link.reference_id}|paid|${link.paymentId}`,
            secret,
          ),
        );
        return reply(res, 303, "", { Location: callback.href });
      }
      return reply(res, 405, { error: "Unsupported method" });
    }
    if (path.startsWith("/qa/")) {
      if (!same(req.headers["x-quavik-test-control"], controlSecret))
        return reply(res, 403, {
          error: "Test control authorization required",
        });
      if (path === "/qa/state" && req.method === "GET")
        return reply(res, 200, {
          links: [...links.values()].map(publicLink),
          events: [...events.keys()],
          ...recurring.state(),
        });
      if (
        path === "/qa/subscriptions/fail-next-create" &&
        req.method === "POST"
      )
        return reply(res, 200, recurring.failNextCreate(await read(req)));
      const subscriptionControl =
        /^\/qa\/subscriptions\/(sub_[A-Za-z0-9]+)\/(authenticate|charge|terminal)$/.exec(
          path,
        );
      if (subscriptionControl && req.method === "POST") {
        const body = await read(req);
        if (subscriptionControl[2] !== "terminal" && Object.keys(body).length)
          return reply(res, 400, {
            error: "No time or payment override is permitted",
          });
        return reply(
          res,
          200,
          await recurring[subscriptionControl[2]](subscriptionControl[1], body),
        );
      }
      const resend = /^\/qa\/resend\/(evt_[A-Za-z0-9]+)$/.exec(path);
      if (resend && req.method === "POST") {
        const event = events.get(resend[1]);
        if (!event) return reply(res, 404, { error: "Unknown event" });
        const options = await read(req);
        if (
          Object.keys(options).some((key) => key !== "asNew") ||
          (options.asNew !== undefined && typeof options.asNew !== "boolean")
        )
          return reply(res, 400, { error: "Invalid replay option" });
        const replay = options.asNew
          ? { ...event, id: `evt_QuavikReplay${next++}` }
          : event;
        return reply(res, 200, {
          eventId: replay.id,
          ...(await deliver(replay)),
        });
      }
      const refund = /^\/qa\/refund\/(pay_[A-Za-z0-9]+)$/.exec(path);
      if (refund && req.method === "POST") {
        const payment = payments.get(refund[1]);
        if (!payment) return reply(res, 404, { error: "Unknown payment" });
        const options = await read(req);
        if (Object.keys(options).length)
          return reply(res, 400, {
            error: "Only a full processed refund is supported",
          });
        payment.amount_refunded = payment.amount;
        payment.refund_status = "full";
        const record = {
          id: `rfnd_Quavik${payment.id.slice(4)}`,
          entity: "refund",
          amount: payment.amount,
          currency: payment.currency,
          payment_id: payment.id,
          status: "processed",
          created_at: now(),
          notes: {},
        };
        refunds.set(record.id, record);
        const event = {
          id: `evt_QuavikRefund${payment.id.slice(4)}`,
          ...(recurring.ownsPayment(payment.id)
            ? { webhookPath: subscriptionWebhook }
            : {}),
          body: {
            entity: "event",
            account_id: "acc_QuavikBrowserQa",
            event: "refund.processed",
            contains: ["refund", "payment"],
            created_at: now(),
            payload: {
              refund: { entity: record },
              payment: { entity: payment },
            },
          },
        };
        events.set(event.id, JSON.parse(JSON.stringify(event)));
        return reply(res, 200, {
          eventId: event.id,
          ...(await deliver(event)),
        });
      }
      return reply(res, 404, { error: "Unknown test control" });
    }
    if (!same(req.headers.authorization, basic))
      return reply(res, 401, {
        error: "Synthetic API authentication required",
      });
    const subscriptionResponse = await recurring.api(req.method, url, () =>
      read(req),
    );
    if (subscriptionResponse)
      return reply(res, subscriptionResponse.status, subscriptionResponse.body);
    if (recoveryQuery)
      return reply(res, 200, {
        payment_links: [...links.values()]
          .filter(
            (link) =>
              link.reference_id === url.searchParams.get("reference_id"),
          )
          .map(publicLink),
      });
    if (path === "/v1/payment_links" && req.method === "POST") {
      const body = await read(req);
      if (
        !Number.isSafeInteger(body.amount) ||
        body.amount < 100 ||
        body.amount > 1_000_000_000 ||
        !/^[A-Z]{3}$/.test(body.currency) ||
        typeof body.reference_id !== "string" ||
        body.reference_id.length > 40 ||
        body.accept_partial !== false ||
        new URL(body.callback_url).origin !== uiOrigin ||
        body.callback_method !== "get"
      )
        return reply(res, 400, { error: "Invalid standard link request" });
      const existing = [...links.values()].find(
        (link) => link.reference_id === body.reference_id,
      );
      if (existing) return reply(res, 400, { error: "Duplicate reference_id" });
      const sequence = next++;
      const id = `plink_QuavikQa${sequence}`;
      const link = {
        id,
        entity: "payment_link",
        sequence,
        paymentId: `pay_QuavikQa${sequence}`,
        order_id: `order_Qa${sequence}`,
        reference_id: body.reference_id,
        amount: body.amount,
        currency: body.currency,
        amount_paid: 0,
        accept_partial: false,
        status: "created",
        short_url: `https://rzp.io/i/QuavikQa${sequence}`,
        description: body.description ?? "",
        notes: body.notes ?? {},
        callback_url: body.callback_url,
        callback_method: "get",
        created_at: now(),
        updated_at: now(),
        payments: [],
      };
      links.set(id, link);
      return reply(res, 200, publicLink(link));
    }
    const link = /^\/v1\/payment_links\/(plink_[A-Za-z0-9]+)$/.exec(path);
    if (link && req.method === "GET") {
      const found = links.get(link[1]);
      return found
        ? reply(res, 200, publicLink(found))
        : reply(res, 404, { error: "Not found" });
    }
    const payment = /^\/v1\/payments\/(pay_[A-Za-z0-9]+)$/.exec(path);
    if (payment && req.method === "GET") {
      const found = payments.get(payment[1]);
      return found
        ? reply(res, 200, found)
        : reply(res, 404, { error: "Not found" });
    }
    const paymentRefunds = /^\/v1\/payments\/(pay_[A-Za-z0-9]+)\/refunds$/.exec(
      path,
    );
    if (paymentRefunds && req.method === "GET") {
      const items = [...refunds.values()].filter(
        (item) => item.payment_id === paymentRefunds[1],
      );
      return reply(res, 200, {
        entity: "collection",
        count: items.length,
        items,
      });
    }
    const refund = /^\/v1\/refunds\/(rfnd_[A-Za-z0-9]+)$/.exec(path);
    if (refund && req.method === "GET") {
      const found = refunds.get(refund[1]);
      return found
        ? reply(res, 200, found)
        : reply(res, 404, { error: "Not found" });
    }
    return reply(res, 404, {
      error: "Unsupported synthetic provider endpoint",
    });
  } catch (error) {
    if (!res.headersSent)
      reply(
        res,
        error instanceof SubscriptionFixtureError ? error.status : 400,
        {
          error:
            error instanceof SubscriptionFixtureError
              ? { code: "BAD_REQUEST_ERROR", description: error.message }
              : "Malformed synthetic provider request",
        },
      );
    else res.end();
  }
});
server.listen(port, "127.0.0.1", () =>
  console.log(
    `TEST ONLY Razorpay protocol fixture ready on loopback port ${port}; no real payments`,
  ),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => server.close(() => process.exit(0)));
