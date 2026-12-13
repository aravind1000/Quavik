import { useEffect, useId, useRef, useState } from "react";
import {
  Pause,
  Play,
  RotateCcw,
  UserRound,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { SceneDriver } from "./interviewer-webgl";
import type { ReactNode } from "react";
import { useTheme } from "./ui";
import {
  useInterviewerSpeech,
  interviewerPersonas,
  type InterviewerPersonaId,
} from "./interviewer-speech";
export type { InterviewerPersonaId } from "./interviewer-speech";
import "./interviewer-avatar.css";

export interface InterviewerAvatarProps {
  text: string;
  turnId?: string;
  paused?: boolean;
  active?: boolean;
  personaId?: InterviewerPersonaId;
  compact?: boolean;
  onSpeakingChange?: (speaking: boolean) => void;
}

export function InterviewerAvatar({
  text,
  turnId,
  active = true,
  paused = false,
  personaId = "technical-one",
  compact = false,
  onSpeakingChange,
}: InterviewerAvatarProps) {
  const { dark } = useTheme();
  const persona =
    interviewerPersonas[personaId] ?? interviewerPersonas["technical-one"];
  const speech = useInterviewerSpeech({
    text,
    turnId,
    active,
    paused,
    personaId: persona.id,
    onSpeakingChange,
  });
  const host = useRef<HTMLDivElement>(null);
  const driver = useRef<SceneDriver | null>(null);
  const visible = useRef(active && !paused && !document.hidden);
  const intersects = useRef(true);
  const reduced = useRef(false);
  const initialTheme = useRef(dark);
  const enabled = useRef(active && !paused);
  enabled.current = active && !paused;
  const [sceneState, setSceneState] = useState<
    "loading" | "ready" | "unavailable"
  >("loading");
  const voiceId = useId(),
    speedId = useId(),
    captionId = useId();
  useEffect(() => {
    let cancelled = false;
    const element = host.current;
    if (!element) return;
    setSceneState("loading");
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    reduced.current = media.matches;
    const motion = () => {
      reduced.current = media.matches;
      driver.current?.refresh();
    };
    media.addEventListener("change", motion);
    const visibility = () => {
      visible.current =
        enabled.current && intersects.current && !document.hidden;
      driver.current?.refresh();
    };
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (entries) => {
              intersects.current = entries[0]?.isIntersecting ?? false;
              visibility();
            },
            { threshold: 0.01 },
          );
    observer?.observe(element);
    document.addEventListener("visibilitychange", visibility);
    import("./interviewer-webgl")
      .then(({ createInterviewerScene }) => {
        if (cancelled) return;
        try {
          driver.current = createInterviewerScene(
            element,
            speech.sync,
            visible,
            reduced,
            initialTheme.current,
            () => setSceneState("unavailable"),
            persona,
          );
          setSceneState("ready");
        } catch {
          // Device speech and complete captions work even when WebGL2 is unavailable.
          element.replaceChildren();
          setSceneState("unavailable");
        }
      })
      .catch(() => {
        if (!cancelled) setSceneState("unavailable");
      });
    return () => {
      cancelled = true;
      observer?.disconnect();
      media.removeEventListener("change", motion);
      document.removeEventListener("visibilitychange", visibility);
      driver.current?.dispose();
      driver.current = null;
    };
    // Theme changes update the existing scene; they never recreate its GPU resources.
  }, [persona, speech.sync]);
  useEffect(() => {
    initialTheme.current = dark;
    driver.current?.theme(dark);
  }, [dark]);
  useEffect(() => {
    visible.current =
      active && !paused && intersects.current && !document.hidden;
    driver.current?.refresh();
  }, [active, paused, speech.speaking]);
  const index = speech.captionIndex;
  const end =
    index === null
      ? 0
      : index + (text.slice(index).match(/^\S*/)?.[0].length ?? 0);
  const failureNotice = (!speech.supported ||
    !speech.voices.length ||
    speech.notice) && (
    <p className="ia-notice ia-failure-notice" role="status">
      {speech.notice ||
        (!speech.supported
          ? "Device speech is not supported by this browser. Read the captions below."
          : "No local English voice is installed. Captions remain available; remote voices are not used.")}
    </p>
  );
  const provenance = (
    <p className="ia-provenance">
      Synthetic character, not a human interviewer. Device speech reads the
      displayed turn; mouth movement is approximate. Voice starts only with your
      permission. No microphone or camera is used by this character.
    </p>
  );
  return (
    <section
      className={`interviewer-avatar${compact ? " ia-compact" : ""}`}
      aria-label="Speaking interviewer"
      data-persona={persona.id}
    >
      <header className="ia-header">
        <div>
          <h2>{persona.name}</h2>
          <p className="ia-persona-role">{persona.role}</p>
        </div>
        <span
          className={`ia-status${speech.speaking ? " is-speaking" : ""}`}
          role="status"
        >
          <i aria-hidden="true" />
          {paused
            ? "Interview paused"
            : speech.speaking
              ? "Speaking"
              : speech.preparing
                ? "Preparing voice"
                : "Ready to listen"}
        </span>
      </header>
      <div className="ia-scene">
        <div
          className="ia-canvas-host"
          ref={host}
          role="img"
          aria-label={`${persona.name}, original 3D interviewer in a head-and-chest call frame`}
        />
        {sceneState !== "ready" && (
          <div className="ia-scene-state">
            <UserRound aria-hidden="true" />
            <strong>
              {sceneState === "loading"
                ? "Preparing your interviewer"
                : "3D view unavailable on this device"}
            </strong>
            <span>
              {sceneState === "loading"
                ? "Loading the local scene."
                : "Continue with device voice and complete captions."}
            </span>
          </div>
        )}
        {sceneState === "ready" && (
          <span className="ia-scene-label">
            Original 3D character · device voice
          </span>
        )}
      </div>
      <div className="ia-controls">
        <button
          type="button"
          className="button primary ia-start"
          onClick={speech.start}
          disabled={
            !speech.canRead ||
            speech.muted ||
            speech.preparing ||
            speech.speaking
          }
        >
          <Play size={14} aria-hidden="true" />
          {speech.enabled ? "Read current turn" : "Start spoken interview"}
        </button>
        <button
          type="button"
          className="button secondary"
          onClick={speech.repeat}
          aria-label={compact ? "Repeat question" : undefined}
          title={compact ? "Repeat question" : undefined}
          disabled={!speech.canRead || speech.muted}
        >
          <RotateCcw size={14} aria-hidden="true" />
          {compact ? "Repeat" : "Repeat question"}
        </button>
        <button
          type="button"
          className="button secondary"
          onClick={speech.toggleMute}
          aria-label={speech.muted ? "Unmute voice" : "Mute voice"}
        >
          {speech.muted ? (
            <VolumeX size={15} aria-hidden="true" />
          ) : (
            <Volume2 size={15} aria-hidden="true" />
          )}
          {speech.muted ? "Unmute" : "Mute"}
        </button>
        <button
          type="button"
          className="button secondary"
          onClick={speech.stop}
          aria-label={compact ? "Stop voice" : undefined}
          title={compact ? "Stop voice" : undefined}
          disabled={!speech.enabled && !speech.speaking && !speech.preparing}
        >
          <Pause size={14} aria-hidden="true" />
          {compact ? "Stop" : "Stop voice"}
        </button>
      </div>
      {compact && failureNotice}
      <CompactDisclosure
        compact={compact}
        title="Voice settings"
        className="ia-voice-settings"
      >
        <div className="ia-options">
          <label htmlFor={voiceId}>
            Device voice
            <select
              id={voiceId}
              value={speech.voiceURI}
              onChange={(event) => speech.setVoiceURI(event.target.value)}
              disabled={!speech.voices.length}
            >
              {!speech.voices.length && (
                <option value="">No local English voice</option>
              )}
              {speech.voices.map((voice) => (
                <option key={voice.voiceURI} value={voice.voiceURI}>
                  {voice.name} ({voice.lang})
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={speedId}>
            Speech speed
            <select
              id={speedId}
              value={speech.rate}
              onChange={(event) => speech.setRate(Number(event.target.value))}
            >
              <option value={0.8}>Slower · 0.8×</option>
              <option value={1}>Normal · 1×</option>
              <option value={1.2}>Faster · 1.2×</option>
            </select>
          </label>
        </div>
        {speech.voices.length > 0 && speech.voices.length < 3 && (
          <p className="ia-notice ia-voice-limit">
            {speech.voices.length === 1
              ? "This device has one local English voice. Interviewers share that voice."
              : "This device has two local English voices. Some interviewers share a voice."}
          </p>
        )}
        {compact && provenance}
      </CompactDisclosure>
      {!compact && failureNotice}
      <CompactDisclosure
        compact={compact}
        title="Interviewer transcript"
        className="ia-transcript"
      >
        <section className="ia-caption" aria-labelledby={captionId}>
          <h3 id={captionId}>Interviewer caption</h3>
          <p>
            {!text.trim() ? (
              "Your next interview turn will appear here."
            ) : index === null ? (
              text
            ) : (
              <>
                {text.slice(0, index)}
                <mark>{text.slice(index, end)}</mark>
                {text.slice(end)}
              </>
            )}
          </p>
        </section>
      </CompactDisclosure>
      {!compact && provenance}
    </section>
  );
}

function CompactDisclosure({
  compact,
  title,
  className,
  children,
}: {
  compact: boolean;
  title: string;
  className: string;
  children: ReactNode;
}) {
  return compact ? (
    <details className={`ia-disclosure ${className}`}>
      <summary>{title}</summary>
      {children}
    </details>
  ) : (
    <>{children}</>
  );
}
