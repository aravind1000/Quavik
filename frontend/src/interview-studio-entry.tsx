import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Camera,
  CameraOff,
  Clock3,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { api } from "./api";
import { ErrorState, Loading, useSession } from "./ui";
import type { CreditQuote, StudioCreditWallet } from "./interview-studio-types";

export function StudioEntryCredits({
  ownerId,
  quote,
  status,
  onRefresh,
  onReady,
  onClaimable,
  compact = false,
}: {
  ownerId: string;
  quote?: CreditQuote;
  status: string;
  onRefresh: () => Promise<unknown>;
  onReady: (value: boolean) => void;
  onClaimable?: (value: boolean, welcomeCredits: number) => void;
  compact?: boolean;
}) {
  const client = useQueryClient(),
    lock = useRef(false),
    alive = useRef(true);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const wallet = useQuery({
    queryKey: ["studio-credit-wallet", ownerId],
    queryFn: () => api<StudioCreditWallet>("/interview-studio/credits"),
    retry: false,
    staleTime: 0,
  });
  const canJoin = Boolean(
    wallet.isSuccess &&
    wallet.data.emailVerified &&
    (quote?.canJoin ?? (status === "READY" && quote?.canReserve)),
  );
  const canClaim = Boolean(
    wallet.isSuccess &&
    wallet.data.emailVerified &&
    wallet.data.canClaimWelcome &&
    quote &&
    wallet.data.availableSeconds + wallet.data.policy.welcomeCredits * 60 >=
      quote.requiredSeconds,
  );
  useEffect(() => {
    onReady(canJoin);
  }, [canJoin, onReady]);
  useEffect(() => {
    onClaimable?.(canClaim, wallet.data?.policy.welcomeCredits ?? 0);
  }, [canClaim, onClaimable, wallet.data?.policy.welcomeCredits]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function refresh(claim = false) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (claim) {
        if (!wallet.data?.canClaimWelcome) return;
        const saved = await api<StudioCreditWallet>(
          "/interview-studio/credits/sync",
          "POST",
          {},
        );
        client.setQueryData(["studio-credit-wallet", ownerId], saved);
      } else await wallet.refetch({ throwOnError: true });
      await onRefresh();
    } catch (failure) {
      if (alive.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Interview credits could not be checked. No successful grant or reservation is assumed.",
        );
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <section
      className={
        "is-panel is-entry-credits" +
        (compact ? " is-entry-credits-compact" : "")
      }
      aria-label="Interview credit check"
    >
      <div className="is-section-heading">
        <div>
          <span className="eyebrow">BEFORE YOU JOIN</span>
          <h2>
            <Clock3 size={17} />
            Interview credits
          </h2>
        </div>
        {canJoin && (
          <span className="badge">
            <ShieldCheck size={12} />
            Round budget ready
          </span>
        )}
      </div>
      {wallet.isPending ? (
        <Loading />
      ) : wallet.isError ? (
        <ErrorState error={wallet.error} retry={() => void refresh()} />
      ) : (
        <>
          <div className="is-entry-credit-values">
            <div>
              <small>Available</small>
              <strong>
                {wallet.data.availableCredits.toLocaleString("en", {
                  maximumFractionDigits: 2,
                })}{" "}
                credits
              </strong>
            </div>
            <div>
              <small>Already reserved</small>
              <strong>
                {wallet.data.heldCredits.toLocaleString("en", {
                  maximumFractionDigits: 2,
                })}{" "}
                credits
              </strong>
            </div>
            <div>
              <small>This round · maximum</small>
              <strong>
                {quote ? `${quote.requiredSeconds / 60} credits` : "Checking…"}
              </strong>
            </div>
          </div>
          <p className="is-small">
            One interview credit is 60 active seconds. Interview credits are
            separate from Quavik Coins. No time is charged during setup or
            device checks.
          </p>
          {!wallet.data.emailVerified ? (
            <p className="is-notice">
              Verify your email to claim eligible free credits or join.{" "}
              <Link to="/verify">Open email verification</Link>
            </p>
          ) : wallet.data.canClaimWelcome && !canJoin ? (
            <div className="is-entry-claim">
              <p>
                Your verified account is eligible for{" "}
                {wallet.data.policy.welcomeCredits} welcome interview credits.
                {compact
                  ? "Use them explicitly with Join & use free credits below."
                  : "Claim them explicitly, then continue."}
              </p>
              {!compact && (
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => void refresh(true)}
                >
                  {busy
                    ? "Checking eligible credits…"
                    : "Claim free credits & continue"}
                </button>
              )}
            </div>
          ) : !canJoin ? (
            <p className="is-notice">
              {quote?.shortfallSeconds
                ? `${quote.shortfallSeconds / 60} more interview credits are needed for this round.`
                : "This round’s funding has not been confirmed."}{" "}
              <Link to="/interview?studio=credits">
                Review interview credit options
              </Link>
            </p>
          ) : quote?.heldForRoundSeconds ? (
            <p className="is-small">
              This round already has a funded reservation. Resuming uses the
              existing hold.
            </p>
          ) : (
            <p className="is-small">
              You will explicitly authorize this round’s maximum before
              connecting. Unused reserved time is settled by the server.
            </p>
          )}
          <button
            className="is-credit-refresh"
            type="button"
            disabled={busy}
            onClick={() => void refresh()}
          >
            <RefreshCw size={13} />
            Refresh interview credit check
          </button>
        </>
      )}
      {error && (
        <p className="is-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export function StudioCandidateTile({
  stream,
  onPause,
}: {
  stream: MediaStream | null;
  onPause?: () => void;
}) {
  const { user } = useSession(),
    video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (video.current) video.current.srcObject = stream;
    return () => {
      if (video.current) video.current.srcObject = null;
    };
  }, [stream]);
  const ready = !!stream
    ?.getVideoTracks()
    .some(
      (track) => track.readyState === "live" && track.enabled && !track.muted,
    );
  return (
    <section className="is-candidate-tile" aria-label="Your local camera">
      <video
        ref={video}
        muted
        autoPlay
        playsInline
        hidden={!ready}
        aria-label="Your private camera"
      />
      {!ready && (
        <div className="is-candidate-placeholder">
          <CameraOff size={23} />
          <span>Camera off</span>
        </div>
      )}
      <span>{user?.displayName || "You"} · local only</span>
      {onPause && ready && (
        <button
          type="button"
          aria-label="Pause interview and camera"
          title="Pause interview and camera"
          onClick={onPause}
        >
          <Camera size={13} />
        </button>
      )}
    </section>
  );
}
