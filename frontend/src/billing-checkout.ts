import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "./api";
import {
  secureCheckoutDestination,
  type BillingCheckoutResponse,
  type BillingProductId,
  type PaymentMode,
} from "./billing-types";

type PendingCheckout = {
  clientRequestId: string;
  orderId?: string;
  expectedVersion?: number;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A request ID is retry metadata, never an access credential or proof of payment. */
export function useHostedCheckout(
  ownerId: string | undefined,
  productId: BillingProductId,
  mode: PaymentMode,
  navigate: (url: string) => void,
  expectedVersion?: number,
) {
  const key = `quavik-checkout:${ownerId ?? "visitor"}:${mode}:${productId}`;
  const [pending, setPending] = useState<PendingCheckout | null>(() => {
    if (!ownerId) return null;
    try {
      const raw = sessionStorage.getItem(key);
      const parsed: unknown = raw && raw.length < 500 ? JSON.parse(raw) : null;
      if (
        parsed &&
        typeof parsed === "object" &&
        "clientRequestId" in parsed &&
        typeof parsed.clientRequestId === "string" &&
        uuid.test(parsed.clientRequestId)
      ) {
        return {
          clientRequestId: parsed.clientRequestId,
          ...("expectedVersion" in parsed &&
          typeof parsed.expectedVersion === "number" &&
          Number.isSafeInteger(parsed.expectedVersion) &&
          parsed.expectedVersion >= 0
            ? { expectedVersion: Number(parsed.expectedVersion) }
            : {}),
          ...("orderId" in parsed &&
          typeof parsed.orderId === "string" &&
          uuid.test(parsed.orderId)
            ? { orderId: parsed.orderId }
            : {}),
        };
      }
    } catch {
      /* In-memory retries still work when browser session storage is unavailable. */
    }
    return null;
  });
  const [busy, setBusy] = useState(false),
    [opening, setOpening] = useState(false),
    [error, setError] = useState("");
  const [priceChanged, setPriceChanged] = useState(false);
  const lock = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  function remember(value: PendingCheckout) {
    setPending(value);
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* No secret data or payment state is stored here. */
    }
  }
  const quoteMismatch =
    expectedVersion !== undefined &&
    pending?.expectedVersion !== undefined &&
    expectedVersion !== pending.expectedVersion;
  async function checkout(inspectOnly = false) {
    if (
      !ownerId ||
      lock.current ||
      opening ||
      priceChanged ||
      (quoteMismatch && !inspectOnly)
    )
      return;
    if (inspectOnly && (!quoteMismatch || !pending || pending.orderId)) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const attempt: PendingCheckout = {
      ...(pending ?? { clientRequestId: crypto.randomUUID() }),
      ...((pending?.expectedVersion ?? expectedVersion) !== undefined
        ? { expectedVersion: pending?.expectedVersion ?? expectedVersion }
        : {}),
    };
    remember(attempt);
    try {
      const result = await api<BillingCheckoutResponse>(
        "/billing/checkout",
        "POST",
        {
          productId,
          clientRequestId: attempt.clientRequestId,
          ...(attempt.expectedVersion !== undefined
            ? { expectedVersion: attempt.expectedVersion }
            : {}),
        },
      );
      if (!alive.current) return;
      if (result.orderId && uuid.test(result.orderId))
        remember({ ...attempt, orderId: result.orderId });
      if (
        !result.orderId ||
        !uuid.test(result.orderId) ||
        result.provider !== "RAZORPAY"
      )
        throw new Error(
          "Checkout returned an unexpected order response. Review your private payment history before retrying. No access was granted.",
        );
      if (result.mode !== mode)
        throw new Error(
          "Payment mode changed. Reload pricing and review test or live payment mode before continuing. No access was granted.",
        );
      if (inspectOnly) {
        setError(
          "An earlier payment request exists. Review its original amount and status before opening or replacing it.",
        );
        return;
      }
      if (result.state !== "PENDING" || !result.url)
        throw new Error(
          result.message ||
            "The server has not returned a payment link. Open payment status before retrying this request.",
        );
      const destination = secureCheckoutDestination(result.url);
      if (!destination)
        throw new Error(
          "Checkout did not return a secure Razorpay payment link. Check your payment status before retrying. No access was granted.",
        );
      setOpening(true);
      try {
        navigate(destination);
      } catch {
        setOpening(false);
        throw new Error(
          "The checkout page could not open. Retry reuses the same payment request. No access was granted.",
        );
      }
    } catch (failure) {
      if (
        alive.current &&
        failure instanceof ApiError &&
        failure.status === 409 &&
        failure.details &&
        typeof failure.details === "object" &&
        "code" in failure.details &&
        failure.details.code === "PLAN_PRICE_CHANGED"
      ) {
        // The authenticated server guarantees this response occurs before creating an order.
        // A separate explicit price review is required before allocating a new request UUID.
        setPriceChanged(true);
      }
      if (alive.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Checkout could not be confirmed. Retry uses the same request; no access was granted.",
        );
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return {
    checkout: () => checkout(false),
    inspectSavedQuote: () => checkout(true),
    busy,
    opening,
    error,
    orderId: pending?.orderId,
    hasPending: Boolean(pending),
    priceChanged,
    quoteMismatch,
    reviewUpdatedPrice: () => {
      if (!priceChanged || pending?.orderId || busy || opening) return;
      try {
        sessionStorage.removeItem(key);
      } catch {
        /* In-memory review still works. */
      }
      setPending(null);
      setError("");
      setPriceChanged(false);
    },
  };
}
