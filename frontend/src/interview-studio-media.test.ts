import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  StudioMediaDevices,
  studioDeviceError,
} from "./interview-studio-media";
class Track extends EventTarget {
  readyState = "live";
  enabled = true;
  muted = false;
  stop = vi.fn(() => {
    this.readyState = "ended";
  });
  constructor(public kind: string) {
    super();
  }
}
function stream() {
  const camera = new Track("video"),
    microphone = new Track("audio");
  return {
    camera,
    microphone,
    value: {
      getTracks: () => [camera, microphone],
      getVideoTracks: () => [camera],
      getAudioTracks: () => [microphone],
    } as unknown as MediaStream,
  };
}
const managers: StudioMediaDevices[] = [];
function manager() {
  const onStream = vi.fn(),
    onLost = vi.fn(),
    controller = new StudioMediaDevices({ onStream, onLost });
  managers.push(controller);
  return { controller, onStream, onLost };
}
const getUserMedia = vi.fn();
beforeEach(() => {
  getUserMedia.mockReset();
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  });
});
afterEach(() => {
  managers.splice(0).forEach((controller) => controller.stop());
  vi.useRealTimers();
  vi.restoreAllMocks();
});
describe("one local camera and microphone owner", () => {
  it("requests one combined permission stream and releases both tracks together", async () => {
    const media = stream();
    getUserMedia.mockResolvedValue(media.value);
    const { controller, onLost } = manager();
    expect(getUserMedia).not.toHaveBeenCalled();
    await controller.request({ cameraId: "cam-a", microphoneId: "mic-a" });
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({
        deviceId: { exact: "mic-a" },
        channelCount: 1,
      }),
      video: expect.objectContaining({ deviceId: { exact: "cam-a" } }),
    });
    expect(controller.readiness()).toEqual({
      cameraReady: true,
      microphoneReady: true,
    });
    controller.stop();
    expect(media.camera.stop).toHaveBeenCalledOnce();
    expect(media.microphone.stop).toHaveBeenCalledOnce();
    expect(onLost).not.toHaveBeenCalled();
  });
  it("does not loop permission requests after denial and gives actionable recovery guidance", async () => {
    getUserMedia.mockRejectedValue(
      new DOMException("denied", "NotAllowedError"),
    );
    const { controller, onLost } = manager();
    await expect(
      controller.request({ cameraId: "", microphoneId: "" }),
    ).rejects.toThrow("denied");
    await Promise.resolve();
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(controller.current).toBeNull();
    expect(onLost).not.toHaveBeenCalled();
    expect(
      studioDeviceError(new DOMException("denied", "NotAllowedError")),
    ).toContain("browser’s permission controls");
  });
  it("stops both devices once on camera loss and reports the actual failed prerequisite", async () => {
    const media = stream();
    getUserMedia.mockResolvedValue(media.value);
    const { controller, onLost } = manager();
    await controller.request({ cameraId: "", microphoneId: "" });
    media.camera.readyState = "ended";
    media.camera.dispatchEvent(new Event("ended"));
    expect(controller.current).toBeNull();
    expect(onLost).toHaveBeenCalledOnce();
    expect(onLost).toHaveBeenCalledWith(
      { cameraReady: false, microphoneReady: true },
      expect.stringContaining("must pause"),
    );
    media.microphone.dispatchEvent(new Event("ended"));
    expect(onLost).toHaveBeenCalledOnce();
    expect(media.camera.stop).toHaveBeenCalledOnce();
    expect(media.microphone.stop).toHaveBeenCalledOnce();
  });
  it("permits software mic mute while detecting track.stop even when the browser emits no ended event", async () => {
    vi.useFakeTimers();
    const media = stream();
    getUserMedia.mockResolvedValue(media.value);
    const { controller, onLost } = manager();
    await controller.request({ cameraId: "", microphoneId: "" });
    media.microphone.enabled = false;
    vi.advanceTimersByTime(500);
    expect(onLost).not.toHaveBeenCalled();
    media.camera.stop();
    vi.advanceTimersByTime(500);
    expect(onLost).toHaveBeenCalledOnce();
    expect(controller.current).toBeNull();
  });
  it("closes a late permission result after cancellation without adopting or reporting it as ready", async () => {
    let release!: (stream: MediaStream) => void;
    getUserMedia.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const { controller, onStream } = manager();
    const pending = controller.request({ cameraId: "", microphoneId: "" });
    controller.stop();
    const media = stream();
    release(media.value);
    expect(await pending).toBeNull();
    expect(onStream).not.toHaveBeenCalledWith(media.value);
    expect(media.camera.stop).toHaveBeenCalledOnce();
    expect(media.microphone.stop).toHaveBeenCalledOnce();
  });
  it("does not let a superseded device permission result close the newer explicit selection", async () => {
    let release!: (stream: MediaStream) => void;
    getUserMedia.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const next = stream();
    getUserMedia.mockResolvedValueOnce(next.value);
    const { controller } = manager();
    const earlier = controller.request({ cameraId: "old", microphoneId: "" });
    await controller.request({ cameraId: "new", microphoneId: "" });
    const old = stream();
    release(old.value);
    expect(await earlier).toBeNull();
    expect(controller.current).toBe(next.value);
    expect(next.camera.stop).not.toHaveBeenCalled();
    expect(old.camera.stop).toHaveBeenCalledOnce();
  });
});
