import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Plus, Save, ShieldCheck } from "lucide-react";
import { api } from "./api";
import { Empty, ErrorState, Loading, useSession, useUnsaved } from "./ui";
import {
  studioRows,
  type StudioBlueprint,
  type StudioBlueprintRound,
} from "./interview-studio-types";
import "./interview-studio.css";

type AdminRound = StudioBlueprintRound & { prompt?: string };
type Blueprint = Omit<StudioBlueprint, "rounds"> & { rounds: AdminRound[] };
const criterion = (index: number) => ({
  id: `criterion-${index}`,
  title: "",
  description: "",
  weight: 1,
  required: true,
  evidenceTypes: ["TRANSCRIPT"],
});
const round = (index: number): AdminRound => ({
  position: index,
  title: "",
  taskKind: "TEXT",
  minutes: 5,
  threshold: 6,
  prompt: "",
  criteria: [criterion(1), criterion(2), criterion(3)],
});
const blankBlueprint = (): Blueprint => ({
  id: "",
  version: 0,
  title: "",
  category: "TECH",
  level: "INTERMEDIATE",
  summary: "",
  generic: true,
  sourceLabel: "Original Quavik practice blueprint",
  sourceUrl: "",
  sourceCheckedAt: "",
  rounds: [round(0), round(1), round(2)],
});
export function AdminInterviewStudioPage() {
  const { user } = useSession();
  const [tab, setTab] = useState("blueprints");
  if (user?.role !== "ADMIN")
    return (
      <section className="is-panel">
        <h2>Administrator access required</h2>
        <Link to="/admin/login">Administrator sign in</Link>
      </section>
    );
  return (
    <section className="is-page is-admin-page">
      <header className="is-section-heading">
        <div>
          <span className="eyebrow">INTERVIEW OPERATIONS</span>
          <h1>Interview studio</h1>
          <p>
            Publish original practice rubrics and manage explicit credit rules.
            Provider keys remain server configuration.
          </p>
        </div>
        <ShieldCheck size={25} />
      </header>
      <nav className="is-action-row" aria-label="Interview administration">
        {["blueprints", "policy", "packs", "promos"].map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {
              {
                blueprints: "Round blueprints",
                policy: "Credit policy",
                packs: "Credit packs",
                promos: "Private promos",
              }[id]
            }
          </button>
        ))}
      </nav>
      <div hidden={tab !== "blueprints"}>
        <BlueprintDesk ownerId={user.id} />
      </div>
      {["policy", "packs", "promos"].map((id) => (
        <div hidden={tab !== id} key={id}>
          <CreditAdminDesk ownerId={user.id} kind={id as CreditKind} />
        </div>
      ))}
    </section>
  );
}
function BlueprintDesk({ ownerId }: { ownerId: string }) {
  const client = useQueryClient(),
    lock = useRef(false);
  const q = useQuery({
    queryKey: ["studio-admin-blueprints", ownerId],
    queryFn: async () =>
      studioRows(
        await api<{ items: Blueprint[] }>("/admin/interview-studio/blueprints"),
      ),
    retry: false,
  });
  const [draft, setDraft] = useState<Blueprint | null>(null),
    [baseline, setBaseline] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const dirty = !!draft && JSON.stringify(draft) !== baseline;
  useUnsaved(dirty);
  const change = <K extends keyof Blueprint>(key: K, value: Blueprint[K]) =>
    setDraft((p) => (p ? { ...p, [key]: value } : p));
  function open(item: Blueprint) {
    if (dirty && !window.confirm("Discard unsaved blueprint changes?")) return;
    const next = structuredClone(item);
    setDraft(next);
    setBaseline(JSON.stringify(next));
    setError("");
  }
  function updateRound(index: number, patch: Partial<AdminRound>) {
    if (draft)
      change(
        "rounds",
        draft.rounds.map((item, i) =>
          i === index ? { ...item, ...patch } : item,
        ),
      );
  }
  async function save(action = "save") {
    if (!draft || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      let saved: Blueprint;
      const path = "/admin/interview-studio/blueprints";
      if (action !== "save")
        saved = await api<Blueprint>(
          `${path}/${encodeURIComponent(draft.id)}/${action}`,
          "POST",
          { expectedVersion: draft.version },
        );
      else {
        const { id, version } = draft;
        const body = {
          title: draft.title,
          category: draft.category,
          level: draft.level,
          summary: draft.summary,
          sourceLabel: draft.sourceLabel,
          sourceUrl: draft.sourceUrl ?? "",
          sourceCheckedAt: draft.sourceCheckedAt ?? "",
          generic: true,
          rounds: draft.rounds.map(({ position: _position, ...row }) => {
            void _position;
            return row;
          }),
        };
        saved = await api<Blueprint>(
          draft.version ? `${path}/${encodeURIComponent(id)}` : path,
          draft.version ? "PUT" : "POST",
          {
            ...body,
            ...(draft.version ? { expectedVersion: version } : { id }),
          },
        );
      }
      setDraft(saved);
      setBaseline(JSON.stringify(saved));
      await client.invalidateQueries({
        queryKey: ["studio-admin-blueprints", ownerId],
      });
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "The saved version could not be confirmed. Your edits remain here.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="is-admin-grid">
      <section className="is-panel">
        <div className="is-section-heading">
          <h2>Original blueprints</h2>
          <button type="button" onClick={() => open(blankBlueprint())}>
            <Plus size={14} />
            New blueprint
          </button>
        </div>
        {q.isPending ? (
          <Loading />
        ) : q.isError ? (
          <ErrorState error={q.error} retry={q.refetch} />
        ) : q.data.length ? (
          <ul className="is-plain-list">
            {q.data.map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => open(item)}>
                  {item.title}
                </button>
                <small>
                  v{item.version} · {item.publication ?? "DRAFT"}
                </small>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="No blueprints">
            Create an original, explicitly generic practice path.
          </Empty>
        )}
      </section>
      <section className="is-panel">
        {!draft ? (
          <p>
            Choose a blueprint or create a draft. Published versions remain live
            until another version is explicitly published.
          </p>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <fieldset className="is-fields" disabled={busy}>
              <h2>{draft.version ? "Edit blueprint" : "New blueprint"}</h2>
              <label>
                Stable blueprint ID
                <input
                  required
                  pattern="[a-z0-9][a-z0-9-]{2,79}"
                  value={draft.id}
                  disabled={draft.version > 0}
                  onChange={(e) => change("id", e.target.value)}
                />
              </label>
              <label>
                Blueprint title
                <input
                  required
                  maxLength={180}
                  value={draft.title}
                  onChange={(e) => change("title", e.target.value)}
                />
              </label>
              <label>
                Category
                <select
                  value={draft.category}
                  onChange={(e) =>
                    change("category", e.target.value as Blueprint["category"])
                  }
                >
                  {["TECH", "MANAGEMENT", "GENERAL"].map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label>
                Level
                <select
                  value={draft.level}
                  onChange={(e) =>
                    change("level", e.target.value as Blueprint["level"])
                  }
                >
                  {["BEGINNER", "INTERMEDIATE", "ADVANCED"].map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label>
                Blueprint summary
                <textarea
                  required
                  maxLength={3000}
                  value={draft.summary}
                  onChange={(e) => change("summary", e.target.value)}
                />
              </label>
              <label>
                Source label
                <input
                  required
                  maxLength={200}
                  value={draft.sourceLabel}
                  onChange={(e) => change("sourceLabel", e.target.value)}
                />
              </label>
              <p className="is-small">
                These are original generic practice rubrics, not claims about a
                named company's actual interview process.
              </p>
              {draft.rounds.map((item, index) => (
                <fieldset className="is-repeatable" key={index}>
                  <legend>Round {index + 1}</legend>
                  <label>
                    Round title
                    <input
                      required
                      maxLength={180}
                      value={item.title}
                      onChange={(e) =>
                        updateRound(index, { title: e.target.value })
                      }
                    />
                  </label>
                  <div className="is-fields-two">
                    <label>
                      Task type
                      <select
                        value={item.taskKind}
                        onChange={(e) =>
                          updateRound(index, {
                            taskKind: e.target.value as AdminRound["taskKind"],
                          })
                        }
                      >
                        {["TEXT", "CODE", "WHITEBOARD"].map((value) => (
                          <option key={value}>{value}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Authored minutes
                      <input
                        type="number"
                        required
                        min={3}
                        max={120}
                        value={item.minutes}
                        onChange={(e) =>
                          updateRound(index, {
                            minutes: Number(e.target.value),
                          })
                        }
                      />
                    </label>
                    <label>
                      Advance threshold
                      <input
                        type="number"
                        required
                        min={0}
                        max={10}
                        step={0.5}
                        value={item.threshold}
                        onChange={(e) =>
                          updateRound(index, {
                            threshold: Number(e.target.value),
                          })
                        }
                      />
                    </label>
                  </div>
                  <label>
                    Round prompt
                    <textarea
                      required
                      maxLength={4000}
                      value={item.prompt ?? ""}
                      onChange={(e) =>
                        updateRound(index, { prompt: e.target.value })
                      }
                    />
                  </label>
                  {item.criteria.map((c, ci) => (
                    <div className="is-repeatable" key={ci}>
                      <h4>Criterion {ci + 1}</h4>
                      <label>
                        Criterion ID
                        <input
                          required
                          maxLength={80}
                          value={c.id}
                          onChange={(e) =>
                            updateRound(index, {
                              criteria: item.criteria.map((v, i) =>
                                i === ci ? { ...v, id: e.target.value } : v,
                              ),
                            })
                          }
                        />
                      </label>
                      <label>
                        Criterion title
                        <input
                          required
                          maxLength={180}
                          value={c.title}
                          onChange={(e) =>
                            updateRound(index, {
                              criteria: item.criteria.map((v, i) =>
                                i === ci ? { ...v, title: e.target.value } : v,
                              ),
                            })
                          }
                        />
                      </label>
                      <label>
                        Criterion description
                        <textarea
                          required
                          maxLength={2000}
                          value={c.description}
                          onChange={(e) =>
                            updateRound(index, {
                              criteria: item.criteria.map((v, i) =>
                                i === ci
                                  ? { ...v, description: e.target.value }
                                  : v,
                              ),
                            })
                          }
                        />
                      </label>
                      <label>
                        Weight
                        <input
                          type="number"
                          required
                          min={1}
                          max={10}
                          value={c.weight}
                          onChange={(e) =>
                            updateRound(index, {
                              criteria: item.criteria.map((v, i) =>
                                i === ci
                                  ? { ...v, weight: Number(e.target.value) }
                                  : v,
                              ),
                            })
                          }
                        />
                      </label>
                      <label className="is-check">
                        <input
                          type="checkbox"
                          checked={c.required}
                          onChange={(e) =>
                            updateRound(index, {
                              criteria: item.criteria.map((v, i) =>
                                i === ci
                                  ? { ...v, required: e.target.checked }
                                  : v,
                              ),
                            })
                          }
                        />
                        Required criterion
                      </label>
                      <div
                        role="group"
                        aria-label={`Evidence for criterion ${ci + 1}`}
                      >
                        {["TRANSCRIPT", "CODE", "DIAGRAM", "TEXT"].map(
                          (type) => (
                            <label className="is-check" key={type}>
                              <input
                                type="checkbox"
                                checked={c.evidenceTypes.includes(type)}
                                onChange={(e) =>
                                  updateRound(index, {
                                    criteria: item.criteria.map((v, i) =>
                                      i === ci
                                        ? {
                                            ...v,
                                            evidenceTypes: e.target.checked
                                              ? [...v.evidenceTypes, type]
                                              : v.evidenceTypes.filter(
                                                  (value) => value !== type,
                                                ),
                                          }
                                        : v,
                                    ),
                                  })
                                }
                              />
                              {type}
                            </label>
                          ),
                        )}
                      </div>
                      {item.criteria.length > 3 && (
                        <button
                          type="button"
                          onClick={() =>
                            updateRound(index, {
                              criteria: item.criteria.filter(
                                (_, i) => i !== ci,
                              ),
                            })
                          }
                        >
                          Remove criterion {ci + 1}
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    disabled={item.criteria.length >= 8}
                    onClick={() =>
                      updateRound(index, {
                        criteria: [
                          ...item.criteria,
                          criterion(item.criteria.length + 1),
                        ],
                      })
                    }
                  >
                    Add criterion
                  </button>
                  {draft.rounds.length > 3 && (
                    <button
                      type="button"
                      onClick={() =>
                        change(
                          "rounds",
                          draft.rounds.filter((_, i) => i !== index),
                        )
                      }
                    >
                      Remove round {index + 1}
                    </button>
                  )}
                </fieldset>
              ))}
              <button
                type="button"
                disabled={draft.rounds.length >= 5}
                onClick={() =>
                  change("rounds", [
                    ...draft.rounds,
                    round(draft.rounds.length),
                  ])
                }
              >
                Add round
              </button>
              <div className="is-action-row">
                <button className="primary" type="submit">
                  <Save size={14} />
                  {busy ? "Saving blueprint…" : "Save blueprint draft"}
                </button>
                <button
                  type="button"
                  disabled={!draft.version || dirty}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Publish this saved blueprint version for new sessions?",
                      )
                    )
                      void save("publish");
                  }}
                >
                  Publish blueprint
                </button>
                <button
                  type="button"
                  disabled={!draft.version || dirty}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Archive this blueprint for future sessions?",
                      )
                    )
                      void save("archive");
                  }}
                >
                  Archive blueprint
                </button>
              </div>
              {dirty && (
                <p className="is-small">
                  Save changes before publishing or archiving. Existing session
                  snapshots are unchanged.
                </p>
              )}
            </fieldset>
          </form>
        )}
        {error && (
          <p className="is-error" role="alert">
            {error}
          </p>
        )}
      </section>
    </div>
  );
}

type CreditKind = "policy" | "packs" | "promos";
type RecordValue = string | number | boolean | null;
type CreditRecord = Record<string, RecordValue>;
const defaults: Record<CreditKind, CreditRecord> = {
  policy: {
    version: 0,
    welcomeCredits: 15,
    welcomeExpiryDays: 30,
    monthlyPlanCredits: 10,
    rewardCredits: 5,
    rewardMinActiveSeconds: 300,
    rewardExpiryDays: 30,
  },
  packs: {
    id: "",
    title: "",
    description: "",
    credits: 15,
    priceMinor: 100,
    currency: "INR",
    mode: "TEST",
    enabled: false,
  },
  promos: {
    label: "",
    code: "",
    credits: 5,
    expiresAt: "",
    maxRedemptions: 1,
    enabled: false,
  },
};
const fieldRules: Record<
  string,
  { label: string; min?: number; max?: number; length?: number }
> = {
  welcomeCredits: { label: "Welcome credits", min: 0, max: 240 },
  welcomeExpiryDays: { label: "Welcome expiry days", min: 1, max: 365 },
  monthlyPlanCredits: {
    label: "Monthly legacy-pass credits",
    min: 0,
    max: 240,
  },
  rewardCredits: { label: "Practice reward credits", min: 0, max: 240 },
  rewardMinActiveSeconds: {
    label: "Minimum active seconds for reward",
    min: 60,
    max: 7200,
  },
  rewardExpiryDays: { label: "Reward expiry days", min: 1, max: 365 },
  id: { label: "Stable pack ID", length: 45 },
  title: { label: "Pack title", length: 160 },
  description: { label: "Pack description", length: 1000 },
  credits: { label: "Credit quantity", min: 1, max: 10000 },
  priceMinor: {
    label: "Price in minor currency units",
    min: 100,
    max: 100000000,
  },
  currency: { label: "Currency" },
  mode: { label: "Payment mode" },
  enabled: { label: "Enabled" },
  label: { label: "Private promo label", length: 120 },
  code: { label: "Private promo code", length: 64 },
  expiresAt: { label: "Promo expires at (UTC ISO, optional)", length: 40 },
  maxRedemptions: { label: "Maximum redemptions", min: 1, max: 10000 },
};
function CreditAdminDesk({
  ownerId,
  kind,
}: {
  ownerId: string;
  kind: CreditKind;
}) {
  const client = useQueryClient(),
    lock = useRef(false),
    base = `/admin/interview-studio/credits/${kind}`;
  const q = useQuery({
    queryKey: ["studio-admin-credits", ownerId, kind],
    queryFn: () => api<CreditRecord | { items: CreditRecord[] }>(base),
    retry: false,
  });
  const [draft, setDraft] = useState<CreditRecord | null>(null),
    [baseline, setBaseline] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [secret, setSecret] = useState("");
  const dirty = !!draft && JSON.stringify(draft) !== baseline;
  useUnsaved(dirty);
  const rows = q.data
    ? kind === "policy"
      ? [q.data as CreditRecord]
      : studioRows(q.data as { items: CreditRecord[] })
    : [];
  function open(row: CreditRecord) {
    if (dirty && !window.confirm("Discard unsaved credit settings?")) return;
    setDraft({ ...row });
    setBaseline(JSON.stringify(row));
    setError("");
    setSecret("");
  }
  async function save() {
    if (!draft || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const existing =
        kind === "policy" || typeof draft.editVersion === "number";
      const body: CreditRecord = {};
      for (const key of Object.keys(defaults[kind])) {
        if (
          key === "version" ||
          (existing &&
            ((kind === "promos" && key === "code") ||
              (kind === "packs" && (key === "id" || key === "mode"))))
        )
          continue;
        body[key] = draft[key] ?? defaults[kind][key];
      }
      if (kind === "promos") body.expiresAt = body.expiresAt || null;
      if (existing)
        body.expectedVersion = Number(
          draft[kind === "policy" ? "version" : "editVersion"] ?? 0,
        );
      const result = await api<CreditRecord>(
        kind === "policy"
          ? base
          : existing
            ? `${base}/${encodeURIComponent(String(draft.id))}`
            : base,
        existing ? "PUT" : "POST",
        body,
      );
      if (kind === "promos" && typeof result.code === "string")
        setSecret(result.code);
      const clean = { ...result };
      delete clean.code;
      setDraft(clean);
      setBaseline(JSON.stringify(clean));
      await client.invalidateQueries({
        queryKey: ["studio-admin-credits", ownerId, kind],
      });
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "The credit setting could not be confirmed. Your changes remain here.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="is-admin-grid">
      <section className="is-panel">
        <div className="is-section-heading">
          <h2>
            {kind === "policy"
              ? "Grant policy"
              : kind === "packs"
                ? "Purchasable credit packs"
                : "Private promo codes"}
          </h2>
          {kind !== "policy" && (
            <button type="button" onClick={() => open({ ...defaults[kind] })}>
              <Plus size={14} />
              New {kind === "packs" ? "credit pack" : "promo"}
            </button>
          )}
        </div>
        {q.isPending ? (
          <Loading />
        ) : q.isError ? (
          <ErrorState error={q.error} retry={q.refetch} />
        ) : rows.length ? (
          <ul className="is-plain-list">
            {rows.map((item, index) => (
              <li key={String(item.id ?? index)}>
                <button type="button" onClick={() => open(item)}>
                  {String(item.title ?? item.label ?? "Edit grant policy")}
                </button>
                <small>
                  {kind !== "policy"
                    ? item.enabled
                      ? "Enabled"
                      : "Disabled"
                    : "Server-enforced eligibility"}
                </small>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="No records yet">
            Create an explicit configuration; nothing is granted by this page.
          </Empty>
        )}
      </section>
      <section className="is-panel">
        {draft ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <fieldset className="is-fields" disabled={busy}>
              <h2>Edit {kind}</h2>
              {Object.keys(defaults[kind])
                .filter(
                  (key) =>
                    key !== "version" &&
                    !(
                      kind === "promos" &&
                      key === "code" &&
                      typeof draft.editVersion === "number"
                    ),
                )
                .map((key) => {
                  const rule = fieldRules[key];
                  const immutable =
                    kind === "packs" &&
                    typeof draft.editVersion === "number" &&
                    ["id", "mode"].includes(key);
                  return (
                    <label
                      className={key === "enabled" ? "is-check" : ""}
                      key={key}
                    >
                      {key === "enabled" ? (
                        <>
                          <input
                            type="checkbox"
                            checked={draft[key] === true}
                            onChange={(e) =>
                              setDraft({ ...draft, [key]: e.target.checked })
                            }
                          />
                          {rule.label}
                        </>
                      ) : (
                        <>
                          {rule.label}
                          {["currency", "mode"].includes(key) ? (
                            <select
                              value={String(draft[key] ?? defaults[kind][key])}
                              disabled={immutable}
                              onChange={(e) =>
                                setDraft({ ...draft, [key]: e.target.value })
                              }
                            >
                              {(key === "currency"
                                ? ["INR", "USD", "EUR", "GBP"]
                                : ["TEST", "LIVE"]
                              ).map((value) => (
                                <option key={value}>{value}</option>
                              ))}
                            </select>
                          ) : key === "description" ? (
                            <textarea
                              required
                              maxLength={rule.length}
                              value={String(draft[key] ?? "")}
                              onChange={(e) =>
                                setDraft({ ...draft, [key]: e.target.value })
                              }
                            />
                          ) : (
                            <input
                              required={key !== "expiresAt"}
                              disabled={immutable}
                              type={rule.min !== undefined ? "number" : "text"}
                              min={rule.min}
                              max={rule.max}
                              maxLength={rule.length}
                              pattern={
                                key === "id"
                                  ? "[a-z0-9][a-z0-9-]{0,44}"
                                  : key === "code"
                                    ? "[A-Z0-9_-]{8,64}"
                                    : undefined
                              }
                              value={String(
                                draft[key] ?? defaults[kind][key] ?? "",
                              )}
                              onChange={(e) =>
                                setDraft({
                                  ...draft,
                                  [key]:
                                    rule.min !== undefined
                                      ? Number(e.target.value)
                                      : e.target.value,
                                })
                              }
                            />
                          )}
                        </>
                      )}
                    </label>
                  );
                })}
              <p className="is-small">
                {kind === "packs"
                  ? "TEST and LIVE are separate payment modes. Enabling a pack does not configure the payment provider. Price and credit quantity are frozen in each server order."
                  : kind === "promos"
                    ? "The server shows a new promo code once. Copy it privately; codes are not stored in browser storage. Disable an existing promo to archive it."
                    : "Changes affect future eligible grants. The server preserves existing credit ledger entries and checks verified-account, plan, and reward eligibility."}
              </p>
              <button className="primary" type="submit" disabled={!dirty}>
                {busy ? "Saving credit settings…" : "Save credit settings"}
              </button>
            </fieldset>
          </form>
        ) : (
          <p>Select a server record to review its current version.</p>
        )}
        {secret && (
          <div className="is-notice">
            <label>
              New private promo code
              <input
                readOnly
                value={secret}
                autoComplete="off"
                data-sensitive="promo-code"
              />
            </label>
            <p>
              Shown only in this response. Copy privately before leaving this
              panel.
            </p>
          </div>
        )}
        {error && (
          <p className="is-error" role="alert">
            {error}
          </p>
        )}
      </section>
    </div>
  );
}
