import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "./api";
import { ErrorState, Loading, useSession } from "./ui";
import { aptitudeSetPath } from "./aptitude-model";
import type { AptitudeSection } from "./aptitude-types";

type SavedAttempt = {
  id: string;
  setId: string;
  setVersion: number;
  title: string;
  topicTitle?: string;
  section: AptitudeSection;
  mode: string;
  status: string;
  elapsedSeconds: number;
};
export function AptitudeAttemptHistory() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const raw = params.get("historyPage") ?? "0";
  const page = /^\d+$/.test(raw) ? Math.min(10000, Number(raw)) : 0;
  const query = useQuery({
    queryKey: ["aptitude-saved-attempts", user?.id, page],
    queryFn: () =>
      api<{ items: SavedAttempt[]; total: number; page: number; size: number }>(
        "/aptitude/sessions?page=" + page,
      ),
    enabled: Boolean(user),
  });
  const updatePage = (value?: number) => {
    const next = new URLSearchParams(params);
    if (value === undefined) {
      next.delete("history");
      next.delete("historyPage");
    } else next.set("historyPage", String(value));
    setParams(next);
  };
  return (
    <section
      className="aptitude-attempt-history panel"
      aria-label="Your aptitude attempts"
    >
      <header>
        <div>
          <h2>Your aptitude attempts</h2>
          <p>
            Open a saved attempt to resume it or review its frozen question
            edition. Completing an old attempt preserves its results.
          </p>
        </div>
        <button type="button" onClick={() => updatePage()}>
          Close attempts
        </button>
      </header>
      {!user ? (
        <p>
          <Link to="/login">Sign in</Link> to see your private attempts.
        </p>
      ) : query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : !query.data.items.length ? (
        <p>No saved attempts on this page.</p>
      ) : (
        <ul>
          {query.data.items.map((item) => (
            <li key={item.id}>
              <Link
                to={aptitudeSetPath(
                  { id: item.setId, section: item.section },
                  item.id,
                )}
              >
                <strong>{item.title}</strong>
                <span>
                  {item.topicTitle ?? item.setId.replaceAll("-", " ")} ·{" "}
                  {item.section.toLowerCase()} · edition {item.setVersion}
                </span>
              </Link>
              <span>
                {item.status === "ACTIVE"
                  ? "In progress"
                  : item.status === "PAUSED"
                    ? "Paused"
                    : "Completed"}
              </span>
              <span>{Math.floor(item.elapsedSeconds / 60)} min elapsed</span>
            </li>
          ))}
        </ul>
      )}
      {query.data && (
        <nav aria-label="Saved attempt pages">
          <button
            type="button"
            disabled={page === 0}
            onClick={() => updatePage(page - 1)}
          >
            Previous attempts
          </button>
          <span>
            Page {page + 1} · {query.data.total} attempts
          </span>
          <button
            type="button"
            disabled={(page + 1) * query.data.size >= query.data.total}
            onClick={() => updatePage(page + 1)}
          >
            Next attempts
          </button>
        </nav>
      )}
    </section>
  );
}
