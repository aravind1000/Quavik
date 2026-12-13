import { useEffect, useRef, useState } from "react";
import { Mic, MicOff } from "lucide-react";

type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };
type Recognition = {
  processLocally: boolean;
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((event: {
        resultIndex: number;
        results: ArrayLike<RecognitionResult>;
      }) => void)
    | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type RecognitionClass = {
  new (): Recognition;
  prototype: Recognition;
  available?: (options: {
    langs: string[];
    processLocally: boolean;
  }) => Promise<string>;
  install?: (options: { langs: string[] }) => Promise<boolean>;
};
function localRecognition() {
  const host = window as Window & {
    SpeechRecognition?: RecognitionClass;
    webkitSpeechRecognition?: RecognitionClass;
  };
  const candidate = host.SpeechRecognition ?? host.webkitSpeechRecognition;
  return candidate &&
    "processLocally" in candidate.prototype &&
    candidate.available
    ? candidate
    : undefined;
}

export function LocalDictation({
  enabled,
  remaining,
  onAppend,
}: {
  enabled: boolean;
  remaining: number;
  onAppend: (transcript: string) => void;
}) {
  const [consent, setConsent] = useState(false);
  const [listening, setListening] = useState(false);
  const [working, setWorking] = useState(false);
  const [installable, setInstallable] = useState(false);
  const [message, setMessage] = useState(
    "Optional: dictate with a supported on-device English speech model. Audio is not recorded by Quavik.",
  );
  const [interim, setInterim] = useState("");
  const recognition = useRef<Recognition | null>(null);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const disposed = useRef(false);
  const operation = useRef(0);
  const append = useRef(onAppend);
  const availableSpace = useRef(remaining);
  useEffect(() => {
    append.current = onAppend;
    availableSpace.current = remaining;
  }, [onAppend, remaining]);
  function releaseRecognition() {
    const instance = recognition.current;
    recognition.current = null;
    if (instance) {
      instance.onend = instance.onerror = instance.onresult = null;
      try {
        instance.abort();
      } catch {
        // A recognition session that already ended has no microphone to abort.
      }
    }
    clearTimeout(timeout.current);
    timeout.current = undefined;
  }
  function stop() {
    operation.current++;
    releaseRecognition();
    setListening(false);
    setWorking(false);
  }
  useEffect(() => {
    disposed.current = false;
    return () => {
      disposed.current = true;
      operation.current++;
      releaseRecognition();
    };
  }, []);
  useEffect(() => {
    if (!enabled) stop();
  }, [enabled]);
  useEffect(() => {
    const onHidden = () => {
      if (document.hidden) stop();
    };
    const onStopRequested = () => stop();
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("quavik:stop-dictation", onStopRequested);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("quavik:stop-dictation", onStopRequested);
    };
  }, []);
  async function start() {
    if (!consent || !enabled || working || listening) return;
    const Constructor = localRecognition();
    if (!Constructor) {
      setMessage(
        "On-device dictation is unavailable in this browser. Type your answer; cloud speech is never enabled as a fallback.",
      );
      return;
    }
    setWorking(true);
    const ticket = ++operation.current;
    try {
      const status = await Constructor.available!({
        langs: ["en-US"],
        processLocally: true,
      });
      if (disposed.current || ticket !== operation.current) return;
      if (status !== "available") {
        setInstallable(status === "downloadable" && !!Constructor.install);
        setMessage(
          status === "downloadable"
            ? "Your browser needs an English speech model. Installing it downloads a model to this device; no microphone audio is sent."
            : "The local English speech model is unavailable or still downloading. You can continue by typing.",
        );
        return;
      }
      const instance = new Constructor();
      recognition.current = instance;
      instance.processLocally = true;
      instance.lang = "en-US";
      instance.continuous = true;
      instance.interimResults = true;
      const finalized = new Set<number>();
      const isCurrent = () =>
        !disposed.current &&
        ticket === operation.current &&
        recognition.current === instance;
      instance.onresult = (event) => {
        if (!isCurrent()) return;
        let partial = "";
        for (
          let index = event.resultIndex;
          index < event.results.length;
          index++
        ) {
          if (!isCurrent()) return;
          const result = event.results[index];
          const text = result[0].transcript.trim();
          if (result.isFinal && !finalized.has(index)) {
            finalized.add(index);
            if (text.length + 1 > availableSpace.current) {
              setInterim(text);
              setMessage(
                "Answer length limit reached. The last transcript is shown below and was not appended. Edit your answer before continuing.",
              );
              stop();
              return;
            }
            availableSpace.current -= text.length + 1;
            append.current(text);
          } else if (!result.isFinal) partial += text + " ";
        }
        if (isCurrent()) setInterim(partial);
      };
      instance.onerror = (event) => {
        if (!isCurrent()) return;
        setMessage(
          event.error === "not-allowed"
            ? "Microphone permission was denied. You can type your answer."
            : "Local dictation stopped. Review the transcript in your answer before submitting.",
        );
        stop();
      };
      instance.onend = () => {
        if (isCurrent()) stop();
      };
      window.speechSynthesis?.cancel();
      window.dispatchEvent(new CustomEvent("quavik:dictation-started"));
      if (!isCurrent()) return;
      instance.start();
      setListening(true);
      setInstallable(false);
      setMessage(
        "Listening on this device. Final phrases are added to your editable answer; nothing is submitted automatically.",
      );
      timeout.current = setTimeout(() => {
        if (!isCurrent()) return;
        stop();
        setMessage(
          "Dictation stopped after two minutes. Review your answer before continuing.",
        );
      }, 120000);
    } catch {
      if (!disposed.current && ticket === operation.current) {
        stop();
        setMessage(
          "Local speech could not start. Check browser permissions or continue by typing.",
        );
      }
    } finally {
      if (!disposed.current && ticket === operation.current) setWorking(false);
    }
  }
  return (
    <details className="interview-dictation">
      <summary>
        <Mic size={14} /> Answer aloud{" "}
        <span className="muted">On-device · optional</span>
      </summary>
      <p>{message}</p>
      {!listening && (
        <label className="check-row">
          <input
            type="checkbox"
            checked={consent}
            onChange={(event) => setConsent(event.target.checked)}
          />
          Allow microphone use for local dictation. I will review the transcript
          before submitting.
        </label>
      )}
      <div className="button-row">
        {listening ? (
          <button type="button" onClick={stop}>
            <MicOff size={14} /> Stop dictation
          </button>
        ) : (
          <button
            type="button"
            disabled={!consent || !enabled || working || remaining < 20}
            onClick={start}
          >
            <Mic size={14} />{" "}
            {working ? "Checking device…" : "Start local dictation"}
          </button>
        )}
        {installable && (
          <button
            type="button"
            disabled={working}
            onClick={async () => {
              const Constructor = localRecognition();
              if (!Constructor?.install) return;
              const ticket = ++operation.current;
              setWorking(true);
              try {
                const installed = await Constructor.install({
                  langs: ["en-US"],
                });
                if (!disposed.current && ticket === operation.current) {
                  setInstallable(!installed);
                  setMessage(
                    installed
                      ? "Local model installed. Choose Start local dictation when ready."
                      : "The speech model could not be installed. Typed answers still work.",
                  );
                }
              } catch {
                if (!disposed.current && ticket === operation.current)
                  setMessage(
                    "Model installation is unavailable. You can continue by typing.",
                  );
              } finally {
                if (!disposed.current && ticket === operation.current)
                  setWorking(false);
              }
            }}
          >
            Install local English model
          </button>
        )}
      </div>
      {interim && (
        <p className="dictation-transcript" aria-live="polite">
          Transcript preview: {interim}
        </p>
      )}
    </details>
  );
}
