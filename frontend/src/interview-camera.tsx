import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, ShieldCheck } from "lucide-react";
import CameraWorker from "./camera.worker?worker";
import {
  FramingCounter,
  emptyCameraSummary,
  type CameraSummary,
  type FrameMeasurement,
} from "./camera-metrics";

export function InterviewCamera({
  enabled,
  canSave,
  initial,
  onSave,
  onWithdraw,
  busy,
  onObservation,
  onActiveChange,
}: {
  enabled: boolean;
  canSave: boolean;
  initial?: CameraSummary;
  onSave: (summary: CameraSummary) => void;
  onWithdraw?: () => void;
  busy: boolean;
  onObservation?: (frame: FrameMeasurement, summary: CameraSummary) => void;
  onActiveChange?: (active: boolean) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const cleanupRef = useRef<() => void>(() => {});
  const [active, setActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [consent, setConsent] = useState(false);
  const [message, setMessage] = useState(
    "Camera is off. You can practise without it.",
  );
  const [summary, setSummary] = useState(initial ?? emptyCameraSummary());
  const counter = useRef(new FramingCounter(initial));
  const observation = useRef(onObservation);
  observation.current = onObservation;
  const activeObserver = useRef(onActiveChange);
  activeObserver.current = onActiveChange;

  function stop(
    reason = "Camera stopped. Your video was not recorded or uploaded.",
  ) {
    cleanupRef.current();
    setActive(false);
    activeObserver.current?.(false);
    setStarting(false);
    setMessage(reason);
  }
  useEffect(() => () => cleanupRef.current(), []);
  useEffect(() => {
    if (!enabled)
      stop("Camera is off while this interview is paused or finished.");
  }, [enabled]);
  useEffect(() => {
    const hidden = () => {
      if (document.hidden)
        stop(
          "Camera stopped when you left this tab. Enable it again when ready.",
        );
    };
    document.addEventListener("visibilitychange", hidden);
    return () => document.removeEventListener("visibilitychange", hidden);
  }, []);

  async function start() {
    if (!consent || starting || active || !enabled) return;
    if (
      !window.isSecureContext ||
      !navigator.mediaDevices?.getUserMedia ||
      !window.Worker ||
      !window.createImageBitmap
    ) {
      setMessage(
        "Camera tracking needs a supported browser on HTTPS or localhost. Text interviews remain available.",
      );
      return;
    }
    setStarting(true);
    setMessage("Starting the on-device camera model…");
    let disposed = false;
    let stream: MediaStream | undefined;
    let worker: Worker | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let bootTimer: ReturnType<typeof setTimeout> | undefined;
    let frameTimer: ReturnType<typeof setTimeout> | undefined;
    let processing = false;
    const startedAt = performance.now();
    const priorDuration = counter.current.summary.durationSeconds;
    cleanupRef.current = () => {
      disposed = true;
      if (timer) clearInterval(timer);
      if (bootTimer) clearTimeout(bootTimer);
      if (frameTimer) clearTimeout(frameTimer);
      stream?.getTracks().forEach((track) => track.stop());
      if (worker) {
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
      }
      if (video.current) video.current.srcObject = null;
    };
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 480 },
          height: { ideal: 360 },
          facingMode: "user",
          frameRate: { ideal: 15, max: 20 },
        },
        audio: false,
      });
      if (disposed) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      if (!video.current) {
        stop();
        return;
      }
      video.current.srcObject = stream;
      await video.current.play();
      if (disposed) return;
      worker = new CameraWorker();
      bootTimer = setTimeout(
        () =>
          stop(
            "The local camera model took too long to load. Retry when your device is ready.",
          ),
        45000,
      );
      worker.onmessage = (event: MessageEvent) => {
        if (disposed) return;
        if (event.data.type === "ready") {
          if (timer) return;
          clearTimeout(bootTimer);
          setActive(true);
          activeObserver.current?.(true);
          setStarting(false);
          setMessage(
            "Camera on · measurements stay on this device until you choose Save summary.",
          );
          timer = setInterval(async () => {
            if (disposed) return;
            if (
              performance.now() - startedAt > 1800000 ||
              counter.current.summary.samples >= 10000
            ) {
              stop("Camera practice limit reached. You can save the summary.");
              return;
            }
            if (processing || !video.current || video.current.readyState < 2)
              return;
            processing = true;
            frameTimer = setTimeout(
              () =>
                stop(
                  "Camera frame processing took too long. Your interview can continue without video.",
                ),
              10000,
            );
            try {
              const bitmap = await createImageBitmap(video.current, {
                resizeWidth: 320,
                resizeHeight: 240,
              });
              if (disposed) {
                bitmap.close();
                return;
              }
              worker!.postMessage(
                { type: "frame", bitmap, timestamp: performance.now() },
                [bitmap],
              );
            } catch {
              stop(
                "This browser could not read camera frames. Your interview can continue without video.",
              );
            }
          }, 200);
        } else if (event.data.type === "measurement") {
          clearTimeout(frameTimer);
          frameTimer = undefined;
          processing = false;
          const next = counter.current.sample(
            event.data.measurement,
            priorDuration + (performance.now() - startedAt) / 1000,
          );
          setSummary(next);
          observation.current?.(event.data.measurement, next);
        } else if (event.data.type === "error") stop(event.data.message);
      };
      worker.onerror = () =>
        stop(
          "The local camera worker could not run. Continue with the interview or retry camera setup.",
        );
      worker.postMessage({ type: "start", origin: window.location.origin });
    } catch (error) {
      if (!disposed)
        stop(
          error instanceof DOMException && error.name === "NotAllowedError"
            ? "Camera permission was denied. You can continue without video, or change your browser permissions and retry."
            : "Camera is unavailable or in use by another application. Your interview can continue.",
        );
    }
  }

  return (
    <section
      className="interview-camera panel"
      aria-label="Optional local camera coaching"
    >
      <div className="interview-section-title">
        <h2>
          <Camera size={17} /> Camera practice
        </h2>
        <span className="badge">Optional</span>
      </div>
      <div
        className={"camera-preview " + (active || starting ? "is-active" : "")}
      >
        <video
          ref={video}
          muted
          playsInline
          aria-label="Your local camera preview"
        />
        {!active && !starting && (
          <div className="camera-idle">
            <CameraOff size={26} />
            <span>Private, on-device preview</span>
          </div>
        )}
        {active && <span className="camera-local-label">LOCAL ONLY</span>}
      </div>
      <p className="camera-message" role="status">
        {message}
      </p>
      {!active && !starting && (
        <label className="check-row">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />
          Enable local face landmarks to measure framing and movement. No video,
          audio or landmarks are uploaded.
        </label>
      )}
      <div className="button-row">
        {active || starting ? (
          <button type="button" onClick={() => stop()}>
            <CameraOff size={15} /> Stop camera
          </button>
        ) : (
          <button type="button" disabled={!consent || !enabled} onClick={start}>
            <Camera size={15} /> Enable camera
          </button>
        )}
      </div>
      <dl className="camera-stat-grid">
        <div>
          <dt>Face present</dt>
          <dd>
            {summary.samples
              ? `${Math.round((summary.facePresentSamples / summary.samples) * 100)}% of samples`
              : "No samples"}
          </dd>
        </div>
        <div>
          <dt>Movement events</dt>
          <dd>{summary.movementEvents}</dd>
        </div>
        <div>
          <dt>Outside center</dt>
          <dd>{summary.awaySamples} samples</dd>
        </div>
        <div>
          <dt>Multiple faces</dt>
          <dd>{summary.multipleFacesSamples} samples</dd>
        </div>
      </dl>
      <p className="muted camera-explainer">
        <ShieldCheck size={14} /> Approximate framing measurements, affected by
        lighting and device quality. Not a measure of attention, emotion,
        honesty or answer quality.
      </p>
      {canSave ? (
        <>
          <button
            type="button"
            disabled={!summary.samples || busy}
            onClick={() => onSave(summary)}
          >
            Save aggregate summary
          </button>
          {onWithdraw && (
            <button
              className="text-button"
              type="button"
              disabled={busy}
              onClick={onWithdraw}
            >
              Remove saved counts & withdraw storage consent
            </button>
          )}
        </>
      ) : (
        <p className="muted">
          Summary stays local. Enable aggregate storage when starting a new
          interview if you want to save counts.
        </p>
      )}
    </section>
  );
}
