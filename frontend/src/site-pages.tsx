import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { api } from "./api";
import { Badge, Empty, ErrorState, Loading, Markdown, PageTitle } from "./ui";
import { CampaignCard, DailyChallenge, type Campaign } from "./site-content";
import type { Content, Page } from "./types";

export function EventsPage() {
  const { id } = useParams();
  const query = useQuery({
    queryKey: ["events", id],
    queryFn: () =>
      id
        ? api<Campaign>(`/events/${encodeURIComponent(id)}`).then((item) => [
            item,
          ])
        : api<Campaign[]>("/events"),
  });
  return (
    <div className="events-page">
      <PageTitle
        eyebrow="LEARN TOGETHER"
        title={id ? "Event details" : "Events & announcements"}
        description="Published learning sessions, community events and platform announcements. Times are shown in your device timezone."
      />
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : query.data.length ? (
        <section className="campaign-cards">
          {query.data.map((item) => (
            <div key={item.id}>
              <CampaignCard item={item} />
              {id && (
                <div className="panel campaign-detail">
                  <Badge>
                    {item.upcoming ? "Upcoming" : "Published event"}
                  </Badge>
                  <Markdown>{item.body}</Markdown>
                </div>
              )}
            </div>
          ))}
        </section>
      ) : (
        <Empty title="No events are scheduled yet.">
          New learning sessions will appear here after publication.
        </Empty>
      )}
    </div>
  );
}
export function DailyChallengePage() {
  const [page, setPage] = useState(0);
  const history = useQuery({
    queryKey: ["daily-history", page],
    queryFn: () =>
      api<Page<{ date: string; item: Content }>>(
        `/daily-challenges/history?page=${page}&size=12`,
      ),
  });
  return (
    <>
      <PageTitle
        eyebrow="ONE QUESTION. A LITTLE MOMENTUM."
        title="Daily challenge"
        description="An authored practice selection, with a UTC schedule and a browsable archive."
      />
      <DailyChallenge />
      <section className="panel daily-archive">
        <h2>Previous challenges</h2>
        {history.isPending ? (
          <Loading />
        ) : history.isError ? (
          <ErrorState
            error={history.error}
            retry={() => void history.refetch()}
          />
        ) : history.data.items.length ? (
          <>
            {history.data.items.map((row) => (
              <Link
                key={row.date}
                className="daily-archive-row"
                to={`/content/${row.item.id}`}
              >
                <time>{row.date}</time>
                <strong>{row.item.title}</strong>
                <Badge>{row.item.difficulty}</Badge>
                <ArrowRight size={16} />
              </Link>
            ))}
            <div className="pagination">
              <button
                disabled={page === 0}
                onClick={() => setPage((value) => value - 1)}
              >
                Previous
              </button>
              <span>Page {page + 1}</span>
              <button
                disabled={(page + 1) * 12 >= history.data.total}
                onClick={() => setPage((value) => value + 1)}
              >
                Next
              </button>
            </div>
          </>
        ) : (
          <Empty title="No published challenges in the archive." />
        )}
      </section>
    </>
  );
}
