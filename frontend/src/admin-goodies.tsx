import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  Archive,
  CheckCircle2,
  ClipboardList,
  Download,
  Eye,
  Gift,
  Plus,
  Save,
  Search,
  ShieldCheck,
} from "lucide-react";
import { api, ApiError } from "./api";
import { GoodieIllustration } from "./goodie-illustration";
import {
  GoodieDialog,
  GoodiePagination,
  goodieCategories,
  goodieTime,
} from "./goodies";
import type {
  AdminGoodie,
  AdminGoodieBody,
  AdminGoodieCatalogue,
  GoodieArtifact,
  GoodieOrder,
  GoodieOrderPage,
} from "./goodies-types";
import { Empty, ErrorState, Loading, useSession, useUnsaved } from "./ui";
import "./admin-goodies.css";

const messageOf = (failure: unknown) =>
  failure instanceof Error
    ? failure.message
    : "The request did not complete. Your changes remain in this form.";
const freshProduct = (): AdminGoodieBody => ({
  title: "",
  summary: "",
  description: "",
  category: "DIGITAL",
  priceCoins: 5,
  fulfilment: "DIGITAL",
  illustrationId: "CARDS",
  featured: false,
  requiresShipping: false,
  artifactId: null,
  manualReady: false,
  fulfilmentSlaDays: null,
  fulfilmentInstructions: "",
  sortOrder: 0,
});
const productBody = (item: AdminGoodie): AdminGoodieBody => ({
  title: item.title,
  summary: item.summary,
  description: item.description,
  category: item.category,
  priceCoins: item.priceCoins,
  fulfilment: item.fulfilment,
  illustrationId: item.illustrationId,
  featured: Boolean(item.featured),
  requiresShipping: item.requiresShipping,
  artifactId: item.artifactId,
  manualReady: item.manualReady,
  fulfilmentSlaDays: item.fulfilmentSlaDays,
  fulfilmentInstructions: item.fulfilmentInstructions,
  sortOrder: item.sortOrder,
});

export function AdminGoodiesPage() {
  const { user } = useSession();
  if (!user || user.role !== "ADMIN")
    return (
      <section className="panel state">
        <ShieldCheck size={28} />
        <h2>Administrator access required</h2>
        <p>
          Goodies authoring and private fulfilment records are available to
          administrators.
        </p>
        <Link to="/admin/login">Administrator sign in</Link>
      </section>
    );
  return <GoodiesAdministration key={user.id} ownerId={user.id} />;
}
function GoodiesAdministration({ ownerId }: { ownerId: string }) {
  const [params, setParams] = useSearchParams();
  const orders = params.get("goodiesView") === "orders";
  return (
    <div className="ag-page">
      <header className="ag-header">
        <div>
          <span className="eyebrow">REDEMPTIONS, WITH CLEAR RULES</span>
          <h1>Goodies studio</h1>
          <p>
            Publish useful rewards, manage real inventory and fulfil learner
            orders.
          </p>
        </div>
        <Link to="/goodies" className="button">
          <Eye size={14} /> View learner store
        </Link>
      </header>
      <nav className="ag-tabs" aria-label="Goodies administration">
        <button
          type="button"
          aria-pressed={!orders}
          onClick={() =>
            setParams((previous) => {
              const next = new URLSearchParams(previous);
              next.delete("goodiesView");
              return next;
            })
          }
        >
          <Gift size={15} /> Products
        </button>
        <button
          type="button"
          aria-pressed={orders}
          onClick={() =>
            setParams((previous) => {
              const next = new URLSearchParams(previous);
              next.set("goodiesView", "orders");
              return next;
            })
          }
        >
          <ClipboardList size={15} /> Order queue
        </button>
      </nav>
      <div hidden={!orders}>
        <AdminOrderQueue ownerId={ownerId} />
      </div>
      <div hidden={orders}>
        <AdminProducts ownerId={ownerId} />
      </div>
    </div>
  );
}
function AdminProducts({ ownerId }: { ownerId: string }) {
  const [q, setQ] = useState(""),
    [page, setPage] = useState(0),
    [selected, setSelected] = useState<AdminGoodie | "new" | null>(null);
  const [dirty, setDirty] = useState(false);
  const query = useQuery({
    queryKey: ["admin-goodies", ownerId, "products", q, page],
    queryFn: () =>
      api<AdminGoodieCatalogue>(
        `/admin/goodies/products?q=${encodeURIComponent(q)}&page=${page}&size=20`,
      ),
    retry: false,
  });
  function select(next: AdminGoodie | "new") {
    if (
      !dirty ||
      window.confirm(
        "Leave this product's unsaved edits? They will be discarded.",
      )
    ) {
      setSelected(next);
      setDirty(false);
    }
  }
  return (
    <>
      <div className="ag-toolbar">
        <label>
          <Search size={15} />
          <input
            type="search"
            aria-label="Search Goodies products"
            placeholder="Search products…"
            value={q}
            onChange={(event) => {
              setQ(event.target.value);
              setPage(0);
            }}
          />
        </label>
        <button className="primary" type="button" onClick={() => select("new")}>
          <Plus size={15} /> New goodie
        </button>
      </div>
      <div className="ag-products-layout">
        <section className="ag-product-list" aria-label="Goodies products">
          {query.isPending ? (
            <Loading />
          ) : query.isError ? (
            <ErrorState error={query.error} retry={query.refetch} />
          ) : (
            <>
              {query.data.items.length ? (
                query.data.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={
                      "ag-product-select " +
                      (selected !== "new" && selected?.id === item.id
                        ? "is-selected"
                        : "")
                    }
                    aria-pressed={
                      selected !== "new" && selected?.id === item.id
                    }
                    onClick={() => select(item)}
                  >
                    <strong>{item.title}</strong>
                    <span>
                      {item.publication.toLowerCase()} · v{item.version}
                      {item.hasUnpublishedChanges
                        ? " · unpublished changes"
                        : ""}
                    </span>
                    <small>
                      {item.priceCoins === null
                        ? "Not priced"
                        : `${item.priceCoins} coins`}{" "}
                      · {item.fulfilment.toLowerCase()}
                    </small>
                  </button>
                ))
              ) : (
                <Empty title="No products found">
                  Create an original reward to begin.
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
        </section>
        <section className="ag-editor" aria-label="Goodie editor">
          {selected ? (
            <GoodieEditor
              key={selected === "new" ? "new" : selected.id}
              ownerId={ownerId}
              original={selected === "new" ? null : selected}
              artifacts={query.data?.artifacts ?? []}
              illustrations={query.data?.illustrations ?? []}
              onDirty={setDirty}
              onCreated={(item) => {
                setSelected(item);
                setDirty(false);
              }}
            />
          ) : (
            <Empty title="Make the next goodie useful.">
              Choose a product or create a new draft. Existing published
              editions remain live while you edit.
            </Empty>
          )}
        </section>
      </div>
    </>
  );
}
function GoodieEditor({
  ownerId,
  original,
  artifacts,
  illustrations,
  onDirty,
  onCreated,
}: {
  ownerId: string;
  original: AdminGoodie | null;
  artifacts: GoodieArtifact[];
  illustrations: string[];
  onDirty: (dirty: boolean) => void;
  onCreated: (item: AdminGoodie) => void;
}) {
  const [baseline, setBaseline] = useState(original),
    [draft, setDraft] = useState<AdminGoodieBody>(() =>
      original ? productBody(original) : freshProduct(),
    );
  const [id, setId] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [preview, setPreview] = useState<{
    product: AdminGoodie;
    errors: string[];
    valid: boolean;
  } | null>(null);
  const [publish, setPublish] = useState<
      "PUBLISHED" | "COMING_SOON" | "ARCHIVED" | null
    >(null),
    [stock, setStock] = useState("");
  const pending = useRef(false),
    alive = useRef(true);
  const client = useQueryClient();
  const dirty =
    JSON.stringify(draft) !==
      JSON.stringify(baseline ? productBody(baseline) : freshProduct()) ||
    (!baseline && Boolean(id));
  useUnsaved(dirty);
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const update = <K extends keyof AdminGoodieBody>(
    key: K,
    value: AdminGoodieBody[K],
  ) => setDraft((previous) => ({ ...previous, [key]: value }));
  async function run<T>(
    path: string,
    method: string,
    body: unknown,
    success: (result: T) => void,
    message: string,
  ) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api<T>(path, method, body);
      if (!alive.current) return;
      success(result);
      setNotice(message);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["admin-goodies", ownerId] }),
        client.invalidateQueries({ queryKey: ["goodies"] }),
        client.invalidateQueries({ queryKey: ["goodies-featured"] }),
      ]);
    } catch (failure) {
      if (alive.current) setError(messageOf(failure));
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function replace(item: AdminGoodie) {
    setBaseline(item);
    setDraft(productBody(item));
  }
  function save() {
    const path = baseline
      ? `/admin/goodies/products/${encodeURIComponent(baseline.id)}`
      : "/admin/goodies/products";
    void run<AdminGoodie>(
      path,
      baseline ? "PUT" : "POST",
      {
        ...draft,
        ...(baseline ? { expectedVersion: baseline.version } : { id }),
      },
      (saved) => {
        replace(saved);
        if (!baseline) onCreated(saved);
      },
      "Draft saved. Publish explicitly to change the learner store.",
    );
  }
  async function reload() {
    if (
      !baseline ||
      (dirty &&
        !window.confirm(
          "Replace your unsaved edits with the current server edition?",
        ))
    )
      return;
    await run<AdminGoodie>(
      `/admin/goodies/products/${encodeURIComponent(baseline.id)}`,
      "GET",
      undefined,
      replace,
      "Current server edition loaded.",
    );
  }
  const actionPath = baseline
    ? `/admin/goodies/products/${encodeURIComponent(baseline.id)}`
    : "";
  return (
    <>
      <header className="ag-editor-header">
        <div>
          <h2>{baseline ? baseline.title : "New goodie"}</h2>
          <small>
            {baseline
              ? `${baseline.id} · editing v${baseline.version} · live ${baseline.liveVersion === null ? "none" : `v${baseline.liveVersion}`}`
              : "A new product is always saved as a draft."}
          </small>
        </div>
        {baseline && (
          <button type="button" disabled={busy} onClick={() => void reload()}>
            Reload server edition
          </button>
        )}
      </header>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <fieldset className="ag-fields" disabled={busy}>
          {!baseline && (
            <label>
              Stable product ID
              <input
                required
                minLength={3}
                maxLength={80}
                pattern="[a-z0-9][a-z0-9-]{2,79}"
                value={id}
                onChange={(event) => setId(event.target.value)}
                placeholder="original-learning-kit"
              />
            </label>
          )}
          <label>
            Product title
            <input
              required
              minLength={3}
              maxLength={160}
              value={draft.title}
              onChange={(event) => update("title", event.target.value)}
            />
          </label>
          <label>
            Short summary
            <textarea
              required
              minLength={10}
              maxLength={300}
              rows={2}
              value={draft.summary}
              onChange={(event) => update("summary", event.target.value)}
            />
          </label>
          <label>
            Description
            <textarea
              required
              minLength={20}
              maxLength={10000}
              rows={5}
              value={draft.description}
              onChange={(event) => update("description", event.target.value)}
            />
          </label>
          <div className="ag-fields-two">
            <label>
              Category
              <select
                value={draft.category}
                onChange={(event) =>
                  update(
                    "category",
                    event.target.value as AdminGoodieBody["category"],
                  )
                }
              >
                {goodieCategories
                  .filter((entry) => entry.id !== "ALL")
                  .map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Coin price
              <input
                type="number"
                min={1}
                max={1000000}
                step={1}
                value={draft.priceCoins ?? ""}
                onChange={(event) =>
                  update(
                    "priceCoins",
                    event.target.value === ""
                      ? null
                      : Number(event.target.value),
                  )
                }
              />
            </label>
            <label>
              Fulfilment method
              <select
                value={draft.fulfilment}
                onChange={(event) =>
                  update(
                    "fulfilment",
                    event.target.value as "DIGITAL" | "MANUAL",
                  )
                }
              >
                <option value="DIGITAL">Digital download</option>
                <option value="MANUAL">Manual fulfilment</option>
              </select>
            </label>
            <label>
              Illustration
              <select
                value={draft.illustrationId}
                onChange={(event) =>
                  update(
                    "illustrationId",
                    event.target.value as AdminGoodieBody["illustrationId"],
                  )
                }
              >
                {(illustrations.length
                  ? illustrations
                  : [
                      "CARDS",
                      "SQL",
                      "CANVAS",
                      "MUG",
                      "BOTTLE",
                      "HOODIE",
                      "CAP",
                      "TSHIRT",
                      "ACCESS",
                      "COUPON",
                      "EXPERIENCE",
                    ]
                ).map((entry) => (
                  <option key={entry} value={entry}>
                    {entry.toLowerCase()}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Display order
              <input
                type="number"
                min={0}
                max={10000}
                step={1}
                value={draft.sortOrder}
                onChange={(event) =>
                  update("sortOrder", Number(event.target.value))
                }
              />
            </label>
          </div>
          <label className="ag-checkbox">
            <input
              type="checkbox"
              checked={draft.featured}
              onChange={(event) => update("featured", event.target.checked)}
            />{" "}
            Featured in the learner store
          </label>
          {draft.fulfilment === "DIGITAL" ? (
            <>
              <label>
                Reviewed digital artifact
                <select
                  value={draft.artifactId ?? ""}
                  onChange={(event) =>
                    update("artifactId", event.target.value || null)
                  }
                >
                  <option value="">Choose an allowed artifact</option>
                  {artifacts.map((artifact) => (
                    <option key={artifact.id} value={artifact.id}>
                      {artifact.title}
                    </option>
                  ))}
                </select>
              </label>
              {draft.artifactId && (
                <a
                  href={`/api/admin/goodies/artifacts/${encodeURIComponent(draft.artifactId)}/download`}
                  download
                >
                  <Download size={13} /> Review selected artifact
                </a>
              )}
              <p className="ag-help">
                Digital rewards use a server-held, reviewed artifact. Arbitrary
                uploads and external download URLs are not supported.
              </p>
            </>
          ) : (
            <>
              <div className="ag-fields-two">
                <label>
                  Delivery SLA (days)
                  <input
                    type="number"
                    min={1}
                    max={90}
                    step={1}
                    value={draft.fulfilmentSlaDays ?? ""}
                    onChange={(event) =>
                      update(
                        "fulfilmentSlaDays",
                        event.target.value === ""
                          ? null
                          : Number(event.target.value),
                      )
                    }
                  />
                </label>
              </div>
              <label className="ag-checkbox">
                <input
                  type="checkbox"
                  checked={draft.requiresShipping}
                  onChange={(event) =>
                    update("requiresShipping", event.target.checked)
                  }
                />{" "}
                Requires private shipping details
              </label>
              <label className="ag-checkbox">
                <input
                  type="checkbox"
                  checked={draft.manualReady}
                  onChange={(event) =>
                    update("manualReady", event.target.checked)
                  }
                />{" "}
                Manual delivery is configured and genuinely ready
              </label>
              <p className="ag-help">
                Published manual rewards also require positive inventory and
                clear delivery instructions. Access does not automatically grant
                paid entitlements.
              </p>
            </>
          )}
          <label>
            Public fulfilment instructions
            <textarea
              maxLength={4000}
              rows={3}
              value={draft.fulfilmentInstructions}
              onChange={(event) =>
                update("fulfilmentInstructions", event.target.value)
              }
            />
          </label>
          <p className="ag-help">
            This delivery information appears in the public store. Never include
            coupon secrets, access credentials or private customer information
            here. Record order-specific details in the private fulfilment note.
          </p>
          <button className="primary" type="submit" disabled={!dirty || busy}>
            <Save size={14} /> {busy ? "Saving…" : "Save draft"}
          </button>
        </fieldset>
      </form>
      {error && (
        <p role="alert" className="qg-goodie-error">
          {error} Your form has been preserved.
        </p>
      )}
      {notice && (
        <p role="status" className="qg-goodie-notice">
          {notice}
        </p>
      )}
      <section
        className="ag-local-preview"
        aria-label="Unsaved product preview"
      >
        <div className="ag-local-preview-art">
          <GoodieIllustration kind={draft.illustrationId} />
        </div>
        <div>
          <span className="eyebrow">FORM PREVIEW · NOT LIVE</span>
          <h3>{draft.title || "Product title"}</h3>
          <p>{draft.summary || "The short summary will appear here."}</p>
          <strong>
            {draft.priceCoins === null
              ? "Price not set"
              : `${draft.priceCoins} coins`}
          </strong>
        </div>
      </section>
      {baseline && (
        <>
          <div className="ag-publishing">
            <h3>Review & publication</h3>
            <p>
              Saving a draft keeps the previous live edition unchanged. Review
              the saved edition before publishing.
            </p>
            {dirty && (
              <p className="ag-help">
                Save or reload your edits before validating or publishing.
              </p>
            )}
            <div className="ag-actions">
              <button
                type="button"
                disabled={busy || dirty}
                onClick={() =>
                  void run<{
                    product: AdminGoodie;
                    errors: string[];
                    valid: boolean;
                  }>(
                    actionPath + "/preview",
                    "GET",
                    undefined,
                    setPreview,
                    "Saved preview loaded.",
                  )
                }
              >
                <Eye size={14} /> Preview saved edition
              </button>
              <button
                type="button"
                disabled={busy || dirty}
                onClick={() =>
                  void run<{
                    version: number;
                    valid: boolean;
                    errors: string[];
                  }>(
                    actionPath + "/validate",
                    "GET",
                    undefined,
                    (validation) => {
                      setPreview({ product: baseline, ...validation });
                    },
                    "Readiness checks completed.",
                  )
                }
              >
                <CheckCircle2 size={14} /> Validate readiness
              </button>
              <button
                type="button"
                disabled={busy || dirty}
                onClick={() => setPublish("COMING_SOON")}
              >
                Publish coming soon
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy || dirty}
                onClick={() => setPublish("PUBLISHED")}
              >
                Publish available reward
              </button>
              <button
                type="button"
                disabled={busy || dirty || baseline.publication === "ARCHIVED"}
                onClick={() => setPublish("ARCHIVED")}
              >
                <Archive size={14} /> Archive product
              </button>
            </div>
          </div>
          {draft.fulfilment === "MANUAL" && (
            <form
              className="ag-stock"
              onSubmit={(event) => {
                event.preventDefault();
                void run<AdminGoodie>(
                  actionPath + "/stock",
                  "PUT",
                  {
                    expectedStockVersion: baseline.stockVersion,
                    stock: Number(stock),
                  },
                  (saved) => {
                    setBaseline(saved);
                    setStock("");
                  },
                  "Inventory updated separately from the product edition.",
                );
              }}
            >
              <h3>Real inventory</h3>
              <p>
                Current stock: {baseline.stockRemaining ?? "not configured"}.
                Product edits never reset stock.
              </p>
              <label>
                Set available stock
                <input
                  required
                  type="number"
                  min={0}
                  max={100000}
                  step={1}
                  value={stock}
                  disabled={busy}
                  onChange={(event) => setStock(event.target.value)}
                />
              </label>
              <button disabled={busy || stock === ""} type="submit">
                Update inventory
              </button>
            </form>
          )}
        </>
      )}
      <GoodieDialog
        open={Boolean(preview)}
        title="Saved goodie preview"
        onClose={() => setPreview(null)}
      >
        {preview && (
          <>
            <div className="ag-local-preview-art">
              <GoodieIllustration kind={preview.product.illustrationId} />
            </div>
            <h3>{preview.product.title}</h3>
            <p>{preview.product.description}</p>
            <p>
              {preview.product.priceCoins ?? "Not priced"} coins · version{" "}
              {preview.product.version}
            </p>
            <h4>Readiness</h4>
            {preview.errors.length ? (
              <ul>
                {preview.errors.map((text, index) => (
                  <li key={index}>{text}</li>
                ))}
              </ul>
            ) : (
              <p>Server readiness checks passed for this saved edition.</p>
            )}
            <p className="ag-help">
              Readiness validation checks configuration; it does not verify
              physical delivery or third-party services.
            </p>
          </>
        )}
      </GoodieDialog>
      <GoodieDialog
        open={Boolean(publish)}
        title={
          publish === "ARCHIVED"
            ? "Archive this product?"
            : "Publish this product?"
        }
        busy={busy}
        onClose={() => setPublish(null)}
      >
        <p>
          {publish === "ARCHIVED"
            ? "This removes the product from the public store. Existing orders remain available under their recorded terms."
            : publish === "COMING_SOON"
              ? "This edition will appear as coming soon. Learners cannot redeem it."
              : "This saved edition will become redeemable if the server's price, inventory and fulfilment checks pass."}
        </p>
        <div className="qg-goodie-actions">
          <button
            type="button"
            disabled={busy}
            onClick={() => setPublish(null)}
          >
            Keep editing
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => {
              if (!publish || !baseline) return;
              void run<AdminGoodie>(
                actionPath + (publish === "ARCHIVED" ? "/archive" : "/publish"),
                "POST",
                {
                  expectedVersion: baseline.version,
                  ...(publish === "ARCHIVED" ? {} : { publication: publish }),
                },
                (saved) => {
                  replace(saved);
                  setPublish(null);
                },
                publish === "ARCHIVED"
                  ? "Product archived."
                  : "Saved edition published.",
              );
            }}
          >
            {busy
              ? "Updating…"
              : publish === "ARCHIVED"
                ? "Confirm archive"
                : "Confirm publication"}
          </button>
        </div>
        {error && (
          <p role="alert" className="qg-goodie-error">
            {error}
          </p>
        )}
      </GoodieDialog>
    </>
  );
}
function AdminOrderQueue({ ownerId }: { ownerId: string }) {
  const [status, setStatus] = useState("ALL"),
    [page, setPage] = useState(0),
    [selected, setSelected] = useState<GoodieOrder | null>(null);
  const query = useQuery({
    queryKey: ["admin-goodies", ownerId, "orders", status, page],
    queryFn: () =>
      api<GoodieOrderPage>(
        `/admin/goodies/orders?status=${status}&page=${page}&size=20`,
      ),
    retry: false,
  });
  return (
    <>
      <div className="ag-toolbar">
        <p>
          Private order records. Open delivery details only when needed for
          fulfilment.
        </p>
        <label>
          Order status
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(0);
            }}
          >
            {[
              "ALL",
              "PLACED",
              "PROCESSING",
              "FULFILLED",
              "CANCELLED",
              "REFUNDED",
            ].map((entry) => (
              <option key={entry} value={entry}>
                {entry.toLowerCase()}
              </option>
            ))}
          </select>
        </label>
      </div>
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={query.refetch} />
      ) : (
        <>
          <div className="ag-order-list">
            {query.data.items.map((order) => (
              <article key={order.id} data-order-id={order.id}>
                <div>
                  <h2>{order.title}</h2>
                  <small>
                    {order.id} · {goodieTime(order.createdAt)}
                  </small>
                </div>
                <span className="qg-goodie-status">
                  {order.status.toLowerCase()}
                </span>
                <strong>{order.priceCoins} coins</strong>
                <button type="button" onClick={() => setSelected(order)}>
                  Manage order
                </button>
              </article>
            ))}
          </div>
          {!query.data.items.length && (
            <Empty title="No orders in this queue">Try another status.</Empty>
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
      {selected && (
        <OrderManagement
          key={selected.id}
          original={selected}
          onClose={() => setSelected(null)}
        />
      )}
    </>
  );
}
function OrderManagement({
  original,
  onClose,
}: {
  original: GoodieOrder;
  onClose: () => void;
}) {
  const [order, setOrder] = useState(original),
    [status, setStatus] = useState(""),
    [note, setNote] = useState(""),
    [reason, setReason] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const client = useQueryClient();
  const dirty = Boolean(note || reason);
  useUnsaved(dirty);
  function close() {
    if (
      !busy &&
      (!dirty || window.confirm("Discard unsaved fulfilment notes?"))
    )
      onClose();
  }
  const targets =
    order.status === "PLACED"
      ? ["PROCESSING", "CANCELLED"]
      : order.status === "PROCESSING"
        ? ["FULFILLED", "CANCELLED"]
        : order.status === "FULFILLED"
          ? ["REFUNDED"]
          : [];
  async function transition() {
    if (busy || !status) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await api<GoodieOrder>(
        `/admin/goodies/orders/${encodeURIComponent(order.id)}/transition`,
        "POST",
        { expectedVersion: order.version, status, note, reason },
      );
      setOrder(saved);
      setStatus("");
      setNote("");
      setReason("");
      setNotice(
        "Order updated. Balance and inventory changes are handled transactionally by the server.",
      );
      await client.invalidateQueries();
    } catch (failure) {
      setError(messageOf(failure));
      if (failure instanceof ApiError && failure.status === 409)
        setError(
          messageOf(failure) +
            " Close and reopen the order to review its current state; your notes remain here until then.",
        );
    } finally {
      setBusy(false);
    }
  }
  return (
    <GoodieDialog open title="Manage Goodies order" busy={busy} onClose={close}>
      <h3>{order.title}</h3>
      <p>
        Order {order.id} · version {order.version} ·{" "}
        {order.status.toLowerCase()}
      </p>
      <p>
        {order.priceCoins} coins · {order.fulfilment.toLowerCase()} fulfilment
      </p>
      <p>{order.fulfilmentInstructions}</p>
      {order.shipping && (
        <details className="ag-private-shipping">
          <summary>Reveal private delivery details</summary>
          <dl>
            {Object.entries(order.shipping)
              .filter(([, value]) => value)
              .map(([key, value]) => (
                <div key={key}>
                  <dt>{key.replace(/([A-Z])/g, " $1")}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
          </dl>
        </details>
      )}
      {order.fulfilmentNote && (
        <p>Recorded fulfilment: {order.fulfilmentNote}</p>
      )}
      {order.refundReason && <p>Recorded reason: {order.refundReason}</p>}
      {targets.length > 0 ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void transition();
          }}
        >
          <fieldset className="ag-fields" disabled={busy}>
            <label>
              New order status
              <select
                required
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                <option value="">Choose a transition</option>
                {targets.map((entry) => (
                  <option key={entry} value={entry}>
                    {entry.toLowerCase()}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Fulfilment note
              <textarea
                value={note}
                maxLength={2000}
                minLength={
                  status === "FULFILLED" && order.fulfilment === "MANUAL"
                    ? 10
                    : undefined
                }
                required={
                  status === "FULFILLED" && order.fulfilment === "MANUAL"
                }
                rows={3}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
            <label>
              Cancellation or refund reason
              <textarea
                value={reason}
                maxLength={500}
                minLength={
                  ["CANCELLED", "REFUNDED"].includes(status) ? 5 : undefined
                }
                required={["CANCELLED", "REFUNDED"].includes(status)}
                rows={2}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <p className="ag-help">
              Marking fulfilled is your manual delivery report. It does not
              verify an external shipment or grant a paid entitlement. Refunds
              revoke future digital downloads; downloaded copies cannot be
              erased.
            </p>
            <button
              className="primary"
              type="submit"
              disabled={busy || !status}
            >
              {busy ? "Updating order…" : "Confirm order update"}
            </button>
          </fieldset>
        </form>
      ) : (
        <p>
          This order is in a final state. No further transition is available.
        </p>
      )}
      {error && (
        <p role="alert" className="qg-goodie-error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="qg-goodie-notice">
          {notice}
        </p>
      )}
    </GoodieDialog>
  );
}
