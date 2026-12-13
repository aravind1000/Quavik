import type { PaymentMode } from "./billing-types";
import type {
  BillingSubscription,
  SubscriptionOffer,
} from "./subscription-types";

export type PlanId = "free" | "quavik-plus" | "quavik-max";
export interface FocusLimits {
  maxStartsPerDay: number;
  maxMinutes: number;
  historyDays: number;
  exportAllowed: boolean;
  routinesAllowed: boolean;
  maxRoutines: number;
  dailyLimitSeconds: number;
}
export interface LearningPlan {
  id: PlanId;
  name: string;
  priceMinor: number;
  currency: string;
  description: string;
  focus: FocusLimits;
  incidentAccess: "FIRST" | "ALL";
  companyAccess: boolean;
  featured: boolean;
  editVersion?: number;
  offers: SubscriptionOffer[];
}
export interface PlanCatalogue {
  plans: LearningPlan[];
  paymentAvailable: boolean;
  paymentMode: PaymentMode;
  paymentUnavailableReason?: string;
  pricingNote: string;
}
export interface MyLearningPlan {
  planId: PlanId;
  planName: string;
  ownedProductIds: string[];
  focus: FocusLimits;
  incidentAccess: "FIRST" | "ALL";
  companyAccess: boolean;
  paymentMode: PaymentMode;
  currentSubscription?: BillingSubscription | null;
  grandfathered?: boolean;
  subscriptionPurchaseAllowed?: boolean;
  upgradeEligible?: boolean;
  upgradeProductId?: "quavik-max-upgrade" | null;
  upgradePriceMinor?: number | null;
  upgradeCurrency?: string | null;
  upgradeEditVersion?: number | null;
}
