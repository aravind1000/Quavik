import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  Navigate,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { X } from "lucide-react";
import { api } from "./api";
import {
  Empty,
  ErrorState,
  Loading,
  Markdown,
  useSession,
  useSessionDraft,
  useUnsaved,
} from "./ui";
import {
  AptitudeCatalogueView,
  AptitudeSetOverviewView,
  AptitudeWorkspaceView,
} from "./aptitude-views";
import {
  aptitudeBase,
  aptitudeSection,
  aptitudeSetPath,
  questionIndex,
  sessionElapsed,
} from "./aptitude-model";
import type {
  AptitudeCatalogue,
  AptitudeDailyTask,
  AptitudeQuestion,
  AptitudeSession,
  AptitudeSetDetail,
  AptitudeTopic,
  AptitudeViewMode,
} from "./aptitude-types";
import type { Row } from "./types";
import "./aptitude-controller.css";
import { AptitudeAttemptHistory } from "./aptitude-attempt-history";

function ResourceDialog({
  topic,
  close,
}: {
  topic: AptitudeTopic;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="aptitude-resource-dialog"
      aria-labelledby="aptitude-resource-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <header>
        <h2 id="aptitude-resource-title">{topic.title}: resources</h2>
        <button type="button" aria-label="Close resources" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <Markdown>{topic.resourceMarkdown}</Markdown>
      <button type="button" onClick={close}>
        Back to topics
      </button>
    </dialog>
  );
}

function LegacyQuestion({ id }: { id: string }) {
  const { user } = useSession();
  const question = useQuery({
    queryKey: ["aptitude-question-location", id],
    queryFn: () =>
      api<AptitudeQuestion>("/aptitude/questions/" + encodeURIComponent(id)),
  });
  const catalogue = useQuery({
    queryKey: ["aptitude-catalogue", user?.id, question.data?.section],
    queryFn: () =>
      api<AptitudeCatalogue>(
        "/aptitude/catalogue?section=" + question.data!.section,
      ),
    enabled: Boolean(question.data),
  });
  if (question.isError || catalogue.isError)
    return (
      <ErrorState
        error={question.error ?? catalogue.error}
        retry={() => {
          void question.refetch();
          void catalogue.refetch();
        }}
      />
    );
  if (!question.data || !catalogue.data) return <Loading />;
  const set = catalogue.data.tracks
    .flatMap((track) => track.topics)
    .flatMap((topic) => topic.sets)
    .find(
      (value) => value.mode === "PRACTICE" && value.questionIds.includes(id),
    );
  return set ? (
    <Navigate
      replace
      to={aptitudeSetPath(set) + "?question=" + encodeURIComponent(id)}
    />
  ) : (
    <Navigate replace to={aptitudeBase(question.data.section)} />
  );
}

export function AptitudeWorkflow() {
  const { section: sectionPath, setId } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useSession();
  const section = aptitudeSection(sectionPath);
  const catalogue = useQuery({
    queryKey: ["aptitude-catalogue", user?.id, section],
    queryFn: () =>
      api<AptitudeCatalogue>("/aptitude/catalogue?section=" + section),
    enabled: Boolean(section),
  });
  const dashboard = useQuery({
    queryKey: ["dashboard", user?.id],
    queryFn: () => api<Row>("/dashboard"),
    enabled: Boolean(user && section && !setId),
  });
  if (!setId && params.get("question") && (!sectionPath || section))
    return <LegacyQuestion id={params.get("question")!} />;
  if (!sectionPath) return <Navigate replace to="/aptitude/quantitative" />;
  if (!section) return <Empty title="This aptitude section does not exist." />;
  if (setId)
    return (
      <SetWorkflow
        key={`${user?.id ?? "visitor"}:${setId}`}
        section={section}
        setId={setId}
      />
    );
  if (catalogue.isPending) return <Loading />;
  if (catalogue.isError)
    return (
      <ErrorState
        error={catalogue.error}
        retry={() => void catalogue.refetch()}
      />
    );
  const track = catalogue.data.tracks.find(
    (value) => value.section === section,
  );
  if (!track) return <Empty title="No topics published in this section yet." />;
  const mode: AptitudeViewMode =
    params.get("mode") === "resources"
      ? "resources"
      : params.get("mode") === "mocks"
        ? "mocks"
        : "practice";
  const resource = track.topics.find(
    (topic) => topic.id === params.get("resource"),
  );
  const search = (params.get("q") ?? "").trim().toLocaleLowerCase();
  const visibleTrack = {
    ...track,
    topics: track.topics.filter(
      (topic) =>
        !search ||
        `${topic.title} ${topic.description}`
          .toLocaleLowerCase()
          .includes(search),
    ),
  };
  const tasks: AptitudeDailyTask[] = (dashboard.data?.todayTasks ?? []).map(
    (task: Row) => ({
      id: task.id,
      title: task.title ?? task.contentId ?? "Planned study task",
      completed: task.status === "COMPLETED",
      href: "/planner",
    }),
  );
  const changeParam = (name: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next, { replace: name === "q" });
  };
  return (
    <>
      {params.get("history") === "1" && <AptitudeAttemptHistory />}
      <AptitudeCatalogueView
        track={visibleTrack}
        mode={mode}
        query={params.get("q") ?? ""}
        authenticated={Boolean(user)}
        dailyTasks={tasks}
        plannerState={
          dashboard.isPending
            ? "loading"
            : dashboard.isError
              ? "unavailable"
              : "ready"
        }
        onMode={(value) => changeParam("mode", value)}
        onSearch={(value) => changeParam("q", value)}
        onOpenSet={(set) => navigate(aptitudeSetPath(set))}
        onOpenResource={(topic) => changeParam("resource", topic.id)}
      />
      {resource && (
        <ResourceDialog
          topic={resource}
          close={() => changeParam("resource", "")}
        />
      )}
      {dashboard.isError && (
        <p className="small muted" role="status">
          Today’s plan could not load.{" "}
          <Link to="/planner">Open the planner</Link> to retry.
        </p>
      )}
    </>
  );
}

function SetWorkflow({
  section,
  setId,
}: {
  section: NonNullable<ReturnType<typeof aptitudeSection>>;
  setId: string;
}) {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const sessionId = params.get("session") ?? "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());
  const pending = useRef(false);
  const request = useRef({ key: "", id: "" });
  const key = ["aptitude-session", user?.id, sessionId];
  const detail = useQuery({
    queryKey: ["aptitude-set", user?.id, setId],
    queryFn: () =>
      api<AptitudeSetDetail>("/aptitude/sets/" + encodeURIComponent(setId)),
    enabled: !sessionId,
  });
  const session = useQuery({
    queryKey: key,
    queryFn: () =>
      api<AptitudeSession>(
        "/aptitude/sessions/" + encodeURIComponent(sessionId),
      ),
    enabled: Boolean(user && sessionId && !busy),
    staleTime: 5000,
    refetchInterval: (query) =>
      query.state.data?.status === "ACTIVE" ? 15000 : false,
  });
  const [drafts, setDrafts] = useSessionDraft<Record<string, number>>(
    "aptitude-answers:" + sessionId,
    {},
  );
  const dirty =
    session.data?.status !== "COMPLETED" &&
    Object.keys(drafts).some(
      (id) =>
        !session.data?.questions.find((question) => question.id === id)
          ?.checked,
    );
  useUnsaved(dirty);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const identity = `${user?.id}:${setId}:${sessionId}`;
  const activeIdentity = useRef(identity);
  activeIdentity.current = identity;
  const requestId = (action: string) => {
    const name = `${identity}:${action}`;
    if (request.current.key !== name)
      request.current = { key: name, id: crypto.randomUUID() };
    return request.current.id;
  };
  async function mutate(
    path: string,
    method = "POST",
    body: unknown = {},
    updateDraft?: { id: string; selected: number },
  ) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    const owner = activeIdentity.current;
    try {
      await client.cancelQueries({ queryKey: key });
      const result = await api<AptitudeSession>(path, method, body);
      if (activeIdentity.current !== owner) return;
      client.setQueryData(["aptitude-session", user?.id, result.id], result);
      setNow(Date.now());
      if (updateDraft)
        setDrafts((current) => {
          const next = { ...current };
          if (next[updateDraft.id] === updateDraft.selected)
            delete next[updateDraft.id];
          return next;
        });
      void client.invalidateQueries({
        queryKey: ["aptitude-catalogue", user?.id],
      });
      void client.invalidateQueries({
        queryKey: ["aptitude-set", user?.id, setId],
      });
      return result;
    } catch (cause) {
      if (activeIdentity.current === owner)
        setError(
          (cause instanceof Error
            ? cause.message
            : "The request failed. Retry when connected.") +
            (updateDraft
              ? " Your selected answer remains on this device and is not saved to your account yet."
              : ""),
        );
    } finally {
      pending.current = false;
      if (activeIdentity.current === owner) setBusy(false);
    }
  }
  const elapsed = session.data
    ? sessionElapsed(session.data, session.dataUpdatedAt, now)
    : 0;
  const expiryAttempt = useRef("");
  useEffect(() => {
    const data = session.data;
    if (
      data &&
      data.status === "ACTIVE" &&
      elapsed >= data.durationSeconds &&
      !dirty &&
      !busy &&
      expiryAttempt.current !== data.id
    ) {
      expiryAttempt.current = data.id;
      void mutate(`/aptitude/sessions/${encodeURIComponent(data.id)}/submit`);
    }
  });
  if (!sessionId && detail.isPending) return <Loading />;
  if (!sessionId && detail.isError)
    return (
      <ErrorState error={detail.error} retry={() => void detail.refetch()} />
    );
  if (!sessionId && detail.data && detail.data.section !== section)
    return (
      <Navigate
        replace
        to={aptitudeSetPath(detail.data, sessionId || undefined)}
      />
    );
  const openSession = (value: AptitudeSession | undefined) => {
    if (!value) return;
    request.current = { key: "", id: "" };
    const next = new URLSearchParams({ session: value.id });
    const target = params.get("question");
    const index = value.questions.findIndex(
      (question) => question.id === target,
    );
    if (index > 0) next.set("index", String(index));
    setParams(next);
  };
  if (!sessionId && detail.data)
    return (
      <>
        {params.get("question") &&
          detail.data.questions.some(
            (item) => item.id === params.get("question"),
          ) && (
            <p className="notice">
              This set includes{" "}
              {
                detail.data.questions.find(
                  (item) => item.id === params.get("question"),
                )!.title
              }
              . Start practising to open that question.
            </p>
          )}
        <AptitudeSetOverviewView
          set={detail.data}
          authenticated={Boolean(user)}
          busy={busy}
          error={error}
          onStart={() =>
            void mutate("/aptitude/sessions", "POST", {
              setId,
              clientRequestId: requestId("start"),
            }).then(openSession)
          }
          onResume={
            detail.data.progress?.activeSessionId
              ? () =>
                  setParams({ session: detail.data.progress!.activeSessionId! })
              : undefined
          }
        />
        {detail.data.progress?.latestSessionId &&
          !detail.data.progress.activeSessionId && (
            <p>
              <Link
                to={aptitudeSetPath(
                  detail.data,
                  detail.data.progress.latestSessionId,
                )}
              >
                Review your latest attempt
              </Link>
            </p>
          )}
        <p>
          <Link to={aptitudeBase(section) + "?history=1"}>Your attempts</Link>
        </p>
      </>
    );
  if (!user)
    return (
      <div className="aptitude-workflow">
        <h1>Sign in to resume this attempt</h1>
        <p>Attempts are private to the account that started them.</p>
        <Link className="button primary" to="/login">
          Sign in
        </Link>
      </div>
    );
  if (session.isPending) return <Loading />;
  if (session.isError && !session.data)
    return (
      <ErrorState error={session.error} retry={() => void session.refetch()} />
    );
  const data = session.data;
  if (!data) return <Loading />;
  if (data.setId !== setId)
    return <Empty title="This attempt does not belong to this set." />;
  if (data.section !== section)
    return (
      <Navigate
        replace
        to={aptitudeSetPath({ id: data.setId, section: data.section }, data.id)}
      />
    );
  const index = questionIndex(params.get("index"), data.questions.length);
  const question = data.questions[index];
  const shown = {
    ...data,
    questions: data.questions.map((item) =>
      drafts[item.id] === undefined ||
      item.checked ||
      data.status === "COMPLETED"
        ? item
        : { ...item, selected: drafts[item.id] },
    ),
  };
  const ensureSaved = () => {
    if (dirty) {
      setError(
        "Save your selected answer before continuing. Use Retry saving answer or discard the device-only choice.",
      );
      return false;
    }
    return true;
  };
  return (
    <>
      {dirty && (error || data.timedOut) && (
        <div className="notice" role="status">
          <span>
            Your device-only choice has not been included in the server record.
          </span>
          {data.status === "ACTIVE" &&
            !data.timedOut &&
            elapsed < data.durationSeconds &&
            drafts[question.id] !== undefined && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const selected = drafts[question.id];
                  void mutate(
                    `/aptitude/sessions/${encodeURIComponent(data.id)}/answers/${encodeURIComponent(question.id)}`,
                    "PUT",
                    { selected },
                    { id: question.id, selected },
                  );
                }}
              >
                Retry saving answer
              </button>
            )}
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setDrafts({});
              setError("");
            }}
          >
            Discard device-only choices
          </button>
        </div>
      )}
      {data.status === "COMPLETED" && Object.keys(drafts).length > 0 && (
        <p className="notice" role="status">
          Some choices saved only on this device were not part of the submitted
          report. The results below show server-recorded answers.
        </p>
      )}
      <AptitudeWorkspaceView
        session={shown}
        currentIndex={index}
        elapsedSeconds={elapsed}
        busy={busy}
        error={error}
        onSelect={(selected) => {
          if (data.status !== "ACTIVE" || question.checked || busy) return;
          setDrafts((current) => ({ ...current, [question.id]: selected }));
          void mutate(
            `/aptitude/sessions/${encodeURIComponent(data.id)}/answers/${encodeURIComponent(question.id)}`,
            "PUT",
            { selected },
            { id: question.id, selected },
          );
        }}
        onCheck={() => {
          if (ensureSaved())
            void mutate(
              `/aptitude/sessions/${encodeURIComponent(data.id)}/check`,
              "POST",
              { questionId: question.id },
            );
        }}
        onNavigate={(value) => {
          if (!ensureSaved()) return;
          const next = new URLSearchParams(params);
          next.set("index", String(value));
          setParams(next);
        }}
        onPause={() => {
          if (ensureSaved())
            void mutate(
              `/aptitude/sessions/${encodeURIComponent(data.id)}/pause`,
            );
        }}
        onResume={() =>
          void mutate(
            `/aptitude/sessions/${encodeURIComponent(data.id)}/resume`,
          )
        }
        onRetake={() => {
          if (ensureSaved())
            void mutate(
              `/aptitude/sessions/${encodeURIComponent(data.id)}/retake`,
              "POST",
              { clientRequestId: requestId("retake") },
            ).then(openSession);
        }}
        onSubmit={() => {
          if (ensureSaved())
            void mutate(
              `/aptitude/sessions/${encodeURIComponent(data.id)}/submit`,
            );
        }}
      />
      {session.isError && (
        <div className="notice" role="alert">
          The latest refresh failed. Your last loaded questions and recorded
          results remain visible.{" "}
          <button type="button" onClick={() => void session.refetch()}>
            Retry refresh
          </button>
        </div>
      )}
    </>
  );
}
