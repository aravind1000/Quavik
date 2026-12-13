import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { InterviewCamera } from "./interview-camera";

type LocalWorker = {
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: (() => void) | null;
  postMessage: ReturnType<typeof vi.fn>;
  terminate: ReturnType<typeof vi.fn>;
};
const harness = vi.hoisted(() => ({ workers: [] as LocalWorker[] }));
vi.mock("./camera.worker?worker", () => ({
  default: class {
    onmessage = null;
    onerror = null;
    postMessage = vi.fn();
    terminate = vi.fn();
    constructor() {
      harness.workers.push(this);
    }
  },
}));

let stopTrack: ReturnType<typeof vi.fn>;
let capture: ReturnType<typeof vi.fn>;
let network: ReturnType<typeof vi.fn>;
let mediaStream: MediaStream;
let hidden: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  harness.workers.length = 0;
  stopTrack = vi.fn();
  mediaStream = {
    getTracks: () => [{ stop: stopTrack }],
  } as unknown as MediaStream;
  capture = vi.fn().mockResolvedValue(mediaStream);
  network = vi.fn();
  vi.stubGlobal("navigator", {
    ...navigator,
    mediaDevices: { getUserMedia: capture },
  });
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("Worker", class {});
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn().mockResolvedValue({ close: vi.fn() }),
  );
  vi.stubGlobal("fetch", network);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function startCameraWithFakeTimers() {
  fireEvent.click(
    screen.getByRole("checkbox", { name: /Enable local face landmarks/ }),
  );
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Enable camera" })),
  );
  expect(harness.workers).toHaveLength(1);
  act(() =>
    harness.workers[0].onmessage?.({ data: { type: "ready" } } as MessageEvent),
  );
  return harness.workers[0];
}

async function explicitlyStartCamera() {
  fireEvent.click(
    screen.getByRole("checkbox", { name: /Enable local face landmarks/ }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Enable camera" }));
  await waitFor(() => expect(harness.workers).toHaveLength(1));
  act(() =>
    harness.workers[0].onmessage?.({ data: { type: "ready" } } as MessageEvent),
  );
  await screen.findByText("LOCAL ONLY");
  return harness.workers[0];
}

describe("optional interview camera privacy and lifecycle", () => {
  it("never requests camera or audio until the learner checks consent and explicitly enables it", async () => {
    const save = vi.fn();
    render(
      <InterviewCamera enabled canSave={false} onSave={save} busy={false} />,
    );
    const enable = screen.getByRole("button", {
      name: "Enable camera",
    });
    expect(enable).toBeDisabled();
    fireEvent.click(enable);
    expect(capture).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Enable local face landmarks/ }),
    );
    expect(enable).toBeEnabled();
    expect(capture).not.toHaveBeenCalled();
    fireEvent.click(enable);
    await waitFor(() => expect(harness.workers).toHaveLength(1));
    expect(capture).toHaveBeenCalledWith({
      video: expect.any(Object),
      audio: false,
    });
    expect(harness.workers[0].postMessage).toHaveBeenCalledWith({
      type: "start",
      origin: window.location.origin,
    });
    expect(save).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  it("shows an honest permission-denied state and leaves text practice available", async () => {
    capture.mockRejectedValue(
      new DOMException("Denied by the user", "NotAllowedError"),
    );
    render(
      <InterviewCamera enabled canSave={false} onSave={vi.fn()} busy={false} />,
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Enable local face landmarks/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Enable camera" }));
    expect(
      await screen.findByText(
        /Camera permission was denied. You can continue without video/,
      ),
    ).toBeVisible();
    expect(harness.workers).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Enable camera" })).toBeEnabled();
    expect(network).not.toHaveBeenCalled();
  });

  it.each(["unmount", "pause", "background", "stop"] as const)(
    "stops all camera tracks and terminates the local worker on %s",
    async (reason) => {
      const save = vi.fn();
      const view = render(
        <InterviewCamera enabled canSave={false} onSave={save} busy={false} />,
      );
      const worker = await explicitlyStartCamera();
      if (reason === "unmount") view.unmount();
      else if (reason === "pause")
        view.rerender(
          <InterviewCamera
            enabled={false}
            canSave={false}
            onSave={save}
            busy={false}
          />,
        );
      else if (reason === "background") {
        hidden.mockReturnValue(true);
        fireEvent(document, new Event("visibilitychange"));
      } else
        fireEvent.click(screen.getByRole("button", { name: "Stop camera" }));
      expect(stopTrack).toHaveBeenCalled();
      expect(worker.terminate).toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      expect(network).not.toHaveBeenCalled();
      if (reason !== "unmount")
        expect(
          screen.getByLabelText("Your local camera preview"),
        ).toHaveProperty("srcObject", null);
    },
  );

  it("releases a stream that resolves after the camera component has already unmounted", async () => {
    let release: (stream: MediaStream) => void = () => {};
    capture.mockImplementation(
      () =>
        new Promise<MediaStream>((resolve) => {
          release = resolve;
        }),
    );
    const view = render(
      <InterviewCamera enabled canSave={false} onSave={vi.fn()} busy={false} />,
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Enable local face landmarks/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Enable camera" }));
    expect(capture).toHaveBeenCalledTimes(1);
    view.unmount();
    await act(async () => release(mediaStream));
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(harness.workers).toHaveLength(0);
    expect(network).not.toHaveBeenCalled();
  });

  it("keeps measurements local until storage consent is present and Save aggregate summary is explicitly clicked", async () => {
    const save = vi.fn();
    const view = render(
      <InterviewCamera enabled canSave={false} onSave={save} busy={false} />,
    );
    const worker = await explicitlyStartCamera();
    act(() =>
      worker.onmessage?.({
        data: {
          type: "measurement",
          measurement: {
            faceCount: 1,
            centerX: 0.5,
            centerY: 0.5,
            width: 0.3,
            noseOffset: 0.1,
          },
        },
      } as MessageEvent),
    );
    expect(screen.getByText("100% of samples")).toBeVisible();
    expect(
      screen.queryByRole("button", {
        name: "Save aggregate summary",
      }),
    ).not.toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
    view.rerender(
      <InterviewCamera enabled canSave onSave={save} busy={false} />,
    );
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Save aggregate summary",
      }),
    );
    expect(save).toHaveBeenCalledTimes(1);
    const aggregate = save.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(aggregate).sort()).toEqual([
      "awaySamples",
      "durationSeconds",
      "facePresentSamples",
      "movementEvents",
      "multipleFacesSamples",
      "samples",
    ]);
    expect(aggregate).toMatchObject({
      samples: 1,
      facePresentSamples: 1,
      multipleFacesSamples: 0,
      awaySamples: 0,
      movementEvents: 0,
    });
    expect(network).not.toHaveBeenCalled();
  });
  it("releases the camera after a ten-second frame watchdog when the worker stops responding", async () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(
      2,
    );
    render(
      <InterviewCamera enabled canSave={false} onSave={vi.fn()} busy={false} />,
    );
    const worker = await startCameraWithFakeTimers();
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: "frame" }),
      expect.any(Array),
    );
    await act(async () => vi.advanceTimersByTimeAsync(10000));
    expect(
      screen.getByText(/Camera frame processing took too long/),
    ).toBeVisible();
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(network).not.toHaveBeenCalled();
  });
  it("checks the thirty-minute camera bound even while a frame is still processing", async () => {
    vi.useFakeTimers();
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(
      2,
    );
    render(
      <InterviewCamera enabled canSave={false} onSave={vi.fn()} busy={false} />,
    );
    const worker = await startCameraWithFakeTimers();
    await act(async () => vi.advanceTimersByTimeAsync(200));
    clock.mockReturnValue(1800001);
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(
      screen.getByText(
        "Camera practice limit reached. You can save the summary.",
      ),
    ).toBeVisible();
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each(["unmount", "pause"] as const)(
    "clears a pending frame watchdog on %s",
    async (reason) => {
      vi.useFakeTimers();
      vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(
        2,
      );
      const save = vi.fn();
      const view = render(
        <InterviewCamera enabled canSave={false} onSave={save} busy={false} />,
      );
      const worker = await startCameraWithFakeTimers();
      await act(async () => vi.advanceTimersByTimeAsync(200));
      if (reason === "unmount") view.unmount();
      else
        view.rerender(
          <InterviewCamera
            enabled={false}
            canSave={false}
            onSave={save}
            busy={false}
          />,
        );
      expect(vi.getTimerCount()).toBe(0);
      await act(async () => vi.advanceTimersByTimeAsync(11000));
      expect(stopTrack).toHaveBeenCalledTimes(1);
      expect(worker.terminate).toHaveBeenCalledTimes(1);
      expect(save).not.toHaveBeenCalled();
      expect(network).not.toHaveBeenCalled();
    },
  );
  it("clears the frame watchdog after a healthy measurement without stopping camera practice", async () => {
    vi.useFakeTimers();
    const ready = vi
      .spyOn(HTMLMediaElement.prototype, "readyState", "get")
      .mockReturnValue(2);
    render(
      <InterviewCamera enabled canSave={false} onSave={vi.fn()} busy={false} />,
    );
    const worker = await startCameraWithFakeTimers();
    await act(async () => vi.advanceTimersByTimeAsync(200));
    act(() =>
      worker.onmessage?.({
        data: { type: "measurement", measurement: { faceCount: 0 } },
      } as MessageEvent),
    );
    ready.mockReturnValue(0);
    await act(async () => vi.advanceTimersByTimeAsync(10000));
    expect(screen.getByText("LOCAL ONLY")).toBeVisible();
    expect(stopTrack).not.toHaveBeenCalled();
    expect(worker.terminate).not.toHaveBeenCalled();
  });
});
