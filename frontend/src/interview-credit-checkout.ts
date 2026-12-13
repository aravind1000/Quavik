import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { api, ApiError } from "./api";
import {
  isBillingOrderId,
  secureCheckoutDestination,
  type BillingOrder,
} from "./billing-types";
import type { StudioCreditPack } from "./interview-studio-types";

interface CreditCheckout {
  clientRequestId: string;
  expectedVersion: number;
  orderId?: string;
  amountMinor?: number;
  currency?: string;
  quantitySeconds?: number;
}
function hasQuote(value: CreditCheckout): boolean {
  return (
    Number.isSafeInteger(value.amountMinor) &&
    value.amountMinor! > 0 &&
    /^[A-Z]{3}$/.test(value.currency ?? "") &&
    Number.isSafeInteger(value.quantitySeconds) &&
    value.quantitySeconds! > 0
  );
}
function read(key: string): CreditCheckout | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw || raw.length > 1500) return null;
    const value = JSON.parse(raw) as CreditCheckout;
    if (
      isBillingOrderId(value?.clientRequestId) &&
      Number.isSafeInteger(value.expectedVersion) &&
      value.expectedVersion >= 0 &&
      (!value.orderId || isBillingOrderId(value.orderId))
    )
      return value;
  } catch {
    /* A local draft is never payment evidence. */
  }
  return null;
}
export function useInterviewCreditCheckout(
  ownerId: string,
  pack: StudioCreditPack,
  navigate: (url: string) => void,
) {
  const key = `quavik-credit-checkout:${ownerId}:${pack.mode}:${pack.id}`;
  const location = useLocation();
  const liveQuote = useRef(pack),
    liveLocation = useRef(location.key);
  liveQuote.current = pack;
  liveLocation.current = location.key;
  const [pending, setPending] = useState(() => read(key)),
    [busy, setBusy] = useState(false),
    [opening, setOpening] = useState(false),
    [changed, setChanged] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const lock = useRef(false),
    alive = useRef(true),
    currentKey = useRef(key),
    client = useQueryClient();
  currentKey.current = key;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const mismatch =
    !!pending &&
    (!hasQuote(pending) ||
      pending.expectedVersion !== pack.editVersion ||
      pending.amountMinor !== pack.priceMinor ||
      pending.currency !== pack.currency ||
      pending.quantitySeconds !== pack.creditSeconds);
  function remember(value: CreditCheckout) {
    if (alive.current && currentKey.current === key) setPending(value);
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* Same-page retry remains available. */
    }
  }
  async function checkout() {
    if (lock.current || opening || changed || !pack.paymentAvailable) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const inspectOnly = mismatch;
    const captured = pending ?? {
      clientRequestId: crypto.randomUUID(),
      expectedVersion: pack.editVersion,
      amountMinor: pack.priceMinor,
      currency: pack.currency,
      quantitySeconds: pack.creditSeconds,
    };
    remember(captured);
    try {
      const order = await api<BillingOrder>(
        "/interview-studio/credits/checkout",
        "POST",
        {
          packId: pack.id,
          clientRequestId: captured.clientRequestId,
          expectedVersion: captured.expectedVersion,
        },
      );
      if (!alive.current || currentKey.current !== key) return;
      const id = order.id || order.orderId;
      if (
        !isBillingOrderId(id) ||
        (captured.orderId && id !== captured.orderId) ||
        order.clientRequestId !== captured.clientRequestId ||
        order.provider !== "RAZORPAY" ||
        order.mode !== pack.mode ||
        order.productId !== `ai-credit-${pack.id}` ||
        order.purchaseKind !== "INTERVIEW_CREDITS" ||
        order.creditPackId !== pack.id ||
        order.creditPackVersion !== captured.expectedVersion ||
        !Number.isSafeInteger(order.creditQuantitySeconds) ||
        order.creditQuantitySeconds! <= 0 ||
        !Number.isSafeInteger(order.amountMinor) ||
        order.amountMinor <= 0 ||
        !/^[A-Z]{3}$/.test(order.currency) ||
        (hasQuote(captured) &&
          (order.amountMinor !== captured.amountMinor ||
            order.currency !== captured.currency ||
            order.creditQuantitySeconds !== captured.quantitySeconds))
      )
        throw new Error(
          "The returned payment does not match your saved credit quote. Review payment history before retrying.",
        );
      remember({
        ...captured,
        orderId: id,
        amountMinor: order.amountMinor,
        currency: order.currency,
        quantitySeconds: order.creditQuantitySeconds,
      });
      const latestQuote = liveQuote.current;
      if (
        inspectOnly ||
        liveLocation.current !== location.key ||
        latestQuote.editVersion !== captured.expectedVersion ||
        latestQuote.priceMinor !== order.amountMinor ||
        latestQuote.currency !== order.currency ||
        latestQuote.creditSeconds !== order.creditQuantitySeconds
      ) {
        setNotice(
          "Your earlier checkout was recovered without opening a payment page. Review its original price and quantity using Check credit payment status.",
        );
        return;
      }
      const destination = secureCheckoutDestination(order.url);
      if (order.state === "PAID") {
        void client.invalidateQueries({
          queryKey: ["studio-credit-wallet", ownerId],
        });
        void client.invalidateQueries({
          queryKey: ["studio-credit-history", ownerId],
        });
        setNotice(
          "This payment is already recorded. Open Check credit payment status to confirm the credit grant or choose Buy another credit pack.",
        );
        return;
      }
      if (order.state !== "PENDING" || !destination)
        throw new Error(
          order.message ||
            "Checkout is not ready. Check the saved order before retrying.",
        );
      setOpening(true);
      try {
        navigate(destination);
      } catch {
        setOpening(false);
        throw new Error(
          "Checkout could not open. Retry keeps the same payment request.",
        );
      }
    } catch (failure) {
      if (!alive.current || currentKey.current !== key) return;
      setError(
        failure instanceof Error
          ? failure.message
          : "Checkout could not be confirmed. Retry keeps the same request.",
      );
      if (
        failure instanceof ApiError &&
        failure.status === 409 &&
        failure.details &&
        typeof failure.details === "object" &&
        "code" in failure.details &&
        failure.details.code === "CREDIT_PACK_CHANGED"
      ) {
        setChanged(true);
        void client.invalidateQueries({
          queryKey: ["studio-credit-packs", ownerId],
        });
        setError(
          "The pack changed before an order was created. Review the current price and quantity, then explicitly authorize a new request.",
        );
      }
    } finally {
      lock.current = false;
      if (alive.current && currentKey.current === key) setBusy(false);
    }
  }
  function reviewUpdated() {
    if (!changed || busy || opening || pending?.orderId) return;
    if (
      !window.confirm(
        "Authorize a new request for the displayed current pack price and quantity?",
      )
    )
      return;
    try {
      sessionStorage.removeItem(key);
    } catch {
      setError(
        "Browser storage could not be updated. Your original request is retained; retry after storage is available.",
      );
      return;
    }
    setPending(null);
    setChanged(false);
    setError("");
  }
  return {
    pending,
    busy,
    opening,
    changed,
    error,
    notice,
    mismatch,
    checkout,
    reviewUpdated,
  };
}
