import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Coins,
  Download,
  Gift,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { api, ApiError } from "./api";
import { GoodieIllustration } from "./goodie-illustration";
import {
  Empty,
  ErrorState,
  Loading,
  PageTitle,
  RequireUser,
  useSession,
  useUnsaved,
} from "./ui";
import type {
  Goodie,
  GoodieCatalogue,
  GoodieCategory,
  GoodieOrder,
  GoodieOrderPage,
  GoodieRedemption,
  GoodieShipping,
  GoodieWallet,
} from "./goodies-types";
import "./goodies.css";

export const goodieCategories: { id: GoodieCategory | "ALL"; label: string }[] =
  [
    { id: "ALL", label: "All goodies" },
    { id: "DIGITAL", label: "Learning rewards" },
    { id: "MERCHANDISE", label: "Merchandise" },
    { id: "ACCESS", label: "Access" },
    { id: "COUPON", label: "Coupons" },
    { id: "EXPERIENCE", label: "Experiences" },
  ];
export const goodieCategoryLabel = (value: string) =>
  goodieCategories.find((category) => category.id === value)?.label ?? value;
export const goodieTime = (value: string) =>
  new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value)) + " UTC";
const failureMessage = (failure: unknown) =>
  failure instanceof Error
    ? failure.message
    : "The request did not complete. Please retry.";

export function GoodieDialog({
  open,
  title,
  busy = false,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    heading = useId();
  useEffect(() => {
    const element = ref.current;
    if (!open || !element) return;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    element.showModal();
    document.body.style.overflow = "hidden";
    element
      .querySelector<HTMLElement>(
        "button:not(:disabled),input:not(:disabled),select:not(:disabled)",
      )
      ?.focus({ preventScroll: true });
    return () => {
      element.close();
      document.body.style.overflow = overflow;
      if (previous?.isConnected && !previous.closest("[inert]"))
        previous.focus({ preventScroll: true });
    };
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="qg-goodie-dialog"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(event) => {
        if (busy || event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < bounds.left ||
          event.clientX > bounds.right ||
          event.clientY < bounds.top ||
          event.clientY > bounds.bottom
        )
          onClose();
      }}
    >
      <div className="qg-goodie-dialog-header">
        <h2 id={heading}>{title}</h2>
        <button
          type="button"
          aria-label="Close dialog"
          disabled={busy}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
      <div className="qg-goodie-dialog-body">{children}</div>
    </dialog>
  );
}

export function GoodiesPage() {
  const { user } = useSession();
  return <GoodiesStore key={user?.id ?? "visitor"} ownerId={user?.id} />;
}
function GoodiesStore({ ownerId }: { ownerId?: string }) {
  const [params, setParams] = useSearchParams();
  const category = goodieCategories.some(
    (entry) => entry.id === params.get("category"),
  )
    ? params.get("category")!
    : "ALL";
  const search = params.get("q") ?? "";
  const page = Math.max(0, Number.parseInt(params.get("page") ?? "0", 10) || 0);
  const [selected, setSelected] = useState<Goodie | null>(null);
  const query = useQuery({
    queryKey: ["goodies", ownerId ?? "visitor", category, search, page],
    queryFn: () =>
      api<GoodieCatalogue>(
        `/goodies?category=${category}&q=${encodeURIComponent(search)}&page=${page}&size=12`,
      ),
    retry: false,
  });
  const featured = useQuery({
    queryKey: ["goodies-featured", ownerId ?? "visitor"],
    queryFn: () => api<GoodieCatalogue>("/goodies?category=ALL&page=0&size=50"),
    retry: false,
  });
  const wallet = useQuery({
    queryKey: ["goodies-wallet", ownerId],
    queryFn: () => api<GoodieWallet>("/goodies/wallet"),
    enabled: Boolean(ownerId),
    retry: false,
  });
  function change(key: string, value: string) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set(key, value);
      else next.delete(key);
      if (key !== "page") next.delete("page");
      return next;
    });
  }
  const featuredItems =
    featured.data?.items.filter((item) => item.featured).slice(0, 3) ?? [];
  return (
    <div className="qg-store">
      <div className="qg-store-layout">
        <div className="qg-store-content">
          <header className="qg-store-hero">
            <div>
              <span className="eyebrow">SMALL REWARDS FOR SHOWING UP</span>
              <h1>Quavik Goodies</h1>
              <p>
                Turn your study-day coins into useful learning companions.
                Browse original digital kits and see what is coming next.
              </p>
            </div>
            <section
              className="qg-balance-card"
              aria-label="Available Goodies balance"
            >
              <span>
                <Coins size={16} /> Your available coins
              </span>
              <strong>
                {!ownerId
                  ? "—"
                  : wallet.data
                    ? wallet.data.availableCoins.toLocaleString("en")
                    : "—"}
              </strong>
              {ownerId ? (
                <Link to="/goodies/orders">
                  View my orders <ArrowRight size={13} />
                </Link>
              ) : (
                <Link to="/login?next=%2Fgoodies">
                  Sign in to redeem <ArrowRight size={13} />
                </Link>
              )}
              {wallet.isError && (
                <button type="button" onClick={() => void wallet.refetch()}>
                  Balance unavailable · Retry
                </button>
              )}
            </section>
          </header>
          {featuredItems.length > 0 && (
            <section className="qg-featured" aria-label="Featured goodies">
              <div className="qg-store-section-title">
                <h2>A little something for your notebook.</h2>
                <Gift size={18} />
              </div>
              <div className="qg-featured-grid">
                {featuredItems.map((item) => (
                  <GoodieCard
                    key={item.id}
                    item={item}
                    ownerId={ownerId}
                    onRedeem={setSelected}
                  />
                ))}
              </div>
            </section>
          )}
          <section aria-label="Goodies catalogue">
            <div className="qg-store-toolbar">
              <div
                className="qg-store-categories"
                aria-label="Goodies categories"
              >
                {goodieCategories.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    aria-pressed={category === entry.id}
                    onClick={() =>
                      change("category", entry.id === "ALL" ? "" : entry.id)
                    }
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
              <label className="qg-store-search">
                <Search size={14} />
                <input
                  type="search"
                  aria-label="Search goodies"
                  value={search}
                  onChange={(event) => change("q", event.target.value)}
                  placeholder="Find a goodie…"
                />
              </label>
            </div>
            {query.isPending ? (
              <Loading />
            ) : query.isError ? (
              <ErrorState error={query.error} retry={query.refetch} />
            ) : (
              <>
                <p className="muted">
                  {query.data.total}{" "}
                  {query.data.total === 1 ? "goodie" : "goodies"}
                  {search ? ` matching “${search}”` : " in this collection"}
                </p>
                {query.data.items.length ? (
                  <div className="qg-product-grid">
                    {query.data.items.map((item) => (
                      <GoodieCard
                        key={item.id}
                        item={item}
                        ownerId={ownerId}
                        onRedeem={setSelected}
                      />
                    ))}
                  </div>
                ) : (
                  <Empty title="No goodies found">
                    Try another category or search.
                  </Empty>
                )}
                <GoodiePagination
                  page={page}
                  total={query.data.total}
                  size={query.data.size}
                  hasNext={query.data.hasNext}
                  onChange={(next) => change("page", String(next))}
                />
              </>
            )}
          </section>
        </div>
        <aside className="qg-store-rail" aria-label="Goodies guidance">
          <article>
            <Coins size={21} />
            <h2>Earned through learning.</h2>
            <p>
              Eligible study dates earn coins under the published rules. Your
              available balance accounts for redemptions and refunds.
            </p>
            <Link to="/rewards">
              Coin history & rules <ArrowRight size={12} />
            </Link>
          </article>
          <article>
            <BookOpen size={21} />
            <h2>Make room for practice.</h2>
            <p>
              A small, realistic study plan gives your next session a clear
              starting point.
            </p>
            <Link to="/planner">
              Open study planner <ArrowRight size={12} />
            </Link>
          </article>
          <article>
            <ShieldCheck size={21} />
            <h2>Clear before you confirm.</h2>
            <p>
              Every redemption shows its cost and delivery method. Coming-soon
              items cannot be ordered. Coins have no cash value.
            </p>
            <Link to="/support">
              Questions? Get help <ArrowRight size={12} />
            </Link>
          </article>
        </aside>
      </div>
      {selected && ownerId && (
        <RedeemGoodie
          key={selected.id}
          ownerId={ownerId}
          original={selected}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
function GoodieCard({
  item,
  ownerId,
  onRedeem,
}: {
  item: Goodie;
  ownerId?: string;
  onRedeem: (item: Goodie) => void;
}) {
  return (
    <article className="qg-product-card" data-product-id={item.id}>
      <div className="qg-product-art">
        <GoodieIllustration kind={item.illustrationId} />
      </div>
      <div className="qg-product-copy">
        <div className="qg-product-top">
          <small>{goodieCategoryLabel(item.category)}</small>
          <span
            className={"qg-goodie-status " + (item.available ? "is-ready" : "")}
          >
            {item.publication === "COMING_SOON"
              ? "Coming soon"
              : item.available
                ? "Ready to redeem"
                : "Unavailable"}
          </span>
        </div>
        <h3>{item.title}</h3>
        <p>{item.summary}</p>
        <div className="qg-product-meta">
          {item.fulfilment === "DIGITAL" ? (
            <span>Digital download</span>
          ) : (
            <span>
              {item.fulfilmentSlaDays
                ? `Manual delivery · up to ${item.fulfilmentSlaDays} days`
                : "Manual fulfilment"}
            </span>
          )}
          {item.stockRemaining !== null && (
            <span>· {item.stockRemaining} in stock</span>
          )}
        </div>
        <div className="qg-product-cost">
          <Coins size={15} />
          {item.priceCoins === null
            ? "Price to be announced"
            : `${item.priceCoins} coins`}
        </div>
        {item.available ? (
          ownerId ? (
            <button
              type="button"
              className="button primary"
              onClick={() => onRedeem(item)}
              aria-label={`Redeem ${item.title}`}
            >
              Redeem <ArrowRight size={13} />
            </button>
          ) : (
            <Link className="button" to="/login?next=%2Fgoodies">
              Sign in to redeem
            </Link>
          )
        ) : (
          <button type="button" disabled>
            {item.publication === "COMING_SOON"
              ? "Coming soon"
              : "Currently unavailable"}
          </button>
        )}
        {item.unavailableReason && item.publication !== "COMING_SOON" && (
          <small>{item.unavailableReason}</small>
        )}
      </div>
    </article>
  );
}
const emptyShipping: GoodieShipping = {
  recipientName: "",
  addressLine1: "",
  addressLine2: "",
  city: "",
  region: "",
  postalCode: "",
  countryCode: "",
  contactEmail: "",
  phone: "",
};
function RedeemGoodie({
  ownerId,
  original,
  onClose,
}: {
  ownerId: string;
  original: Goodie;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [shipping, setShipping] = useState<GoodieShipping>({
    ...emptyShipping,
  });
  const [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [pending, setPending] = useState<GoodieRedemption | null>(null),
    [result, setResult] = useState<GoodieOrder | null>(null);
  const [submittedProduct, setSubmittedProduct] = useState<Goodie | null>(null);
  const alive = useRef(true),
    lock = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const product = useQuery({
    queryKey: ["goodie-confirm", ownerId, original.id],
    queryFn: () => api<Goodie>(`/goodies/${encodeURIComponent(original.id)}`),
    staleTime: 0,
    retry: false,
  });
  const wallet = useQuery({
    queryKey: ["goodies-wallet", ownerId],
    queryFn: () => api<GoodieWallet>("/goodies/wallet"),
    staleTime: 0,
    retry: false,
  });
  const item = pending && submittedProduct ? submittedProduct : product.data;
  const dirty =
    !result && (Boolean(pending) || Object.values(shipping).some(Boolean));
  useUnsaved(dirty);
  function close() {
    if (
      !busy &&
      (!dirty ||
        window.confirm(
          pending
            ? "The redemption outcome is unknown. Check My orders before starting another redemption. Closing discards this page's retry information and unsaved shipping details. Close anyway?"
            : "Close this redemption? Unsaved shipping details will be discarded.",
        ))
    )
      onClose();
  }
  async function redeem() {
    if (lock.current || !item || !consent) return;
    if (
      item.requiresShipping &&
      !shipping.contactEmail.trim() &&
      !shipping.phone.trim()
    ) {
      setError("Enter a contact email or phone number for delivery.");
      return;
    }
    const payload = pending ?? {
      productId: item.id,
      expectedVersion: item.version,
      clientRequestId: crypto.randomUUID(),
      shipping: item.requiresShipping
        ? { ...shipping, countryCode: shipping.countryCode.toUpperCase() }
        : null,
    };
    lock.current = true;
    setBusy(true);
    setError("");
    setPending(payload);
    setSubmittedProduct(item);
    try {
      const order = await api<GoodieOrder>("/goodies/orders", "POST", payload);
      if (!alive.current) return;
      setResult(order);
      setPending(null);
      setShipping({ ...emptyShipping });
      await Promise.all([
        client.invalidateQueries({ queryKey: ["goodies"] }),
        client.invalidateQueries({ queryKey: ["goodies-featured"] }),
        client.invalidateQueries({ queryKey: ["goodies-wallet", ownerId] }),
        client.invalidateQueries({ queryKey: ["goodie-orders", ownerId] }),
        client.invalidateQueries({ queryKey: ["header-status", ownerId] }),
        client.invalidateQueries({ queryKey: ["coin-overview", ownerId] }),
        client.invalidateQueries({ queryKey: ["gamification", "me", ownerId] }),
        client.invalidateQueries({ queryKey: ["rewards", ownerId] }),
      ]);
    } catch (failure) {
      if (!alive.current) return;
      setError(failureMessage(failure));
      if (
        failure instanceof ApiError &&
        failure.status >= 400 &&
        failure.status < 500
      ) {
        setPending(null);
        setSubmittedProduct(null);
        setConsent(false);
        await Promise.all([product.refetch(), wallet.refetch()]);
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const shortfall =
    item?.priceCoins != null && wallet.data
      ? Math.max(0, item.priceCoins - wallet.data.availableCoins)
      : null;
  return (
    <GoodieDialog
      open
      title={result ? "Redemption recorded" : "Confirm redemption"}
      busy={busy}
      onClose={close}
    >
      {result ? (
        <>
          <p>
            <Check size={18} /> Your order for <strong>{result.title}</strong>{" "}
            is {result.status.toLowerCase()}.
          </p>
          <p>{result.fulfilmentInstructions}</p>
          <p className="qg-goodie-notice">
            {result.priceCoins} coins were redeemed.{" "}
            {result.fulfilment === "DIGITAL"
              ? "Your authorized download is available from your order."
              : "Manual fulfilment is not an automatic paid-pack entitlement."}
          </p>
          <div className="qg-goodie-actions">
            <button type="button" onClick={onClose}>
              Keep browsing
            </button>
            <Link
              className="button primary"
              to={`/goodies/orders?order=${encodeURIComponent(result.id)}`}
            >
              View my order
            </Link>
          </div>
        </>
      ) : (
        <>
          {product.isPending ? (
            <Loading />
          ) : product.isError ? (
            <ErrorState error={product.error} retry={product.refetch} />
          ) : (
            item && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void redeem();
                }}
              >
                <h3>{item.title}</h3>
                <p>{item.description}</p>
                <dl>
                  <dt>Cost</dt>
                  <dd>
                    {item.priceCoins === null
                      ? "Not priced"
                      : `${item.priceCoins} coins`}
                  </dd>
                  <dt>Available balance</dt>
                  <dd>
                    {wallet.data
                      ? `${wallet.data.availableCoins} coins`
                      : "Unavailable"}
                  </dd>
                  <dt>Delivery</dt>
                  <dd>
                    {item.fulfilment === "DIGITAL"
                      ? "Digital download"
                      : `Manual · up to ${item.fulfilmentSlaDays ?? "—"} days`}
                  </dd>
                </dl>
                {wallet.isError && (
                  <p className="qg-goodie-error">
                    Your balance could not be checked.{" "}
                    <button type="button" onClick={() => void wallet.refetch()}>
                      Retry balance
                    </button>
                  </p>
                )}
                {shortfall !== null && shortfall > 0 && (
                  <p className="qg-goodie-notice">
                    You need {shortfall} more coins for this goodie.{" "}
                    <Link to="/rewards">View coin rules</Link>
                  </p>
                )}
                <p>{item.fulfilmentInstructions}</p>
                {item.fulfilment === "MANUAL" && (
                  <p className="qg-goodie-notice">
                    Fulfilment is handled manually. An access reward does not
                    automatically activate an incident pack or a third-party
                    service.
                  </p>
                )}
                {item.requiresShipping && (
                  <fieldset
                    className="qg-goodie-shipping"
                    disabled={busy || Boolean(pending)}
                  >
                    <legend>Private delivery details</legend>
                    <p>
                      Used for this order only. These details are not stored in
                      browser storage.
                    </p>
                    {(
                      [
                        {
                          key: "recipientName",
                          label: "Recipient name",
                          max: 80,
                          required: true,
                        },
                        {
                          key: "addressLine1",
                          label: "Address line 1",
                          max: 160,
                          required: true,
                        },
                        {
                          key: "addressLine2",
                          label: "Address line 2",
                          max: 160,
                        },
                        { key: "city", label: "City", max: 80, required: true },
                        { key: "region", label: "State or region", max: 80 },
                        {
                          key: "postalCode",
                          label: "Postal code",
                          max: 24,
                          required: true,
                        },
                        {
                          key: "countryCode",
                          label: "Country code (2 letters)",
                          max: 2,
                          required: true,
                        },
                        {
                          key: "contactEmail",
                          label: "Contact email",
                          max: 254,
                        },
                        { key: "phone", label: "Phone number", max: 40 },
                      ] as const
                    ).map((field) => (
                      <label key={field.key}>
                        {field.label}
                        <input
                          value={shipping[field.key]}
                          required={"required" in field && field.required}
                          maxLength={field.max}
                          type={field.key === "contactEmail" ? "email" : "text"}
                          pattern={
                            field.key === "countryCode"
                              ? "[A-Za-z]{2}"
                              : undefined
                          }
                          onChange={(event) =>
                            setShipping((previous) => ({
                              ...previous,
                              [field.key]: event.target.value,
                            }))
                          }
                        />
                      </label>
                    ))}
                  </fieldset>
                )}
                <label className="qg-goodie-consent">
                  <input
                    type="checkbox"
                    checked={consent}
                    disabled={busy || Boolean(pending)}
                    onChange={(event) => setConsent(event.target.checked)}
                  />
                  I confirm the coin cost and delivery method shown above.
                </label>
                {error && (
                  <p role="alert" className="qg-goodie-error">
                    {error} <Link to="/goodies/orders">View my orders</Link>
                  </p>
                )}
                {pending && !busy && (
                  <p className="qg-goodie-notice">
                    The outcome is not yet confirmed. Retry sends the same
                    request ID and delivery details so a successful order is not
                    charged twice. You can also check{" "}
                    <Link to="/goodies/orders">my orders</Link>.
                  </p>
                )}
                <div className="qg-goodie-actions">
                  <button type="button" disabled={busy} onClick={close}>
                    Cancel
                  </button>
                  <button
                    className="primary"
                    type="submit"
                    disabled={
                      busy ||
                      !consent ||
                      (!pending &&
                        (!item.available ||
                          !wallet.data ||
                          (shortfall !== null && shortfall > 0)))
                    }
                  >
                    {busy
                      ? "Recording redemption…"
                      : pending
                        ? "Retry same redemption"
                        : "Confirm and redeem"}
                  </button>
                </div>
              </form>
            )
          )}
        </>
      )}
    </GoodieDialog>
  );
}
export function GoodiePagination({
  page,
  total,
  size,
  hasNext,
  onChange,
}: {
  page: number;
  total: number;
  size: number;
  hasNext: boolean;
  onChange: (page: number) => void;
}) {
  if (total <= size && page === 0) return null;
  return (
    <nav className="qg-goodie-pagination" aria-label="Goodies pagination">
      <button
        type="button"
        disabled={page === 0}
        onClick={() => onChange(Math.max(0, page - 1))}
      >
        Previous page
      </button>
      <span>
        Page {page + 1} of {Math.max(1, Math.ceil(total / size))}
      </span>
      <button
        type="button"
        disabled={!hasNext}
        onClick={() => onChange(page + 1)}
      >
        Next page
      </button>
    </nav>
  );
}
export function GoodieOrdersPage() {
  const { user } = useSession();
  return (
    <RequireUser>
      {user && <OwnerOrders key={user.id} ownerId={user.id} />}
    </RequireUser>
  );
}
function OwnerOrders({ ownerId }: { ownerId: string }) {
  const [page, setPage] = useState(0),
    [cancelling, setCancelling] = useState<GoodieOrder | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [params] = useSearchParams();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["goodie-orders", ownerId, page],
    queryFn: () => api<GoodieOrderPage>(`/goodies/orders?page=${page}&size=20`),
    retry: false,
  });
  const orderId = params.get("order");
  const requested = useQuery({
    queryKey: ["goodie-order", ownerId, orderId],
    queryFn: () =>
      api<GoodieOrder>(`/goodies/orders/${encodeURIComponent(orderId!)}`),
    enabled: Boolean(orderId),
    retry: false,
  });
  const orders = query.data?.items ?? [];
  const requestedExtra =
    requested.data && !orders.some((order) => order.id === requested.data.id)
      ? requested.data
      : null;
  async function cancel() {
    if (!cancelling || busy) return;
    setBusy(true);
    setError("");
    try {
      await api(
        `/goodies/orders/${encodeURIComponent(cancelling.id)}/cancel`,
        "POST",
        { expectedVersion: cancelling.version },
      );
      setCancelling(null);
      await client.invalidateQueries();
    } catch (failure) {
      setError(failureMessage(failure));
      await query.refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="qg-orders">
      <PageTitle
        eyebrow="YOUR REDEMPTIONS"
        title="My Goodies orders"
        description="Order status, delivery instructions and authorized digital downloads."
        actions={
          <Link className="button" to="/goodies">
            <ArrowLeft size={14} /> Back to goodies
          </Link>
        }
      />
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={query.refetch} />
      ) : (
        <>
          {requested.isError && (
            <p className="qg-goodie-error" role="alert">
              {failureMessage(requested.error)}
            </p>
          )}
          <div className="qg-order-list">
            {requestedExtra && (
              <OrderCard
                key={requestedExtra.id}
                order={requestedExtra}
                selected
                onCancel={setCancelling}
              />
            )}
            {orders.map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                selected={order.id === orderId}
                onCancel={setCancelling}
              />
            ))}
          </div>
          {orders.length === 0 && !requestedExtra && (
            <Empty title="Your first goodie is waiting">
              Browse the store to find a useful reward for your next study
              session.
            </Empty>
          )}
          <GoodiePagination
            page={page}
            total={query.data.total}
            size={query.data.size}
            hasNext={query.data.hasNext}
            onChange={setPage}
          />
        </>
      )}
      <GoodieDialog
        open={Boolean(cancelling)}
        title="Cancel this order?"
        busy={busy}
        onClose={() => setCancelling(null)}
      >
        <p>
          Cancel {cancelling?.title} before processing begins? The server will
          return its coins and stock once.
        </p>
        {error && (
          <p role="alert" className="qg-goodie-error">
            {error}
          </p>
        )}
        <div className="qg-goodie-actions">
          <button
            type="button"
            disabled={busy}
            onClick={() => setCancelling(null)}
          >
            Keep order
          </button>
          <button type="button" disabled={busy} onClick={() => void cancel()}>
            {busy ? "Cancelling…" : "Confirm cancellation"}
          </button>
        </div>
      </GoodieDialog>
    </div>
  );
}
function OrderCard({
  order,
  selected,
  onCancel,
}: {
  order: GoodieOrder;
  selected: boolean;
  onCancel: (order: GoodieOrder) => void;
}) {
  return (
    <article
      className="qg-order-card"
      data-order-id={order.id}
      data-selected={selected || undefined}
      aria-label={order.title}
    >
      <header>
        <div>
          <h2>{order.title}</h2>
          <small>
            Order {order.id} · {goodieTime(order.createdAt)}
          </small>
        </div>
        <span
          className={
            "qg-goodie-status " +
            (order.status === "FULFILLED" ? "is-ready" : "")
          }
        >
          {order.status.toLowerCase()}
        </span>
      </header>
      <div className="qg-order-summary">
        <strong>
          <Coins size={13} /> {order.priceCoins} coins
        </strong>
        <span>
          {order.fulfilment === "DIGITAL"
            ? "Digital reward"
            : "Manual fulfilment"}
        </span>
        {order.fulfilmentSlaDays && (
          <span>Delivery guidance: up to {order.fulfilmentSlaDays} days</span>
        )}
      </div>
      <p>{order.fulfilmentInstructions}</p>
      {order.fulfilmentNote && (
        <p>
          <strong>Fulfilment note:</strong> {order.fulfilmentNote}
        </p>
      )}
      {order.refundReason && (
        <p>
          <strong>Refund / cancellation:</strong> {order.refundReason}
        </p>
      )}
      <div className="qg-goodie-actions">
        {order.downloadAvailable && order.status === "FULFILLED" && (
          <a
            className="button primary"
            href={`/api/goodies/orders/${encodeURIComponent(order.id)}/download`}
            download
          >
            <Download size={14} /> Download reward
          </a>
        )}
        {order.canCancel && (
          <button type="button" onClick={() => onCancel(order)}>
            Cancel order
          </button>
        )}
      </div>
      {order.shipping && (
        <details className="qg-order-details">
          <summary>Private delivery details</summary>
          <p>
            {order.shipping.recipientName}
            <br />
            {order.shipping.addressLine1}
            <br />
            {order.shipping.addressLine2}
            {order.shipping.addressLine2 && <br />}
            {order.shipping.city}, {order.shipping.region}{" "}
            {order.shipping.postalCode}
            <br />
            {order.shipping.countryCode}
            <br />
            {order.shipping.contactEmail}
            <br />
            {order.shipping.phone}
          </p>
        </details>
      )}
      <details className="qg-order-details">
        <summary>Order & download rules</summary>
        <p>{order.provenance}</p>
        <p>
          A refunded digital order loses future download access. Previously
          downloaded copies cannot be erased. Manual fulfilment is an
          administrator report, not an external provider verification.
        </p>
      </details>
    </article>
  );
}
