import captureModuleUrl from "./interview-studio-capture.worklet.js?url&no-inline";

export const CAPTURE_SAMPLE_RATE = 16000;
export const PLAYBACK_SAMPLE_RATE = 24000;
export function encodePcm(bytes: ArrayBuffer): string {
  const input = new Uint8Array(bytes);
  if (!input.length || input.length > 16000 || input.length % 2)
    throw new Error("Invalid microphone frame.");
  let binary = "";
  for (let index = 0; index < input.length; index++)
    binary += String.fromCharCode(input[index]);
  return btoa(binary);
}
export function decodePcm(encoded: string): Float32Array<ArrayBuffer> {
  if (
    typeof encoded !== "string" ||
    !encoded.length ||
    encoded.length > 128000 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)
  )
    throw new Error("Invalid interviewer audio frame.");
  let binary: string;
  try {
    binary = atob(encoded);
  } catch {
    throw new Error("Invalid interviewer audio frame.");
  }
  if (binary.length % 2 || binary.length > 96000)
    throw new Error("Invalid interviewer audio frame.");
  const samples = new Float32Array(binary.length / 2);
  for (let index = 0; index < samples.length; index++) {
    const unsigned =
      binary.charCodeAt(index * 2) | (binary.charCodeAt(index * 2 + 1) << 8);
    const signed = unsigned > 32767 ? unsigned - 65536 : unsigned;
    samples[index] = signed / (signed < 0 ? 32768 : 32767);
  }
  return samples;
}

export interface StudioAudioHandlers {
  onFrame?: (base64: string) => void;
  onLevel?: (level: number) => void;
  onPlayback?: (speaking: boolean) => void;
  onError?: (message: string) => void;
  onCaptureFailure?: (message: string) => void;
}
/** Explicit-gesture audio only. The server, never this clock, owns interview billing. */
export class StudioAudio {
  private capture?: AudioContext;
  private playback?: AudioContext;
  private stream?: MediaStream;
  private ownsStream = true;
  private source?: MediaStreamAudioSourceNode;
  private worklet?: AudioWorkletNode;
  private silent?: GainNode;
  private sources = new Set<AudioBufferSourceNode>();
  private nextStart = 0;
  private generation = 0;
  private disposed = false;
  private muted = false;
  constructor(private handlers: StudioAudioHandlers = {}) {}
  static supported() {
    return Boolean(
      window.isSecureContext &&
      typeof navigator.mediaDevices?.getUserMedia === "function" &&
      typeof window.AudioContext === "function" &&
      typeof window.AudioWorkletNode === "function",
    );
  }
  async startMicrophone(deviceId?: string, sharedStream?: MediaStream) {
    if (this.disposed) throw new Error("This audio session has ended.");
    if (!StudioAudio.supported())
      throw new Error(
        "Live microphone audio needs AudioWorklet on HTTPS or localhost. Try a supported browser before joining.",
      );
    this.stopMicrophone();
    const ticket = ++this.generation;
    const context = new AudioContext({
      sampleRate: CAPTURE_SAMPLE_RATE,
      latencyHint: "interactive",
    });
    this.capture = context;
    try {
      if (sharedStream) void context.resume().catch(() => {});
      else await context.resume();
      const stream =
        sharedStream ??
        (await navigator.mediaDevices.getUserMedia({
          video: false,
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
          },
        }));
      if (ticket !== this.generation || this.disposed) {
        if (!sharedStream) stream.getTracks().forEach((track) => track.stop());
        await context.close().catch(() => {});
        return;
      }
      this.stream = stream;
      this.ownsStream = !sharedStream;
      if (!stream.getAudioTracks().some((track) => track.readyState === "live"))
        throw new Error(
          "The microphone is no longer available. Recheck both devices before joining.",
        );
      await context.audioWorklet.addModule(captureModuleUrl);
      if (ticket !== this.generation || this.disposed) return;
      const source = context.createMediaStreamSource(stream),
        worklet = new AudioWorkletNode(context, "quavik-studio-capture", {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [1],
        }),
        silent = context.createGain();
      silent.gain.value = 0;
      this.source = source;
      this.worklet = worklet;
      this.silent = silent;
      worklet.port.onmessage = (
        event: MessageEvent<{ pcm?: ArrayBuffer; level?: number }>,
      ) => {
        if (ticket !== this.generation || this.disposed) return;
        this.handlers.onLevel?.(
          this.muted ? 0 : Math.min(1, Math.max(0, event.data.level ?? 0)),
        );
        if (!this.muted && event.data.pcm instanceof ArrayBuffer) {
          try {
            this.handlers.onFrame?.(encodePcm(event.data.pcm));
          } catch {
            this.handlers.onError?.(
              "The microphone produced an unsupported audio frame.",
            );
          }
        }
      };
      worklet.onprocessorerror = () => {
        if (ticket === this.generation) {
          this.stopMicrophone();
          const message =
            "Microphone processing stopped. Recheck the device before joining again.";
          this.handlers.onError?.(message);
          this.handlers.onCaptureFailure?.(message);
        }
      };
      source.connect(worklet);
      worklet.connect(silent);
      silent.connect(context.destination);
      this.setMuted(this.muted);
    } catch (failure) {
      if (ticket !== this.generation || this.disposed) return;
      this.stopMicrophone();
      if (
        failure instanceof DOMException &&
        ["NotAllowedError", "PermissionDeniedError"].includes(failure.name)
      )
        throw new Error(
          "Microphone permission was denied. Allow it in browser settings and retry the device check.",
          { cause: failure },
        );
      throw new Error(
        "The microphone could not start. Recheck your selected device before joining.",
        { cause: failure },
      );
    }
  }
  setMuted(muted: boolean) {
    this.muted = muted;
    this.stream?.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
    this.worklet?.port.postMessage({ type: "mute", value: muted });
    if (muted) this.handlers.onLevel?.(0);
  }
  async activateMicrophone() {
    if (this.disposed || !this.capture)
      throw new Error("Recheck your microphone before joining.");
    await this.capture.resume();
    if (this.capture.state !== "running")
      throw new Error(
        "Microphone audio could not activate. Retry joining from this tab using the Join button.",
      );
  }
  async enableSpeaker() {
    if (this.disposed) throw new Error("This audio session has ended.");
    if (!window.AudioContext)
      throw new Error("This browser cannot play live interviewer audio.");
    this.playback ??= new AudioContext({
      sampleRate: PLAYBACK_SAMPLE_RATE,
      latencyHint: "interactive",
    });
    await this.playback.resume();
  }
  async testSpeaker() {
    await this.enableSpeaker();
    const context = this.playback!;
    const oscillator = context.createOscillator(),
      gain = context.createGain();
    oscillator.frequency.value = 523.25;
    gain.gain.value = 0.055;
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
    oscillator.start();
    oscillator.stop(context.currentTime + 0.18);
  }
  play(encoded: string) {
    if (this.disposed) return;
    const context = this.playback;
    if (!context || context.state !== "running") {
      this.handlers.onError?.(
        "Enable interviewer audio with the speaker control to hear this turn. Captions remain available.",
      );
      return;
    }
    const samples = decodePcm(encoded);
    const start = Math.max(context.currentTime + 0.025, this.nextStart);
    if (
      start + samples.length / PLAYBACK_SAMPLE_RATE - context.currentTime >
      6
    ) {
      this.interrupt();
      this.handlers.onError?.(
        "Interviewer playback fell behind and was interrupted. Ask the interviewer to repeat.",
      );
      return;
    }
    const buffer = context.createBuffer(
      1,
      samples.length,
      PLAYBACK_SAMPLE_RATE,
    );
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    this.sources.add(source);
    this.nextStart = start + buffer.duration;
    this.handlers.onPlayback?.(true);
    source.onended = () => {
      source.disconnect();
      this.sources.delete(source);
      if (!this.sources.size) this.handlers.onPlayback?.(false);
    };
    source.start(start);
  }
  interrupt() {
    for (const source of this.sources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        /* A source may already have ended. */
      }
      source.disconnect();
    }
    this.sources.clear();
    this.nextStart = this.playback?.currentTime ?? 0;
    this.handlers.onPlayback?.(false);
  }
  stopMicrophone() {
    this.generation++;
    if (this.worklet) {
      this.worklet.port.onmessage = null;
      this.worklet.onprocessorerror = null;
      this.worklet.port.postMessage({ type: "stop" });
      this.worklet.port.close();
    }
    this.source?.disconnect();
    this.worklet?.disconnect();
    this.silent?.disconnect();
    if (this.ownsStream)
      this.stream?.getTracks().forEach((track) => track.stop());
    if (this.capture && this.capture.state !== "closed")
      void this.capture.close().catch(() => {});
    this.stream = undefined;
    this.ownsStream = true;
    this.source = undefined;
    this.worklet = undefined;
    this.silent = undefined;
    this.capture = undefined;
    this.handlers.onLevel?.(0);
  }
  close() {
    if (this.disposed) return;
    this.disposed = true;
    this.stopMicrophone();
    this.interrupt();
    if (this.playback && this.playback.state !== "closed")
      void this.playback.close().catch(() => {});
    this.playback = undefined;
  }
}
