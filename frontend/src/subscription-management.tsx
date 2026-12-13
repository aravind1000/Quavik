import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowUpRight,
  CalendarDays,
  CreditCard,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { api, ApiError } from "./api";
import { secureCheckoutDestination } from "./billing-types";
import { clearReviewedSubscriptionCheckout } from "./subscription-checkout";
import {
  isSubscriptionId,
  type BillingSubscription,
  type SubscriptionPage,
} from "./subscription-types";
import type { MyLearningPlan } from "./plan-types";
import { ErrorState, Loading, PageTitle, useSession } from "./ui";
import "./subscription-management.css";

export function subscriptionStatus(item: BillingSubscription): string {
  if (item.accessActive && (item.cancelAtEnd || item.state === "CANCELLED"))
    return "Renewal stopped · paid access continues";
  if (item.accessActive)
    return item.state === "PENDING" || item.state === "HALTED"
      ? "Paid access active · renewal needs attention"
      : "Paid access active";
  return {
    CREATING: "Creating authorization",
    CREATE_UNKNOWN: "Creation outcome unconfirmed",
    CREATED: "Awaiting authorization",
    AUTHENTICATED: "Mandate authorized · payment unconfirmed",
    ACTIVE: "Awaiting a verified paid period",
    PENDING: "Payment needs attention",
    HALTED: "Renewal halted",
    PAUSED: "Subscription paused",
    CANCELLED: "Subscription cancelled",
    COMPLETED: "Subscription completed",
    EXPIRED: "Authorization expired",
    FAILED: "Authorization rejected · no membership created",
  }[item.state];
}
function money(item: BillingSubscription) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: item.currency,
    maximumFractionDigits: 2,
  }).format(item.amountMinor / 100);
}
function date(value: string | null, timezone: string) {
  if (!value) return "No verified paid period";
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return "Date unavailable";
  try {
    return (
      new Intl.DateTimeFormat("en", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: timezone,
      }).format(instant) + ` (${timezone})`
    );
  } catch {
    return instant.toISOString();
  }
}

export function SubscriptionManagement() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const raw = params.get("subscription"),
    id = isSubscriptionId(raw) ? raw : null;
  const [invalidReference, setInvalidReference] = useState(raw !== null && !id);
  const canonical = id ? `subscription=${id}` : "";
  useEffect(() => {
    if (raw !== null) setInvalidReference(!id);
    if (params.toString() !== canonical)
      setParams(canonical, { replace: true });
  }, [params, canonical, setParams, raw, id]);
  if (!user)
    return (
      <section className="panel state">
        <ShieldCheck size={28} />
        <h1>Your membership, in your control.</h1>
        <p>Sign in to check your subscription and manage renewals securely.</p>
        <Link
          className="button primary"
          to={`/login?next=${encodeURIComponent("/subscription" + (id ? `?subscription=${id}` : ""))}`}
        >
          Sign in to manage subscription
        </Link>
      </section>
    );
  return (
    <OwnedSubscriptions
      key={user.id}
      ownerId={user.id}
      timezone={user.timezone || "UTC"}
      selectedId={id}
      invalidReference={invalidReference && !id}
    />
  );
}

function OwnedSubscriptions({
  ownerId,
  timezone,
  selectedId,
  invalidReference,
}: {
  ownerId: string;
  timezone: string;
  selectedId: string | null;
  invalidReference: boolean;
}) {
  const client = useQueryClient(),
    navigate = useNavigate();
  const [, setParams] = useSearchParams();
  const [page, setPage] = useState(0),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState(""),
    [cooldown, setCooldown] = useState(0),
    [confirming, setConfirming] = useState(false);
  const lock = useRef(false),
    alive = useRef(true),
    selected = useRef(selectedId),
    dialog = useRef<HTMLDialogElement>(null),
    cancelTrigger = useRef<HTMLButtonElement>(null),
    applied = useRef(new Set<string>());
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    selected.current = selectedId;
    setFailure("");
    setConfirming(false);
  }, [selectedId]);
  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setInterval(
      () => setCooldown((value) => Math.max(0, value - 1)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [cooldown]);
  useEffect(() => {
    if (confirming) dialog.current?.showModal();
    else dialog.current?.close();
  }, [confirming]);
  const history = useQuery({
    queryKey: ["subscriptions", ownerId, page],
    queryFn: () =>
      api<SubscriptionPage>(`/billing/subscriptions?page=${page}&size=10`),
    retry: false,
    staleTime: 0,
  });
  const detail = useQuery({
    queryKey: ["subscription", ownerId, selectedId],
    queryFn: () =>
      api<BillingSubscription>(`/billing/subscriptions/${selectedId}`),
    enabled: !!selectedId,
    retry: false,
    staleTime: 0,
  });
  const mine = useQuery({
    queryKey: ["my-learning-plan", ownerId],
    queryFn: () => api<MyLearningPlan>("/plans/me"),
    retry: false,
  });
  const item = detail.data?.id === selectedId ? detail.data : undefined;
  const signature = item
    ? `${item.id}:${item.state}:${item.paidUntil}:${item.accessActive}:${item.cancelAtEnd}`
    : "";
  useEffect(() => {
    if (!signature || applied.current.has(signature)) return;
    applied.current.add(signature);
    void client.invalidateQueries({ queryKey: ["my-learning-plan", ownerId] });
    window.dispatchEvent(
      new CustomEvent("quavik:learning-activity", {
        detail: { path: "/billing/subscriptions" },
      }),
    );
  }, [signature, client, ownerId]);
  function closeConfirmation() {
    if (lock.current) return;
    setConfirming(false);
    cancelTrigger.current?.focus();
  }
  async function act(kind: "reconcile" | "cancel") {
    if (!item || lock.current || (kind === "reconcile" && cooldown > 0)) return;
    const requestId = item.id;
    lock.current = true;
    setBusy(true);
    setFailure("");
    try {
      const result = await api<BillingSubscription>(
        `/billing/subscriptions/${requestId}/${kind}`,
        "POST",
        {},
      );
      if (result.id !== requestId)
        throw new Error(
          "The response did not match this subscription. Refresh saved status before continuing.",
        );
      if (!alive.current || selected.current !== requestId) return;
      client.setQueryData(["subscription", ownerId, requestId], result);
      void client.invalidateQueries({ queryKey: ["subscriptions", ownerId] });
      void client.invalidateQueries({
        queryKey: ["my-learning-plan", ownerId],
      });
      if (kind === "cancel") {
        setConfirming(false);
        cancelTrigger.current?.focus();
      }
    } catch (error) {
      if (alive.current && selected.current === requestId)
        setFailure(
          (error instanceof ApiError && error.status === 401
            ? "Your session expired. Sign in again to manage this subscription."
            : error instanceof Error
              ? error.message
              : "The request could not be confirmed.") +
            " Refresh saved status before retrying; no cancellation or payment is assumed.",
        );
    } finally {
      lock.current = false;
      if (alive.current) {
        setBusy(false);
        if (kind === "reconcile") setCooldown(15);
      }
    }
  }
  const destination = item ? secureCheckoutDestination(item.url) : null;
  const openable =
    item &&
    ["CREATED", "AUTHENTICATED"].includes(item.state) &&
    !item.accessActive &&
    destination;
  const canReviewNew =
    item &&
    ["CANCELLED", "COMPLETED", "EXPIRED", "FAILED"].includes(item.state) &&
    !item.accessActive &&
    mine.data?.subscriptionPurchaseAllowed === true;
  return (
    <div className="qs-page">
      <PageTitle
        eyebrow="YOUR MEMBERSHIP"
        title="Make room for consistent practice."
        description="Track verified payments, check your paid-through date, and control renewal from one place."
      />
      <div className="qs-top-links">
        <Link className="button" to="/pricing">
          Compare plans <ArrowUpRight size={15} />
        </Link>
        <Link to="/billing/return">
          Earlier purchases &amp; AI credit payments
        </Link>
      </div>
      {invalidReference && (
        <p role="alert">
          That subscription reference is invalid. Choose one of your
          subscriptions below.
        </p>
      )}
      {mine.data?.grandfathered && (
        <div className="panel qs-notice">
          <ShieldCheck size={20} />
          <p>
            Your earlier purchase keeps its existing access. A new subscription
            does not replace or erase it.
          </p>
        </div>
      )}
      <div className="qs-layout">
        <section className="panel qs-history" aria-label="Subscription history">
          <h2>Your subscriptions</h2>
          <p className="small muted">
            Only your account’s subscriptions appear here.
          </p>
          {history.isPending ? (
            <Loading />
          ) : history.isError ? (
            <ErrorState
              error={history.error}
              retry={() => void history.refetch()}
            />
          ) : !history.data.items.length ? (
            <div className="qs-empty">
              <CreditCard size={28} />
              <h3>No subscriptions yet</h3>
              <p>
                Start free, or choose a paid plan when it fits your learning
                routine.
              </p>
              <Link to="/pricing">Explore memberships</Link>
            </div>
          ) : (
            <ul className="qs-records">
              {history.data.items.map((record) => (
                <li key={record.id}>
                  <button
                    className={record.id === selectedId ? "selected" : ""}
                    aria-current={record.id === selectedId ? "true" : undefined}
                    disabled={busy}
                    onClick={() => setParams({ subscription: record.id })}
                  >
                    <span>
                      <strong>{record.planName}</strong>
                      <small>
                        {record.termMonths} month
                        {record.termMonths > 1 ? "s" : ""} · {money(record)}
                      </small>
                    </span>
                    <small>{subscriptionStatus(record)}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!!history.data?.total && (
            <nav
              aria-label="Subscription history pages"
              className="qs-pagination"
            >
              <button
                disabled={!page || busy}
                onClick={() => setPage((value) => value - 1)}
              >
                Previous
              </button>
              <span>
                Page {page + 1} of {Math.ceil(history.data.total / 10)}
              </span>
              <button
                disabled={(page + 1) * 10 >= history.data.total || busy}
                onClick={() => setPage((value) => value + 1)}
              >
                Next
              </button>
            </nav>
          )}
        </section>
        <section className="panel qs-detail" aria-label="Subscription details">
          {!selectedId ? (
            <div className="qs-empty">
              <CalendarDays size={30} />
              <h2>Choose a subscription</h2>
              <p>
                Review its original price, payment status, and renewal settings.
              </p>
            </div>
          ) : detail.isPending ? (
            <Loading />
          ) : detail.isError ? (
            <ErrorState
              error={detail.error}
              retry={() => void detail.refetch()}
            />
          ) : (
            item && (
              <>
                <div className="qs-heading">
                  <div>
                    <span className="eyebrow">
                      {item.mode === "TEST"
                        ? "RAZORPAY TEST MODE"
                        : "RAZORPAY SUBSCRIPTION"}
                    </span>
                    <h2>{item.planName}</h2>
                  </div>
                  <span className="tag">{item.termMonths}-month plan</span>
                </div>
                <p className="qs-status" role="status">
                  {subscriptionStatus(item)}
                </p>
                <dl className="qs-facts">
                  <div>
                    <dt>Agreed renewal charge</dt>
                    <dd>
                      {money(item)} every{" "}
                      {item.termMonths === 1
                        ? "month"
                        : `${item.termMonths} months`}
                    </dd>
                  </div>
                  <div>
                    <dt>Paid access until</dt>
                    <dd>{date(item.paidUntil, timezone)}</dd>
                  </div>
                  <div>
                    <dt>Renewal</dt>
                    <dd>
                      {item.cancelAtEnd || item.state === "CANCELLED"
                        ? "Stopped"
                        : item.autoRenews
                          ? "Automatic after authorization"
                          : "Not active"}
                    </dd>
                  </div>
                  <div>
                    <dt>Captured billing cycles</dt>
                    <dd>
                      {item.billedCycles} of {item.totalCycles} maximum
                    </dd>
                  </div>
                </dl>
                <p className="muted small">{item.message}</p>
                {item.state === "FAILED" && (
                  <p className="qs-notice">
                    Razorpay rejected this authorization request. No membership
                    was created. Review the record, then choose a new plan after
                    the payment configuration has been corrected. Retrying the
                    old request cannot create another mandate.
                  </p>
                )}
                {!item.accessActive && (
                  <p className="qs-notice">
                    Authorization alone does not unlock paid access. Quavik
                    checks a captured payment for the correct billing period on
                    the server.
                  </p>
                )}
                {item.mode === "TEST" && (
                  <p className="small">
                    Test configuration: this record does not prove a real
                    customer mandate or bank debit.
                  </p>
                )}
                <div className="qs-actions">
                  <button
                    disabled={busy || detail.isFetching}
                    onClick={() => {
                      setFailure("");
                      void detail.refetch();
                      void history.refetch();
                      void mine.refetch();
                    }}
                  >
                    <RefreshCw size={15} /> Refresh saved status
                  </button>
                  {item.canReconcile && (
                    <button
                      disabled={busy || cooldown > 0}
                      onClick={() => void act("reconcile")}
                    >
                      {busy
                        ? "Checking…"
                        : cooldown
                          ? `Check again in ${cooldown}s`
                          : "Check with Razorpay"}
                    </button>
                  )}
                  {openable && (
                    <a
                      className="button primary"
                      href={destination!}
                      rel="noreferrer"
                    >
                      Open existing authorization <ArrowUpRight size={15} />
                    </a>
                  )}
                  {item.canCancel && (
                    <button
                      ref={cancelTrigger}
                      disabled={busy}
                      onClick={() => {
                        setFailure("");
                        setConfirming(true);
                      }}
                    >
                      {item.accessActive
                        ? "Stop renewal"
                        : "Cancel authorization"}
                    </button>
                  )}
                  {canReviewNew && (
                    <button
                      onClick={() => {
                        clearReviewedSubscriptionCheckout(
                          ownerId,
                          item.mode,
                          item.id,
                        );
                        void navigate("/pricing");
                      }}
                    >
                      Review new plans
                    </button>
                  )}
                </div>
                {openable && (
                  <p className="small muted">
                    After completing Razorpay authorization, return to this page
                    and check the payment status. A browser return never grants
                    access.
                  </p>
                )}
                {failure && !confirming && (
                  <p role="alert" className="error">
                    {failure}
                  </p>
                )}
                <details className="qs-reference">
                  <summary>Record details</summary>
                  <p>
                    Reference: <code>{item.id}</code>
                  </p>
                  <p>Saved {date(item.updatedAt, timezone)}</p>
                  <p>
                    Offer {item.offerId} · version {item.offerVersion}. This
                    authorization keeps its agreed price. Price changes apply to
                    new subscriptions.
                  </p>
                </details>
                <p className="small muted">
                  Cancellation stops future renewals; it is not a refund. Any
                  verified paid period remains available unless the payment is
                  reversed. Changing a plan requires ending the current
                  membership first.
                </p>
              </>
            )
          )}
        </section>
      </div>
      <dialog
        ref={dialog}
        className="qs-confirm panel"
        aria-labelledby="qs-cancel-title"
        onCancel={(event) => {
          event.preventDefault();
          closeConfirmation();
        }}
      >
        <h2 id="qs-cancel-title">
          {item?.accessActive
            ? "Stop future renewals?"
            : "Cancel this authorization?"}
        </h2>
        <p>
          {item?.accessActive
            ? `Your verified access continues until ${date(item.paidUntil, timezone)}. No new renewal should be scheduled after Razorpay confirms cancellation.`
            : "This stops the unstarted authorization immediately. No paid access has been confirmed for this subscription."}
        </p>
        <p>
          Cancellation cannot be undone. You can review a new plan after this
          membership has ended.
        </p>
        {failure && (
          <p role="alert" className="error">
            {failure}
          </p>
        )}
        <div className="qs-actions">
          <button autoFocus disabled={busy} onClick={closeConfirmation}>
            Keep subscription
          </button>
          <button
            className="primary"
            disabled={busy}
            onClick={() => void act("cancel")}
          >
            {busy ? "Confirming cancellation…" : "Confirm cancellation"}
          </button>
        </div>
      </dialog>
    </div>
  );
}
