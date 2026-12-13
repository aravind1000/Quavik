import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import {
  Empty,
  ErrorState,
  Field,
  FormError,
  Loading,
  useSession,
  useSessionDraft,
  useUnsaved,
} from "./ui";
import type {
  SubscriptionOffer,
  SubscriptionPricing,
  SubscriptionTerm,
} from "./subscription-types";
import { subscriptionSavings } from "./subscription-types";
import { formatPlanPrice } from "./pricing";

const ids = [
  "plus-1m",
  "plus-6m",
  "plus-12m",
  "max-1m",
  "max-6m",
  "max-12m",
] as const;
type OfferId = (typeof ids)[number];
type Edit = { expectedVersion: number; prices: Record<OfferId, string> };
function minor(value: string) {
  return /^\d+(?:\.\d{1,2})?$/.test(value)
    ? Math.round(Number(value) * 100)
    : NaN;
}
function validDraft(value: unknown): value is Edit {
  if (!value || typeof value !== "object") return false;
  const item = value as Edit;
  return (
    Number.isInteger(item.expectedVersion) &&
    item.expectedVersion >= 0 &&
    !!item.prices &&
    ids.every((id) => typeof item.prices[id] === "string")
  );
}
const offerLabel = (offer: SubscriptionOffer) =>
  `${offer.planId === "quavik-plus" ? "Plus" : "Max"} · ${offer.termMonths} ${offer.termMonths === 1 ? "month" : "months"}`;
export function AdminPlanPricing() {
  const { user } = useSession();
  return user?.role === "ADMIN" ? (
    <PricingEditor key={user.id} ownerId={user.id} />
  ) : (
    <Empty title="Administrator access required." />
  );
}
function PricingEditor({ ownerId }: { ownerId: string }) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["admin-plan-pricing", ownerId],
    queryFn: () => api<SubscriptionPricing>("/admin/plans"),
    retry: false,
  });
  const [stored, setDraft] = useSessionDraft<Edit | null>(
    "subscription-pricing-edit",
    null,
  );
  const draft = validDraft(stored) ? stored : null;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [saved, setSaved] = useState("");
  const lock = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useUnsaved(Boolean(draft));
  if (query.isPending) return <Loading />;
  if (query.isError)
    return (
      <ErrorState error={query.error} retry={() => void query.refetch()} />
    );
  const offers = query.data?.plans.flatMap((plan) => plan.offers ?? []) ?? [];
  if (
    !query.data ||
    ids.some((id) => offers.filter((offer) => offer.id === id).length !== 1)
  )
    return (
      <p role="alert">
        All six subscription offers must be available before pricing can be
        changed.
      </p>
    );
  const ordered = ids.map((id) => offers.find((offer) => offer.id === id)!);
  const preview = ordered.map((offer) => ({
    ...offer,
    priceMinor: draft
      ? minor(draft.prices[offer.id as OfferId])
      : offer.priceMinor,
  }));
  function previewOffer(offer: SubscriptionOffer) {
    const baseline =
      preview.find(
        (item) => item.planId === offer.planId && item.termMonths === 1,
      )?.priceMinor ?? offer.monthlyBaselineMinor;
    return { ...offer, monthlyBaselineMinor: baseline };
  }
  async function save() {
    if (!draft || lock.current) return;
    setError("");
    setSaved("");
    if (
      preview.some(
        (offer) =>
          !Number.isSafeInteger(offer.priceMinor) ||
          offer.priceMinor < 100 ||
          offer.priceMinor > 100000000,
      )
    ) {
      setError(
        "Enter all six INR prices between ₹1 and ₹10,00,000, with at most two decimal places.",
      );
      return;
    }
    if (
      ([1, 6, 12] as SubscriptionTerm[]).some(
        (term) =>
          preview.find(
            (item) => item.planId === "quavik-max" && item.termMonths === term,
          )!.priceMinor <=
          preview.find(
            (item) => item.planId === "quavik-plus" && item.termMonths === term,
          )!.priceMinor,
      )
    ) {
      setError("Max must cost more than Plus for each matching renewal term.");
      return;
    }
    lock.current = true;
    setBusy(true);
    try {
      const result = await api<SubscriptionPricing>(
        "/admin/plans/pricing",
        "PUT",
        {
          expectedVersion: draft.expectedVersion,
          offers: ids.map((id) => ({
            id,
            priceMinor: minor(draft.prices[id]),
          })),
        },
      );
      if (!alive.current) return;
      client.setQueryData(["admin-plan-pricing", ownerId], result);
      setDraft(null);
      setSaved(
        "Subscription prices saved and audited. Existing mandates keep their original price and renewal term.",
      );
      await client.invalidateQueries({ queryKey: ["learning-plans"] });
      await client.invalidateQueries({ queryKey: ["my-learning-plan"] });
    } catch (failure) {
      if (alive.current)
        setError(
          (failure instanceof Error
            ? failure.message
            : "Pricing could not be saved.") +
            " Your six edited prices are preserved.",
        );
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <section
      className="panel q-subscription-pricing-admin"
      aria-label="Learning plan pricing"
    >
      <div className="section-heading">
        <div>
          <span className="eyebrow">RENEWABLE LEARNING PLANS</span>
          <h2>Subscription pricing</h2>
          <p>
            Free stays free. Set the full INR charge for each renewal term.
            Existing mandates keep their frozen price; these changes apply to
            new mandates only.
          </p>
        </div>
        {!draft && (
          <button
            type="button"
            onClick={() => {
              setError("");
              setSaved("");
              setDraft({
                expectedVersion: query.data!.version,
                prices: Object.fromEntries(
                  ordered.map((offer) => [
                    offer.id,
                    (offer.priceMinor / 100).toFixed(2),
                  ]),
                ) as Edit["prices"],
              });
            }}
          >
            Edit subscription prices
          </button>
        )}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="q-subscription-price-grid">
          {preview.map((offer) => (
            <article className="panel" key={offer.id}>
              <h3>{offerLabel(offer)}</h3>
              {draft ? (
                <Field label={`${offerLabel(offer)} total price (INR)`}>
                  <input
                    inputMode="decimal"
                    required
                    disabled={busy}
                    value={draft.prices[offer.id as OfferId]}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        prices: {
                          ...draft.prices,
                          [offer.id]: event.target.value,
                        },
                      })
                    }
                  />
                </Field>
              ) : (
                <strong>
                  {formatPlanPrice(offer.priceMinor, offer.currency)}
                </strong>
              )}
              <p>
                Total charged every {offer.termMonths}{" "}
                {offer.termMonths === 1 ? "month" : "months"}.
              </p>
              <small>
                {formatPlanPrice(
                  Math.round(offer.priceMinor / offer.termMonths),
                  offer.currency,
                )}
                /month equivalent
                {subscriptionSavings(previewOffer(offer)) > 0 &&
                  ` · ${subscriptionSavings(previewOffer(offer))}% less than ${offer.termMonths} monthly payments`}
              </small>
            </article>
          ))}
        </div>
        {draft && (
          <>
            {query.data.version !== draft.expectedVersion && (
              <div className="q-pricing-alert" role="alert">
                <p>
                  Another administrator saved a newer version. Review the
                  current server prices before accepting that version for your
                  edits.
                </p>
                <ul>
                  {ordered.map((offer) => (
                    <li key={offer.id}>
                      {offerLabel(offer)}:{" "}
                      {formatPlanPrice(offer.priceMinor, offer.currency)}
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    setDraft({ ...draft, expectedVersion: query.data!.version })
                  }
                >
                  Use current version and keep my edits
                </button>
              </div>
            )}
            <div className="action-row">
              <button type="submit" className="primary" disabled={busy}>
                {busy ? "Saving prices…" : "Save subscription prices"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm("Discard these unsaved subscription prices?")
                  ) {
                    setDraft(null);
                    setError("");
                  }
                }}
              >
                Cancel editing prices
              </button>
              {error && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void query.refetch()}
                >
                  Reload server prices
                </button>
              )}
            </div>
          </>
        )}
      </form>
      <FormError message={error} />
      {saved && <p role="status">{saved}</p>}
      <p className="muted small">
        Savings compare the term total with the current one-month charge
        multiplied by the term length. There is no immediate paid-tier upgrade
        or proration. AI interview credits remain separate.
      </p>
    </section>
  );
}
