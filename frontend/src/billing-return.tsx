import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock3,
  CreditCard,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { api } from "./api";
import {
  isBillingOrderId,
  secureCheckoutDestination,
  type BillingOrder,
  type BillingOrderPage,
  type BillingState,
} from "./billing-types";
import { Empty, ErrorState, Loading, PageTitle, useSession } from "./ui";
import "./billing-return.css";

const pendingStates: BillingState[] = ["CREATING", "CREATE_UNKNOWN", "PENDING"];
const statusLabel = (order: BillingOrder) =>
  order.state === "PAID"
    ? order.purchaseKind === "INTERVIEW_CREDITS"
      ? order.creditsRevoked
        ? "Credit purchase reversed"
        : order.creditsGranted
          ? "Payment verified; credits granted"
          : "Payment verified; credit grant pending"
      : order.entitlementActive
        ? "Payment verified"
        : "Payment recorded; access not active"
    : {
        CREATING: "Creating payment link",
        CREATE_UNKNOWN: "Creation outcome unconfirmed",
        PENDING: "Awaiting verified payment",
        REFUNDED: "Payment refunded",
        FAILED: "Checkout could not be created",
        EXPIRED: "Payment link expired",
        CANCELLED: "Payment link cancelled",
        DISPUTED: "Payment disputed",
      }[order.state];
const time = (value: string) =>
  new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value)) + " UTC";
function price(order: BillingOrder) {
  try {
    return new Intl.NumberFormat("en", {
      style: "currency",
      currency: order.currency,
    }).format(order.amountMinor / 100);
  } catch {
    return `${order.amountMinor} minor units (${order.currency})`;
  }
}

export function BillingReturnPage({
  navigateToPricing = (url: string) => window.location.assign(url),
}: { navigateToPricing?: (url: string) => void } = {}) {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const raw = params.get("order"),
    id = isBillingOrderId(raw) ? raw : null;
  const canonical = id ? `order=${id}` : "";
  useEffect(() => {
    if (params.toString() !== canonical)
      setParams(canonical, { replace: true });
  }, [canonical, params, setParams]);
  if (!user) {
    const next = "/billing/return" + (id ? `?order=${id}` : "");
    return (
      <section className="qb-page panel state">
        <ShieldCheck size={28} />
        <h1>Check your payment securely.</h1>
        <p>
          Sign in to view your own payment status. Returning from checkout does
          not grant access.
        </p>
        <Link
          className="button primary"
          to={`/login?next=${encodeURIComponent(next)}`}
        >
          Sign in to check payment
        </Link>
      </section>
    );
  }
  return (
    <>
      <p>
        <Link to="/subscription">
          Manage recurring membership &amp; renewal
        </Link>
      </p>
      <OwnerPayments
        key={user.id}
        ownerId={user.id}
        orderId={id}
        invalidReference={raw !== null && !id}
        navigateToPricing={navigateToPricing}
      />
    </>
  );
}
export default BillingReturnPage;

function OwnerPayments({
  ownerId,
  orderId,
  invalidReference,
  navigateToPricing,
}: {
  ownerId: string;
  orderId: string | null;
  invalidReference: boolean;
  navigateToPricing: (url: string) => void;
}) {
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [pollingExpired, setPollingExpired] = useState(false),
    [cooldown, setCooldown] = useState(0);
  const client = useQueryClient();
  const alive = useRef(true),
    lock = useRef(false),
    current = useRef<BillingOrder | undefined>(undefined);
  const announcedStates = useRef(new Set<string>());
  const detail = useQuery({
    queryKey: ["billing-order", ownerId, orderId],
    queryFn: () =>
      api<BillingOrder>(`/billing/orders/${encodeURIComponent(orderId!)}`),
    enabled: Boolean(orderId),
    staleTime: 0,
    retry: false,
  });
  const history = useQuery({
    queryKey: ["billing-orders", ownerId, page],
    queryFn: () =>
      api<BillingOrderPage>(`/billing/orders?page=${page}&size=20`),
    staleTime: 0,
    retry: false,
  });
  const committedState =
    detail.isSuccess &&
    detail.data?.id === orderId &&
    ["PAID", "REFUNDED", "DISPUTED"].includes(detail.data.state)
      ? `${detail.data.id}:${detail.data.state}:${detail.data.entitlementActive}:${detail.data.creditsGranted}:${detail.data.creditsRevoked}`
      : "";
  useEffect(() => {
    if (!committedState || announcedStates.current.has(committedState)) return;
    announcedStates.current.add(committedState);
    // Only the owned server snapshot can refresh access indicators, never callback parameters.
    window.dispatchEvent(
      new CustomEvent("quavik:learning-activity", {
        detail: { path: "/billing/status" },
      }),
    );
    const accessKeys = new Set([
      "content",
      "catalogue",
      "roadmap",
      "lab",
      "lab-source",
      "dsa",
      "sql",
      "entitlements",
      "my-learning-plan",
      "focus-loft",
      "header-status",
      "coin-overview",
      "dashboard",
      "studio-credit-wallet",
      "studio-credit-history",
    ]);
    void client.invalidateQueries({
      predicate: (query) =>
        accessKeys.has(String(query.queryKey[0])) &&
        query.queryKey.includes(ownerId),
    });
  }, [client, committedState, ownerId]);
  current.current = detail.data;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const refetch = detail.refetch;
  useEffect(() => {
    setPollingExpired(false);
    setError("");
    if (!orderId) return;
    const stopAt = Date.now() + 60000;
    const interval = window.setInterval(() => {
      if (Date.now() >= stopAt) {
        clearInterval(interval);
        setPollingExpired(true);
        return;
      }
      if (current.current && !pendingStates.includes(current.current.state)) {
        clearInterval(interval);
        return;
      }
      if (
        current.current &&
        document.visibilityState === "visible" &&
        !lock.current
      )
        void refetch();
    }, 5000);
    return () => clearInterval(interval);
  }, [orderId, refetch]);
  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setTimeout(
      () => setCooldown((value) => Math.max(0, value - 1)),
      1000,
    );
    return () => clearTimeout(timer);
  }, [cooldown]);
  async function reconcile() {
    if (!orderId || lock.current || cooldown || !detail.data?.canReconcile)
      return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const order = await api<BillingOrder>(
        `/billing/orders/${encodeURIComponent(orderId)}/reconcile`,
        "POST",
        {},
      );
      if (!alive.current) return;
      client.setQueryData(["billing-order", ownerId, orderId], order);
      setCooldown(30);
      await client.invalidateQueries();
    } catch (failure) {
      if (alive.current) {
        setError(
          failure instanceof Error
            ? failure.message
            : "The provider check did not complete. Saved status has not been changed locally.",
        );
        setCooldown(10);
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function beginNewCheckout(confirmed: BillingOrder) {
    if (
      !["FAILED", "EXPIRED", "CANCELLED", "REFUNDED", "DISPUTED"].includes(
        confirmed.state,
      ) &&
      !(
        confirmed.purchaseKind === "INTERVIEW_CREDITS" &&
        confirmed.state === "PAID" &&
        confirmed.creditsGranted
      )
    )
      return;
    if (
      !window.confirm(
        "Start a separate payment request after reviewing this terminal order? Never pay an old or unconfirmed link again.",
      )
    )
      return;
    const credits = confirmed.purchaseKind === "INTERVIEW_CREDITS";
    const key = credits
      ? `quavik-credit-checkout:${ownerId}:${confirmed.mode}:${confirmed.creditPackId}`
      : `quavik-checkout:${ownerId}:${confirmed.mode}:${confirmed.productId}`;
    try {
      const raw = sessionStorage.getItem(key);
      const saved =
        raw && raw.length < 500
          ? (JSON.parse(raw) as { orderId?: string; clientRequestId?: string })
          : null;
      if (
        saved &&
        (saved.orderId === confirmed.id ||
          (confirmed.clientRequestId &&
            saved.clientRequestId === confirmed.clientRequestId))
      ) {
        sessionStorage.removeItem(key);
      } else if (saved) {
        setError(
          "A different saved checkout request exists for this product. Review that order before starting another payment.",
        );
        return;
      }
      navigateToPricing(
        credits
          ? "/interview?studio=credits"
          : confirmed.productId === "company-pass"
            ? "/pricing#company-pass"
            : confirmed.productId === "quavik-plus"
              ? "/pricing#plus"
              : ["quavik-max", "quavik-max-upgrade"].includes(
                    confirmed.productId,
                  )
                ? "/pricing#max"
                : "/pricing",
      );
    } catch {
      setError(
        "Saved checkout metadata could not be checked. Review your payment history before creating another purchase.",
      );
    }
  }
  function selectOrder(id: string) {
    const next = new URLSearchParams(params);
    next.set("order", id);
    setParams(next);
  }
  const order = detail.data;
  const destination = secureCheckoutDestination(order?.url);
  return (
    <div className="qb-page">
      <PageTitle
        eyebrow="SERVER-VERIFIED PAYMENT STATUS"
        title="Your payments"
        description="A checkout redirect is not proof of payment. Access changes only after the server verifies the provider's payment state."
        actions={
          <Link className="button" to="/pricing">
            <ArrowLeft size={14} /> Back to pricing
          </Link>
        }
      />
      {invalidReference && (
        <p className="qb-error" role="alert">
          The payment order reference is invalid. Choose an order from your
          private history.
        </p>
      )}
      {orderId &&
        (detail.isPending ? (
          <Loading />
        ) : detail.isError ? (
          <ErrorState error={detail.error} retry={detail.refetch} />
        ) : (
          order && (
            <section
              className="qb-status-card"
              aria-label="Selected payment status"
            >
              <header>
                <div>
                  <span
                    className={
                      "qb-mode " + (order.mode === "LIVE" ? "is-live" : "")
                    }
                  >
                    {order.mode === "LEGACY"
                      ? "HISTORICAL PAYMENT"
                      : order.mode === "LIVE"
                        ? "LIVE · REAL PAYMENT"
                        : "TEST · NO LIVE PAYMENT"}
                  </span>
                  <h2>{statusLabel(order)}</h2>
                  <p>{order.productTitle}</p>
                </div>
                {order.state === "PAID" &&
                (order.entitlementActive || order.creditsGranted) ? (
                  <CheckCircle2 size={30} />
                ) : (
                  <Clock3 size={30} />
                )}
              </header>
              <dl>
                <div>
                  <dt>Amount recorded</dt>
                  <dd>{price(order)}</dd>
                </div>
                <div>
                  <dt>Saved state</dt>
                  <dd>{order.state}</dd>
                </div>
                <div>
                  <dt>
                    {order.purchaseKind === "INTERVIEW_CREDITS"
                      ? "Purchased interview credits"
                      : "Current product access"}
                  </dt>
                  <dd>
                    {order.purchaseKind === "INTERVIEW_CREDITS"
                      ? order.creditsRevoked
                        ? "Reversed by the server"
                        : order.creditsGranted
                          ? `${(order.creditQuantitySeconds ?? 0) / 60} credits granted`
                          : "Not granted"
                      : order.entitlementActive
                        ? "Active on your account"
                        : "Not active"}
                  </dd>
                </div>
                <div>
                  <dt>Last server update</dt>
                  <dd>{time(order.updatedAt)}</dd>
                </div>
              </dl>
              <p>{order.message}</p>
              <p className="qb-caption">
                Order {order.id}.{" "}
                {order.provider === "RAZORPAY"
                  ? "Razorpay Standard Payment Links"
                  : "Historical payment record"}
                .{" "}
                {order.purchaseKind === "INTERVIEW_CREDITS"
                  ? "Credit grants and reversals are server-verified. Consumed credits can leave a debt after a refund or lost dispute."
                  : "Current access is the server's account-level state and can also reflect another valid order."}
              </p>
              {pendingStates.includes(order.state) && (
                <p className="qb-notice">
                  {pollingExpired
                    ? "Automatic saved-status checks have stopped. You can refresh saved status or explicitly check with Razorpay."
                    : "Checking saved server status for up to one minute. A provider check is an explicit action below."}{" "}
                  Do not create another payment while this outcome is
                  unconfirmed.
                </p>
              )}
              {["REFUNDED", "DISPUTED"].includes(order.state) && (
                <p className="qb-notice">
                  {order.purchaseKind === "INTERVIEW_CREDITS"
                    ? "The server reverses purchased credits for a verified refund or lost dispute. Check your credit ledger for the current balance."
                    : "This order no longer supplies access. A browser return URL cannot restore it."}
                </p>
              )}
              <div className="qb-actions">
                <button
                  type="button"
                  disabled={busy || detail.isFetching}
                  onClick={() => void detail.refetch()}
                >
                  <RefreshCw size={14} /> Refresh saved status
                </button>
                {order.canReconcile && (
                  <button
                    type="button"
                    className="primary"
                    disabled={busy || cooldown > 0}
                    onClick={() => void reconcile()}
                  >
                    <ShieldCheck size={14} />
                    {busy
                      ? "Checking with Razorpay…"
                      : cooldown
                        ? `Check again in ${cooldown}s`
                        : "Check with Razorpay"}
                  </button>
                )}
                {destination && order.state === "PENDING" && (
                  <a
                    className="button"
                    href={destination}
                    referrerPolicy="no-referrer"
                  >
                    Open existing payment link <ExternalLink size={13} />
                  </a>
                )}
                {order.entitlementActive && (
                  <Link
                    className="button"
                    to={
                      order.productId === "company-pass"
                        ? "/dsa?view=companies"
                        : "/labs"
                    }
                  >
                    Open learning material <ArrowRight size={13} />
                  </Link>
                )}
                {order.purchaseKind === "INTERVIEW_CREDITS" && (
                  <Link className="button" to="/interview?studio=credits">
                    Open interview credit wallet
                  </Link>
                )}
                {([
                  "FAILED",
                  "EXPIRED",
                  "CANCELLED",
                  "REFUNDED",
                  "DISPUTED",
                ].includes(order.state) ||
                  (order.purchaseKind === "INTERVIEW_CREDITS" &&
                    order.state === "PAID" &&
                    order.creditsGranted)) &&
                  !order.entitlementActive && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => beginNewCheckout(order)}
                    >
                      {order.purchaseKind === "INTERVIEW_CREDITS" &&
                      order.state === "PAID"
                        ? "Buy another credit pack"
                        : "Start a new checkout"}
                    </button>
                  )}
              </div>
              {error && (
                <p className="qb-error" role="alert">
                  {error}
                </p>
              )}
            </section>
          )
        ))}
      <section className="qb-history" aria-label="Your private payment history">
        <div className="qb-section-heading">
          <h2>Payment history</h2>
          <CreditCard size={19} />
        </div>
        {history.isPending ? (
          <Loading />
        ) : history.isError ? (
          <ErrorState error={history.error} retry={history.refetch} />
        ) : (
          <>
            {history.data.items.length ? (
              <div className="qb-history-list">
                {history.data.items.map((record) => (
                  <article key={record.id}>
                    <div>
                      <h3>{record.productTitle}</h3>
                      <small>
                        {time(record.createdAt)} · {record.mode} ·{" "}
                        {record.state}
                      </small>
                    </div>
                    <strong>{price(record)}</strong>
                    <button
                      type="button"
                      aria-pressed={orderId === record.id}
                      onClick={() => selectOrder(record.id)}
                    >
                      View payment status
                    </button>
                  </article>
                ))}
              </div>
            ) : (
              <Empty title="No payment orders yet">
                Your own checkout attempts will appear here. No order is created
                merely by visiting this page.
              </Empty>
            )}
            {(history.data.total > history.data.size || page > 0) && (
              <nav
                className="qb-pagination"
                aria-label="Payment history pagination"
              >
                <button
                  disabled={page === 0}
                  type="button"
                  onClick={() => setPage((value) => Math.max(0, value - 1))}
                >
                  Previous page
                </button>
                <span>
                  Page {page + 1} of{" "}
                  {Math.max(
                    1,
                    Math.ceil(history.data.total / history.data.size),
                  )}
                </span>
                <button
                  disabled={
                    (page + 1) * history.data.size >= history.data.total
                  }
                  type="button"
                  onClick={() => setPage((value) => value + 1)}
                >
                  Next page
                </button>
              </nav>
            )}
          </>
        )}
      </section>
    </div>
  );
}
