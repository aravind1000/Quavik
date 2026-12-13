import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  act,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalDictation } from "./interview-dictation";

const started = vi.fn(),
  aborted = vi.fn();
class LocalRecognizer {
  static available = vi.fn().mockResolvedValue("available");
  static install = vi.fn().mockResolvedValue(true);
  static last: LocalRecognizer;
  local = false;
  get processLocally() {
    return this.local;
  }
  set processLocally(value: boolean) {
    this.local = value;
  }
  lang = "";
  continuous = false;
  interimResults = false;
  onresult: ((event: any) => void) | null = null;
  onerror = null;
  onend = null;
  constructor() {
    LocalRecognizer.last = this;
  }
  start() {
    started(this.processLocally);
  }
  stop() {
    aborted();
  }
  abort() {
    aborted();
  }
}
const open = () => fireEvent.click(screen.getByText("Answer aloud"));
const consent = () => fireEvent.click(screen.getByRole("checkbox"));
const start = () =>
  fireEvent.click(
    screen.getByRole("button", { name: "Start local dictation" }),
  );
describe("optional on-device interview dictation", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    LocalRecognizer.available.mockResolvedValue("available");
    LocalRecognizer.install.mockResolvedValue(true);
    vi.stubGlobal("SpeechRecognition", LocalRecognizer);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  it("requires consent and local processing; appends only final editable transcripts", async () => {
    const append = vi.fn();
    const view = render(
      <LocalDictation enabled remaining={6000} onAppend={append} />,
    );
    open();
    expect(
      screen.getByRole("button", { name: "Start local dictation" }),
    ).toBeDisabled();
    expect(started).not.toHaveBeenCalled();
    consent();
    start();
    await waitFor(() => expect(started).toHaveBeenCalledWith(true));
    expect(LocalRecognizer.available).toHaveBeenCalledWith({
      langs: ["en-US"],
      processLocally: true,
    });
    act(() =>
      LocalRecognizer.last.onresult?.({
        resultIndex: 0,
        results: [{ isFinal: false, 0: { transcript: "Unfinished thought" } }],
      }),
    );
    expect(append).not.toHaveBeenCalled();
    act(() =>
      LocalRecognizer.last.onresult?.({
        resultIndex: 0,
        results: [
          {
            isFinal: true,
            0: { transcript: "A transaction must cover both writes." },
          },
        ],
      }),
    );
    expect(append).toHaveBeenCalledExactlyOnceWith(
      "A transaction must cover both writes.",
    );
    view.unmount();
    expect(aborted).toHaveBeenCalled();
  });
  it("never falls back to cloud speech when local processing is unsupported", async () => {
    class CloudOnly {
      start = started;
    }
    vi.stubGlobal("SpeechRecognition", CloudOnly);
    render(<LocalDictation enabled remaining={6000} onAppend={vi.fn()} />);
    open();
    consent();
    start();
    expect(
      screen.getByText(/cloud speech is never enabled as a fallback/),
    ).toBeVisible();
    expect(started).not.toHaveBeenCalled();
  });
  it("does not start a late microphone session after the interview is paused", async () => {
    let resolve!: (value: string) => void;
    LocalRecognizer.available.mockReturnValue(
      new Promise<string>((done) => {
        resolve = done;
      }),
    );
    const view = render(
      <LocalDictation enabled remaining={6000} onAppend={vi.fn()} />,
    );
    open();
    consent();
    start();
    view.rerender(
      <LocalDictation enabled={false} remaining={6000} onAppend={vi.fn()} />,
    );
    await act(async () => resolve("available"));
    expect(started).not.toHaveBeenCalled();
  });
  it("announces dictation before microphone recognition starts so narration can stop first", async () => {
    const order: string[] = [];
    const announce = () => order.push("dictation-started");
    window.addEventListener("quavik:dictation-started", announce);
    started.mockImplementation(() => order.push("recognizer-start"));
    try {
      render(<LocalDictation enabled remaining={6000} onAppend={vi.fn()} />);
      open();
      consent();
      start();
      await waitFor(() => expect(started).toHaveBeenCalled());
      expect(order).toEqual(["dictation-started", "recognizer-start"]);
    } finally {
      window.removeEventListener("quavik:dictation-started", announce);
    }
  });
  it.each(["unmount", "pause", "stop-event"] as const)(
    "ignores an already queued final transcript after %s and detaches all callbacks",
    async (reason) => {
      const append = vi.fn();
      const view = render(
        <LocalDictation enabled remaining={6000} onAppend={append} />,
      );
      open();
      consent();
      start();
      await waitFor(() => expect(started).toHaveBeenCalled());
      const instance = LocalRecognizer.last;
      const queuedResult = instance.onresult!;
      if (reason === "unmount") view.unmount();
      else if (reason === "pause")
        view.rerender(
          <LocalDictation enabled={false} remaining={6000} onAppend={append} />,
        );
      else fireEvent(window, new CustomEvent("quavik:stop-dictation"));
      expect(aborted).toHaveBeenCalled();
      expect(instance.onresult).toBeNull();
      expect(instance.onerror).toBeNull();
      expect(instance.onend).toBeNull();
      act(() =>
        queuedResult({
          resultIndex: 0,
          results: [
            {
              isFinal: true,
              0: {
                transcript: "This queued narration must not enter the answer.",
              },
            },
          ],
        }),
      );
      expect(append).not.toHaveBeenCalled();
    },
  );
  it("ignores results from the previous recognition instance after a fresh explicit start", async () => {
    const append = vi.fn();
    render(<LocalDictation enabled remaining={6000} onAppend={append} />);
    open();
    consent();
    start();
    await waitFor(() => expect(started).toHaveBeenCalledTimes(1));
    const staleResult = LocalRecognizer.last.onresult!;
    fireEvent(window, new CustomEvent("quavik:stop-dictation"));
    start();
    await waitFor(() => expect(started).toHaveBeenCalledTimes(2));
    act(() =>
      staleResult({
        resultIndex: 0,
        results: [
          { isFinal: true, 0: { transcript: "An earlier session result." } },
        ],
      }),
    );
    expect(append).not.toHaveBeenCalled();
    act(() =>
      LocalRecognizer.last.onresult?.({
        resultIndex: 0,
        results: [{ isFinal: true, 0: { transcript: "My current answer." } }],
      }),
    );
    expect(append).toHaveBeenCalledExactlyOnceWith("My current answer.");
  });
  it("cancels a pending local-model check when read-aloud requests dictation to stop", async () => {
    let release: (value: string) => void = () => {};
    LocalRecognizer.available.mockReturnValue(
      new Promise<string>((resolve) => {
        release = resolve;
      }),
    );
    render(<LocalDictation enabled remaining={6000} onAppend={vi.fn()} />);
    open();
    consent();
    start();
    fireEvent(window, new CustomEvent("quavik:stop-dictation"));
    await act(async () => release("available"));
    expect(started).not.toHaveBeenCalled();
  });
});
