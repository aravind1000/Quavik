export type PaymentMode = "TEST" | "LIVE";
export type BillingProductId =
  | "incident-pack"
  | "company-pass"
  | "quavik-plus"
  | "quavik-max"
  | "quavik-max-upgrade"
  | `ai-credit-${string}`;
export type BillingState =
  | "CREATING"
  | "CREATE_UNKNOWN"
  | "PENDING"
  | "PAID"
  | "REFUNDED"
  | "FAILED"
  | "EXPIRED"
  | "CANCELLED"
  | "DISPUTED";
export interface BillingCheckoutResponse {
  url: string | null;
  orderId: string;
  mode: PaymentMode;
  provider: "RAZORPAY";
  state: BillingState;
  message: string;
}
export interface BillingOrder {
  id: string;
  orderId: string;
  clientRequestId: string | null;
  productId: BillingProductId;
  productTitle: string;
  amountMinor: number;
  currency: string;
  state: BillingState;
  mode: PaymentMode | "LEGACY";
  provider: string;
  url: string | null;
  createdAt: string;
  updatedAt: string;
  entitlementActive: boolean;
  canReconcile: boolean;
  message: string;
  purchaseKind?: "ACCESS" | "INTERVIEW_CREDITS";
  creditPackId?: string;
  creditPackVersion?: number;
  creditQuantitySeconds?: number;
  creditsGranted?: boolean;
  creditsRevoked?: boolean;
}
export interface BillingOrderPage {
  items: BillingOrder[];
  total: number;
  page: number;
  size: number;
}
export const isBillingOrderId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);

/** Only the provider's canonical hosted Payment Link can leave the application. */
export function secureCheckoutDestination(value: unknown): string | undefined {
  if (
    typeof value !== "string" ||
    value.length > 2000 ||
    value.trim() !== value
  )
    return;
  if (!/^https:\/\/rzp\.io\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/.test(value))
    return;
  try {
    const url = new URL(value);
    if (
      url.origin === "https://rzp.io" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    )
      return url.href;
  } catch {
    // A missing or unexpected provider link must never become a redirect.
  }
}
