// TEST-ONLY provider state. Imported by the loopback Razorpay protocol fixture,
// never by the application. No entitlement or application database hooks exist.
export const subscriptionWebhook = "/api/billing/subscriptions/webhook";

export class SubscriptionFixtureError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const fail = (message, status) => {
  throw new SubscriptionFixtureError(message, status);
};
const object = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
function fields(value, allowed) {
  if (
    !object(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    fail("Unsupported subscription fixture fields");
}
function integer(value, low, high) {
  if (!Number.isSafeInteger(value) || value < low || value > high)
    fail("Invalid bounded integer");
  return value;
}
function notes(value = {}) {
  if (
    !object(value) ||
    Object.keys(value).length > 15 ||
    Object.entries(value).some(
      ([key, entry]) =>
        !key ||
        key.length > 256 ||
        !["string", "number", "boolean"].includes(typeof entry) ||
        String(entry).length > 256,
    )
  )
    fail("Invalid provider notes");
  return { ...value };
}
const clone = (value) => JSON.parse(JSON.stringify(value));
export function addUtcMonths(timestamp, months) {
  const date = new Date(timestamp * 1000),
    day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const last = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return Math.floor(date.getTime() / 1000);
}
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ],
  );

export function createSubscriptionFixture({
  now,
  sequence,
  payments,
  events,
  deliver,
  uiOrigin,
}) {
  const plans = new Map(),
    subscriptions = new Map(),
    invoices = new Map();
  let nextCreateRejection = null;
  const calls = {
    planCreates: 0,
    subscriptionCreates: 0,
    subscriptionFetches: 0,
    invoiceLists: 0,
    invoiceFetches: 0,
    cancellations: 0,
  };
  const sub = (id) =>
    subscriptions.get(id) ?? fail("Unknown synthetic subscription", 404);
  function publicSubscription(value) {
    return clone(
      Object.fromEntries(
        Object.entries(value).filter(([key]) => !key.startsWith("_")),
      ),
    );
  }
  function createPlan(body) {
    fields(body, ["period", "interval", "item", "notes"]);
    if (
      !(body.period === "monthly" && [1, 6, 12].includes(body.interval)) &&
      !(body.period === "yearly" && body.interval === 1)
    )
      fail("Fixture supports monthly, six-month and annual plans only");
    fields(body.item, ["name", "amount", "currency", "description"]);
    if (
      typeof body.item.name !== "string" ||
      !body.item.name.trim() ||
      body.item.name.length > 255 ||
      body.item.currency !== "INR"
    )
      fail("Invalid synthetic recurring plan item");
    integer(body.item.amount, 100, 1_000_000_000);
    const id = `plan_QuavikSubQa${sequence()}`;
    const value = {
      id,
      entity: "plan",
      period: body.period,
      interval: body.interval,
      item: { id: `item_${id.slice(5)}`, entity: "item", ...body.item },
      notes: notes(body.notes),
      created_at: now(),
    };
    plans.set(id, value);
    return clone(value);
  }
  function create(body) {
    fields(body, [
      "plan_id",
      "total_count",
      "quantity",
      "customer_notify",
      "start_at",
      "expire_by",
      "notes",
    ]);
    const plan = plans.get(body.plan_id);
    if (!plan) fail("Unknown synthetic recurring plan");
    const term = plan.period === "yearly" ? 12 : plan.interval;
    integer(body.total_count, 1, Math.floor(1200 / term));
    if (body.quantity !== undefined && body.quantity !== 1)
      fail("Fixture supports quantity one only");
    if (
      body.customer_notify !== undefined &&
      typeof body.customer_notify !== "boolean"
    )
      fail("Invalid customer_notify");
    for (const key of ["start_at", "expire_by"])
      if (body[key] !== undefined)
        integer(body[key], now(), now() + 366 * 86400);
    const stamp = sequence(),
      id = `sub_QuavikSubQa${stamp}`;
    const value = {
      id,
      entity: "subscription",
      plan_id: plan.id,
      customer_id: null,
      status: "created",
      current_start: null,
      current_end: null,
      ended_at: null,
      quantity: 1,
      notes: notes(body.notes),
      charge_at: body.start_at ?? null,
      start_at: body.start_at ?? null,
      end_at: null,
      auth_attempts: 0,
      total_count: body.total_count,
      paid_count: 0,
      customer_notify: body.customer_notify ?? true,
      created_at: now(),
      expire_by: body.expire_by ?? null,
      short_url: `https://rzp.io/rzp/QuavikSubQa${stamp}`,
      has_scheduled_changes: false,
      change_scheduled_at: null,
      source: "api",
      remaining_count: body.total_count,
      _term: term,
      _cancelAtEnd: false,
      _invoice: null,
    };
    subscriptions.set(id, value);
    return publicSubscription(value);
  }
  async function emit(value, kind, payment, invoice) {
    const payload = { subscription: { entity: publicSubscription(value) } };
    if (payment) payload.payment = { entity: clone(payment) };
    if (invoice) payload.invoice = { entity: clone(invoice) };
    const event = {
      id: `evt_QuavikSubQa${sequence()}`,
      webhookPath: subscriptionWebhook,
      body: {
        entity: "event",
        account_id: "acc_QuavikBrowserQa",
        event: kind,
        contains: Object.keys(payload),
        created_at: now(),
        payload,
      },
    };
    events.set(event.id, clone(event));
    return { eventId: event.id, ...(await deliver(event)) };
  }
  async function authenticate(id) {
    const value = sub(id);
    if (!["created", "authenticated"].includes(value.status))
      fail("Subscription cannot authorize in this state");
    if (value.status === "created") {
      value.status = "authenticated";
      value.customer_id = `cust_${id.slice(4)}`;
      value.auth_attempts = 1;
      value.start_at ??= now();
    }
    // Authorization is deliberately not a paid plan invoice or a captured cycle.
    return emit(value, "subscription.authenticated");
  }
  async function charge(id) {
    const value = sub(id),
      plan = plans.get(value.plan_id);
    if (
      !["authenticated", "active"].includes(value.status) ||
      value._cancelAtEnd
    )
      fail("No new charge permitted in this state");
    const previous = value._invoice && invoices.get(value._invoice);
    if (previous && previous.billing_end > now())
      return emit(
        value,
        "subscription.charged",
        payments.get(previous.payment_id),
      );
    if (value.paid_count >= value.total_count)
      fail("All synthetic billing cycles are complete");
    const start = previous?.billing_end ?? value.start_at ?? now();
    if (start > now()) fail("The next billing period has not begun");
    const end = addUtcMonths(start, value._term),
      stamp = sequence(),
      paymentId = `pay_QuavikSubQa${stamp}`,
      invoiceId = `inv_QuavikSubQa${stamp}`,
      orderId = `order_QuavikSubQa${stamp}`;
    const payment = {
      id: paymentId,
      entity: "payment",
      amount: plan.item.amount,
      currency: plan.item.currency,
      status: "captured",
      captured: true,
      amount_refunded: 0,
      refund_status: null,
      order_id: orderId,
      invoice_id: invoiceId,
      notes: { ...value.notes },
      created_at: now(),
    };
    const invoice = {
      id: invoiceId,
      entity: "invoice",
      subscription_id: id,
      customer_id: value.customer_id,
      order_id: orderId,
      payment_id: paymentId,
      status: "paid",
      amount: payment.amount,
      amount_paid: payment.amount,
      amount_due: 0,
      gross_amount: payment.amount,
      tax_amount: 0,
      taxable_amount: payment.amount,
      currency: payment.currency,
      partial_payment: false,
      billing_start: start,
      billing_end: end,
      issued_at: now(),
      paid_at: now(),
      created_at: now(),
      type: "invoice",
      notes: { ...value.notes },
      line_items: [
        {
          id: `li_QuavikSubQa${stamp}`,
          item_id: plan.item.id,
          name: plan.item.name,
          type: "plan",
          quantity: 1,
          amount: payment.amount,
          unit_amount: payment.amount,
          currency: payment.currency,
        },
      ],
    };
    payments.set(paymentId, payment);
    invoices.set(invoiceId, invoice);
    Object.assign(value, {
      status: "active",
      current_start: start,
      current_end: end,
      charge_at: end,
      paid_count: value.paid_count + 1,
      remaining_count: value.total_count - value.paid_count - 1,
      _invoice: invoiceId,
    });
    value.end_at = addUtcMonths(
      value.start_at,
      value.total_count * value._term,
    );
    return emit(value, "subscription.charged", payment);
  }
  function cancel(id, body) {
    fields(body, ["cancel_at_cycle_end"]);
    if (![true, false, 0, 1].includes(body.cancel_at_cycle_end))
      fail("cancel_at_cycle_end must be boolean");
    const value = sub(id),
      atEnd = Boolean(body.cancel_at_cycle_end);
    if (["cancelled", "completed", "expired"].includes(value.status))
      fail("Subscription is already terminal");
    if (atEnd && (!value.current_start || !value.current_end))
      fail(
        "Subscription cannot be cancelled since no billing cycle is going on",
      );
    if (atEnd && value.remaining_count === 0)
      fail("The subscription is in its final cycle");
    if (atEnd) {
      value._cancelAtEnd = true;
      value.end_at = value.current_end;
      value.charge_at = null;
    } else {
      value.status = "cancelled";
      value.ended_at = now();
      value.charge_at = null;
    }
    return publicSubscription(value);
  }
  async function terminal(id, body) {
    fields(body, ["status"]);
    if (
      !["cancelled", "completed", "pending", "halted", "expired"].includes(
        body.status,
      )
    )
      fail("Unsupported upstream terminal fixture state");
    const value = sub(id);
    value.status = body.status;
    if (["cancelled", "completed", "expired"].includes(value.status)) {
      value.ended_at = now();
      value.charge_at = null;
    }
    return emit(value, `subscription.${body.status}`);
  }
  function validQuery(url, method) {
    if (
      method !== "GET" ||
      !["/v1/plans", "/v1/subscriptions", "/v1/invoices"].includes(url.pathname)
    )
      return false;
    const params = url.searchParams;
    const allowed =
      url.pathname === "/v1/invoices"
        ? ["subscription_id", "count", "skip"]
        : url.pathname === "/v1/subscriptions"
          ? ["plan_id", "count", "skip"]
          : ["count", "skip"];
    if (
      [...params.keys()].some(
        (key) => !allowed.includes(key) || params.getAll(key).length !== 1,
      )
    )
      return false;
    if (
      url.pathname === "/v1/invoices" &&
      !/^sub_[A-Za-z0-9]+$/.test(params.get("subscription_id") ?? "")
    )
      return false;
    if (
      params.has("plan_id") &&
      !/^plan_[A-Za-z0-9]+$/.test(params.get("plan_id"))
    )
      return false;
    return (
      (!params.has("count") ||
        /^(?:[1-9]|[1-9]\d|100)$/.test(params.get("count"))) &&
      (!params.has("skip") || /^(?:0|[1-9]\d{0,3})$/.test(params.get("skip")))
    );
  }
  function failNextCreate(body) {
    fields(body, ["status"]);
    if (![400, 403].includes(body.status))
      fail("Only bounded synthetic create rejection statuses are supported");
    if (nextCreateRejection !== null)
      fail("A synthetic create rejection is already armed", 409);
    nextCreateRejection = body.status;
    return { armed: true, status: body.status };
  }
  function list(values, url) {
    const skip = Number(url.searchParams.get("skip") ?? 0),
      count = Number(url.searchParams.get("count") ?? 100);
    return {
      entity: "collection",
      count: values.slice(skip, skip + count).length,
      items: clone(values.slice(skip, skip + count)),
    };
  }
  async function api(method, url, read) {
    const path = url.pathname;
    if (path === "/v1/plans" && method === "POST") calls.planCreates++;
    if (path === "/v1/subscriptions" && method === "POST")
      calls.subscriptionCreates++;
    if (path === "/v1/invoices" && method === "GET") calls.invoiceLists++;
    if (path === "/v1/plans" && method === "POST")
      return { status: 200, body: createPlan(await read()) };
    if (path === "/v1/subscriptions" && method === "POST") {
      const body = await read();
      if (nextCreateRejection !== null) {
        const status = nextCreateRejection;
        nextCreateRejection = null;
        return {
          status,
          body: {
            error: {
              code: "BAD_REQUEST_ERROR",
              description:
                "Synthetic merchant configuration rejection. No mandate was created.",
            },
          },
        };
      }
      return { status: 200, body: create(body) };
    }
    if (path === "/v1/plans" && method === "GET")
      return { status: 200, body: list([...plans.values()], url) };
    if (path === "/v1/subscriptions" && method === "GET")
      return {
        status: 200,
        body: list(
          [...subscriptions.values()]
            .filter(
              (value) =>
                !url.searchParams.has("plan_id") ||
                value.plan_id === url.searchParams.get("plan_id"),
            )
            .map(publicSubscription),
          url,
        ),
      };
    if (path === "/v1/invoices" && method === "GET")
      return {
        status: 200,
        body: list(
          [...invoices.values()].filter(
            (i) =>
              i.subscription_id === url.searchParams.get("subscription_id"),
          ),
          url,
        ),
      };
    const found =
      /^\/v1\/(plans|subscriptions|invoices)\/([A-Za-z0-9_]+)(\/cancel)?$/.exec(
        path,
      );
    if (!found) return null;
    if (found[1] === "subscriptions" && found[3] && method === "POST")
      calls.cancellations++;
    if (found[1] === "subscriptions" && !found[3] && method === "GET")
      calls.subscriptionFetches++;
    if (found[1] === "invoices" && !found[3] && method === "GET")
      calls.invoiceFetches++;
    if (found[1] === "subscriptions" && found[3] && method === "POST")
      return { status: 200, body: cancel(found[2], await read()) };
    if (found[3] || method !== "GET") return null;
    const map =
      found[1] === "plans"
        ? plans
        : found[1] === "subscriptions"
          ? subscriptions
          : invoices;
    const value = map.get(found[2]);
    if (!value) fail("Unknown synthetic provider entity", 404);
    return {
      status: 200,
      body:
        found[1] === "subscriptions" ? publicSubscription(value) : clone(value),
    };
  }
  function html(id) {
    const value = sub(id),
      plan = plans.get(value.plan_id);
    const destination = new URL("/subscription", uiOrigin);
    if (/^[0-9a-f-]{36}$/.test(String(value.notes.quavikSubscriptionId ?? "")))
      destination.searchParams.set(
        "subscription",
        value.notes.quavikSubscriptionId,
      );
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Local subscription protocol fixture</title><link rel="icon" href="data:,"><style>body{font:16px/1.5 system-ui;max-width:640px;margin:48px auto;padding:20px}button,a{padding:12px}strong{display:block}</style></head><body><h1>Local subscription protocol fixture</h1><p>TEST ONLY. No real Razorpay merchant or money is involved.</p><h2>${escape(plan.item.name)}</h2><p>${plan.item.amount} ${escape(plan.item.currency)} subunits every ${value._term} month(s).</p><strong>Status: ${escape(value.status)}</strong>${value.status === "created" ? `<form method="post" action="/qa/subscription-checkout/${id}/authenticate"><button>Authorize synthetic subscription</button></form>` : ""}${value.status === "authenticated" ? `<form method="post" action="/qa/subscription-checkout/${id}/charge"><button>Charge first synthetic billing period</button></form>` : ""}<p>Authorization alone does not prove a captured billing period.</p><a href="${escape(destination.href)}">Return to Quavik memberships</a></body></html>`;
  }
  return {
    createPlan,
    create,
    authenticate,
    charge,
    cancel,
    terminal,
    validQuery,
    failNextCreate,
    api,
    html,
    ownsPayment: (id) => invoices.has(payments.get(id)?.invoice_id),
    state: () => ({
      plans: clone([...plans.values()]),
      subscriptions: [...subscriptions.values()].map(publicSubscription),
      invoices: clone([...invoices.values()]),
      subscriptionCalls: { ...calls },
    }),
  };
}
