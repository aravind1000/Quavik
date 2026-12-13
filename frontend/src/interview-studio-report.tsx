import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Download, FileCheck2, RefreshCw } from "lucide-react";
import { api } from "./api";
import { Empty, ErrorState, Loading } from "./ui";
import type { StudioReport, StudioReportJob } from "./interview-studio-types";

export function StudioReportPanel({
  ownerId,
  sessionId,
}: {
  ownerId: string;
  sessionId: string;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const requestId = useRef<string | null>(null),
    pollStarted = useRef(Date.now()),
    client = useQueryClient();
  const query = useQuery({
    queryKey: ["studio-report", ownerId, sessionId],
    queryFn: () =>
      api<StudioReportJob>(
        `/interview-studio/sessions/${encodeURIComponent(sessionId)}/report`,
      ),
    retry: false,
    refetchInterval: (state) =>
      Date.now() - pollStarted.current < 180000 &&
      ["QUEUED", "RUNNING"].includes(state.state.data?.status ?? "")
        ? 2000
        : false,
  });
  async function generate(updated = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    if (updated || !requestId.current) requestId.current = crypto.randomUUID();
    try {
      const result = await api<StudioReportJob>(
        `/interview-studio/sessions/${encodeURIComponent(sessionId)}/report`,
        "POST",
        { clientRequestId: requestId.current },
      );
      pollStarted.current = Date.now();
      client.setQueryData(["studio-report", ownerId, sessionId], result);
      await query.refetch();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Report creation is unconfirmed. Check status before retrying the same request.",
      );
    } finally {
      setBusy(false);
    }
  }
  const report = query.data?.result ?? query.data?.report;
  return (
    <section className="is-panel is-report-panel">
      <div className="is-section-heading">
        <div>
          <span className="eyebrow">EVIDENCE, WITH ITS LIMITS VISIBLE</span>
          <h2>Your interview report</h2>
        </div>
        <FileCheck2 size={25} />
      </div>
      <p>
        Reports summarize saved round reviews. They do not make a hiring
        decision, prove code acceptance, or run an extra live interview.
      </p>
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={query.refetch} />
      ) : (
        <>
          {query.data.status === "NOT_REQUESTED" ? (
            <Empty title="No report requested yet">
              Generate a report from your server-saved interview evidence.
            </Empty>
          ) : (
            <p role="status">
              Report status: {query.data.status.toLowerCase()} · server progress{" "}
              {query.data.progress}%
            </p>
          )}
          {["QUEUED", "RUNNING"].includes(query.data.status) && (
            <progress
              value={query.data.progress}
              max={100}
              aria-label="Report generation progress"
            />
          )}
          {query.data.errorCode && (
            <p className="is-error">
              Report generation did not finish ({query.data.errorCode}). No
              missing score or analysis has been invented.
            </p>
          )}
          {report && <StudioReportContent report={report} />}
          <div className="is-action-row">
            <button
              type="button"
              disabled={
                busy || ["QUEUED", "RUNNING"].includes(query.data.status)
              }
              onClick={() => void generate(Boolean(report))}
            >
              {busy
                ? "Requesting report…"
                : report
                  ? "Generate updated report snapshot"
                  : requestId.current
                    ? "Retry same report request"
                    : "Generate saved-evidence report"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void query.refetch()}
            >
              <RefreshCw size={14} /> Check report status
            </button>
            {report && query.data.id && (
              <a
                className="button"
                href={`/api/interview-studio/reports/${encodeURIComponent(query.data.id)}/export`}
                download
              >
                <Download size={14} /> Export private report
              </a>
            )}
            <Link className="button" to="/interview?studio=credits">
              Review credit ledger
            </Link>
          </div>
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
export function StudioReportContent({ report }: { report: StudioReport }) {
  return (
    <div className="is-report">
      <div className="is-report-summary">
        <span className="badge">
          {report.provenance === "GEMINI_ADVISORY"
            ? "Gemini advisory review"
            : "Deterministic evidence summary"}
        </span>
        <strong>
          {report.overallScore === null
            ? "No overall score"
            : `${report.overallScore}/10`}
        </strong>
        <h3>{report.outcome.toLowerCase().replaceAll("_", " ")}</h3>
        <p>{report.summary}</p>
      </div>
      {report.rounds.map((round) => (
        <section className="is-report-round" key={round.roundId}>
          <h3>{round.title}</h3>
          <p>
            {round.score === null ? "Unscored" : `${round.score}/10`} ·{" "}
            {round.outcome.toLowerCase().replaceAll("_", " ")} ·{" "}
            {round.evidenceStatus.toLowerCase()}
          </p>
          <ul>
            {round.criteria.map((criterion) => (
              <li key={criterion.id}>
                <div>
                  <strong>{criterion.title}</strong>
                  <span>
                    {criterion.score === null
                      ? "Not scored"
                      : `${criterion.score}/10`}{" "}
                    · {criterion.evidenceStatus.toLowerCase()}
                  </span>
                </div>
                <p>{criterion.notes}</p>
                <small>
                  {criterion.evidenceIds.length} saved evidence references
                </small>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {report.priorities.length > 0 && (
        <section>
          <h3>Your next useful practice</h3>
          <ul>
            {report.priorities.map((priority, index) => (
              <li key={`${priority.contentId}-${index}`}>
                {/^\/(content\/|labs\/|dsa(?:\?|$)|sql(?:\?|$)|prep(?:\?|$))/.test(
                  priority.href,
                ) && !/[\\\s]/.test(priority.href) ? (
                  <Link to={priority.href}>{priority.title}</Link>
                ) : (
                  priority.title
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <details open>
        <summary>What this report can and cannot show</summary>
        <ul>
          {report.limitations.map((limitation, index) => (
            <li key={index}>{limitation}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
