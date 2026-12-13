import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Check,
  ChevronDown,
  CreditCard,
  Info,
  LoaderCircle,
  Sparkles,
  X,
} from "lucide-react";
import { CampaignCards } from "./site-content";
import { api } from "./api";
import { authContinuation } from "./auth-return";
import type { LearningPlan, MyLearningPlan, PlanCatalogue } from "./plan-types";
import { ErrorState, FormError, Loading, useSession } from "./ui";
import {
  sameSubscriptionQuote,
  useSubscriptionCheckout,
} from "./subscription-checkout";
import {
  subscriptionSavings,
  type SubscriptionOffer,
  type SubscriptionTerm,
} from "./subscription-types";
import "./pricing.css";
export { secureCheckoutDestination } from "./billing-types";

export function formatPlanPrice(minor: number, currency: string) {
  if (!Number.isSafeInteger(minor) || minor < 0 || !/^[A-Z]{3}$/.test(currency))
    return "Price unavailable";
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      minimumFractionDigits: minor % 100 ? 2 : 0,
      maximumFractionDigits: 2,
    }).format(minor / 100);
  } catch {
    return "Price unavailable";
  }
}
type Feature = { label: string; included: boolean; detail?: string };
function features(plan: LearningPlan): { main: Feature[]; extra: Feature[] } {
  return {
    main: [
      {
        label: "DSA, SQL & aptitude practice",
        included: true,
        detail: "Published free exercises",
      },
      { label: "Roadmaps & study planner", included: true },
      { label: "Private notes & collections", included: true },
      { label: "The Last Seat incident lab", included: true },
      {
        label: "All five incident labs & reviewed fixes",
        included: plan.incidentAccess === "ALL",
      },
      { label: "Company DSA & SQL collections", included: plan.companyAccess },
      {
        label: "Focus sessions",
        included: true,
        detail: `${plan.focus.maxStartsPerDay} starts per day · up to ${plan.focus.maxMinutes} minutes each`,
      },
      {
        label: "Focus trends & history",
        included: true,
        detail: `${plan.focus.historyDays}-day view`,
      },
      { label: "Focus CSV export", included: plan.focus.exportAllowed },
      {
        label: "Saved focus routines",
        included: plan.focus.routinesAllowed,
        detail: plan.focus.routinesAllowed
          ? `Up to ${plan.focus.maxRoutines} routines`
          : undefined,
      },
    ],
    extra: [
      {
        label: "Local incident starter projects",
        included: true,
        detail:
          plan.incidentAccess === "ALL"
            ? "All five incidents"
            : "First incident",
      },
      {
        label: "Incident follow-up scenarios",
        included: true,
        detail:
          plan.incidentAccess === "ALL"
            ? "All five incidents"
            : "First incident",
      },
      {
        label: "Gemini Interview Studio",
        included: true,
        detail: "AI credits purchased separately",
      },
      { label: "Focus goals, breaks & reflections", included: true },
    ],
  };
}
function FeatureList({ items }: { items: Feature[] }) {
  return (
    <ul className="q-price-features">
      {items.map(({ label, included, detail }) => (
        <li key={label} className={included ? "is-included" : "is-excluded"}>
          <span aria-hidden="true">
            {included ? <Check size={14} /> : <X size={14} />}
          </span>
          <span className="sr-only">
            {included ? "Included: " : "Not included: "}
          </span>
          <span>
            {label}
            {detail && <small>{detail}</small>}
          </span>
        </li>
      ))}
    </ul>
  );
}
const terms: SubscriptionTerm[] = [1, 6, 12];
function readTerm(): SubscriptionTerm {
  try {
    const value = Number(sessionStorage.getItem("quavik-pricing-term"));
    if (terms.includes(value as SubscriptionTerm))
      return value as SubscriptionTerm;
  } catch {
    /* The selected term can stay in memory. */
  }
  return 12;
}
const termLabel = (term: SubscriptionTerm) =>
  `${term} ${term === 1 ? "month" : "months"}`;
function currentOffer(plan: LearningPlan, term: SubscriptionTerm) {
  return plan.offers?.find((offer) => offer.termMonths === term);
}
function validOffer(
  offer: SubscriptionOffer | undefined,
  plan: LearningPlan,
  term: SubscriptionTerm,
): offer is SubscriptionOffer {
  return (
    !!offer &&
    offer.planId === plan.id &&
    offer.termMonths === term &&
    offer.autoRenew === true &&
    Number.isSafeInteger(offer.priceMinor) &&
    offer.priceMinor > 0 &&
    /^[A-Z]{3}$/.test(offer.currency) &&
    Number.isSafeInteger(offer.editVersion) &&
    offer.editVersion >= 0
  );
}
function completeCatalogue(data: PlanCatalogue) {
  return (
    ["free", "quavik-plus", "quavik-max"].every(
      (id) => data.plans.filter((plan) => plan.id === id).length === 1,
    ) &&
    data.plans.length === 3 &&
    data.plans
      .filter((plan) => plan.id !== "free")
      .every((plan) =>
        terms.every((term) => validOffer(currentOffer(plan, term), plan, term)),
      )
  );
}
function isBestValue(data: PlanCatalogue, term: SubscriptionTerm) {
  const paid = data.plans.filter((plan) => plan.id !== "free");
  return (
    paid.length === 2 &&
    paid.every((plan) => {
      const offer = currentOffer(plan, term);
      if (!offer) return false;
      return terms
        .filter((other) => other !== term)
        .every((other) => {
          const alternative = currentOffer(plan, other);
          return (
            !!alternative &&
            offer.priceMinor / term < alternative.priceMinor / other
          );
        });
    })
  );
}
type CheckoutAction = ReturnType<typeof useSubscriptionCheckout>;
type PlanCardProps = {
  plan: LearningPlan;
  term: SubscriptionTerm;
  catalogue: PlanCatalogue;
  mine?: MyLearningPlan;
  checkingAccess: boolean;
  accessFailed: boolean;
  expanded: boolean;
  action: CheckoutAction;
};
function PlanCard({
  plan,
  term,
  catalogue,
  mine,
  checkingAccess,
  accessFailed,
  expanded,
  action,
}: PlanCardProps) {
  const { user } = useSession();
  const [acknowledged, setAcknowledged] = useState(false);
  const title = useId(),
    paid = plan.id !== "free",
    offer = currentOffer(plan, term),
    lists = features(plan);
  const current = mine?.planId === plan.id,
    covered = mine?.planId === "quavik-max" && plan.id === "quavik-plus";
  const legacy =
    mine?.grandfathered === true ||
    (!!mine && mine.planId !== "free" && !mine.currentSubscription);
  const existing =
    mine?.subscriptionPurchaseAllowed === false ||
    Boolean(mine?.currentSubscription) ||
    (legacy && (current || covered));
  const quoteMismatch = !!(
    paid &&
    offer &&
    action.pending &&
    !sameSubscriptionQuote(action.pending, offer)
  );
  const unavailable =
    !catalogue.paymentAvailable ||
    !offer ||
    (paid && !validOffer(offer, plan, term));
  const amount = paid ? offer?.priceMinor : 0,
    currency = paid ? offer?.currency : plan.currency;
  return (
    <article
      id={
        plan.id === "free" ? "free" : plan.id === "quavik-plus" ? "plus" : "max"
      }
      aria-labelledby={title}
      className={`q-plan-card ${plan.featured ? "q-plan-featured" : ""}`}
    >
      <span
        id={
          plan.id === "quavik-max"
            ? "company-pass"
            : plan.id === "quavik-plus"
              ? "incident-pack"
              : undefined
        }
        aria-hidden="true"
      />
      {plan.featured && (
        <div className="q-plan-ribbon">
          <Sparkles size={12} />
          Focused preparation
        </div>
      )}
      <div className="q-plan-body">
        <header>
          <span className="q-plan-mark" aria-hidden="true">
            {plan.id === "free"
              ? "01"
              : plan.id === "quavik-plus"
                ? "02"
                : "03"}
          </span>
          <h2 id={title}>{plan.name}</h2>
          <p>{plan.description}</p>
        </header>
        <div className="q-plan-term">
          {paid ? "Auto-renewing subscription" : "Free forever"}
          <span>
            {paid ? `Renews every ${termLabel(term)}` : "No payment needed"}
          </span>
        </div>
        <div className="q-plan-price-block">
          <strong className="q-plan-price">
            {amount !== undefined && currency
              ? formatPlanPrice(amount, currency)
              : "Price unavailable"}
          </strong>
          <span>
            {paid
              ? `Total billed every ${termLabel(term)}`
              : "Free learning access"}
          </span>
          {paid && offer && (
            <>
              <small>
                Equivalent to{" "}
                {formatPlanPrice(
                  Math.round(offer.priceMinor / term),
                  offer.currency,
                )}
                /month
              </small>
              {subscriptionSavings(offer) > 0 && (
                <span className="q-plan-saving">
                  Save {subscriptionSavings(offer)}% vs {term} monthly payments
                </span>
              )}
            </>
          )}
        </div>
        {paid && user && !existing && offer && !unavailable && (
          <label className="q-plan-consent">
            <input
              type="checkbox"
              checked={acknowledged}
              disabled={
                checkingAccess || accessFailed || action.busy || action.opening
              }
              onChange={(event) => setAcknowledged(event.target.checked)}
            />
            <span>
              I agree to recurring charges for {plan.name}:{" "}
              <strong>
                {formatPlanPrice(offer.priceMinor, offer.currency)} every{" "}
                {termLabel(term)}
              </strong>
              , until I cancel renewal.
            </span>
          </label>
        )}
        {!paid ? (
          <Link className="button q-plan-cta" to={user ? "/prep" : "/register"}>
            {current ? "Your free learning" : "Start for free"}
            <ArrowRight size={14} />
          </Link>
        ) : user && existing ? (
          <Link className="button q-plan-cta q-plan-owned" to="/subscription">
            <Check size={14} />
            {current || covered
              ? "Manage your current access"
              : "Manage existing subscription"}
          </Link>
        ) : !user ? (
          <Link
            className={`button q-plan-cta ${plan.featured ? "primary" : ""}`}
            to={authContinuation(
              "/login",
              `/pricing#${plan.id === "quavik-plus" ? "plus" : "max"}`,
            )}
          >
            Choose {plan.name}
            <ArrowRight size={14} />
          </Link>
        ) : (
          <button
            className={`q-plan-cta ${plan.featured ? "primary" : ""}`}
            type="button"
            disabled={
              checkingAccess ||
              accessFailed ||
              unavailable ||
              action.busy ||
              action.opening ||
              action.rejected ||
              action.requiresStatusReview ||
              quoteMismatch ||
              !acknowledged
            }
            onClick={() => {
              if (offer) void action.checkout(offer);
            }}
          >
            {action.busy || action.opening ? (
              <LoaderCircle size={14} className="spin" />
            ) : (
              <CreditCard size={14} />
            )}
            {action.opening
              ? "Opening secure checkout…"
              : action.busy
                ? "Preparing subscription…"
                : checkingAccess
                  ? "Checking your plan…"
                  : accessFailed
                    ? "Refresh access before checkout"
                    : unavailable
                      ? "Subscriptions unavailable"
                      : action.requiresStatusReview
                        ? "Review rejected subscription"
                        : quoteMismatch
                          ? "Review saved subscription first"
                          : action.pending && action.error
                            ? "Retry same subscription request"
                            : `Subscribe to ${plan.name}`}
          </button>
        )}
        {paid && (
          <p className="q-plan-renewal">
            Billed in full each {termLabel(term)}. Cancel renewal before the
            next charge. AI interview credits are separate.
          </p>
        )}
        {paid && legacy && !existing && (
          <p className="q-plan-card-note">
            Your existing Plus benefits stay intact. Max adds its listed
            benefits during paid subscription periods; this is a separate
            recurring mandate.
          </p>
        )}
        <div className="q-plan-divider" />
        <FeatureList items={lists.main} />
        <section
          id={`pricing-extra-${plan.id}`}
          aria-label={`More ${plan.name} features`}
          hidden={!expanded}
          inert={!expanded || undefined}
        >
          <FeatureList items={lists.extra} />
        </section>
        {paid && (
          <p className="q-plan-card-note">
            Hosted code verification requires an available trusted runner.
          </p>
        )}
      </div>
    </article>
  );
}
function PricingPlans({
  catalogue,
  mine,
  checkingAccess,
  accessFailed,
  expanded,
  navigate,
  reviewPrices,
}: {
  catalogue: PlanCatalogue;
  mine?: MyLearningPlan;
  checkingAccess: boolean;
  accessFailed: boolean;
  expanded: boolean;
  navigate: (url: string) => void;
  reviewPrices: () => Promise<unknown>;
}) {
  const { user } = useSession();
  const [term, setTerm] = useState<SubscriptionTerm>(readTerm);
  const action = useSubscriptionCheckout(
    user?.id,
    catalogue.paymentMode,
    navigate,
  );
  const [reviewing, setReviewing] = useState(false),
    [reviewError, setReviewError] = useState("");
  const pendingOffer = catalogue.plans
    .flatMap((plan) => plan.offers ?? [])
    .find((offer) => offer.id === action.pending?.offerId);
  const mismatched =
    !!action.pending &&
    (!pendingOffer ||
      !sameSubscriptionQuote(action.pending, pendingOffer) ||
      action.pending.termMonths !== term);
  async function reviewQuote() {
    if (reviewing) return;
    setReviewing(true);
    setReviewError("");
    try {
      await reviewPrices();
      action.reviewUpdatedPrice();
    } catch {
      setReviewError(
        "The latest subscription prices could not be loaded. Your original payment request is retained.",
      );
    } finally {
      setReviewing(false);
    }
  }
  function choose(value: SubscriptionTerm) {
    setTerm(value);
    try {
      sessionStorage.setItem("quavik-pricing-term", String(value));
    } catch {
      /* The visible term is still explicit. */
    }
  }
  return (
    <>
      <fieldset className="q-pricing-duration">
        <legend>Subscription duration</legend>
        <div role="group" aria-label="Subscription duration">
          {terms.map((value) => {
            const savings = Math.max(
              0,
              ...catalogue.plans.flatMap(
                (plan) =>
                  plan.offers
                    ?.filter((offer) => offer.termMonths === value)
                    .map(subscriptionSavings) ?? [],
              ),
            );
            return (
              <button
                type="button"
                key={value}
                aria-label={termLabel(value)}
                aria-pressed={term === value}
                onClick={() => choose(value)}
                onKeyDown={(event) => {
                  const index = terms.indexOf(value);
                  const next =
                    event.key === "ArrowRight"
                      ? terms[(index + 1) % terms.length]
                      : event.key === "ArrowLeft"
                        ? terms[(index + terms.length - 1) % terms.length]
                        : event.key === "Home"
                          ? terms[0]
                          : event.key === "End"
                            ? terms[2]
                            : undefined;
                  if (next !== undefined) {
                    event.preventDefault();
                    choose(next);
                    const buttons =
                      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                        "button",
                      );
                    buttons?.[terms.indexOf(next)]?.focus();
                  }
                }}
              >
                <span>{termLabel(value)}</span>
                <small>
                  {isBestValue(catalogue, value)
                    ? "Best value"
                    : value === 1
                      ? "Flexible"
                      : savings > 0
                        ? `Save up to ${savings}%`
                        : "Renew each term"}
                </small>
              </button>
            );
          })}
        </div>
        <p>
          Paid plans renew automatically. The full selected-term charge is shown
          below.
        </p>
      </fieldset>
      {mine?.currentSubscription && (
        <p className="q-pricing-legacy">
          <Info size={14} />
          You already have a subscription or pending mandate. Manage it before
          choosing another plan. Changing tier or term requires cancelling
          renewal and waiting until the paid period ends; there is no immediate
          upgrade or proration.
        </p>
      )}
      {(mine?.grandfathered ||
        (mine && mine.planId !== "free" && !mine.currentSubscription)) && (
        <p className="q-pricing-legacy">
          <Info size={14} />
          Your earlier one-time plan keeps its existing benefits. You do not
          need a recurring subscription for the same or lesser access.{" "}
          <Link to="/subscription">Review existing access</Link>
        </p>
      )}
      {mine?.ownedProductIds.some((id) =>
        ["incident-pack", "company-pass"].includes(id),
      ) &&
        !mine.grandfathered && (
          <p className="q-pricing-legacy">
            <Info size={14} />
            Your earlier passes remain active. They are preserved separately
            from any subscription.
          </p>
        )}
      {action.pending &&
        (mismatched || action.error || action.requiresStatusReview) && (
          <div className="q-pricing-alert" role="status">
            {action.requiresStatusReview && (
              <p>
                This subscription request was rejected. Review its saved status
                and resolve the provider issue before authorizing a new mandate.
              </p>
            )}
            <p>
              Your saved request is for{" "}
              {action.pending.offerId.startsWith("plus")
                ? "Quavik Plus"
                : "Quavik Max"}
              :{" "}
              {formatPlanPrice(
                action.pending.amountMinor,
                action.pending.currency,
              )}{" "}
              every {termLabel(action.pending.termMonths)}. Review it before
              authorizing a different price or term.
            </p>
            {action.pending.subscriptionId ? (
              <Link
                to={`/subscription?subscription=${encodeURIComponent(action.pending.subscriptionId)}`}
              >
                Review subscription status
              </Link>
            ) : (
              <>
                <Link to="/subscription">Review subscription history</Link>
                {pendingOffer && !action.rejected && (
                  <button
                    type="button"
                    disabled={action.busy}
                    onClick={() => void action.inspectSavedQuote(pendingOffer)}
                  >
                    Check saved subscription request
                  </button>
                )}
              </>
            )}
          </div>
        )}
      {action.error && (
        <div className="q-plan-checkout-error">
          <FormError message={action.error} />
          <p>
            Retry reuses the same request. Returning from checkout never
            activates access; the server must verify the subscription payment.
          </p>
        </div>
      )}
      {action.rejected && (
        <button
          type="button"
          className="q-pricing-compare"
          disabled={reviewing}
          onClick={() => void reviewQuote()}
        >
          {reviewing
            ? "Loading updated prices…"
            : "Review updated subscription prices"}
        </button>
      )}
      <FormError message={reviewError} />
      <div className="q-pricing-cards">
        {catalogue.plans.map((plan) => (
          <PlanCard
            key={`${plan.id}:${term}:${currentOffer(plan, term)?.editVersion}:${currentOffer(plan, term)?.priceMinor}:${currentOffer(plan, term)?.currency}`}
            plan={plan}
            term={term}
            catalogue={catalogue}
            mine={mine}
            checkingAccess={checkingAccess}
            accessFailed={accessFailed}
            expanded={expanded}
            action={action}
          />
        ))}
      </div>
      {action.pending?.subscriptionId && !mismatched && !action.error && (
        <p className="q-pricing-mode">
          <Link
            to={`/subscription?subscription=${encodeURIComponent(action.pending.subscriptionId)}`}
          >
            Return to Quavik to review subscription status
          </Link>
        </p>
      )}
    </>
  );
}
export function PricingPage({
  navigateToCheckout = (url: string) => window.location.assign(url),
}: { navigateToCheckout?: (url: string) => void } = {}) {
  const { user } = useSession();
  const [expanded, setExpanded] = useState(false);
  const catalogue = useQuery({
    queryKey: ["learning-plans"],
    queryFn: () => api<PlanCatalogue>("/plans"),
    retry: false,
  });
  const mine = useQuery({
    queryKey: ["my-learning-plan", user?.id],
    queryFn: () => api<MyLearningPlan>("/plans/me"),
    enabled: Boolean(user),
    retry: false,
  });
  return (
    <div className="q-pricing">
      <CampaignCards placement="PRICING" />
      <header className="q-pricing-heading">
        <span className="q-pricing-kicker">QUAVIK PLANS</span>
        <h1>
          A clear plan.
          <br />A little more momentum.
        </h1>
        <p>
          Start with the fundamentals. Choose the renewal period that fits your
          preparation.
        </p>
      </header>
      {catalogue.isPending ? (
        <Loading />
      ) : catalogue.isError ? (
        <ErrorState
          error={catalogue.error}
          retry={() => void catalogue.refetch()}
        />
      ) : !completeCatalogue(catalogue.data) ? (
        <div className="q-pricing-alert" role="alert">
          The subscription catalogue is incomplete. Checkout is unavailable
          until current offers can be loaded.{" "}
          <Link to="/prep">Continue free learning</Link>
        </div>
      ) : (
        <>
          {user && mine.isError && (
            <div className="q-pricing-alert">
              <ErrorState
                error={mine.error}
                retry={() => void mine.refetch()}
              />
              <p>
                Your existing access could not be checked. Paid checkout is
                paused to avoid duplicate mandates.
              </p>
            </div>
          )}
          <PricingPlans
            key={`${user?.id ?? "visitor"}:${catalogue.data.paymentMode}`}
            catalogue={catalogue.data}
            mine={mine.data}
            checkingAccess={Boolean(user) && mine.isPending}
            accessFailed={
              Boolean(user) &&
              (mine.isError ||
                (!!mine.data &&
                  typeof mine.data.subscriptionPurchaseAllowed !== "boolean"))
            }
            expanded={expanded}
            navigate={navigateToCheckout}
            reviewPrices={async () => {
              await catalogue.refetch({ throwOnError: true });
              if (user) await mine.refetch({ throwOnError: true });
            }}
          />
          <button
            type="button"
            className="q-pricing-compare"
            aria-expanded={expanded}
            aria-controls="pricing-extra-free pricing-extra-quavik-plus pricing-extra-quavik-max"
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? "View less" : "Compare all features"}
            <ChevronDown size={14} />
          </button>
          <div className="q-pricing-mode" role="status">
            <Info size={15} />
            <p>
              {catalogue.data.paymentAvailable
                ? catalogue.data.paymentMode === "TEST"
                  ? "Razorpay TEST subscriptions. Test payments do not create live-mode access."
                  : "LIVE Razorpay subscriptions. Paid access follows server-verified subscription payments."
                : catalogue.data.paymentUnavailableReason ||
                  "Subscription checkout is not configured. Free learning remains available; no payment or access change is assumed."}
            </p>
          </div>
          <footer className="q-pricing-footnotes">
            <p>{catalogue.data.pricingNote}</p>
            <p>
              Focus limits use your profile’s local date. An eight-hour
              recorded-time cap applies to all plans. Finishing a timer records
              study time; it does not prove attention or mastery.
            </p>
            <div>
              <Link to="/interview?studio=credits">
                Review AI credit options
                <ArrowRight size={12} />
              </Link>
              {user && (
                <>
                  <Link to="/subscription">
                    Manage subscription
                    <ArrowRight size={12} />
                  </Link>
                  <Link to="/billing/return">
                    Earlier payment history
                    <ArrowRight size={12} />
                  </Link>
                </>
              )}
            </div>
          </footer>
        </>
      )}
    </div>
  );
}
