import test from "node:test";
import assert from "node:assert/strict";
import {
  addUtcMonths,
  createSubscriptionFixture,
  SubscriptionFixtureError,
  subscriptionWebhook,
} from "./razorpay-subscription-fixture.mjs";

function harness(term = 1, timestamp = Date.UTC(2028, 0, 31, 12) / 1000) {
  let sequence = 1;
  const payments = new Map(),
    events = new Map(),
    delivered = [];
  const fixture = createSubscriptionFixture({
    now: () => timestamp,
    sequence: () => sequence++,
    payments,
    events,
    uiOrigin: "http://127.0.0.1:4173",
    deliver: async (event) => {
      delivered.push(event);
      return { status: 200, data: { received: true } };
    },
  });
  const plan = fixture.createPlan({
    period: "monthly",
    interval: term,
    item: {
      name: "Original synthetic recurring plan",
      amount: 39900,
      currency: "INR",
    },
    notes: { offerId: `plus-${term}m` },
  });
  const subscription = fixture.create({
    plan_id: plan.id,
    total_count: 10,
    quantity: 1,
    customer_notify: false,
    notes: {
      quavikSubscriptionId: "11111111-1111-4111-8111-111111111111",
      mode: "TEST",
    },
  });
  return { fixture, plan, subscription, payments, events, delivered };
}
test("calendar-month periods clamp leap days and month-end without host timezone arithmetic", () => {
  assert.equal(
    addUtcMonths(Date.UTC(2028, 0, 31, 12) / 1000, 1),
    Date.UTC(2028, 1, 29, 12) / 1000,
  );
  assert.equal(
    addUtcMonths(Date.UTC(2028, 1, 29, 12) / 1000, 12),
    Date.UTC(2029, 1, 28, 12) / 1000,
  );
  assert.equal(
    addUtcMonths(Date.UTC(2028, 0, 31, 12) / 1000, 6),
    Date.UTC(2028, 6, 31, 12) / 1000,
  );
});
test("provider plans remain immutable snapshots and reject unsupported or malformed amounts", () => {
  const { fixture, plan } = harness();
  plan.item.amount = 1;
  assert.equal(fixture.state().plans[0].item.amount, 39900);
  for (const amount of [0, "39900", 39.9, Number.MAX_SAFE_INTEGER])
    assert.throws(
      () =>
        fixture.createPlan({
          period: "monthly",
          interval: 1,
          item: { name: "Synthetic", amount, currency: "INR" },
        }),
      SubscriptionFixtureError,
    );
  assert.throws(
    () =>
      fixture.createPlan({
        period: "monthly",
        interval: 2,
        item: {
          name: "Unsupported interval in this bounded fixture",
          amount: 100,
          currency: "INR",
        },
      }),
    SubscriptionFixtureError,
  );
});
test("authorization emits only authenticated metadata, with no invoice or captured payment", async () => {
  const { fixture, subscription, payments, delivered } = harness();
  await fixture.authenticate(subscription.id);
  assert.equal(fixture.state().subscriptions[0].status, "authenticated");
  assert.equal(fixture.state().invoices.length, 0);
  assert.equal(payments.size, 0);
  assert.equal(delivered[0].webhookPath, subscriptionWebhook);
  assert.equal(delivered[0].body.event, "subscription.authenticated");
  assert.deepEqual(delivered[0].body.contains, ["subscription"]);
});
test("a captured cycle has exact subscription, invoice, payment and order binding; repeat capture does not mint a second cycle", async () => {
  const { fixture, subscription, payments, delivered } = harness(6);
  await fixture.authenticate(subscription.id);
  await fixture.charge(subscription.id);
  await fixture.charge(subscription.id);
  const state = fixture.state(),
    invoice = state.invoices[0],
    payment = payments.get(invoice.payment_id);
  assert.equal(state.invoices.length, 1);
  assert.equal(payments.size, 1);
  assert.equal(invoice.subscription_id, subscription.id);
  assert.equal(invoice.status, "paid");
  assert.equal(invoice.amount_paid, 39900);
  assert.equal(invoice.amount_due, 0);
  assert.equal(payment.invoice_id, invoice.id);
  assert.equal(payment.order_id, invoice.order_id);
  assert.equal(payment.amount, invoice.amount);
  assert.equal(payment.currency, invoice.currency);
  assert.equal(payment.status, "captured");
  assert.equal(payment.captured, true);
  assert.equal(state.subscriptions[0].current_end, invoice.billing_end);
  assert.equal(state.subscriptions[0].paid_count, 1);
  assert.deepEqual(delivered[1].body.contains, ["subscription", "payment"]);
  assert.equal(
    delivered[1].body.payload.invoice,
    undefined,
    "The application must fetch the invoice; the fixture does not hand it a paid proof in the webhook",
  );
});
test("cycle-end cancellation preserves active status and billing proof, prevents a next charge, and allows no synthetic time override", async () => {
  const { fixture, subscription } = harness();
  await fixture.authenticate(subscription.id);
  await fixture.charge(subscription.id);
  const invoice = fixture.state().invoices[0];
  const cancelled = fixture.cancel(subscription.id, {
    cancel_at_cycle_end: true,
  });
  assert.equal(cancelled.status, "active");
  assert.equal(cancelled.current_end, invoice.billing_end);
  await assert.rejects(
    () => fixture.charge(subscription.id),
    SubscriptionFixtureError,
  );
  await fixture.terminal(subscription.id, { status: "cancelled" });
  assert.deepEqual(fixture.state().invoices[0], invoice);
  await assert.rejects(
    () =>
      fixture.terminal(subscription.id, {
        status: "active",
        current_end: 9999999999,
      }),
    SubscriptionFixtureError,
  );
});
test("an unpaid mandate cannot use cycle-end cancellation, but can cancel immediately without a paid period", () => {
  const { fixture, subscription } = harness();
  assert.throws(
    () => fixture.cancel(subscription.id, { cancel_at_cycle_end: true }),
    /no billing cycle/,
  );
  assert.equal(
    fixture.cancel(subscription.id, { cancel_at_cycle_end: false }).status,
    "cancelled",
  );
  assert.equal(fixture.state().invoices.length, 0);
});
test("recovery queries are bounded and can only filter supported provider identifiers", () => {
  const { fixture, plan, subscription } = harness();
  assert.equal(
    fixture.validQuery(
      new URL(
        `http://fixture/v1/subscriptions?plan_id=${plan.id}&count=100&skip=0`,
      ),
      "GET",
    ),
    true,
  );
  assert.equal(
    fixture.validQuery(
      new URL(
        `http://fixture/v1/invoices?subscription_id=${subscription.id}&count=100&skip=0`,
      ),
      "GET",
    ),
    true,
  );
  for (const suffix of ["&owner=someone", "&count=100", "&skip=-1"])
    assert.equal(
      fixture.validQuery(
        new URL(
          `http://fixture/v1/invoices?subscription_id=${subscription.id}&count=100&skip=0${suffix}`,
        ),
        "GET",
      ),
      false,
    );
});

test("a protected one-shot create rejection creates no mandate and cannot inject amount, time or provider text", async () => {
  const { fixture, plan } = harness();
  for (const body of [
    { status: 500 },
    { status: 400, amount: 1 },
    { status: "403" },
  ])
    assert.throws(() => fixture.failNextCreate(body), SubscriptionFixtureError);
  assert.deepEqual(fixture.failNextCreate({ status: 403 }), {
    armed: true,
    status: 403,
  });
  assert.throws(
    () => fixture.failNextCreate({ status: 400 }),
    SubscriptionFixtureError,
  );
  const before = fixture.state().subscriptions.length;
  const body = {
    plan_id: plan.id,
    total_count: 10,
    quantity: 1,
    customer_notify: false,
    notes: {},
  };
  const rejected = await fixture.api(
    "POST",
    new URL("http://fixture/v1/subscriptions"),
    async () => body,
  );
  assert.equal(rejected.status, 403);
  assert.equal(fixture.state().subscriptions.length, before);
  const repaired = await fixture.api(
    "POST",
    new URL("http://fixture/v1/subscriptions"),
    async () => body,
  );
  assert.equal(repaired.status, 200);
  assert.equal(fixture.state().subscriptions.length, before + 1);
});
