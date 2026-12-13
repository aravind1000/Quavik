import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  AudioLines,
  CheckCircle2,
  CircleHelp,
  Camera,
  FileText,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import { api, ApiError } from "./api";
import { useSession, useSessionDraft, useTheme, useUnsaved } from "./ui";
import { StudioProfilePanel } from "./interview-studio-profile";
import {
  StudioEntryCredits,
  StudioCandidateTile,
} from "./interview-studio-entry";
import { StudioAudio } from "./interview-studio-audio";
import {
  StudioDeviceCheck,
  type StudioDeviceSelection,
} from "./interview-studio-devices";
import {
  StudioMediaDevices,
  studioDeviceError,
  type StudioMediaReadiness,
} from "./interview-studio-media";
import {
  StudioLiveConnection,
  type LiveCaption,
  type LiveProposal,
} from "./interview-studio-live";
import { StudioTaskWorkspace } from "./interview-studio-task";
import {
  studioClock,
  studioRows,
  type StudioProfile,
  type StudioEvent,
  type LiveSession,
  type LiveTicket,
} from "./interview-studio-types";
import {
  interviewerPersonas,
  type InterviewerSpeechSync,
} from "./interviewer-speech";
import type { SceneDriver } from "./interviewer-webgl";

type PendingAction = {
  action: string;
  version: number;
  clientRequestId: string;
  data?: Record<string, unknown>;
};
export function StudioSessionRoom({
  session,
  onSession,
  onLeave,
  onReport,
}: {
  session: LiveSession;
  onSession: (session: LiveSession) => void;
  onLeave: () => void;
  onReport: () => void;
}) {
  const { user } = useSession();
  const heading = useRef<HTMLHeadingElement>(null);
  const client = useQueryClient();
  const [devices, setDevices] = useState<StudioDeviceSelection>({
      mode: "VOICE",
      cameraEnabled: true,
      microphoneId: "",
      cameraId: "",
    }),
    [checkingDevices, setCheckingDevices] = useState(() =>
      ["DRAFT", "READY", "PAUSED", "RECONNECTING", "JOINING"].includes(
        session.status,
      ),
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const prejoinVisible = useRef(checkingDevices);
  prejoinVisible.current = checkingDevices;
  const [connection, setConnection] = useState("Not connected"),
    [micMuted, setMicMuted] = useState(false),
    [speakerMuted, setSpeakerMuted] = useState(false),
    [level, setLevel] = useState(0),
    [speaking, setSpeaking] = useState(false),
    [caption, setCaption] = useState<LiveCaption | null>(null),
    [proposal, setProposal] = useState<LiveProposal | null>(null),
    [typed, setTyped] = useState(""),
    [workspaceDirty, setWorkspaceDirty] = useState(false);
  const [creditReady, setCreditReady] = useState(false),
    [welcomeClaimable, setWelcomeClaimable] = useState(false),
    [welcomeCredits, setWelcomeCredits] = useState(0),
    [deviceStream, setDeviceStream] = useState<MediaStream | null>(null),
    [preparingDevices, setPreparingDevices] = useState(false),
    [processingReady, setProcessingReady] = useState(false),
    [mediaError, setMediaError] = useState(""),
    [showWorkspace, setShowWorkspace] = useState(false);
  const [activeTool, setActiveTool] = useState<
    "conversation" | "workspace" | "brief" | "profile" | "transcript"
  >("conversation");
  const taskKey = `${session.currentRound?.id}:${session.currentRound?.taskKind}:${session.currentRound?.task?.id ?? ""}`;
  useEffect(() => {
    if (
      ["CODE", "CODING", "WHITEBOARD"].includes(
        session.currentRound?.taskKind ?? "",
      )
    ) {
      setShowWorkspace(true);
      setActiveTool("workspace");
    } else {
      setShowWorkspace(false);
      setActiveTool("conversation");
    }
  }, [taskKey]);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: "start" });
  }, [checkingDevices]);
  const [profilePanel, setProfilePanel] = useState(false),
    [profileDirty, setProfileDirty] = useState(false),
    [chosenProfile, setChosenProfile] = useState("");
  const profiles = useQuery({
    queryKey: ["studio-profiles", user?.id],
    queryFn: async () =>
      studioRows(
        await api<{ items: StudioProfile[] }>("/interview-studio/profiles"),
      ),
    enabled: profilePanel && Boolean(user),
    retry: false,
  });
  const [pending, setPending] = useSessionDraft<PendingAction | null>(
    `studio-action:${session.id}`,
    null,
  );
  const audio = useRef<StudioAudio | null>(null),
    live = useRef<StudioLiveConnection | null>(null),
    mounted = useRef(true),
    lock = useRef(false),
    wantingLive = useRef(false),
    attempt = useRef(0),
    reconnect = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mediaOwner = useRef<StudioMediaDevices | null>(null),
    capturePreparing = useRef<Promise<void> | null>(null),
    capturePrepared = useRef(false),
    deviceOperation = useRef(0),
    mediaLossLock = useRef(false);
  const mediaLostRef = useRef<
    (readiness: StudioMediaReadiness, message: string) => Promise<void>
  >(async () => {});
  if (!mediaOwner.current)
    mediaOwner.current = new StudioMediaDevices({
      onStream: (stream) => {
        if (mounted.current) setDeviceStream(stream);
      },
      onLost: (readiness, message) =>
        void mediaLostRef.current(readiness, message),
    });
  const latest = useRef(session),
    selectedDevices = useRef(devices),
    outputMuted = useRef(speakerMuted),
    callbacks = useRef(onSession);
  latest.current = session;
  selectedDevices.current = devices;
  outputMuted.current = speakerMuted;
  callbacks.current = onSession;
  const terminal = ["COMPLETED", "ABANDONED"].includes(session.status),
    active = session.status === "IN_PROGRESS";
  const authorizedRound = useRef<string | null>(null);
  const [savedEvents, setSavedEvents] = useState<StudioEvent[]>(session.events),
    [eventsError, setEventsError] = useState("");
  const eventCursor = useRef(
      Math.max(0, ...session.events.map((event) => event.sequence)),
    ),
    eventLock = useRef(false);
  useEffect(() => {
    setSavedEvents((previous) => {
      const rows = new Map(previous.map((event) => [event.id, event]));
      for (const event of session.events) rows.set(event.id, event);
      return [...rows.values()]
        .sort((a, b) => a.sequence - b.sequence)
        .slice(-4000);
    });
    eventCursor.current = Math.max(
      eventCursor.current,
      ...session.events.map((event) => event.sequence),
    );
  }, [session.events]);
  async function loadEvents() {
    if (eventLock.current) return;
    eventLock.current = true;
    try {
      const result = await api<{ items: StudioEvent[]; lastSequence: number }>(
        `/interview-studio/sessions/${encodeURIComponent(session.id)}/events?after=${eventCursor.current}`,
      );
      if (!mounted.current) return;
      setSavedEvents((previous) => {
        const rows = new Map(previous.map((event) => [event.id, event]));
        for (const event of result.items) rows.set(event.id, event);
        return [...rows.values()]
          .sort((a, b) => a.sequence - b.sequence)
          .slice(-4000);
      });
      if (Number.isInteger(result.lastSequence))
        eventCursor.current = Math.max(
          eventCursor.current,
          result.lastSequence,
        );
      setEventsError("");
    } catch {
      if (mounted.current)
        setEventsError(
          "New saved transcript events could not be loaded. Existing captions and events are preserved.",
        );
    } finally {
      eventLock.current = false;
    }
  }
  const loadEventsRef = useRef(loadEvents);
  loadEventsRef.current = loadEvents;
  useEffect(() => {
    if (!active) return;
    const interval = setInterval(() => {
      if (!document.hidden) void loadEventsRef.current();
    }, 10000);
    return () => clearInterval(interval);
  }, [active]);
  const typedSent = useRef<{ text: string; afterSequence: number } | null>(
    null,
  );
  const [waitingForText, setWaitingForText] = useState(false);
  const startupLock = useRef(false);
  const [startingLive, setStartingLive] = useState(false);
  useEffect(() => {
    const sent = typedSent.current;
    if (
      !sent ||
      !savedEvents.some(
        (event) =>
          event.kind === "TRANSCRIPT_FINAL" &&
          event.role === "LEARNER" &&
          event.sequence > sent.afterSequence &&
          event.text.trim() === sent.text.trim(),
      )
    )
      return;
    setTyped((previous) => (previous === sent.text ? "" : previous));
    typedSent.current = null;
    setWaitingForText(false);
  }, [savedEvents]);
  useUnsaved(Boolean(pending) || typed.length > 0);
  const stopAudio = useCallback(() => {
    wantingLive.current = false;
    if (reconnect.current) clearTimeout(reconnect.current);
    reconnect.current = undefined;
    audio.current?.close();
    audio.current = null;
    capturePrepared.current = false;
    capturePreparing.current = null;
    if (mounted.current) {
      setLevel(0);
      setSpeaking(false);
      setConnection("Media off");
    }
  }, []);
  const stopDevices = useCallback(() => {
    deviceOperation.current++;
    mediaOwner.current?.stop();
    capturePrepared.current = false;
    if (mounted.current) {
      setProcessingReady(false);
      setPreparingDevices(false);
    }
  }, []);
  const stopMedia = useCallback(() => {
    stopAudio();
    live.current?.close();
    live.current = null;
    if (mounted.current) setConnection("Not connected");
  }, [stopAudio]);
  const priorStatus = useRef(session.status);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopMedia();
    };
  }, [stopMedia]);
  useEffect(() => {
    const previous = priorStatus.current;
    priorStatus.current = session.status;
    if (
      [
        "PAUSED",
        "ROUND_COMPLETE",
        "COMPLETED",
        "ABANDONED",
        "EVALUATING",
        "RECOVERABLE_ERROR",
      ].includes(session.status) &&
      (previous !== session.status ||
        ["COMPLETED", "ABANDONED"].includes(session.status))
    ) {
      stopMedia();
      stopDevices();
      setCheckingDevices(session.status === "PAUSED");
    }
  }, [session.status, stopMedia, stopDevices, terminal]);
  async function fresh() {
    const saved = await api<LiveSession>(
      `/interview-studio/sessions/${encodeURIComponent(session.id)}`,
    );
    if (
      saved.id !== session.id ||
      !Number.isSafeInteger(saved.version) ||
      !Array.isArray(saved.rounds) ||
      !Array.isArray(saved.artifacts) ||
      !Array.isArray(saved.events)
    )
      throw new Error(
        "The server did not return a complete owned interview. Your current workspace is preserved.",
      );
    if (saved.version >= latest.current.version) {
      latest.current = saved;
      if (mounted.current) callbacks.current(saved);
    }
    return latest.current;
  }
  const liveRefresh = useRef({ busy: false, target: -1 });
  async function refreshLiveSnapshot(version: number) {
    const state = liveRefresh.current;
    state.target = Math.max(state.target, version);
    if (state.busy) return;
    state.busy = true;
    try {
      // One in-flight request plus at most one coalesced follow-up. A failed GET
      // leaves the existing session/drafts intact and never retries itself.
      for (let pass = 0; pass < 2; pass++) {
        const requested = state.target;
        const saved = await fresh();
        if (
          !mounted.current ||
          state.target <= saved.version ||
          state.target === requested
        )
          break;
      }
    } catch (failure) {
      if (mounted.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Live state changed, but the saved interview could not reload. Your current workspace is preserved. Check saved session before continuing.",
        );
    } finally {
      state.busy = false;
    }
  }
  async function action(
    name: string,
    data?: Record<string, unknown>,
    captured?: PendingAction,
  ) {
    if (lock.current) return undefined;
    let request = captured ?? {
      action: name,
      version: latest.current.version,
      clientRequestId: crypto.randomUUID(),
      ...(data ? { data } : {}),
    };
    lock.current = true;
    setBusy(true);
    setError("");
    setPending(request);
    try {
      const path = `/interview-studio/sessions/${encodeURIComponent(session.id)}/actions`;
      const roundId = latest.current.currentRound?.id;
      let updated: LiveSession;
      try {
        updated = await api<LiveSession>(path, "POST", request);
      } catch (failure) {
        // A definitive stale pause may be retried once from a fresh owned
        // snapshot. Unknown outcomes and consequential actions never auto-retry.
        if (
          !["pause", "media_lost"].includes(request.action) ||
          !(failure instanceof ApiError) ||
          failure.status !== 409
        )
          throw failure;
        const saved = await fresh();
        if (!mounted.current) return;
        if (saved.status === "PAUSED") updated = saved;
        else if (
          ["IN_PROGRESS", "JOINING", "RECONNECTING"].includes(saved.status) &&
          saved.currentRound?.id === roundId
        ) {
          request = { ...request, version: saved.version };
          setPending(request);
          updated = await api<LiveSession>(path, "POST", request);
        } else throw failure;
      }
      if (!mounted.current) return;
      if (updated.version >= latest.current.version) {
        latest.current = updated;
        callbacks.current(updated);
      }
      setPending(null);
      return latest.current;
    } catch (failure) {
      if (!mounted.current) return;
      setError(
        failure instanceof Error
          ? failure.message
          : "The action could not be confirmed. Check server status before retrying.",
      );
      if (
        failure instanceof ApiError &&
        failure.status >= 400 &&
        failure.status < 500
      ) {
        setPending(null);
        try {
          await fresh();
        } catch {
          /* Keep the visible error; no local state is fabricated. */
        }
      }
      return undefined;
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function pause(background = false) {
    stopAudio();
    stopDevices();
    setCheckingDevices(true);
    // Keep transport alive briefly so disconnect cannot invalidate the action's
    // version first. A slow/unknown request still loses its transport in2s.
    const grace = window.setTimeout(stopMedia, 2000);
    try {
      if (
        ["IN_PROGRESS", "JOINING", "RECONNECTING"].includes(
          latest.current.status,
        )
      )
        await action("pause");
    } finally {
      clearTimeout(grace);
      stopMedia();
    }
    if (mounted.current)
      setNotice(
        background
          ? "Media stopped because this tab became hidden. The server controls credit settlement; resume explicitly when ready."
          : "Media is off. The status and credit reservation shown are server-reported.",
      );
  }
  const pauseRef = useRef(pause);
  pauseRef.current = pause;
  useEffect(() => {
    const hidden = () => {
      if (document.hidden) void pauseRef.current(true);
    };
    document.addEventListener("visibilitychange", hidden);
    return () => document.removeEventListener("visibilitychange", hidden);
  }, []);
  async function attach(current: LiveSession) {
    if (!mounted.current || !wantingLive.current) return;
    const ticket = await api<LiveTicket>(
      `/interview-studio/sessions/${encodeURIComponent(session.id)}/live-ticket`,
      "POST",
      { version: current.version },
    );
    if (!mounted.current || !wantingLive.current) return;
    const connection = new StudioLiveConnection(session.id, {
      onRefresh: (version) => {
        if (mounted.current) void refreshLiveSnapshot(version);
      },
      onSession: (value) => {
        if (
          mounted.current &&
          wantingLive.current &&
          value.version >= latest.current.version
        ) {
          latest.current = value;
          callbacks.current(value);
        }
      },
      onReady: () => {
        if (mounted.current && wantingLive.current) {
          attempt.current = 0;
          setConnection("Live audio connected");
          setError("");
        }
      },
      onAudio: (data) => {
        if (!outputMuted.current) {
          try {
            audio.current?.play(data);
          } catch {
            setError(
              "An invalid audio frame was not played. Captions remain available.",
            );
          }
        }
      },
      onCaption: (value) => {
        if (mounted.current && wantingLive.current) {
          setCaption(value);
        }
      },
      onInterrupted: () => audio.current?.interrupt(),
      onProposal: (value) => {
        if (mounted.current && wantingLive.current) setProposal(value);
      },
      onTool: (name, result) => {
        if (!mounted.current || !wantingLive.current) return;
        setNotice(
          name === "openWhiteboardTask"
            ? "A whiteboard task is available in your saved workspace."
            : "The interviewer updated the task context. Review the current server task below.",
        );
        if (
          result &&
          typeof result === "object" &&
          "panel" in result &&
          result.panel === "RESUME"
        ) {
          setProfilePanel(true);
          setActiveTool("profile");
          setNotice(
            "The interviewer requested resume context. Pause first, then review or upload a private profile; no missing facts will be invented.",
          );
        }
        void fresh().catch(() => {});
      },
      onError: (_code, message, retryable) => {
        if (!mounted.current) return;
        setError(message);
        if (!retryable) {
          wantingLive.current = false;
          stopMedia();
        }
      },
      onClose: (retryable) => {
        if (!mounted.current) return;
        audio.current?.close();
        audio.current = null;
        live.current = null;
        setLevel(0);
        setSpeaking(false);
        setConnection("Disconnected");
        if (retryable && wantingLive.current && attempt.current < 3) {
          const delay = [1000, 2000, 4000][attempt.current++];
          setConnection(`Reconnecting · attempt ${attempt.current} of3`);
          reconnect.current = setTimeout(() => void reconnectLive(), delay);
        } else {
          wantingLive.current = false;
          stopDevices();
          setCheckingDevices(true);
          setNotice(
            "Live media is off. Check the server state and resume explicitly; no successful connection is implied.",
          );
        }
      },
    });
    live.current = connection;
    connection.connect(ticket);
  }
  async function prepareAudio(
    selection: StudioDeviceSelection,
    stream = mediaOwner.current?.current,
    output = true,
  ) {
    if (!stream)
      throw new Error("Recheck your camera and microphone before joining.");
    if (audio.current && capturePreparing.current) {
      const current = audio.current;
      if (output) await current.activateMicrophone();
      await capturePreparing.current;
      if (output) await current.enableSpeaker();
      return;
    }
    if (audio.current && capturePrepared.current) {
      if (output) {
        await audio.current.activateMicrophone();
        await audio.current.enableSpeaker();
      }
      audio.current.setMuted(micMuted);
      return;
    }
    const engine = new StudioAudio({
      onFrame: (data) => {
        if (wantingLive.current) {
          const readiness = mediaOwner.current?.readiness();
          if (!readiness?.cameraReady || !readiness.microphoneReady) {
            void mediaLostRef.current(
              readiness ?? { cameraReady: false, microphoneReady: false },
              "A required device stopped. The interview is pausing.",
            );
            return;
          }
          live.current?.audio(data);
        }
      },
      onLevel: (value) => {
        if (mounted.current) setLevel(value);
      },
      onPlayback: (value) => {
        if (mounted.current) setSpeaking(value);
      },
      onError: (message) => {
        if (mounted.current) setError(message);
      },
      onCaptureFailure: (message) => {
        if (!mounted.current) return;
        // Disconnect immediately, including heartbeat/audio forwarding. REST pause
        // is best effort; disconnect also lets the server stop its active meter.
        void mediaLostRef.current(
          {
            cameraReady: mediaOwner.current?.readiness().cameraReady ?? false,
            microphoneReady: false,
          },
          message,
        );
      },
    });
    audio.current = engine;
    const starting = engine.startMicrophone(selection.microphoneId, stream);
    capturePreparing.current = starting;
    try {
      await starting;
    } finally {
      if (audio.current === engine) capturePreparing.current = null;
    }
    if (output) {
      await engine.activateMicrophone();
      await engine.enableSpeaker();
    }
    engine.setMuted(micMuted);
    if (!mounted.current || audio.current !== engine) engine.close();
    else capturePrepared.current = true;
  }
  async function join() {
    if (
      !devices ||
      (!creditReady && !welcomeClaimable) ||
      busy ||
      startupLock.current ||
      (wantingLive.current && latest.current.status === "JOINING") ||
      !session.provider.configured ||
      workspaceDirty
    )
      return;
    startupLock.current = true;
    const operation = deviceOperation.current;
    setStartingLive(true);
    const required = mediaOwner.current?.readiness();
    if (!required?.cameraReady || !required.microphoneReady) {
      setError("Camera and microphone must both be ready before joining.");
      startupLock.current = false;
      setStartingLive(false);
      return;
    }
    live.current?.close();
    live.current = null;
    wantingLive.current = true;
    authorizedRound.current = session.currentRound?.id ?? null;
    attempt.current = 0;
    setError("");
    setNotice("");
    setConnection("Preparing audio…");
    try {
      await prepareAudio(devices);
      if (!mounted.current || !wantingLive.current) return;
      let current = latest.current;
      const quotedRound = current.currentRound?.id,
        quotedMax = current.currentRound?.maxSeconds;
      if (!creditReady && welcomeClaimable && user) {
        const wallet = await api<
          import("./interview-studio-types").StudioCreditWallet
        >("/interview-studio/credits/sync", "POST", {});
        if (!mounted.current) return;
        client.setQueryData(["studio-credit-wallet", user.id], wallet);
        current = await fresh();
        if (current.creditQuote?.canJoin !== true)
          throw new Error(
            "Your eligible credits were checked, but this round still needs more interview credits. No live interview was joined.",
          );
      }
      if (
        current.currentRound?.id !== quotedRound ||
        current.currentRound?.maxSeconds !== quotedMax
      )
        throw new Error(
          "The current round changed. Review its updated maximum before joining.",
        );
      const check = mediaOwner.current?.readiness();
      if (!check?.cameraReady || !check.microphoneReady)
        throw new Error(
          "A required device stopped before joining. Recheck both devices.",
        );
      const deviceCheck = {
        version: 1,
        cameraReady: true,
        microphoneReady: true,
      };
      if (["READY", "DRAFT"].includes(current.status)) {
        const ready = await action("ready", { deviceCheck });
        if (!ready) {
          stopMedia();
          return;
        }
        current = ready;
      }
      if (operation !== deviceOperation.current || !wantingLive.current) {
        stopMedia();
        return;
      }
      const joined =
        current.status === "JOINING"
          ? current
          : await action(
              ["PAUSED", "RECONNECTING"].includes(current.status)
                ? "resume"
                : "join",
              {
                authorizedMaxSeconds: current.currentRound?.maxSeconds,
                deviceCheck,
              },
            );
      if (!joined) {
        stopMedia();
        return;
      }
      const stillReady = mediaOwner.current?.readiness();
      if (
        operation !== deviceOperation.current ||
        !wantingLive.current ||
        !stillReady?.cameraReady ||
        !stillReady.microphoneReady
      ) {
        await mediaLostRef.current(
          operation !== deviceOperation.current || !wantingLive.current
            ? { cameraReady: false, microphoneReady: false }
            : (stillReady ?? { cameraReady: false, microphoneReady: false }),
          "A device stopped while joining. The interview is pausing.",
        );
        return;
      }
      setCheckingDevices(false);
      await attach(joined);
    } catch (failure) {
      if (mounted.current) {
        stopMedia();
        setError(
          failure instanceof Error
            ? failure.message
            : "Live audio could not start. Your saved workspace remains available.",
        );
      }
    } finally {
      startupLock.current = false;
      if (mounted.current) setStartingLive(false);
    }
  }
  async function reconnectLive() {
    if (
      !mounted.current ||
      startupLock.current ||
      !wantingLive.current ||
      document.hidden ||
      !selectedDevices.current
    )
      return;
    startupLock.current = true;
    const operation = deviceOperation.current;
    setStartingLive(true);
    try {
      const current = await fresh();
      if (
        !current.currentRound ||
        current.currentRound.id !== authorizedRound.current
      ) {
        stopMedia();
        setNotice(
          "The active round changed. Review and authorize its maximum budget before joining.",
        );
        return;
      }
      if (!["PAUSED", "RECONNECTING", "JOINING"].includes(current.status)) {
        wantingLive.current = false;
        setConnection("Resume required");
        return;
      }
      if (current.creditQuote?.canJoin !== true) {
        stopMedia();
        setError(
          "The server has not confirmed funding for this round. Refresh the interview credit check before resuming.",
        );
        return;
      }
      await prepareAudio(selectedDevices.current);
      if (!mounted.current || !wantingLive.current) return;
      const resumed =
        current.status === "JOINING"
          ? current
          : await action("resume", {
              authorizedMaxSeconds: current.currentRound.maxSeconds,
              deviceCheck: {
                version: 1,
                cameraReady: true,
                microphoneReady: true,
              },
            });
      if (!resumed) {
        stopMedia();
        return;
      }
      if (operation !== deviceOperation.current || !wantingLive.current) {
        await mediaLostRef.current(
          mediaOwner.current?.readiness() ?? {
            cameraReady: false,
            microphoneReady: false,
          },
          "A device stopped during reconnection. Recheck both devices before joining again.",
        );
        return;
      }
      await attach(resumed);
    } catch (failure) {
      if (mounted.current) {
        stopMedia();
        setError(
          failure instanceof Error
            ? failure.message
            : "Reconnection failed. Resume explicitly when ready.",
        );
      }
    } finally {
      startupLock.current = false;
      if (mounted.current) setStartingLive(false);
    }
  }
  async function deviceLost(readiness: StudioMediaReadiness, message: string) {
    if (!mounted.current || mediaLossLock.current) return;
    mediaLossLock.current = true;
    stopMedia();
    stopDevices();
    setCheckingDevices(true);
    setMediaError(message);
    setError("");
    try {
      if (
        ["IN_PROGRESS", "JOINING", "RECONNECTING"].includes(
          latest.current.status,
        )
      )
        await action("media_lost", {
          deviceCheck: { version: 1, ...readiness },
        });
    } finally {
      stopMedia();
      mediaLossLock.current = false;
      if (mounted.current)
        setNotice(
          "Live media is off. Recheck both required devices and join explicitly; the saved server status controls billing.",
        );
    }
  }
  mediaLostRef.current = deviceLost;
  async function requestDevices() {
    if (preparingDevices || busy || startingLive) return;
    stopMedia();
    const operation = ++deviceOperation.current;
    setPreparingDevices(true);
    setProcessingReady(false);
    setMediaError("");
    setMicMuted(false);
    try {
      const stream = await mediaOwner.current!.request(devices);
      if (!stream || !mounted.current || operation !== deviceOperation.current)
        return;
      setPreparingDevices(false);
      await prepareAudio(devices, stream, false);
      if (!mounted.current || operation !== deviceOperation.current) return;
      audio.current?.setMuted(false);
      setProcessingReady(true);
    } catch (failure) {
      if (mounted.current && operation === deviceOperation.current) {
        stopMedia();
        mediaOwner.current?.stop();
        setMediaError(studioDeviceError(failure));
      }
    } finally {
      if (mounted.current && operation === deviceOperation.current)
        setPreparingDevices(false);
    }
  }
  const requestDevicesRef = useRef(requestDevices);
  requestDevicesRef.current = requestDevices;
  const autoRequestedRound = useRef<string | null>(null),
    disposeDevices = useRef<ReturnType<typeof setTimeout> | undefined>(
      undefined,
    );
  useEffect(() => {
    if (disposeDevices.current) clearTimeout(disposeDevices.current);
    return () => {
      disposeDevices.current = setTimeout(() => mediaOwner.current?.stop(), 0);
    };
  }, []);
  const preparedRound = useRef(session.currentRound?.id);
  useEffect(() => {
    if (preparedRound.current === session.currentRound?.id) return;
    preparedRound.current = session.currentRound?.id;
    stopMedia();
    stopDevices();
    setCheckingDevices(true);
  }, [session.currentRound?.id]);
  useEffect(() => {
    const roundId = session.currentRound?.id;
    if (
      !roundId ||
      !checkingDevices ||
      terminal ||
      busy ||
      startingLive ||
      !session.provider.configured ||
      autoRequestedRound.current === roundId ||
      !["READY", "DRAFT", "PAUSED", "RECONNECTING", "JOINING"].includes(
        session.status,
      )
    )
      return;
    autoRequestedRound.current = roundId;
    queueMicrotask(() => {
      if (mounted.current && prejoinVisible.current)
        void requestDevicesRef.current();
    });
  }, [
    session.currentRound?.id,
    session.status,
    session.provider.configured,
    checkingDevices,
    terminal,
    busy,
    startingLive,
  ]);
  async function consequential(name: "end" | "complete_round") {
    if (workspaceDirty) {
      setError(
        "Save or review the current workspace before ending or submitting this round.",
      );
      return;
    }
    if (
      !window.confirm(
        name === "end"
          ? "End this interview and let the server settle the used active time?"
          : "Submit this saved round for advisory review and settle its active time?",
      )
    )
      return;
    stopAudio();
    stopDevices();
    setProposal(null);
    const grace = window.setTimeout(stopMedia, 2000);
    try {
      await action(name, { confirmed: true });
    } finally {
      clearTimeout(grace);
      stopMedia();
    }
  }
  async function confirmProposal() {
    if (!proposal) return;
    if (proposal.command === "end") return consequential("end");
    if (["submit", "complete_round"].includes(proposal.command))
      return consequential("complete_round");
    setProposal(null);
    await pause();
  }
  const round = session.currentRound;
  function requestCommand(
    name: "repeat" | "clarify" | "thinking_time" | "interrupt",
  ) {
    if (!live.current?.command(name)) {
      setError(
        "The live connection is not ready. Rejoin before requesting interviewer actions.",
      );
      return;
    }
    setNotice(
      name === "thinking_time"
        ? "Thinking-time request sent. Use Pause interview to pause active-time billing."
        : name === "repeat"
          ? "Repeat request sent to the interviewer."
          : name === "clarify"
            ? "Clarification request sent to the interviewer."
            : "Playback interrupted and the interruption request was sent.",
    );
  }
  const fundingChanged = useCallback((claimable: boolean, credits: number) => {
    setWelcomeClaimable(claimable);
    setWelcomeCredits(credits);
  }, []);
  return (
    <div
      className={
        "is-call-room is-call-room-v2" +
        (activeTool !== "conversation" ? " is-workspace-open" : "")
      }
    >
      <header className="is-call-header">
        <button
          type="button"
          onClick={() => {
            if (
              !workspaceDirty ||
              window.confirm(
                "Leave with unsaved workspace edits kept in this owner's browser session?",
              )
            ) {
              stopMedia();
              stopDevices();
              onLeave();
            }
          }}
        >
          <ArrowLeft size={14} /> Saved interviews
        </button>
        <div>
          <span className="eyebrow">
            {session.setup.mode === "COACHING"
              ? "COACHING PRACTICE"
              : "INTERVIEW SIMULATION"}
          </span>
          <h1 ref={heading} tabIndex={-1}>
            {session.title}
          </h1>
        </div>
        <span className="badge">
          {session.status.toLowerCase().replaceAll("_", " ")}
        </span>
        {!checkingDevices &&
          !active &&
          !terminal &&
          ["READY", "DRAFT", "PAUSED", "RECONNECTING", "JOINING"].includes(
            session.status,
          ) && (
            <button
              type="button"
              disabled={busy || startingLive}
              onClick={() => {
                setCheckingDevices(true);
                void requestDevices();
              }}
            >
              Prepare to join
            </button>
          )}
        {
          <button
            type="button"
            aria-expanded={showWorkspace}
            onClick={() => {
              if (checkingDevices) {
                stopAudio();
                stopDevices();
                setCheckingDevices(false);
                setShowWorkspace(true);
                setActiveTool("workspace");
              } else {
                setShowWorkspace(!showWorkspace);
                setActiveTool(showWorkspace ? "conversation" : "workspace");
              }
            }}
          >
            {checkingDevices
              ? "Review saved workspace"
              : showWorkspace
                ? "Return to conversation"
                : "Open workspace"}
          </button>
        }
      </header>
      <nav className="is-entry-steps" aria-label="Interview steps">
        <span>1 - Interview brief</span>
        <span aria-current={checkingDevices && !terminal ? "step" : undefined}>
          2 - Camera, microphone & join
        </span>
        <span aria-current={!checkingDevices || terminal ? "step" : undefined}>
          3 - Interview
        </span>
      </nav>
      {error && (
        <p role="alert" className="is-error is-call-message">
          {error}
        </p>
      )}
      {notice && !active && (
        <p role="status" className="is-notice is-call-message">
          {notice}
        </p>
      )}
      {!session.provider.configured && (
        <p className="is-notice">
          {session.provider.reason} Joining is unavailable. You can still edit
          and save private task drafts; no live session is claimed.
        </p>
      )}
      {pending && !busy && (
        <div className="is-notice">
          <p>
            An action is not yet confirmed. Check saved state before retrying
            the original request.
          </p>
          <div className="is-action-row">
            <button
              type="button"
              onClick={() =>
                void fresh().catch((failure) =>
                  setError(
                    failure instanceof Error
                      ? failure.message
                      : "Status unavailable.",
                  ),
                )
              }
            >
              Check saved session
            </button>
            <button
              type="button"
              disabled={
                ["ready", "join", "resume"].includes(pending.action) &&
                !deviceStream
              }
              onClick={() => {
                void (async () => {
                  if (["ready", "join", "resume"].includes(pending.action)) {
                    const check = mediaOwner.current?.readiness();
                    if (!check?.cameraReady || !check.microphoneReady) {
                      setError(
                        "Recheck both devices before recovering this join request.",
                      );
                      return;
                    }
                    try {
                      await prepareAudio(devices);
                    } catch (failure) {
                      setError(studioDeviceError(failure));
                      return;
                    }
                  }
                  await action(pending.action, pending.data, pending);
                })();
              }}
            >
              Retry same session action
            </button>
          </div>
        </div>
      )}
      {checkingDevices &&
        !terminal &&
        ["DRAFT", "READY", "PAUSED", "RECONNECTING", "JOINING"].includes(
          session.status,
        ) && (
          <section className="is-prejoin" aria-label="Interview prejoin">
            <StudioDeviceCheck
              stream={deviceStream}
              selection={devices}
              onSelection={(selection) => {
                stopAudio();
                stopDevices();
                setDevices(selection);
                setMediaError(
                  "Device selection changed. Apply devices & recheck before joining.",
                );
              }}
              checking={preparingDevices}
              processingReady={processingReady}
              level={level}
              error={mediaError}
              busy={busy || startingLive}
              enabled={session.provider.configured}
              onRetry={() => void requestDevices()}
              onCancel={() => {
                stopAudio();
                stopDevices();
                setMediaError(
                  "This device request was cancelled here. Dismiss any browser permission prompt, then retry when ready.",
                );
              }}
              onSpeakerTest={() => {
                const engine = audio.current ?? new StudioAudio();
                audio.current = engine;
                void engine
                  .testSpeaker()
                  .catch((failure) =>
                    setMediaError(studioDeviceError(failure)),
                  );
              }}
            />
            <aside className="is-prejoin-brief">
              <span className="eyebrow">YOUR PRIVATE INTERVIEW</span>
              <h2>
                {session.status === "JOINING" && startingLive
                  ? "Connecting your interviewer…"
                  : "Ready for your conversation?"}
              </h2>
              <p className="is-prejoin-role">
                <strong>{session.setup.role}</strong>
                <span>{session.setup.company}</span>
              </p>
              <div className="is-prejoin-round">
                <span>
                  Round {session.currentRoundIndex + 1} of{" "}
                  {session.rounds.length}
                </span>
                <h3>{round?.title}</h3>
                <p>
                  Maximum for this round:{" "}
                  <strong>
                    {Number(((round?.maxSeconds ?? 0) / 60).toFixed(2))} minutes
                  </strong>{" "}
                  ({Number(((round?.maxSeconds ?? 0) / 60).toFixed(2))}{" "}
                  interview credits). Setup and waiting for the AI are unbilled.
                </p>
              </div>
              <div className="is-prejoin-status" role="status">
                {preparingDevices
                  ? "Allow camera & microphone to continue."
                  : processingReady && deviceStream
                    ? "Camera and microphone are ready. You control when the interview starts."
                    : "Both camera and microphone must be ready before joining."}
              </div>
              {!creditReady && welcomeClaimable && (
                <p className="is-prejoin-grant">
                  Joining claims your eligible{" "}
                  <strong>{welcomeCredits} welcome interview credits</strong>{" "}
                  once, then checks this round’s funding before connecting.
                </p>
              )}
              <button
                type="button"
                className="primary is-prejoin-join"
                disabled={
                  busy ||
                  startingLive ||
                  preparingDevices ||
                  !deviceStream ||
                  (!creditReady && !welcomeClaimable) ||
                  Boolean(pending) ||
                  !session.provider.configured ||
                  workspaceDirty
                }
                onClick={() => void join()}
              >
                <Play size={16} />
                {startingLive
                  ? "Joining interview…"
                  : !creditReady && welcomeClaimable
                    ? "Join & use free credits"
                    : "Join interview"}
              </button>
              <p className="is-small">
                Joining authorizes only this round’s displayed maximum. Camera
                frames stay local; spoken audio goes to the configured AI after
                joining.
              </p>
              {user && (
                <StudioEntryCredits
                  compact
                  ownerId={user.id}
                  quote={session.creditQuote}
                  status={session.status}
                  onRefresh={fresh}
                  onReady={setCreditReady}
                  onClaimable={fundingChanged}
                />
              )}
              <button
                type="button"
                disabled={busy || startingLive}
                onClick={() => {
                  stopAudio();
                  stopDevices();
                  setCheckingDevices(false);
                  setShowWorkspace(true);
                  setActiveTool("workspace");
                }}
              >
                Review saved workspace without joining
              </button>
            </aside>
          </section>
        )}
      {[
        "ROUND_COMPLETE",
        "RECOVERABLE_ERROR",
        "COMPLETED",
        "ABANDONED",
      ].includes(session.status) && (
        <section
          className="is-panel is-round-recovery"
          aria-label="Round recovery"
        >
          <div>
            <span className="eyebrow">YOUR SAVED WORK STAYS PRIVATE</span>
            <h2>Start a new round attempt</h2>
            <p>
              This attempt cannot resume directly. A retry creates a new round;
              previous saved code and diagrams remain in this session. The
              server checks interview credits again before you explicitly join.
            </p>
            {workspaceDirty && (
              <p className="is-small">
                Save or review the current workspace changes before starting a
                new attempt.
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={busy || Boolean(pending) || workspaceDirty}
            onClick={() => void action("retry_round")}
          >
            Retry this round
          </button>
        </section>
      )}
      {!checkingDevices && (
        <nav className="is-meeting-tools" aria-label="Interview tools">
          {[
            { id: "conversation", label: "Conversation" },
            { id: "workspace", label: "Code & diagram" },
            { id: "brief", label: "Interview brief" },
            { id: "profile", label: "Profile & résumé" },
            { id: "transcript", label: "Transcript" },
          ].map((tool) => (
            <button
              key={tool.id}
              type="button"
              aria-pressed={activeTool === tool.id}
              onClick={() => {
                setActiveTool(tool.id as typeof activeTool);
                setShowWorkspace(tool.id === "workspace");
                if (tool.id === "profile") setProfilePanel(true);
              }}
            >
              {tool.label}
            </button>
          ))}
        </nav>
      )}
      <div className="is-call-grid" hidden={checkingDevices && !terminal}>
        <aside className="is-call-rail">
          <section className="is-interviewer-tile">
            <header>
              <span>
                <AudioLines size={14} /> Your AI interviewer
              </span>
              <small>
                {connection === "Live audio connected"
                  ? speaking
                    ? "Interviewer audio playing"
                    : micMuted
                      ? "Connected · microphone muted"
                      : "Connected · speak naturally"
                  : connection}
              </small>
            </header>
            <div className="is-stage-visual">
              <StudioLiveAvatar
                speaking={speaking}
                caption={caption?.role === "INTERVIEWER" ? caption.text : ""}
                roundIndex={session.currentRoundIndex}
              />
              <StudioCandidateTile
                stream={deviceStream}
                onPause={() => void pause()}
              />
            </div>
            <div className="is-live-caption" aria-live="polite">
              {caption?.role === "INTERVIEWER"
                ? caption.text
                : typeof round?.currentQuestion === "string"
                  ? round.currentQuestion
                  : round?.currentQuestion?.prompt ||
                    round?.currentQuestion?.text ||
                    "The interviewer will introduce the round after the live connection is ready."}
            </div>
            <div className="is-mic-level">
              <Mic size={13} />
              <progress
                value={level}
                max={1}
                aria-label="Live microphone level"
              />
              <small>{micMuted ? "Mic off" : "Input level"}</small>
            </div>
          </section>
          <details className="is-call-details">
            <summary>Session details & budget</summary>
            <section className="is-panel is-round-budget">
              <h2>Round budget</h2>
              <strong>
                {studioClock(round?.activeSeconds ?? 0)}{" "}
                <small>/ {studioClock(round?.maxSeconds ?? 0)}</small>
              </strong>
              <p>
                Server-recorded active time. Muting does not pause billing.
                Pause the interview before stepping away.
              </p>
              {session.creditQuote && (
                <small>
                  {session.creditQuote.availableSeconds}s available ·{" "}
                  {session.creditQuote.requiredSeconds}s maximum reservation
                </small>
              )}
            </section>
            <ol className="is-round-list">
              {session.rounds.map((item, index) => (
                <li
                  key={item.id}
                  aria-current={item.id === round?.id ? "step" : undefined}
                >
                  <span>{index + 1}</span>
                  <div>
                    <strong>{item.title}</strong>
                    <small>
                      {item.status.toLowerCase().replaceAll("_", " ")}
                      {item.practiceOverride ? " · practice override" : ""}
                    </small>
                  </div>
                </li>
              ))}
            </ol>
            <details className="is-panel">
              <summary>Voice & privacy details</summary>
              <p>
                Microphone audio uses the server's Gemini relay. No API key is
                delivered to this browser. The animated interviewer is an
                original illustration; its mouth movement follows playback, not
                exact visemes. Camera frames are not uploaded.
              </p>
              <button
                type="button"
                onClick={() => {
                  stopMedia();
                  setCheckingDevices(true);
                }}
              >
                Recheck devices
              </button>
              <button
                type="button"
                onClick={() => {
                  setProfilePanel(true);
                  setActiveTool("profile");
                }}
              >
                Review or add profile context
              </button>
            </details>
          </details>
        </aside>
        <div className="is-call-main">
          <section
            className="is-panel is-interview-brief"
            hidden={activeTool !== "brief"}
            aria-label="Saved interview brief"
          >
            <h2>Your interview brief</h2>
            <dl>
              <div>
                <dt>Target role</dt>
                <dd>{session.setup.role}</dd>
              </div>
              <div>
                <dt>Company context</dt>
                <dd>{session.setup.company}</dd>
              </div>
              <div>
                <dt>Experience</dt>
                <dd>{session.setup.experience}</dd>
              </div>
              <div>
                <dt>Practice level</dt>
                <dd>{session.setup.difficulty.toLowerCase()}</dd>
              </div>
              <div>
                <dt>Target skills</dt>
                <dd>
                  {session.setup.targetSkills.join(", ") ||
                    "No extra target skills supplied"}
                </dd>
              </div>
            </dl>
            <h3>{session.blueprint.title}</h3>
            <p>{session.blueprint.summary}</p>
            <p className="is-small">
              Original practice adapted to your context; not official company
              questions or a hiring decision.
            </p>
          </section>
          {profilePanel && user && (
            <section
              className="is-panel"
              hidden={activeTool !== "profile"}
              aria-label="In-call profile review"
            >
              <div className="is-section-heading">
                <h2>Review your profile context</h2>
                <button
                  type="button"
                  onClick={() => {
                    if (
                      !profileDirty ||
                      window.confirm(
                        "Close this panel with unsaved profile edits?",
                      )
                    )
                      setProfilePanel(false);
                  }}
                >
                  Close profile review
                </button>
              </div>
              <p>
                Uploading or editing does not attach a profile. Approve the
                facts, then explicitly use the approved version below. A profile
                already frozen into this interview cannot be replaced.
              </p>
              <StudioProfilePanel
                ownerId={user.id}
                onDirtyChange={setProfileDirty}
              />
              {profiles.isError ? (
                <p className="is-error" role="alert">
                  Approved profiles could not load.{" "}
                  <button type="button" onClick={() => void profiles.refetch()}>
                    Reload profiles
                  </button>
                </p>
              ) : (
                <label>
                  Approved profile for this interview
                  <select
                    value={chosenProfile}
                    disabled={
                      busy ||
                      Boolean(pending) ||
                      Boolean(session.setup.profileId)
                    }
                    onChange={(event) => setChosenProfile(event.target.value)}
                  >
                    <option value="">Choose an approved profile</option>
                    {profiles.data
                      ?.filter((item) => item.approved)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.targetRole || "Approved practice profile"} ·
                          version {item.version}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <button
                type="button"
                disabled={
                  !chosenProfile ||
                  busy ||
                  Boolean(pending) ||
                  Boolean(session.setup.profileId) ||
                  profileDirty
                }
                onClick={() => {
                  if (
                    window.confirm(
                      "Use this approved profile as immutable context for this interview?",
                    )
                  )
                    void action("attach_profile", {
                      profileId: chosenProfile,
                    }).then((saved) => {
                      if (saved)
                        setNotice(
                          "The approved profile was explicitly attached. Future profile edits will not rewrite this interview snapshot.",
                        );
                    });
                }}
              >
                Use approved profile in this interview
              </button>
            </section>
          )}
          {proposal && (
            <section
              className="is-command-proposal"
              aria-label="Proposed interview action"
            >
              <h2>Confirm an interview action</h2>
              <p>{proposal.message}</p>
              <div className="is-action-row">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setProposal(null)}
                >
                  Keep practising
                </button>
                <button
                  type="button"
                  disabled={busy || workspaceDirty}
                  onClick={() => void confirmProposal()}
                >
                  Confirm proposed action
                </button>
              </div>
            </section>
          )}
          <div className="is-meeting-workspace" hidden={!showWorkspace}>
            <StudioTaskWorkspace
              session={session}
              onSession={onSession}
              onDirty={setWorkspaceDirty}
            />
            <div className="is-action-row">
              <button
                type="button"
                disabled={
                  !active ||
                  busy ||
                  Boolean(pending) ||
                  workspaceDirty ||
                  !session.provider.configured ||
                  !session.artifacts.some((item) => item.roundId === round?.id)
                }
                onClick={() => {
                  if (live.current?.command("discuss_artifact"))
                    setNotice(
                      "Requested discussion of the latest server-saved code and diagram context. No unsaved edits or camera frames were sent.",
                    );
                  else
                    setError(
                      "The live connection is not ready. Saved work remains available; reconnect before requesting discussion.",
                    );
                }}
              >
                Discuss saved work
              </button>
              <small>
                Save your code or diagram image before asking for feedback.
              </small>
            </div>
          </div>
          {devices?.mode === "TEXT" && active && (
            <form
              className="is-panel is-typed-answer"
              onSubmit={(event) => {
                event.preventDefault();
                if (live.current?.text(typed)) {
                  typedSent.current = {
                    text: typed,
                    afterSequence: eventCursor.current,
                  };
                  setWaitingForText(true);
                  setNotice(
                    "Waiting for the saved server transcript. Your typed answer stays here until acknowledged; do not resend an unconfirmed message.",
                  );
                } else
                  setError(
                    "The live connection is not ready. Your typed answer is kept.",
                  );
              }}
            >
              <label>
                Typing accommodation answer
                <textarea
                  value={typed}
                  maxLength={6000}
                  rows={4}
                  onChange={(event) => setTyped(event.target.value)}
                />
              </label>
              <button
                type="submit"
                disabled={!typed.trim() || busy || waitingForText}
              >
                Send accommodation answer
              </button>
              {waitingForText && (
                <p role="status">
                  Message acknowledgment pending. Check the saved transcript
                  before sending this answer again.
                </p>
              )}
            </form>
          )}
          {round?.evaluation && (
            <section className="is-panel">
              <h2>Round review</h2>
              <p>
                {typeof round.evaluation.summary === "string"
                  ? round.evaluation.summary
                  : typeof round.evaluation.reason === "string"
                    ? round.evaluation.reason
                    : "Review the evidence and outcome below."}
              </p>
              <strong>{round.outcome ?? "No completed outcome"}</strong>
              <p className="is-small">
                AI feedback is advisory. Code remains unverified unless an
                actual trusted evaluator supplied evidence.
              </p>
            </section>
          )}
          <details
            className="is-panel is-transcript"
            hidden={activeTool !== "transcript"}
            open={activeTool === "transcript"}
          >
            <summary>
              <FileText size={15} /> Interview transcript & events
            </summary>
            <ol>
              {savedEvents.map((event) => (
                <li key={event.id}>
                  <strong>{event.role.toLowerCase()}</strong>
                  <p>{event.text}</p>
                </li>
              ))}
            </ol>
            {caption &&
              !savedEvents.some(
                (event) =>
                  event.text === caption.text && event.role === caption.role,
              ) && (
                <p>
                  <strong>
                    {caption.role.toLowerCase()}
                    {caption.final ? "" : " · partial"}
                  </strong>{" "}
                  {caption.text}
                </p>
              )}
            <p className="is-small">
              Final transcript is server-saved. Partial live captions may change
              and are not an assessment.
            </p>
            <button type="button" onClick={() => void loadEvents()}>
              Load newer saved transcript
            </button>
            {eventsError && (
              <p className="is-error" role="status">
                {eventsError}
              </p>
            )}
          </details>
        </div>
      </div>
      <footer className="is-call-actions" hidden={checkingDevices && !terminal}>
        <div className="is-action-row">
          <div className="is-action-row">
            <button
              type="button"
              aria-label={micMuted ? "Unmute microphone" : "Mute microphone"}
              disabled={!audio.current || devices?.mode === "TEXT"}
              onClick={() => {
                setMicMuted(!micMuted);
                audio.current?.setMuted(!micMuted);
                if (!micMuted) live.current?.audioEnd();
              }}
            >
              {micMuted ? <MicOff size={16} /> : <Mic size={16} />}
            </button>
            <button
              type="button"
              aria-label={
                speakerMuted
                  ? "Unmute interviewer audio"
                  : "Mute interviewer audio"
              }
              onClick={() => {
                setSpeakerMuted(!speakerMuted);
                if (!speakerMuted) audio.current?.interrupt();
              }}
            >
              {speakerMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
            <button
              type="button"
              disabled={!active}
              onClick={() => {
                audio.current?.interrupt();
                requestCommand("interrupt");
              }}
            >
              Interrupt & speak
            </button>
          </div>
          {["IN_PROGRESS", "JOINING", "RECONNECTING"].includes(
            session.status,
          ) && (
            <button type="button" disabled={busy} onClick={() => void pause()}>
              <Pause size={15} /> Pause interview
            </button>
          )}
          <details
            className="is-call-more"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")?.focus();
              }
            }}
          >
            <summary>More controls</summary>
            <div className="is-action-row">
              <button
                type="button"
                disabled={!active || busy}
                onClick={() => requestCommand("repeat")}
              >
                <RotateCcw size={14} /> Repeat question
              </button>
              <button
                type="button"
                disabled={!active || busy}
                onClick={() => requestCommand("thinking_time")}
              >
                <CircleHelp size={14} /> Thinking time
              </button>
              <button
                type="button"
                disabled={!active || busy}
                onClick={() => requestCommand("clarify")}
              >
                Clarify requirement
              </button>
              <button
                type="button"
                disabled={!active || false || busy}
                onClick={() => {
                  if (live.current?.audioEnd())
                    setNotice(
                      "End-of-answer cue sent. Natural speech still works; the interviewer decides when to ask the next question.",
                    );
                }}
              >
                Finish answer
              </button>
            </div>
          </details>
          {active && (
            <span className="is-camera-required">
              <Camera size={14} />
              Camera required
            </span>
          )}
        </div>
        <div className="is-action-row">
          {["IN_PROGRESS", "PAUSED", "RECOVERABLE_ERROR"].includes(
            session.status,
          ) && (
            <button
              type="button"
              disabled={busy || workspaceDirty || Boolean(pending)}
              onClick={() => void consequential("complete_round")}
            >
              <CheckCircle2 size={15} />
              {session.status === "RECOVERABLE_ERROR"
                ? "Retry round review"
                : "Submit saved round"}
            </button>
          )}
          {session.status === "ROUND_COMPLETE" && (
            <>
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() =>
                  void action(
                    round?.outcome === "ADVANCE"
                      ? "next_round"
                      : "practice_anyway",
                  )
                }
              >
                {round?.outcome === "ADVANCE"
                  ? "Continue to next round"
                  : "Explore next round anyway"}
              </button>
            </>
          )}
          {terminal && (
            <button type="button" onClick={onReport}>
              Review interview report
            </button>
          )}
          {!terminal && (
            <button
              type="button"
              disabled={busy || workspaceDirty}
              onClick={() => void consequential("end")}
            >
              <Square size={13} /> End interview
            </button>
          )}
        </div>
        {notice && active && (
          <p className="is-control-status" role="status">
            {notice}
          </p>
        )}
      </footer>
    </div>
  );
}
function StudioLiveAvatar({
  speaking,
  caption,
  roundIndex,
}: {
  speaking: boolean;
  caption: string;
  roundIndex: number;
}) {
  const { dark } = useTheme(),
    host = useRef<HTMLDivElement>(null),
    driver = useRef<SceneDriver | null>(null),
    visible = useRef(!document.hidden),
    reduced = useRef(false),
    sync = useRef<InterviewerSpeechSync>({
      speaking: false,
      startedAt: 0,
      boundaryAt: 0,
      charIndex: 0,
      text: "",
    });
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const element = host.current;
    if (!element) return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    reduced.current = media.matches;
    const hidden = () => {
        visible.current = !document.hidden;
        driver.current?.refresh();
      },
      motion = () => {
        reduced.current = media.matches;
        driver.current?.refresh();
      };
    document.addEventListener("visibilitychange", hidden);
    media.addEventListener("change", motion);
    void import("./interviewer-webgl").then(({ createInterviewerScene }) => {
      if (cancelled) return;
      try {
        const persona =
          interviewerPersonas[
            (["technical-one", "technical-two", "hr"] as const)[roundIndex % 3]
          ];
        driver.current = createInterviewerScene(
          element,
          sync,
          visible,
          reduced,
          dark,
          () => setUnavailable(true),
          persona,
        );
      } catch {
        setUnavailable(true);
      }
    });
    return () => {
      cancelled = true;
      driver.current?.dispose();
      driver.current = null;
      document.removeEventListener("visibilitychange", hidden);
      media.removeEventListener("change", motion);
    };
  }, [roundIndex]);
  useEffect(() => {
    const now = performance.now();
    sync.current = {
      speaking,
      text: caption,
      startedAt: speaking ? now : 0,
      boundaryAt: now,
      charIndex: 0,
    };
    driver.current?.refresh();
  }, [speaking, caption]);
  useEffect(() => driver.current?.theme(dark), [dark]);
  return (
    <div
      className="is-live-avatar"
      ref={host}
      aria-label="Original animated AI interviewer illustration"
    >
      {unavailable && (
        <div>
          <AudioLines size={38} />
          <p>
            The3D illustration is unavailable. Live audio and captions are
            separate.
          </p>
        </div>
      )}
    </div>
  );
}
