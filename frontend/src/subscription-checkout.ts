import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "./api";
import { secureCheckoutDestination, type PaymentMode } from "./billing-types";
import {
  isSubscriptionId,
  type BillingSubscription,
  type SubscriptionOffer,
  type SubscriptionTerm,
} from "./subscription-types";

export interface PendingSubscriptionCheckout {
  clientRequestId: string;
  subscriptionId?: string;
  offerId: string;
  expectedVersion: number;
  termMonths: SubscriptionTerm;
  amountMinor: number;
  currency: string;
  definitiveFailure?: boolean;
}
const storageKey = (owner: string, mode: PaymentMode) =>
  `quavik-subscription-checkout:${owner}:${mode}`;
function readPending(key: string): PendingSubscriptionCheckout | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw || raw.length > 1200) return null;
    const value = JSON.parse(raw) as PendingSubscriptionCheckout;
    if (
      value &&
      isSubscriptionId(value.clientRequestId) &&
      /^(plus|max)-(1|6|12)m$/.test(value.offerId) &&
      Number.isSafeInteger(value.expectedVersion) &&
      value.expectedVersion >= 0 &&
      [1, 6, 12].includes(value.termMonths) &&
      Number.isSafeInteger(value.amountMinor) &&
      value.amountMinor > 0 &&
      /^[A-Z]{3}$/.test(value.currency) &&
      (!value.subscriptionId || isSubscriptionId(value.subscriptionId))
    )
      return value;
  } catch {
    /* A blocked or malformed browser draft is never payment proof. */
  }
  return null;
}
/** Call only after an owned server record was reviewed and the learner explicitly chooses a new mandate. */
export function clearReviewedSubscriptionCheckout(
  ownerId: string,
  mode: PaymentMode,
  subscriptionId: string,
): boolean {
  const key = storageKey(ownerId, mode),
    pending = readPending(key);
  if (
    !isSubscriptionId(subscriptionId) ||
    pending?.subscriptionId !== subscriptionId
  )
    return false;
  try {
    sessionStorage.removeItem(key);
    window.dispatchEvent(
      new CustomEvent("quavik:subscription-checkout-reviewed", {
        detail: { key },
      }),
    );
    return true;
  } catch {
    return false;
  }
}
export function sameSubscriptionQuote(
  pending: PendingSubscriptionCheckout,
  offer: SubscriptionOffer,
): boolean {
  return (
    pending.offerId === offer.id &&
    pending.expectedVersion === offer.editVersion &&
    pending.termMonths === offer.termMonths &&
    pending.amountMinor === offer.priceMinor &&
    pending.currency === offer.currency
  );
}
/** One owner/mode request spans both plan cards, preventing an unknown request from being silently replaced. */
export function useSubscriptionCheckout(
  ownerId: string | undefined,
  mode: PaymentMode,
  navigate: (url: string) => void,
) {
  const key = storageKey(ownerId ?? "visitor", mode);
  const [stored, setStored] = useState(() => ({
    key,
    value: ownerId ? readPending(key) : null,
  }));
  const pending =
    stored.key === key ? stored.value : ownerId ? readPending(key) : null;
  const [status, setStatus] = useState({
    key,
    busy: false,
    opening: false,
    error: "",
    rejected: false,
  });
  const state =
    status.key === key
      ? status
      : { key, busy: false, opening: false, error: "", rejected: false };
  const requiresStatusReview = pending?.definitiveFailure === true;
  const currentKey = useRef(key),
    alive = useRef(true),
    lock = useRef(false);
  currentKey.current = key;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    function reviewed(event: Event) {
      if ((event as CustomEvent<{ key?: string }>).detail?.key !== key) return;
      setStored({ key, value: ownerId ? readPending(key) : null });
      setStatus({
        key,
        busy: false,
        opening: false,
        error: "",
        rejected: false,
      });
    }
    window.addEventListener("quavik:subscription-checkout-reviewed", reviewed);
    return () =>
      window.removeEventListener(
        "quavik:subscription-checkout-reviewed",
        reviewed,
      );
  }, [key, ownerId]);
  function remember(value: PendingSubscriptionCheckout | null) {
    setStored({ key, value });
    try {
      if (value) sessionStorage.setItem(key, JSON.stringify(value));
      else sessionStorage.removeItem(key);
    } catch {
      /* Memory retains the same request when storage is unavailable. */
    }
  }
  function update(patch: Partial<typeof status>) {
    setStatus((previous) => ({
      ...(previous.key === key
        ? previous
        : { key, busy: false, opening: false, error: "", rejected: false }),
      ...patch,
      key,
    }));
  }
  async function checkout(offer: SubscriptionOffer, inspectOnly = false) {
    if (
      !ownerId ||
      lock.current ||
      state.opening ||
      state.rejected ||
      requiresStatusReview
    )
      return;
    if (pending && !sameSubscriptionQuote(pending, offer) && !inspectOnly)
      return;
    if (inspectOnly && (!pending || pending.subscriptionId)) return;
    const request = pending ?? {
      clientRequestId: crypto.randomUUID(),
      offerId: offer.id,
      expectedVersion: offer.editVersion,
      termMonths: offer.termMonths,
      amountMinor: offer.priceMinor,
      currency: offer.currency,
    };
    const requestKey = key;
    remember(request);
    lock.current = true;
    update({ busy: true, error: "" });
    try {
      const result = await api<BillingSubscription>(
        "/billing/subscriptions",
        "POST",
        {
          offerId: request.offerId,
          expectedVersion: request.expectedVersion,
          clientRequestId: request.clientRequestId,
        },
      );
      if (!alive.current || currentKey.current !== requestKey) return;
      if (isSubscriptionId(result.id))
        remember({ ...request, subscriptionId: result.id });
      if (
        !isSubscriptionId(result.id) ||
        result.provider !== "RAZORPAY" ||
        result.clientRequestId !== request.clientRequestId
      )
        throw new Error(
          "The subscription response could not be verified. Review your subscription history before trying again; no access is assumed.",
        );
      if (result.mode !== mode)
        throw new Error(
          "Payment mode changed. Review your subscription status and reload pricing before continuing.",
        );
      if (
        result.offerId !== request.offerId ||
        result.offerVersion !== request.expectedVersion ||
        result.termMonths !== request.termMonths ||
        result.amountMinor !== request.amountMinor ||
        result.currency !== request.currency
      )
        throw new Error(
          "The saved subscription has a different amount or renewal term. Review its original details before authorizing a payment.",
        );
      if (result.state === "FAILED") {
        remember({
          ...request,
          subscriptionId: result.id,
          definitiveFailure: true,
        });
        throw new Error(
          result.message ||
            "The provider rejected this subscription request. Review its status and resolve the provider issue before authorizing a new mandate.",
        );
      }
      if (inspectOnly) {
        update({
          error:
            "Your earlier subscription request was recovered. Review its original amount and status before opening or replacing it.",
        });
        return;
      }
      const destination = secureCheckoutDestination(result.url);
      if (!["CREATED", "AUTHENTICATED"].includes(result.state) || !result.url)
        throw new Error(
          result.message ||
            "This subscription needs a status review before checkout can continue.",
        );
      if (!destination)
        throw new Error(
          "A secure Razorpay subscription link was not returned. Review subscription status before retrying; no access is assumed.",
        );
      update({ opening: true });
      try {
        navigate(destination);
      } catch {
        update({ opening: false });
        throw new Error(
          "The hosted checkout could not open. Retry uses the same subscription request.",
        );
      }
    } catch (failure) {
      if (alive.current && currentKey.current === requestKey)
        update({
          error:
            failure instanceof Error
              ? failure.message
              : "The subscription request could not be confirmed. Check its status before retrying.",
          rejected:
            failure instanceof ApiError &&
            failure.status === 409 &&
            !!failure.details &&
            typeof failure.details === "object" &&
            "code" in failure.details &&
            failure.details.code === "SUBSCRIPTION_PRICE_CHANGED",
        });
    } finally {
      lock.current = false;
      if (alive.current && currentKey.current === requestKey)
        update({ busy: false });
    }
  }
  return {
    ...state,
    pending,
    requiresStatusReview,
    checkout: (offer: SubscriptionOffer) => checkout(offer),
    inspectSavedQuote: (offer: SubscriptionOffer) => checkout(offer, true),
    reviewUpdatedPrice: () => {
      if (
        !state.rejected ||
        pending?.subscriptionId ||
        state.busy ||
        state.opening
      )
        return;
      remember(null);
      update({ error: "", rejected: false });
    },
  };
}
