import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { AudioLines, CreditCard, History, UserRound } from "lucide-react";
import { api } from "./api";
import { Empty, ErrorState, Loading, RequireUser, useSession } from "./ui";
import type { LiveSession, StudioCatalogue } from "./interview-studio-types";
import { StudioSetupPanel } from "./interview-studio-setup";
import { StudioProfilePanel } from "./interview-studio-profile";
import { StudioCreditsPanel } from "./interview-studio-credits";
import { StudioSessionRoom } from "./interview-studio-room";
import { StudioReportPanel } from "./interview-studio-report";
import "./interview-studio.css";

export function InterviewStudioPage() {
  const { user } = useSession();
  return (
    <RequireUser>
      {user && <StudioHome key={user.id} ownerId={user.id} />}
    </RequireUser>
  );
}
export default InterviewStudioPage;
function StudioHome({ ownerId }: { ownerId: string }) {
  const [params, setParams] = useSearchParams();
  const view = ["setup", "profile", "credits", "history"].includes(
    params.get("studio") ?? "",
  )
    ? params.get("studio")!
    : "setup";
  const sessionId = params.get("session"),
    reportId = params.get("report");
  const [page, setPage] = useState(0),
    [error, setError] = useState("");
  const client = useQueryClient();
  const catalogue = useQuery({
    queryKey: ["studio-catalogue", ownerId],
    queryFn: () => api<StudioCatalogue>("/interview-studio/catalogue"),
    retry: false,
  });
  const history = useQuery({
    queryKey: ["studio-sessions", ownerId, page],
    queryFn: () =>
      api<{ items: LiveSession[]; total: number }>(
        `/interview-studio/sessions?page=${page}&size=20`,
      ),
    enabled: view === "history",
    retry: false,
  });
  const detail = useQuery({
    queryKey: ["studio-session", ownerId, sessionId],
    queryFn: () =>
      api<LiveSession>(
        `/interview-studio/sessions/${encodeURIComponent(sessionId!)}`,
      ),
    enabled: Boolean(sessionId),
    retry: false,
    refetchInterval: (query) =>
      ["JOINING", "EVALUATING", "RECONNECTING"].includes(
        query.state.data?.status ?? "",
      )
        ? 2000
        : query.state.data?.status === "IN_PROGRESS"
          ? 10000
          : false,
  });
  function update(session: LiveSession) {
    client.setQueryData<LiveSession>(
      ["studio-session", ownerId, session.id],
      (previous) =>
        !previous || session.version >= previous.version ? session : previous,
    );
    void client.invalidateQueries({ queryKey: ["studio-sessions", ownerId] });
    void client.invalidateQueries({
      queryKey: ["studio-credit-wallet", ownerId],
    });
  }
  function open(session: LiveSession) {
    update(session);
    setParams({ session: session.id });
  }
  function changeView(next: string) {
    setParams({ studio: next });
  }
  async function remove(id: string) {
    if (
      !window.confirm(
        "Delete this private studio interview, transcript and artifacts? Financial audit references are retained separately.",
      )
    )
      return;
    setError("");
    try {
      await api(
        `/interview-studio/sessions/${encodeURIComponent(id)}`,
        "DELETE",
      );
      await client.invalidateQueries({
        queryKey: ["studio-sessions", ownerId],
      });
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "The interview could not be deleted.",
      );
    }
  }
  return (
    <div className="is-page">
      <header className="is-heading" hidden={Boolean(sessionId)}>
        <div>
          <span className="eyebrow">THINK ALOUD. WORK THROUGH IT.</span>
          <h1>Interview studio</h1>
          <p>
            Private spoken practice with a saved workspace and an explicit
            active-time budget.
          </p>
        </div>
      </header>
      <nav
        className="is-navigation"
        aria-label="Interview studio views"
        hidden={Boolean(sessionId)}
      >
        {[
          { id: "setup", label: "New interview", icon: AudioLines },
          { id: "profile", label: "My profile & résumé", icon: UserRound },
          { id: "credits", label: "Interview credits", icon: CreditCard },
          { id: "history", label: "History & reports", icon: History },
        ].map((entry) => (
          <button
            key={entry.id}
            type="button"
            aria-pressed={view === entry.id}
            onClick={() => changeView(entry.id)}
          >
            <entry.icon size={15} />
            {entry.label}
          </button>
        ))}
      </nav>
      {sessionId &&
        (detail.isPending ? (
          <Loading />
        ) : detail.isError ? (
          <section>
            <ErrorState error={detail.error} retry={detail.refetch} />
            <p className="is-small">
              Only interviews from the current Interview Studio can be opened
              here. Earlier records remain in your account data export.
            </p>
          </section>
        ) : (
          <StudioSessionRoom
            key={detail.data.id}
            session={detail.data}
            onSession={update}
            onLeave={() => changeView("history")}
            onReport={() =>
              setParams({ studio: "history", report: detail.data.id })
            }
          />
        ))}
      <div hidden={Boolean(sessionId) || view !== "profile"}>
        <StudioProfilePanel ownerId={ownerId} />
      </div>
      <div hidden={Boolean(sessionId) || view !== "credits"}>
        <StudioCreditsPanel ownerId={ownerId} />
      </div>
      <div hidden={Boolean(sessionId) || view !== "history"}>
        {error && (
          <p role="alert" className="is-error">
            {error}
          </p>
        )}
        {reportId && (
          <StudioReportPanel
            key={reportId}
            ownerId={ownerId}
            sessionId={reportId}
          />
        )}
        {history.isPending ? (
          <Loading />
        ) : history.isError ? (
          <ErrorState error={history.error} retry={history.refetch} />
        ) : (
          <section className="is-history" aria-label="Saved studio sessions">
            {history.data.items.length ? (
              history.data.items.map((session) => (
                <article key={session.id}>
                  <h2>{session.title}</h2>
                  <span>{session.status}</span>
                  <button
                    type="button"
                    onClick={() => setParams({ session: session.id })}
                  >
                    Open saved interview
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setParams({ studio: "history", report: session.id })
                    }
                  >
                    View saved-evidence report
                  </button>
                  <button type="button" onClick={() => void remove(session.id)}>
                    Delete private interview
                  </button>
                </article>
              ))
            ) : (
              <Empty title="Your next conversation starts here">
                New studio sessions and reports will appear in your private
                history.
              </Empty>
            )}
          </section>
        )}
        {history.data && (history.data.total > 20 || page > 0) && (
          <nav className="is-action-row" aria-label="Studio history pagination">
            <button
              type="button"
              disabled={page === 0}
              onClick={() => setPage((value) => value - 1)}
            >
              Previous interviews
            </button>
            <span>Page {page + 1}</span>
            <button
              type="button"
              disabled={(page + 1) * 20 >= history.data.total}
              onClick={() => setPage((value) => value + 1)}
            >
              Next interviews
            </button>
          </nav>
        )}
      </div>
      <div hidden={Boolean(sessionId) || view !== "setup"}>
        {catalogue.isPending ? (
          <Loading />
        ) : catalogue.isError ? (
          <ErrorState error={catalogue.error} retry={catalogue.refetch} />
        ) : (
          <StudioSetupPanel
            ownerId={ownerId}
            catalogue={catalogue.data}
            onCreated={open}
            onProfile={() => changeView("profile")}
            onHistory={() => changeView("history")}
          />
        )}
      </div>
    </div>
  );
}
