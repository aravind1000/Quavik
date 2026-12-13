export interface StudioMediaSelection {
  microphoneId: string;
  cameraId: string;
}
export interface StudioMediaReadiness {
  cameraReady: boolean;
  microphoneReady: boolean;
}
export function studioMediaReadiness(
  stream: MediaStream | null,
): StudioMediaReadiness {
  const camera = stream?.getVideoTracks()[0],
    microphone = stream?.getAudioTracks()[0];
  return {
    cameraReady:
      !!camera &&
      camera.readyState === "live" &&
      camera.enabled &&
      !camera.muted,
    microphoneReady:
      !!microphone && microphone.readyState === "live" && !microphone.muted,
  };
}
export function studioDeviceError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  if (
    ["NotAllowedError", "PermissionDeniedError", "SecurityError"].includes(name)
  )
    return "Camera or microphone permission was denied. Allow both for this site using your browser’s permission controls, then choose Retry camera & microphone. No interview has been joined.";
  if (
    ["NotFoundError", "DevicesNotFoundError", "OverconstrainedError"].includes(
      name,
    )
  )
    return "A camera and microphone are required. Connect both devices, select an available camera and microphone, then retry.";
  if (["NotReadableError", "TrackStartError", "AbortError"].includes(name))
    return "The camera or microphone could not be opened. Close other apps using the device, check your system privacy settings, then retry.";
  return error instanceof Error
    ? error.message
    : "Your camera and microphone could not start. Check device connections and browser permission, then retry.";
}
/** One combined local stream owns both devices. No camera frames leave this controller. */
export class StudioMediaDevices {
  private stream: MediaStream | null = null;
  private generation = 0;
  private cleanups: (() => void)[] = [];
  private poll?: ReturnType<typeof setInterval>;
  constructor(
    private handlers: {
      onStream: (stream: MediaStream | null) => void;
      onLost: (readiness: StudioMediaReadiness, message: string) => void;
    },
  ) {}
  get current() {
    return this.stream;
  }
  readiness() {
    return studioMediaReadiness(this.stream);
  }
  async request(selection: StudioMediaSelection): Promise<MediaStream | null> {
    this.stop();
    const generation = this.generation;
    if (!navigator.mediaDevices?.getUserMedia)
      throw new Error(
        "Camera and microphone access require a supported browser on HTTPS or localhost.",
      );
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(selection.microphoneId
          ? { deviceId: { exact: selection.microphoneId } }
          : {}),
      },
      video: {
        width: { ideal: 640 },
        height: { ideal: 360 },
        facingMode: "user",
        ...(selection.cameraId
          ? { deviceId: { exact: selection.cameraId } }
          : {}),
      },
    });
    if (generation !== this.generation) {
      stream.getTracks().forEach((track) => track.stop());
      return null;
    }
    const readiness = studioMediaReadiness(stream);
    if (!readiness.cameraReady || !readiness.microphoneReady) {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error(
        "Both a live camera and microphone are required. Reconnect your devices and retry.",
      );
    }
    this.stream = stream;
    const lost = (track?: MediaStreamTrack) => {
      if (this.stream !== stream) return;
      const actual = this.readiness();
      if (track?.kind === "video") actual.cameraReady = false;
      if (track?.kind === "audio") actual.microphoneReady = false;
      if (actual.cameraReady && actual.microphoneReady) return;
      this.stop();
      this.handlers.onLost(
        actual,
        "A required camera or microphone stopped. Live audio is off and the interview must pause. Recheck both devices before joining again.",
      );
    };
    for (const track of stream.getTracks()) {
      const ended = () => lost(track),
        muted = () => {
          if (track.muted) lost(track);
        };
      track.addEventListener("ended", ended);
      track.addEventListener("mute", muted);
      this.cleanups.push(() => {
        track.removeEventListener("ended", ended);
        track.removeEventListener("mute", muted);
      });
    }
    // stop() does not fire an ended event; also catch physical loss in browsers
    // that update readyState before delivering their device event.
    this.poll = setInterval(() => lost(), 500);
    this.handlers.onStream(stream);
    return stream;
  }
  stop() {
    this.generation++;
    if (this.poll) clearInterval(this.poll);
    this.poll = undefined;
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    const stream = this.stream;
    this.stream = null;
    stream?.getTracks().forEach((track) => track.stop());
    this.handlers.onStream(null);
  }
}
