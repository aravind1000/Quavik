import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runInNewContext } from "node:vm";
import workletSource from "./interview-studio-capture.worklet.js?raw";
import { StudioAudio, encodePcm, decodePcm } from "./interview-studio-audio";

const contexts: MockContext[] = [];
const worklets: MockWorklet[] = [];
class MockSource {
  buffer: AudioBuffer | null = null;
  onended: (() => void) | null = null;
  connect = vi.fn();
  disconnect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
}
class MockContext {
  state = "running";
  currentTime = 0;
  destination = {};
  audioWorklet = { addModule: vi.fn(async () => {}) };
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {
    this.state = "closed";
  });
  captureSource = { connect: vi.fn(), disconnect: vi.fn() };
  sources: MockSource[] = [];
  constructor(public options?: AudioContextOptions) {
    contexts.push(this);
  }
  createMediaStreamSource = vi.fn(() => this.captureSource);
  createGain = vi.fn(() => ({
    gain: { value: 1 },
    connect: vi.fn(),
    disconnect: vi.fn(),
  }));
  createBuffer = vi.fn((_channels: number, length: number, rate: number) => ({
    duration: length / rate,
    copyToChannel: vi.fn(),
  }));
  createBufferSource = vi.fn(() => {
    const source = new MockSource();
    this.sources.push(source);
    return source;
  });
}
class MockWorklet {
  port = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    postMessage: vi.fn(),
    close: vi.fn(),
  };
  onprocessorerror: (() => void) | null = null;
  connect = vi.fn();
  disconnect = vi.fn();
  constructor() {
    worklets.push(this);
  }
}
let stop: ReturnType<typeof vi.fn>,
  track: {
    stop: ReturnType<typeof vi.fn>;
    enabled: boolean;
    readyState: string;
  },
  getUserMedia: ReturnType<typeof vi.fn>;
beforeEach(() => {
  contexts.length = 0;
  worklets.length = 0;
  stop = vi.fn();
  track = { stop, enabled: true, readyState: "live" };
  getUserMedia = vi.fn(async () => ({
    getTracks: () => [track],
    getAudioTracks: () => [track],
  }));
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("AudioContext", MockContext);
  vi.stubGlobal("AudioWorkletNode", MockWorklet);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe("studio PCM and media lifetime", () => {
  it("uses the shared prejoin stream without a second prompt or taking camera ownership", async () => {
    const cameraStop = vi.fn(),
      shared = {
        getAudioTracks: () => [track],
        getTracks: () => [track, { stop: cameraStop }],
      };
    const engine = new StudioAudio();
    await engine.startMicrophone("", shared as unknown as MediaStream);
    await engine.activateMicrophone();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(contexts[0].createMediaStreamSource).toHaveBeenCalledWith(shared);
    engine.close();
    expect(stop).not.toHaveBeenCalled();
    expect(cameraStop).not.toHaveBeenCalled();
    expect(contexts[0].close).toHaveBeenCalledOnce();
  });
  it("prepares a suspended shared capture without blocking device readiness, then resumes it on the Join gesture", async () => {
    const shared = { getAudioTracks: () => [track], getTracks: () => [track] },
      engine = new StudioAudio();
    const start = engine.startMicrophone("", shared as unknown as MediaStream);
    contexts[0].state = "suspended";
    await start;
    expect(worklets).toHaveLength(1);
    contexts[0].resume.mockImplementationOnce(async () => {
      contexts[0].state = "running";
    });
    await engine.activateMicrophone();
    expect(contexts[0].state).toBe("running");
    expect(getUserMedia).not.toHaveBeenCalled();
    engine.close();
  });
  it("preserves signed PCM16 little-endian amplitudes and rejects malformed frames", () => {
    const data = new Int16Array([-32768, 0, 32767]);
    expect([...decodePcm(encodePcm(data.buffer))]).toEqual([-1, 0, 1]);
    expect(() => encodePcm(new ArrayBuffer(3))).toThrow();
    expect(() => decodePcm("invalid!")).toThrow();
    expect(() => decodePcm(btoa("x"))).toThrow();
  });
  it("requests no media before an explicit start, sends PCM only while unmuted, and closes every resource", async () => {
    const onFrame = vi.fn(),
      onLevel = vi.fn();
    const engine = new StudioAudio({ onFrame, onLevel });
    expect(getUserMedia).not.toHaveBeenCalled();
    await engine.startMicrophone("selected-mic");
    expect(getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        video: false,
        audio: expect.objectContaining({
          deviceId: { exact: "selected-mic" },
          channelCount: 1,
        }),
      }),
    );
    expect(contexts[0].audioWorklet.addModule).toHaveBeenCalledOnce();
    const port = worklets[0].port;
    port.onmessage?.({
      data: { pcm: new Int16Array([1, -1]).buffer, level: 0.4 },
    } as MessageEvent);
    expect(onFrame).toHaveBeenCalledOnce();
    engine.setMuted(true);
    expect(track.enabled).toBe(false);
    port.onmessage?.({
      data: { pcm: new Int16Array([3, 4]).buffer, level: 0.9 },
    } as MessageEvent);
    expect(onFrame).toHaveBeenCalledOnce();
    expect(onLevel).toHaveBeenLastCalledWith(0);
    engine.close();
    expect(stop).toHaveBeenCalledOnce();
    expect(port.onmessage).toBeNull();
    expect(port.close).toHaveBeenCalledOnce();
    expect(contexts[0].close).toHaveBeenCalledOnce();
    expect(contexts[0].captureSource.disconnect).toHaveBeenCalled();
  });
  it("stops a stream returned after the owner leaves during the permission prompt", async () => {
    let resolve!: (value: unknown) => void;
    getUserMedia.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const engine = new StudioAudio();
    const starting = engine.startMicrophone();
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce());
    engine.close();
    resolve({ getTracks: () => [track], getAudioTracks: () => [track] });
    await starting;
    expect(stop).toHaveBeenCalledOnce();
    expect(worklets).toHaveLength(0);
  });
  it("uses honest permission failure and releases the context", async () => {
    getUserMedia.mockRejectedValueOnce(
      new DOMException("denied", "NotAllowedError"),
    );
    const engine = new StudioAudio();
    await expect(engine.startMicrophone()).rejects.toThrow(
      "permission was denied",
    );
    expect(contexts[0].close).toHaveBeenCalledOnce();
  });
  it("reports a fatal capture failure only after stopping capture and rejects late frames", async () => {
    const onCaptureFailure = vi.fn(),
      onFrame = vi.fn();
    const engine = new StudioAudio({ onCaptureFailure, onFrame });
    await engine.startMicrophone();
    const worklet = worklets[0],
      lateMessage = worklet.port.onmessage;
    worklet.onprocessorerror?.();
    expect(stop).toHaveBeenCalledOnce();
    expect(worklet.port.onmessage).toBeNull();
    expect(contexts[0].close).toHaveBeenCalledOnce();
    expect(onCaptureFailure).toHaveBeenCalledWith(
      expect.stringContaining("Microphone processing stopped"),
    );
    lateMessage?.({
      data: { pcm: new Int16Array([1, 2]).buffer, level: 1 },
    } as MessageEvent);
    expect(onFrame).not.toHaveBeenCalled();
    engine.close();
  });
  it("schedules 24kHz playback, bounds latency, and immediately drains on interruption", async () => {
    const onPlayback = vi.fn(),
      onError = vi.fn();
    const engine = new StudioAudio({ onPlayback, onError });
    await engine.enableSpeaker();
    const context = contexts[0];
    const frame = btoa("\0".repeat(48000));
    engine.play(frame);
    expect(context.createBuffer).toHaveBeenCalledWith(1, 24000, 24000);
    expect(context.sources[0].start).toHaveBeenCalledWith(0.025);
    expect(onPlayback).toHaveBeenCalledWith(true);
    for (let index = 0; index < 6; index++) engine.play(frame);
    expect(onError).toHaveBeenCalledWith(
      expect.stringContaining("fell behind"),
    );
    expect(context.sources[0].stop).toHaveBeenCalled();
    engine.interrupt();
    expect(onPlayback).toHaveBeenLastCalledWith(false);
    engine.close();
    expect(context.close).toHaveBeenCalledOnce();
  });
  it("the actual worklet resamples stereo48k to bounded mono16k frames, mutes, and terminates", () => {
    const messages: { pcm?: ArrayBuffer; level: number }[] = [];
    let Processor!: new () => {
      process: (inputs: Float32Array[][]) => boolean;
      port: { onmessage: (event: { data: unknown }) => void };
    };
    class Base {
      port = {
        postMessage: (value: { pcm?: ArrayBuffer; level: number }) =>
          messages.push(value),
        onmessage: () => {},
      };
    }
    runInNewContext(workletSource, {
      AudioWorkletProcessor: Base,
      registerProcessor: (_name: string, ctor: typeof Processor) => {
        Processor = ctor;
      },
      sampleRate: 48000,
      Float32Array,
      ArrayBuffer,
      DataView,
      Math,
    });
    const capture = new Processor();
    const left = new Float32Array(128).fill(0.75),
      right = new Float32Array(128).fill(0.25);
    for (let index = 0; index < 38; index++)
      expect(capture.process([[left, right]])).toBe(true);
    expect(messages).toHaveLength(1);
    expect(messages[0].pcm?.byteLength).toBe(3200);
    expect(messages[0].level).toBeCloseTo(0.5, 2);
    expect(new DataView(messages[0].pcm!).getInt16(20, true)).toBe(16384);
    capture.port.onmessage({ data: { type: "mute", value: true } });
    for (let index = 0; index < 38; index++) capture.process([[left, right]]);
    expect(
      messages.slice(1).every((item) => !item.pcm && item.level === 0),
    ).toBe(true);
    capture.port.onmessage({ data: { type: "stop" } });
    expect(capture.process([[left, right]])).toBe(false);
  });
});
