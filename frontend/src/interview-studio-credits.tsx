import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Clock3, CreditCard, RefreshCw, ShieldCheck } from "lucide-react";
import { api } from "./api";
import { CreditPack } from "./interview-credit-pack";
import "./interview-studio-credits.css";
import { Empty, ErrorState, Loading } from "./ui";
import type {
  StudioCreditPack,
  StudioCreditWallet,
} from "./interview-studio-types";

type Ledger = {
  id: string;
  kind: string;
  amountSeconds: number;
  referenceKind: string;
  createdAt: string;
};
const openCreditCheckout = (url: string) => window.location.assign(url);
export function StudioCreditsPanel({
  ownerId,
  navigateToCheckout = openCreditCheckout,
}: {
  ownerId: string;
  navigateToCheckout?: (url: string) => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [promo, setPromo] = useState(""),
    [page, setPage] = useState(0);
  const client = useQueryClient(),
    locked = useRef(false);
  const wallet = useQuery({
    queryKey: ["studio-credit-wallet", ownerId],
    queryFn: () => api<StudioCreditWallet>("/interview-studio/credits"),
    retry: false,
  });
  const packs = useQuery({
    queryKey: ["studio-credit-packs", ownerId],
    queryFn: () =>
      api<{
        items: StudioCreditPack[];
        paymentMode: "TEST" | "LIVE";
        paymentAvailable: boolean;
        unavailableReason: string;
      }>("/interview-studio/credits/packs"),
    retry: false,
  });
  const ledger = useQuery({
    queryKey: ["studio-credit-history", ownerId, page],
    queryFn: () =>
      api<{ items: Ledger[]; total: number; page: number; size: number }>(
        `/interview-studio/credits/history?page=${page}&size=20`,
      ),
    retry: false,
  });
  const activePacks = (packs.data?.items ?? [])
    .filter((pack) => pack.enabled)
    .sort((a, b) => a.credits - b.credits || a.id.localeCompare(b.id));
  async function change(path: string, body: unknown, message: string) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api("/interview-studio" + path, "POST", body);
      setNotice(message);
      if (path.endsWith("/promo")) setPromo("");
      await client.invalidateQueries({
        queryKey: ["studio-credit-wallet", ownerId],
      });
      await client.invalidateQueries({
        queryKey: ["studio-credit-history", ownerId],
      });
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "The credit action did not complete. Check the ledger before retrying.",
      );
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="is-credit-page">
      <section className="is-panel is-credit-overview">
        <div className="is-section-heading">
          <div>
            <span className="eyebrow">YOUR PRACTICE, YOUR PACE</span>
            <h2>Interview credits</h2>
            <p>
              Minutes for thoughtful conversations, code and design practice.
            </p>
          </div>
          <Clock3 size={24} />
        </div>
        {wallet.isPending ? (
          <Loading />
        ) : wallet.isError ? (
          <ErrorState error={wallet.error} retry={wallet.refetch} />
        ) : (
          <>
            <div className="is-credit-metrics">
              <div>
                <span>Available credits</span>
                <strong>
                  {wallet.data.availableCredits.toLocaleString("en", {
                    maximumFractionDigits: 2,
                  })}
                </strong>
                <small>
                  <span>{wallet.data.availableSeconds} seconds available</span>
                  <span> · one credit = one minute</span>
                </small>
              </div>
              <div>
                <span>Reserved for rounds</span>
                <strong>
                  {wallet.data.heldCredits.toLocaleString("en", {
                    maximumFractionDigits: 2,
                  })}
                </strong>
                <small>Unused reserved minutes return after the round</small>
              </div>
              <div>
                <span>One credit</span>
                <strong>{wallet.data.secondsPerCredit}s</strong>
                <small>Of server-recorded active interview time</small>
              </div>
            </div>
            {wallet.data.availableSeconds < 0 && (
              <p className="is-error">
                Your account has a credit debt following a reversed purchase.
                The amount is shown honestly; new reservations may be
                unavailable until it is covered.
              </p>
            )}
            <p>{wallet.data.notice}</p>
            <div className="is-credit-quick-links">
              <Link className="button primary" to="/interview?studio=setup">
                Prepare an interview
              </Link>
              <Link to="/billing/return">Payment history</Link>
              <a href="#interview-credit-packs">Compare credit packs</a>
            </div>
            <p className="is-small">
              Eligible verified accounts can claim{" "}
              {wallet.data.policy.welcomeCredits} welcome credits; eligible
              earlier incident/company passes may receive up to{" "}
              {wallet.data.policy.monthlyPlanCredits} monthly credits under
              server rules. New Plus and Max learning plans do not include
              recurring AI credits. Visiting this page does not grant credits.
            </p>
            <div className="is-action-row">
              <button
                type="button"
                disabled={busy || !wallet.data.emailVerified}
                onClick={() =>
                  void change(
                    "/credits/sync",
                    {},
                    "Eligible credit grants checked. Your balance above is server-reported.",
                  )
                }
              >
                <RefreshCw size={14} />
                {busy ? "Checking credits…" : "Claim eligible credits"}
              </button>
              {wallet.data.canClaimReward && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void change(
                      "/credits/rewards/claim",
                      {},
                      "Interview reward eligibility checked on the server.",
                    )
                  }
                >
                  <ShieldCheck size={14} /> Claim completed-practice reward
                </button>
              )}
            </div>
            {!wallet.data.emailVerified && (
              <p className="is-notice">
                Verify your email before claiming the verified-account welcome
                grant.
              </p>
            )}
          </>
        )}
        {error && (
          <p className="is-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="is-notice" role="status">
            {notice}
          </p>
        )}
        <form
          className="is-promo-form"
          onSubmit={(event) => {
            event.preventDefault();
            void change(
              "/credits/promo",
              { code: promo },
              "Promo eligibility checked. Only the server can add credits.",
            );
          }}
        >
          <label>
            Private credit code
            <input
              minLength={8}
              maxLength={64}
              pattern="[A-Z0-9_-]{8,64}"
              value={promo}
              disabled={busy}
              onChange={(event) => setPromo(event.target.value.toUpperCase())}
              autoComplete="off"
            />
          </label>
          <button type="submit" disabled={busy || !promo}>
            Apply code
          </button>
        </form>
      </section>
      <section className="is-panel is-credit-shop" id="interview-credit-packs">
        <div className="is-section-heading">
          <h2>Choose your practice time</h2>
          <CreditCard size={20} />
        </div>
        <p>
          Pay once for minutes you can use across rounds. You review the maximum
          before joining; setup, device checks and explicit pauses use no
          credits. During a running round, coding and whiteboard time count too.
        </p>
        {packs.isPending ? (
          <Loading />
        ) : packs.isError ? (
          <ErrorState error={packs.error} retry={packs.refetch} />
        ) : (
          <>
            <p className="is-small">
              {packs.data.paymentAvailable
                ? `${packs.data.paymentMode === "LIVE" ? "LIVE checkout: real payment." : "TEST checkout: no live payment."} The price and quantity are frozen on the server.`
                : packs.data.unavailableReason ||
                  "Credit checkout is unavailable. No charge or credit grant will occur."}
            </p>
            <div className="is-credit-packs">
              {activePacks.map((pack, index) => (
                <CreditPack
                  key={`${ownerId}:${pack.id}:${pack.mode}`}
                  ownerId={ownerId}
                  pack={pack}
                  navigate={navigateToCheckout}
                  featured={activePacks.length >= 3 && index === 1}
                  baselineRate={(() => {
                    const smallest = activePacks.find(
                      (item) =>
                        item.currency === pack.currency &&
                        item.mode === pack.mode &&
                        item.credits > 0 &&
                        item.priceMinor > 0,
                    );
                    return smallest
                      ? smallest.priceMinor / smallest.credits
                      : undefined;
                  })()}
                />
              ))}
            </div>
            {!packs.data.items.some((pack) => pack.enabled) && (
              <Empty title="No credit packs available">
                You can still check welcome or plan-based grants above.
              </Empty>
            )}
          </>
        )}
      </section>
      <section
        className="is-panel is-credit-rules"
        aria-label="How interview credits work"
      >
        <h2>A clear budget for every round</h2>
        <div>
          <article>
            <strong>Before you join</strong>
            <p>
              See the round maximum and authorize it once. No automatic top-ups
              or surprise paid rounds.
            </p>
          </article>
          <article>
            <strong>While you practise</strong>
            <p>
              Only active interview time counts. Pauses and detected provider
              disconnections stop the meter.
            </p>
          </article>
          <article>
            <strong>After the round</strong>
            <p>
              Unused reserved time is released. Evaluation and the report are
              included in the quoted round budget.
            </p>
          </article>
        </div>
        <p className="is-small">
          Interview credits are separate from Quavik Coins and learning
          memberships. A checkout return cannot add credits; payment must be
          verified. Purchased credits do not expire; free and reward minutes
          have their own expiry dates.
        </p>
        {!!wallet.data?.lots.filter(
          (lot) => lot.balanceSeconds > 0 && !lot.revokedAt,
        ).length && (
          <details>
            <summary>View your minutes and expiry dates</summary>
            <ul className="is-credit-lots">
              {wallet.data.lots
                .filter((lot) => lot.balanceSeconds > 0 && !lot.revokedAt)
                .map((lot) => (
                  <li key={lot.id}>
                    <span>
                      {lot.source.replaceAll("_", " ").toLowerCase()} ·{" "}
                      {(lot.balanceSeconds / 60).toLocaleString("en", {
                        maximumFractionDigits: 2,
                      })}{" "}
                      minutes
                    </span>
                    <span>
                      {lot.expiresAt
                        ? `Expires ${new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(lot.expiresAt))} UTC`
                        : "No expiry"}
                    </span>
                  </li>
                ))}
            </ul>
          </details>
        )}
      </section>
      <section className="is-panel">
        <h2>Credit ledger</h2>
        {ledger.isPending ? (
          <Loading />
        ) : ledger.isError ? (
          <ErrorState error={ledger.error} retry={ledger.refetch} />
        ) : (
          <>
            {ledger.data.items.length ? (
              <div className="is-ledger">
                {ledger.data.items.map((entry) => (
                  <article key={entry.id}>
                    <span>
                      {entry.referenceKind.toLowerCase()} ·{" "}
                      {entry.kind.toLowerCase()}
                    </span>
                    <strong>
                      {entry.amountSeconds > 0 ? "+" : ""}
                      {entry.amountSeconds}s
                    </strong>
                    <time>
                      {new Date(entry.createdAt).toLocaleString("en", {
                        timeZone: "UTC",
                      })}{" "}
                      UTC
                    </time>
                  </article>
                ))}
              </div>
            ) : (
              <Empty title="No credit entries yet">
                Grants, active-time spending and reversals will be recorded
                here.
              </Empty>
            )}
            {(ledger.data.total > ledger.data.size || page > 0) && (
              <nav
                className="is-action-row"
                aria-label="Credit ledger pagination"
              >
                <button
                  type="button"
                  disabled={!page}
                  onClick={() => setPage((value) => value - 1)}
                >
                  Previous ledger page
                </button>
                <span>Page {page + 1}</span>
                <button
                  type="button"
                  disabled={(page + 1) * ledger.data.size >= ledger.data.total}
                  onClick={() => setPage((value) => value + 1)}
                >
                  Next ledger page
                </button>
              </nav>
            )}
          </>
        )}
      </section>
    </div>
  );
}
