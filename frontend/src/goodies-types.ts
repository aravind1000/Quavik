export type GoodieCategory =
  "DIGITAL" | "MERCHANDISE" | "ACCESS" | "COUPON" | "EXPERIENCE";
export type GoodieIllustrationId =
  | "CARDS"
  | "SQL"
  | "CANVAS"
  | "MUG"
  | "BOTTLE"
  | "HOODIE"
  | "CAP"
  | "TSHIRT"
  | "ACCESS"
  | "COUPON"
  | "EXPERIENCE";
export interface Goodie {
  id: string;
  version: number;
  title: string;
  summary: string;
  description: string;
  category: GoodieCategory;
  priceCoins: number | null;
  publication: "PUBLISHED" | "COMING_SOON";
  fulfilment: "DIGITAL" | "MANUAL";
  illustrationId: GoodieIllustrationId;
  requiresShipping: boolean;
  stockRemaining: number | null;
  available: boolean;
  unavailableReason: string | null;
  fulfilmentSlaDays: number | null;
  fulfilmentInstructions: string;
  sortOrder: number;
  featured?: boolean;
}
export interface GoodieCatalogue {
  items: Goodie[];
  total: number;
  page: number;
  size: number;
  hasNext: boolean;
  categories: { id: GoodieCategory | "ALL"; label: string; total: number }[];
  rules: string[];
}
export interface GoodieWallet {
  earnedCoins: number;
  spentCoins: number;
  refundedCoins: number;
  availableCoins: number;
  coinName: string;
  rules: string[];
}
export interface GoodieShipping {
  recipientName: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  region: string;
  postalCode: string;
  countryCode: string;
  contactEmail: string;
  phone: string;
}
export interface GoodieRedemption {
  productId: string;
  expectedVersion: number;
  clientRequestId: string;
  shipping: GoodieShipping | null;
}
export interface GoodieOrder {
  id: string;
  version: number;
  productId: string;
  productVersion: number;
  title: string;
  priceCoins: number;
  category: GoodieCategory;
  fulfilment: "DIGITAL" | "MANUAL";
  illustrationId: GoodieIllustrationId;
  status: "PLACED" | "PROCESSING" | "FULFILLED" | "CANCELLED" | "REFUNDED";
  requiresShipping: boolean;
  shipping: GoodieShipping | null;
  fulfilmentSlaDays: number | null;
  fulfilmentInstructions: string;
  fulfilmentNote: string;
  refundReason: string;
  createdAt: string;
  updatedAt: string;
  processedAt: string | null;
  fulfilledAt: string | null;
  refundedAt: string | null;
  downloadedAt: string | null;
  downloadAvailable: boolean;
  downloadHref: string | null;
  canCancel: boolean;
  provenance: string;
}
export interface GoodieOrderPage {
  items: GoodieOrder[];
  total: number;
  page: number;
  size: number;
  hasNext: boolean;
}
export interface AdminGoodie extends Omit<Goodie, "publication"> {
  publication: "DRAFT" | "PUBLISHED" | "COMING_SOON" | "ARCHIVED";
  latestVersion: number;
  liveVersion: number | null;
  hasUnpublishedChanges: boolean;
  artifactId: string | null;
  manualReady: boolean;
  stockVersion: number;
  validationErrors: string[];
}
export interface GoodieArtifact {
  id: string;
  title: string;
  filename: string;
  downloadHref: string;
}
export interface AdminGoodieCatalogue {
  items: AdminGoodie[];
  total: number;
  page: number;
  size: number;
  hasNext: boolean;
  artifacts: GoodieArtifact[];
  illustrations: string[];
}
export interface AdminGoodieBody {
  title: string;
  summary: string;
  description: string;
  category: GoodieCategory;
  priceCoins: number | null;
  fulfilment: "DIGITAL" | "MANUAL";
  illustrationId: GoodieIllustrationId;
  featured: boolean;
  requiresShipping: boolean;
  artifactId: string | null;
  manualReady: boolean;
  fulfilmentSlaDays: number | null;
  fulfilmentInstructions: string;
  sortOrder: number;
}
