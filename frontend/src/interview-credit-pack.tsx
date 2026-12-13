import { Link } from "react-router-dom";
import { Clock3, Ticket } from "lucide-react";
import { useInterviewCreditCheckout } from "./interview-credit-checkout";
import type { StudioCreditPack } from "./interview-studio-types";

export function creditMoney(minor: number, currency: string) {
  if (!Number.isFinite(minor) || minor < 0 || !/^[A-Z]{3}$/.test(currency))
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
export function CreditPack({
  ownerId,
  pack,
  navigate,
  baselineRate,
  featured = false,
}: {
  ownerId: string;
  pack: StudioCreditPack;
  navigate: (url: string) => void;
  baselineRate?: number;
  featured?: boolean;
}) {
  const checkout = useInterviewCreditCheckout(ownerId, pack, navigate);
  const valid =
    Number.isSafeInteger(pack.priceMinor) &&
    pack.priceMinor > 0 &&
    Number.isSafeInteger(pack.creditSeconds) &&
    pack.creditSeconds > 0 &&
    Number.isFinite(pack.credits) &&
    pack.credits > 0 &&
    pack.creditSeconds === pack.credits * 60 &&
    /^[A-Z]{3}$/.test(pack.currency);
  const rate = valid ? pack.priceMinor / pack.credits : NaN;
  const saving =
    baselineRate && valid
      ? Math.max(0, Math.floor((1 - rate / baselineRate) * 100))
      : 0;
  return (
    <article
      className={`is-credit-offer ${featured ? "is-credit-offer-featured" : ""}`}
      aria-label={pack.title}
    >
      <div className="is-credit-offer-top">
        <span className="badge">{pack.mode} · one-time pack</span>
        {featured && <span>Practice bundle</span>}
      </div>
      <h3>{pack.title}</h3>
      <p className="is-credit-offer-description">{pack.description}</p>
      <div className="is-credit-offer-amount">
        <strong>{pack.credits}</strong>
        <span>
          active minutes
          <br />
          interview credits
        </span>
      </div>
      <div className="is-credit-offer-price">
        <strong>{creditMoney(pack.priceMinor, pack.currency)}</strong>
        <span>total · no subscription</span>
      </div>
      <p className="is-small">
        {valid
          ? `${creditMoney(rate, pack.currency)} per active minute`
          : "This pack needs a valid server quote before checkout."}
      </p>
      {saving > 0 && (
        <p className="is-credit-saving">
          Save {saving}% vs the smallest {pack.currency} pack
        </p>
      )}
      <ul className="is-credit-offer-benefits">
        <li>
          <Clock3 size={14} />
          One credit = one active interview minute
        </li>
        <li>Unused reserved time returns to your balance</li>
        <li>Code, whiteboard and feedback included in the round budget</li>
        <li>Purchased credits do not expire</li>
      </ul>
      {checkout.mismatch && (
        <p className="is-notice">
          An earlier checkout has a different or incomplete saved quote. Recover
          it to review the original payment; the current card cannot reopen an
          older price silently.
        </p>
      )}
      <button
        type="button"
        className={featured ? "primary" : ""}
        disabled={
          !valid ||
          checkout.busy ||
          checkout.opening ||
          checkout.changed ||
          !pack.paymentAvailable
        }
        onClick={() => void checkout.checkout()}
      >
        <Ticket size={14} />
        {checkout.opening
          ? "Opening checkout…"
          : checkout.busy
            ? "Preparing payment…"
            : checkout.pending
              ? checkout.mismatch && !checkout.changed
                ? "Recover saved credit checkout"
                : "Resume same credit checkout"
              : `Buy ${pack.mode.toLowerCase()} credit pack`}
      </button>
      {checkout.changed && (
        <button
          type="button"
          disabled={checkout.busy}
          onClick={checkout.reviewUpdated}
        >
          I reviewed the updated pack
        </button>
      )}
      {!pack.paymentAvailable && (
        <p className="is-small">
          Checkout unavailable. No payment or credits will be recorded.
        </p>
      )}
      {checkout.error && (
        <p role="alert" className="is-error">
          {checkout.error}
        </p>
      )}
      {checkout.notice && (
        <p role="status" className="is-notice">
          {checkout.notice}
        </p>
      )}
      {checkout.pending && (
        <Link
          to={
            checkout.pending.orderId
              ? `/billing/return?order=${encodeURIComponent(checkout.pending.orderId)}`
              : "/billing/return"
          }
        >
          Check credit payment status
        </Link>
      )}
    </article>
  );
}
