import type { PaymentMode } from "./billing-types";

export type SubscriptionTerm = 1 | 6 | 12;
export type PaidPlanId = "quavik-plus" | "quavik-max";
export interface SubscriptionOffer {
  id: string;
  planId: PaidPlanId;
  termMonths: SubscriptionTerm;
  priceMinor: number;
  currency: string;
  editVersion: number;
  monthlyBaselineMinor: number;
  savingPercent: number;
  autoRenew: true;
}
export type SubscriptionState =
  | "CREATING"
  | "CREATE_UNKNOWN"
  | "FAILED"
  | "CREATED"
  | "AUTHENTICATED"
  | "ACTIVE"
  | "PENDING"
  | "HALTED"
  | "PAUSED"
  | "CANCELLED"
  | "COMPLETED"
  | "EXPIRED";
export interface BillingSubscription {
  id: string;
  subscriptionId: string;
  offerId: string;
  offerVersion: number;
  planId: PaidPlanId;
  planName: string;
  termMonths: SubscriptionTerm;
  amountMinor: number;
  currency: string;
  mode: PaymentMode;
  provider: "RAZORPAY";
  clientRequestId: string;
  state: SubscriptionState;
  providerStatus: string;
  url: string | null;
  paidUntil: string | null;
  accessActive: boolean;
  canCancel: boolean;
  canReconcile: boolean;
  cancelAtEnd: boolean;
  autoRenews: boolean;
  totalCycles: number;
  billedCycles: number;
  createdAt: string;
  updatedAt: string;
  message: string;
  failureCode?: string | null;
}
export interface SubscriptionPage {
  items: BillingSubscription[];
  total: number;
  page: number;
  size: number;
}
export interface SubscriptionPricing {
  version: number;
  plans: import("./plan-types").LearningPlan[];
}
export const isSubscriptionId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
export function subscriptionSavings(offer: SubscriptionOffer): number {
  const baseline = offer.monthlyBaselineMinor * offer.termMonths;
  return Number.isSafeInteger(baseline) &&
    baseline > 0 &&
    Number.isSafeInteger(offer.priceMinor) &&
    offer.priceMinor >= 0
    ? Math.max(0, Math.floor(((baseline - offer.priceMinor) * 100) / baseline))
    : 0;
}
