import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowRight, CalendarDays, Gift, Megaphone, X } from "lucide-react";
import { api } from "./api";
import { Badge, Empty, ErrorState, Loading } from "./ui";
import type { Content } from "./types";
import "./site-content.css";

export interface SiteContent {
  version: number;
  brandName: string;
  tagline: string;
  heroEyebrow: string;
  heroHeadline: string;
  heroDescription: string;
  heroCtaLabel: string;
  heroCtaUrl: string;
  secondaryCtaLabel: string;
  secondaryCtaUrl: string;
  contactEmail: string;
  contactUrl: string;
  footerText: string;
  faqs: { question: string; answer: string }[];
  footerLinks: { label: string; url: string }[];
}
export interface Campaign {
  id: string;
  version: number;
  kind: "ANNOUNCEMENT" | "EVENT" | "OFFER";
  title: string;
  summary: string;
  body: string;
  placement: string;
  ctaLabel: string;
  ctaUrl: string;
  startsAt: string;
  endsAt: string;
  eventAt: string;
  offerCode: string;
  offerLabel: string;
  upcoming?: boolean;
}
export function useSiteContent() {
  return useQuery({
    queryKey: ["site"],
    queryFn: () => api<SiteContent>("/site"),
    staleTime: 15000,
  });
}
export function SiteLink({
  url,
  children,
  className,
}: {
  url: string;
  children: React.ReactNode;
  className?: string;
}) {
  if (url.startsWith("/") && !url.startsWith("//") && !/[\\\r\n]/.test(url))
    return (
      <Link className={className} to={url}>
        {children}
      </Link>
    );
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" && !parsed.username && !parsed.password)
      return (
        <a
          className={className}
          href={parsed.href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {children}
        </a>
      );
  } catch {
    /* Invalid authored destinations are never followed. */
  }
  return <span className={className}>{children}</span>;
}
function formatTime(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date)
    : "";
}
function useCurrentTime() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
function activeCampaign(item: Campaign, now: number) {
  return (
    (!item.startsAt || Date.parse(item.startsAt) <= now) &&
    (!item.endsAt || now < Date.parse(item.endsAt))
  );
}
export function CampaignCard({ item }: { item: Campaign }) {
  const Icon =
    item.kind === "EVENT"
      ? CalendarDays
      : item.kind === "OFFER"
        ? Gift
        : Megaphone;
  return (
    <article className={`campaign-card campaign-${item.kind.toLowerCase()}`}>
      <span className="campaign-icon">
        <Icon size={21} />
      </span>
      <div className="campaign-card-copy">
        <span className="eyebrow">
          {item.kind === "OFFER"
            ? "CURRENT OFFER"
            : item.kind === "EVENT"
              ? "LEARNING EVENT"
              : "FROM THE STUDIO"}
        </span>
        <h3>{item.title}</h3>
        <p>{item.summary}</p>
        {item.eventAt && (
          <time dateTime={item.eventAt}>{formatTime(item.eventAt)}</time>
        )}
        {item.offerLabel && (
          <strong className="campaign-offer-label">{item.offerLabel}</strong>
        )}
        {item.offerCode && (
          <span className="campaign-code">
            Code: <code>{item.offerCode}</code>
            <small>Eligibility and checkout terms apply.</small>
          </span>
        )}
        {item.endsAt && (
          <small>Available until {formatTime(item.endsAt)}</small>
        )}
      </div>
      <div className="campaign-actions">
        {item.kind === "EVENT" && (
          <Link className="button" to={`/events/${item.id}`}>
            Event details <ArrowRight size={14} />
          </Link>
        )}
        {item.ctaLabel && item.ctaUrl && (
          <SiteLink className="button primary" url={item.ctaUrl}>
            {item.ctaLabel}
            <ArrowRight size={14} />
          </SiteLink>
        )}
      </div>
    </article>
  );
}
export function CampaignCards({
  placement,
}: {
  placement: "HOME" | "DASHBOARD" | "PRICING";
}) {
  const now = useCurrentTime();
  const query = useQuery({
    queryKey: ["campaigns", placement],
    queryFn: () => api<Campaign[]>(`/campaigns?placement=${placement}`),
    staleTime: 15000,
    refetchInterval: 60000,
  });
  if (query.isError)
    return (
      <div className="campaign-error">
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      </div>
    );
  const active = query.data?.filter((item) => activeCampaign(item, now)) ?? [];
  if (!active.length) return null;
  return (
    <section className="campaign-cards" aria-label="Announcements and offers">
      {active.map((item) => (
        <CampaignCard key={item.id} item={item} />
      ))}
    </section>
  );
}
export function SiteAnnouncements() {
  const now = useCurrentTime();
  const [dismissed, setDismissed] = useState<string[]>([]);
  const query = useQuery({
    queryKey: ["campaigns", "BANNER"],
    queryFn: () => api<Campaign[]>("/campaigns?placement=BANNER"),
    staleTime: 15000,
    refetchInterval: 60000,
  });
  const item = query.data?.find(
    (value) =>
      activeCampaign(value, now) &&
      !dismissed.includes(`${value.id}:${value.version}`),
  );
  if (!item) return null;
  return (
    <aside className="site-announcement" aria-label="Platform announcement">
      <Megaphone size={18} />
      <div>
        <strong>{item.title}</strong>
        {item.summary && <span>{item.summary}</span>}
      </div>
      {item.ctaUrl && item.ctaLabel && (
        <SiteLink url={item.ctaUrl}>
          {item.ctaLabel}
          <ArrowRight size={14} />
        </SiteLink>
      )}
      <button
        type="button"
        aria-label="Dismiss announcement for this visit"
        onClick={() =>
          setDismissed((value) => [...value, `${item.id}:${item.version}`])
        }
      >
        <X size={16} />
      </button>
    </aside>
  );
}
export function DailyChallenge({ compact = false }: { compact?: boolean }) {
  const query = useQuery({
    queryKey: ["daily-challenge"],
    queryFn: () =>
      api<{ date: string; item: Content | null }>("/daily-challenge"),
    staleTime: 15000,
  });
  if (compact && !query.data?.item) return null;
  return (
    <section className="daily-challenge">
      <div className="daily-challenge-title">
        <CalendarDays size={20} />
        <span className="eyebrow">DAILY CHALLENGE · UTC</span>
      </div>
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : query.data.item ? (
        <>
          <h2>{query.data.item.title}</h2>
          <p>{query.data.item.summary}</p>
          <div className="daily-challenge-meta">
            <Badge>{query.data.item.difficulty}</Badge>
            <span>{query.data.item.minutes} min</span>
            <time>{query.data.date}</time>
          </div>
          <Link
            className="button primary"
            to={`/content/${query.data.item.id}`}
          >
            Open today’s problem <ArrowRight size={15} />
          </Link>
          <small>
            Practice results and verified completion are recorded separately.
          </small>
        </>
      ) : (
        <Empty title="Today’s challenge is not scheduled.">
          Browse the DSA catalogue while the next challenge is prepared.
        </Empty>
      )}
    </section>
  );
}
