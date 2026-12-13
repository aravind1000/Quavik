import { useEffect, useRef, useState } from "react";
import {
  Camera,
  CameraOff,
  CheckCircle2,
  Mic,
  RefreshCw,
  Volume2,
} from "lucide-react";
import { studioMediaReadiness } from "./interview-studio-media";

export interface StudioDeviceSelection {
  mode: "VOICE" | "TEXT";
  cameraEnabled: true;
  microphoneId: string;
  cameraId: string;
}
export interface StudioDeviceCheckProps {
  stream: MediaStream | null;
  selection: StudioDeviceSelection;
  onSelection: (selection: StudioDeviceSelection) => void;
  checking: boolean;
  processingReady: boolean;
  level: number;
  error: string;
  busy?: boolean;
  enabled?: boolean;
  onRetry: () => void;
  onCancel: () => void;
  onSpeakerTest: () => void;
}
export function StudioDeviceCheck({
  stream,
  selection,
  onSelection,
  checking,
  processingReady,
  level,
  error,
  busy = false,
  enabled = true,
  onRetry,
  onCancel,
  onSpeakerTest,
}: StudioDeviceCheckProps) {
  const video = useRef<HTMLVideoElement>(null),
    [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    if (video.current) video.current.srcObject = stream;
    return () => {
      if (video.current) video.current.srcObject = null;
    };
  }, [stream]);
  useEffect(() => {
    let alive = true;
    async function refresh() {
      try {
        const list = await navigator.mediaDevices?.enumerateDevices();
        if (alive && list) setDevices(list);
      } catch {
        /* Browsers may keep labels private until permission is granted. */
      }
    }
    void refresh();
    navigator.mediaDevices?.addEventListener?.("devicechange", refresh);
    return () => {
      alive = false;
      navigator.mediaDevices?.removeEventListener?.("devicechange", refresh);
    };
  }, [stream]);
  const ready = studioMediaReadiness(stream);
  return (
    <section
      className="is-prejoin-devices"
      aria-label="Camera and microphone check"
    >
      <div className="is-camera-preview">
        <video
          ref={video}
          autoPlay
          muted
          playsInline
          aria-label="Private camera preview"
          hidden={!ready.cameraReady}
        />
        {!ready.cameraReady && (
          <div>
            <CameraOff size={32} />
            <p>
              {checking
                ? "Waiting for camera permission…"
                : "Camera preview is off"}
            </p>
          </div>
        )}
        <span className="is-preview-label">You · local preview</span>
      </div>
      <div className="is-device-readiness" role="status">
        <span className={ready.cameraReady ? "is-ready" : ""}>
          <Camera size={14} />
          {ready.cameraReady ? "Camera ready" : "Camera required"}
          {ready.cameraReady && <CheckCircle2 size={12} />}
        </span>
        <span
          className={ready.microphoneReady && processingReady ? "is-ready" : ""}
        >
          <Mic size={14} />
          {ready.microphoneReady && processingReady
            ? "Microphone ready"
            : checking
              ? "Checking microphone…"
              : "Microphone required"}
        </span>
      </div>
      <div className="is-device-selectors">
        <label>
          Camera
          <select
            value={selection.cameraId}
            disabled={checking || busy}
            onChange={(event) =>
              onSelection({ ...selection, cameraId: event.target.value })
            }
          >
            <option value="">System default camera</option>
            {devices
              .filter(
                (device) => device.kind === "videoinput" && device.deviceId,
              )
              .map((device, index) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label || `Camera ${index + 1}`}
                </option>
              ))}
          </select>
        </label>
        <label>
          Microphone
          <select
            value={selection.microphoneId}
            disabled={checking || busy}
            onChange={(event) =>
              onSelection({ ...selection, microphoneId: event.target.value })
            }
          >
            <option value="">System default microphone</option>
            {devices
              .filter(
                (device) => device.kind === "audioinput" && device.deviceId,
              )
              .map((device, index) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label || `Microphone ${index + 1}`}
                </option>
              ))}
          </select>
        </label>
      </div>
      <div className="is-meter">
        <Mic size={13} />
        <progress
          max={1}
          value={processingReady ? level : 0}
          aria-label="Microphone input level"
        />
        <small>
          {processingReady
            ? "Speak to check your level"
            : "Waiting for both devices"}
        </small>
      </div>
      {checking && (
        <p className="is-small" role="status">
          Allow camera and microphone in your browser’s permission prompt. You
          can cancel this check without joining.
        </p>
      )}
      {error && (
        <p className="is-error" role="alert">
          {error}
        </p>
      )}
      <div className="is-action-row">
        <button
          type="button"
          disabled={busy || !enabled || checking}
          onClick={onRetry}
        >
          <RefreshCw size={14} />
          {stream ? "Apply devices & recheck" : "Retry camera & microphone"}
        </button>
        {checking && (
          <button type="button" onClick={onCancel}>
            Cancel device request
          </button>
        )}
        <button type="button" disabled={busy} onClick={onSpeakerTest}>
          <Volume2 size={14} />
          Test speaker
        </button>
      </div>
      <p className="is-small">
        Your camera stays on this device. It is required for the call, but
        appearance and movement are never graded. Microphone audio starts
        reaching the AI only after you join.
      </p>
    </section>
  );
}
