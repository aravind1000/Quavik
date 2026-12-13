import { useCallback, useEffect, useRef, useState } from "react";

export type InterviewerPersonaId = "technical-one" | "technical-two" | "hr";
export interface InterviewerAppearance {
  skin: string;
  shade: string;
  hair: string;
  suit: string;
  lapel: string;
  shirt: string;
  hairstyle: "bob" | "cropped" | "bun";
  faceWidth: number;
}
export const interviewerPersonas: Record<
  InterviewerPersonaId,
  {
    id: InterviewerPersonaId;
    name: string;
    role: string;
    voiceOrdinal: number;
    appearance: InterviewerAppearance;
  }
> = {
  "technical-one": {
    id: "technical-one",
    name: "Mira",
    role: "Backend interviewer",
    voiceOrdinal: 0,
    appearance: {
      skin: "#ce9471",
      shade: "#bd825f",
      hair: "#34251f",
      suit: "#294c4c",
      lapel: "#355b58",
      shirt: "#eee7db",
      hairstyle: "bob",
      faceWidth: 0.295,
    },
  },
  "technical-two": {
    id: "technical-two",
    name: "Julian",
    role: "Systems interviewer",
    voiceOrdinal: 1,
    appearance: {
      skin: "#8f5f46",
      shade: "#774e3d",
      hair: "#241f1d",
      suit: "#38465f",
      lapel: "#4b5b78",
      shirt: "#e5e3dc",
      hairstyle: "cropped",
      faceWidth: 0.31,
    },
  },
  hr: {
    id: "hr",
    name: "Avery",
    role: "People & collaboration",
    voiceOrdinal: 2,
    appearance: {
      skin: "#e3b495",
      shade: "#c69073",
      hair: "#754432",
      suit: "#624559",
      lapel: "#79566d",
      shirt: "#eee5dd",
      hairstyle: "bun",
      faceWidth: 0.28,
    },
  },
};

export interface InterviewerSpeechSync {
  speaking: boolean;
  startedAt: number;
  boundaryAt: number;
  charIndex: number;
  text: string;
}

export function useInterviewerSpeech({
  text,
  turnId,
  active = true,
  paused = false,
  personaId = "technical-one",
  onSpeakingChange,
}: {
  text: string;
  turnId?: string;
  active?: boolean;
  paused?: boolean;
  personaId?: InterviewerPersonaId;
  onSpeakingChange?: (speaking: boolean) => void;
}) {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceChoices, setVoiceChoices] = useState<
    Partial<Record<InterviewerPersonaId, string>>
  >({});
  const [rate, setRate] = useState(1);
  const [enabled, setEnabled] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [captionIndex, setCaptionIndex] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const sync = useRef<InterviewerSpeechSync>({
    speaking: false,
    startedAt: 0,
    boundaryAt: 0,
    charIndex: 0,
    text: "",
  });
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const generation = useRef(0);
  const lastRequested = useRef("");
  const mounted = useRef(false);
  const callback = useRef(onSpeakingChange);
  const selectedPersona = useRef(personaId);
  callback.current = onSpeakingChange;
  const supported =
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    "SpeechSynthesisUtterance" in window;
  const key = `${personaId}:${turnId ?? ""}:${text}`;

  const release = useCallback((update = true) => {
    generation.current++;
    clearTimeout(timeout.current);
    timeout.current = undefined;
    const owned = utterance.current;
    utterance.current = null;
    if (owned) {
      owned.onstart = owned.onend = owned.onerror = owned.onboundary = null;
      window.speechSynthesis?.cancel();
    }
    const wasSpeaking = sync.current.speaking;
    sync.current.speaking = false;
    if (wasSpeaking) callback.current?.(false);
    if (update && mounted.current) {
      setSpeaking(false);
      setPreparing(false);
      setCaptionIndex(null);
    }
  }, []);

  const stop = useCallback(() => {
    release();
    setEnabled(false);
  }, [release]);

  const preferredVoice = useCallback(
    (available: SpeechSynthesisVoice[]) => {
      const ordered = [...available].sort((a, b) =>
        a.voiceURI.localeCompare(b.voiceURI),
      );
      return (
        ordered[
          (interviewerPersonas[personaId]?.voiceOrdinal ?? 0) %
            Math.max(1, ordered.length)
        ]?.voiceURI ?? ""
      );
    },
    [personaId],
  );
  const voiceURI = voices.some(
    (voice) => voice.voiceURI === voiceChoices[personaId],
  )
    ? (voiceChoices[personaId] ?? "")
    : preferredVoice(voices);
  const setVoiceURI = (uri: string) =>
    setVoiceChoices((choices) => ({ ...choices, [personaId]: uri }));

  useEffect(() => {
    if (selectedPersona.current === personaId) return;
    selectedPersona.current = personaId;
    release();
    lastRequested.current = "";
  }, [personaId, release]);

  useEffect(() => {
    mounted.current = true;
    const load = () => {
      if (!supported) return;
      // Remote voices are deliberately excluded: question audio stays on-device.
      const available = window.speechSynthesis
        .getVoices()
        .filter(
          (voice) => voice.localService && /^en(?:[-_]|$)/i.test(voice.lang),
        );
      setVoices(available);
    };
    load();
    if (supported)
      window.speechSynthesis.addEventListener("voiceschanged", load);
    const hidden = () => {
      if (document.hidden) stop();
    };
    window.addEventListener("quavik:dictation-started", stop);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      mounted.current = false;
      if (supported)
        window.speechSynthesis.removeEventListener("voiceschanged", load);
      window.removeEventListener("quavik:dictation-started", stop);
      document.removeEventListener("visibilitychange", hidden);
      release(false);
    };
  }, [release, stop, supported]);

  const read = useCallback(() => {
    // A new unavailable/empty turn must never leave an older turn speaking.
    release();
    const voice = voices.find((v) => v.voiceURI === voiceURI);
    if (
      !supported ||
      !voice ||
      !active ||
      paused ||
      muted ||
      document.hidden ||
      !text.trim()
    )
      return;
    if (text.length > 6000) {
      setNotice(
        "This turn is too long for device speech. Read the complete caption below.",
      );
      return;
    }
    window.dispatchEvent(new CustomEvent("quavik:stop-dictation"));
    const instance = new SpeechSynthesisUtterance(text);
    const ticket = generation.current;
    const valid = () =>
      mounted.current &&
      ticket === generation.current &&
      utterance.current === instance;
    instance.voice = voice;
    instance.lang = voice.lang;
    instance.rate = rate;
    utterance.current = instance;
    sync.current = {
      speaking: false,
      startedAt: 0,
      boundaryAt: 0,
      charIndex: 0,
      text,
    };
    lastRequested.current = key;
    setNotice("");
    setPreparing(true);
    const watchdog = (milliseconds: number) => {
      clearTimeout(timeout.current);
      timeout.current = setTimeout(() => {
        if (!valid()) return;
        release();
        setNotice(
          "The device voice stopped responding. Captions are available; you can try Repeat question.",
        );
      }, milliseconds);
    };
    instance.onstart = () => {
      if (!valid()) return;
      const now = performance.now();
      sync.current = {
        speaking: true,
        startedAt: now,
        boundaryAt: now,
        charIndex: 0,
        text,
      };
      setSpeaking(true);
      setPreparing(false);
      setCaptionIndex(0);
      callback.current?.(true);
      watchdog(180000);
    };
    instance.onboundary = (event) => {
      if (!valid() || !sync.current.speaking) return;
      const index = Math.max(0, Math.min(text.length, event.charIndex));
      sync.current.boundaryAt = performance.now();
      sync.current.charIndex = index;
      setCaptionIndex(index);
    };
    instance.onend = () => {
      if (valid()) release();
    };
    instance.onerror = (event) => {
      if (!valid()) return;
      release();
      if (event.error !== "interrupted" && event.error !== "canceled")
        setNotice(
          "The device voice could not read this turn. Captions remain available.",
        );
    };
    watchdog(10000);
    try {
      window.speechSynthesis.speak(instance);
    } catch {
      release();
      setNotice("Device speech is unavailable. Captions remain available.");
    }
  }, [
    active,
    key,
    muted,
    paused,
    rate,
    release,
    supported,
    text,
    voiceURI,
    voices,
  ]);

  useEffect(() => {
    if (!active || paused || muted) {
      release();
      return;
    }
    if (enabled && lastRequested.current !== key) read();
  }, [active, enabled, key, muted, paused, read, release]);

  return {
    sync,
    supported,
    voices,
    voiceURI,
    setVoiceURI,
    rate,
    setRate,
    speaking,
    preparing,
    enabled,
    muted,
    captionIndex,
    notice,
    canRead:
      supported &&
      voices.length > 0 &&
      Boolean(text.trim()) &&
      text.length <= 6000 &&
      active &&
      !paused,
    start: () => {
      setEnabled(true);
      read();
    },
    repeat: () => {
      setEnabled(true);
      read();
    },
    stop,
    toggleMute: () => {
      release();
      setMuted((value) => !value);
    },
  };
}
