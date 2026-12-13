import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InterviewerAvatar } from "./interviewer-avatar";

// Only the GPU is mocked. Geometry, transforms, and speech lifecycle are real.
let gpu: Record<string, ReturnType<typeof vi.fn> | number>;
let raf: ReturnType<typeof vi.fn>;
let cancelFrame: ReturnType<typeof vi.fn>;
let loseContext: ReturnType<typeof vi.fn>;
let context: ReturnType<typeof vi.spyOn>;

class Utterance {
  text: string;
  voice: SpeechSynthesisVoice | null = null;
  lang = "";
  rate = 1;
  onstart: ((event: SpeechSynthesisEvent) => void) | null = null;
  onend: ((event: SpeechSynthesisEvent) => void) | null = null;
  onboundary: ((event: SpeechSynthesisEvent) => void) | null = null;
  onerror: ((event: SpeechSynthesisErrorEvent) => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}
const local = {
  voiceURI: "device-en",
  name: "Device English",
  lang: "en-US",
  localService: true,
  default: true,
} as SpeechSynthesisVoice;
const remote = {
  ...local,
  voiceURI: "remote-en",
  name: "Remote voice",
  localService: false,
};
let voices: SpeechSynthesisVoice[];
let spoken: Utterance[];
let speak: ReturnType<typeof vi.fn>;
let cancel: ReturnType<typeof vi.fn>;
let speechEvents: EventTarget;
let intersect:
  ((entries: Partial<IntersectionObserverEntry>[]) => void) | undefined;

beforeEach(() => {
  gpu = {};
  for (const key of [
    "createShader",
    "createProgram",
    "createVertexArray",
    "createBuffer",
    "getUniformLocation",
  ])
    gpu[key] = vi.fn(() => ({}));
  for (const key of [
    "shaderSource",
    "compileShader",
    "attachShader",
    "linkProgram",
    "bindVertexArray",
    "bindBuffer",
    "bufferData",
    "enableVertexAttribArray",
    "vertexAttribPointer",
    "enable",
    "depthFunc",
    "useProgram",
    "uniformMatrix4fv",
    "uniform3fv",
    "drawElements",
    "clearColor",
    "clear",
    "viewport",
    "deleteBuffer",
    "deleteShader",
    "deleteVertexArray",
    "deleteProgram",
  ])
    gpu[key] = vi.fn();
  gpu.getShaderParameter = gpu.getProgramParameter = vi.fn(() => true);
  gpu.getAttribLocation = vi.fn(() => 0);
  loseContext = vi.fn();
  gpu.getExtension = vi.fn(() => ({ loseContext }));
  context = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue(gpu as unknown as WebGL2RenderingContext);
  raf = vi.fn(() => 42);
  cancelFrame = vi.fn();
  vi.stubGlobal("requestAnimationFrame", raf);
  vi.stubGlobal("cancelAnimationFrame", cancelFrame);
  voices = [remote, local];
  spoken = [];
  speak = vi.fn((utterance: Utterance) => {
    spoken.push(utterance);
  });
  cancel = vi.fn();
  speechEvents = new EventTarget();
  vi.stubGlobal("SpeechSynthesisUtterance", Utterance);
  vi.stubGlobal("speechSynthesis", {
    getVoices: () => voices,
    speak,
    cancel,
    addEventListener: speechEvents.addEventListener.bind(speechEvents),
    removeEventListener: speechEvents.removeEventListener.bind(speechEvents),
  });
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: typeof intersect) {
        intersect = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: false,
  });
});
afterEach(() => {
  cleanup();
  context.mockRestore();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
async function ready() {
  await screen.findByText("Original 3D character · device voice");
}
function start() {
  fireEvent.click(
    screen.getByRole("button", { name: "Start spoken interview" }),
  );
}
function begin() {
  act(() => {
    spoken.at(-1)?.onstart?.({} as SpeechSynthesisEvent);
  });
}

describe("local speaking interviewer", () => {
  it("renders a real scene and captions without autoplay or an idle animation loop", async () => {
    render(<InterviewerAvatar text="Explain an idempotent operation." />);
    await ready();
    expect(screen.getByText("Explain an idempotent operation.")).toBeVisible();
    expect(speak).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("option", { name: /Remote voice/ }),
    ).not.toBeInTheDocument();
    expect(
      document.querySelector('canvas[data-renderer="webgl2"]'),
    ).toBeInTheDocument();
    expect(gpu.drawElements).toHaveBeenCalled();
    expect(raf).not.toHaveBeenCalled();
  });

  it("uses engine start and boundaries for speaking, captions, and approximate animation", async () => {
    const changed = vi.fn();
    render(
      <InterviewerAvatar
        text="Explain an idempotent operation."
        onSpeakingChange={changed}
      />,
    );
    await ready();
    const canvas = document.querySelector("canvas")!;
    expect(canvas.dataset.speaking).toBe("false");
    expect(canvas.dataset.mouthOpen).toBe("0.0110");
    start();
    expect(spoken[0].voice).toBe(local);
    expect(changed).not.toHaveBeenCalled();
    expect(screen.getByText("Preparing voice")).toBeVisible();
    begin();
    expect(changed).toHaveBeenLastCalledWith(true);
    expect(raf).toHaveBeenCalled();
    act(() => {
      raf.mock.calls.at(-1)?.[0](performance.now() + 200);
    });
    expect(canvas.dataset.speaking).toBe("true");
    expect(Number(canvas.dataset.mouthOpen)).toBeGreaterThan(0.011);
    act(() => {
      spoken[0].onboundary?.({ charIndex: 11 } as SpeechSynthesisEvent);
    });
    expect(document.querySelector(".ia-caption mark")?.textContent).toBe(
      "idempotent",
    );
    act(() => {
      spoken[0].onend?.({} as SpeechSynthesisEvent);
    });
    expect(changed).toHaveBeenLastCalledWith(false);
    expect(cancelFrame).toHaveBeenCalledWith(42);
    expect(canvas.dataset.speaking).toBe("false");
    expect(canvas.dataset.mouthOpen).toBe("0.0110");
  });

  it("reads new turns only after opt-in, and Stop prevents later autoplay", async () => {
    const view = render(<InterviewerAvatar text="First turn" turnId="one" />);
    await ready();
    view.rerender(<InterviewerAvatar text="Second turn" turnId="two" />);
    expect(speak).not.toHaveBeenCalled();
    start();
    begin();
    view.rerender(<InterviewerAvatar text="Follow-up" turnId="three" />);
    await waitFor(() => expect(speak).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: "Stop voice" }));
    view.rerender(<InterviewerAvatar text="Another question" turnId="four" />);
    expect(speak).toHaveBeenCalledTimes(2);
  });

  it("cancels and detaches late engine callbacks on pause, hiding, and unmount", async () => {
    const changed = vi.fn();
    const view = render(
      <InterviewerAvatar text="Question" onSpeakingChange={changed} />,
    );
    await ready();
    start();
    begin();
    const lateStart = spoken[0].onstart;
    view.rerender(
      <InterviewerAvatar text="Question" paused onSpeakingChange={changed} />,
    );
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(spoken[0].onstart).toBeNull();
    act(() => {
      lateStart?.({} as SpeechSynthesisEvent);
    });
    expect(changed.mock.calls.filter(([value]) => value === true)).toHaveLength(
      1,
    );
    view.rerender(
      <InterviewerAvatar text="Question" onSpeakingChange={changed} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Repeat question" }));
    begin();
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    fireEvent(document, new Event("visibilitychange"));
    expect(
      screen.getByRole("button", { name: "Start spoken interview" }),
    ).toBeInTheDocument();
    expect(cancelFrame).toHaveBeenCalledWith(42);
    view.unmount();
    expect(gpu.deleteBuffer).toHaveBeenCalledTimes(6);
    expect(gpu.deleteVertexArray).toHaveBeenCalledTimes(3);
    expect(gpu.deleteProgram).toHaveBeenCalledOnce();
    expect(loseContext).toHaveBeenCalledOnce();
  });

  it("stops dictation before speech and stops speech when dictation starts", async () => {
    const stopDictation = vi.fn();
    window.addEventListener("quavik:stop-dictation", stopDictation);
    render(<InterviewerAvatar text="Your next question" />);
    await ready();
    start();
    begin();
    expect(stopDictation).toHaveBeenCalledOnce();
    fireEvent(window, new Event("quavik:dictation-started"));
    expect(cancel).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("button", { name: "Start spoken interview" }),
    ).toBeVisible();
    window.removeEventListener("quavik:stop-dictation", stopDictation);
  });

  it("preserves full captions with honest unavailable states for remote-only voices and WebGL failure", async () => {
    voices = [remote];
    context.mockReturnValue(null);
    render(<InterviewerAvatar text="Complete question remains readable." />);
    await screen.findByText("3D view unavailable on this device");
    expect(
      screen.getByText(/No local English voice is installed/),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Start spoken interview" }),
    ).toBeDisabled();
    expect(
      screen.getByText("Complete question remains readable."),
    ).toBeVisible();
    expect(speak).not.toHaveBeenCalled();
  });

  it("mutes immediately and applies explicit device voice and speed choices to a repeat", async () => {
    render(<InterviewerAvatar text="Question" />);
    await ready();
    start();
    begin();
    fireEvent.click(screen.getByRole("button", { name: "Mute voice" }));
    expect(cancel).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("button", { name: "Repeat question" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Unmute voice" }));
    fireEvent.change(screen.getByLabelText("Speech speed"), {
      target: { value: "0.8" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Repeat question" }));
    expect(spoken.at(-1)?.rate).toBe(0.8);
    expect(spoken.at(-1)?.voice?.localService).toBe(true);
  });

  it("stops a stalled voice startup and does not invent a speaking event", async () => {
    render(<InterviewerAvatar text="Question" />);
    await ready();
    vi.useFakeTimers();
    start();
    act(() => vi.advanceTimersByTime(10001));
    expect(screen.getByText(/device voice stopped responding/)).toBeVisible();
    expect(
      screen.queryByText("Speaking", { exact: true }),
    ).not.toBeInTheDocument();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("suspends the render loop while the scene is outside the viewport", async () => {
    render(<InterviewerAvatar text="Question" />);
    await ready();
    start();
    begin();
    act(() => {
      intersect?.([{ isIntersecting: false }]);
    });
    expect(cancelFrame).toHaveBeenCalledWith(42);
  });

  it("cancels stale audio when the next turn cannot be read", async () => {
    const view = render(<InterviewerAvatar text="Prior turn" />);
    await ready();
    start();
    begin();
    view.rerender(<InterviewerAvatar text="" />);
    expect(cancel).toHaveBeenCalledOnce();
    expect(spoken[0].onboundary).toBeNull();
    expect(
      screen.getByText("Your next interview turn will appear here."),
    ).toBeVisible();
    expect(speak).toHaveBeenCalledOnce();
  });

  it("releases partial GPU allocations when a geometry buffer cannot be allocated", async () => {
    (gpu.createBuffer as ReturnType<typeof vi.fn>)
      .mockReturnValueOnce({})
      .mockReturnValueOnce(null);
    render(<InterviewerAvatar text="Question" />);
    await screen.findByText("3D view unavailable on this device");
    expect(gpu.deleteBuffer).toHaveBeenCalledOnce();
    expect(gpu.deleteVertexArray).toHaveBeenCalledOnce();
    expect(gpu.deleteProgram).toHaveBeenCalledOnce();
    expect(loseContext).toHaveBeenCalledOnce();
  });

  it("renders distinct call-frame personas with actual different geometry and palette", async () => {
    const view = render(
      <InterviewerAvatar text="Round one" personaId="technical-one" />,
    );
    await ready();
    expect(screen.getByRole("heading", { name: "Mira" })).toBeVisible();
    expect(document.querySelector("canvas")?.dataset.framing).toBe(
      "head-and-chest",
    );
    const firstDraws = (gpu.drawElements as ReturnType<typeof vi.fn>).mock.calls
      .length;
    const firstColors = JSON.stringify(
      (gpu.uniform3fv as ReturnType<typeof vi.fn>).mock.calls.map(
        (call) => call[1],
      ),
    );
    (gpu.drawElements as ReturnType<typeof vi.fn>).mockClear();
    (gpu.uniform3fv as ReturnType<typeof vi.fn>).mockClear();
    view.rerender(
      <InterviewerAvatar text="Round two" personaId="technical-two" />,
    );
    await waitFor(() =>
      expect(document.querySelector("canvas")?.dataset.persona).toBe(
        "technical-two",
      ),
    );
    expect(screen.getByRole("heading", { name: "Julian" })).toBeVisible();
    expect(
      (gpu.drawElements as ReturnType<typeof vi.fn>).mock.calls.length,
    ).not.toBe(firstDraws);
    expect(
      JSON.stringify(
        (gpu.uniform3fv as ReturnType<typeof vi.fn>).mock.calls.map(
          (call) => call[1],
        ),
      ),
    ).not.toBe(firstColors);
    view.rerender(
      <InterviewerAvatar text="Collaboration round" personaId="hr" />,
    );
    await waitFor(() =>
      expect(document.querySelector("canvas")?.dataset.persona).toBe("hr"),
    );
    expect(screen.getByRole("heading", { name: "Avery" })).toBeVisible();
    expect(gpu.deleteProgram).toHaveBeenCalledTimes(2);
    expect(speak).not.toHaveBeenCalled();
  });

  it("changes the real selected device voice by round and detaches the old utterance", async () => {
    voices = [
      remote,
      { ...local, voiceURI: "voice-c", name: "Third local" },
      { ...local, voiceURI: "voice-a", name: "First local" },
      { ...local, voiceURI: "voice-b", name: "Second local" },
    ];
    const view = render(
      <InterviewerAvatar
        text="First round introduction"
        personaId="technical-one"
      />,
    );
    await ready();
    start();
    begin();
    expect(spoken[0].voice?.voiceURI).toBe("voice-a");
    const lateBoundary = spoken[0].onboundary;
    view.rerender(
      <InterviewerAvatar
        text="Second round introduction"
        personaId="technical-two"
      />,
    );
    await waitFor(() => expect(spoken.at(-1)?.voice?.voiceURI).toBe("voice-b"));
    expect(spoken[0].onboundary).toBeNull();
    act(() => lateBoundary?.({ charIndex: 4 } as SpeechSynthesisEvent));
    expect(document.querySelector(".ia-caption mark")).toBeNull();
    begin();
    view.rerender(
      <InterviewerAvatar text="People round introduction" personaId="hr" />,
    );
    await waitFor(() => expect(spoken.at(-1)?.voice?.voiceURI).toBe("voice-c"));
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(spoken).toHaveLength(3);
  });

  it("retains a manual voice choice for each persona and explains a one-voice limitation", async () => {
    const view = render(
      <InterviewerAvatar text="Introduction" personaId="technical-one" />,
    );
    await ready();
    expect(
      screen.getByText(
        "This device has one local English voice. Interviewers share that voice.",
      ),
    ).toBeVisible();
    voices = [
      { ...local, voiceURI: "voice-a", name: "First local" },
      { ...local, voiceURI: "voice-b", name: "Second local" },
      { ...local, voiceURI: "voice-c", name: "Third local" },
    ];
    act(() => {
      speechEvents.dispatchEvent(new Event("voiceschanged"));
    });
    fireEvent.change(screen.getByLabelText("Device voice"), {
      target: { value: "voice-c" },
    });
    start();
    expect(spoken[0].voice?.voiceURI).toBe("voice-c");
    view.rerender(
      <InterviewerAvatar
        text="Systems introduction"
        personaId="technical-two"
      />,
    );
    await waitFor(() => expect(spoken.at(-1)?.voice?.voiceURI).toBe("voice-b"));
    view.rerender(
      <InterviewerAvatar text="Return to backend" personaId="technical-one" />,
    );
    await waitFor(() => expect(spoken.at(-1)?.voice?.voiceURI).toBe("voice-c"));
    expect(
      screen.queryByText(/Interviewers share that voice/),
    ).not.toBeInTheDocument();
  });

  it("keeps compact controls visible while native disclosures reveal settings and the complete transcript", async () => {
    const transcript =
      "The complete authored interviewer turn remains available without shortening its instructions.";
    render(<InterviewerAvatar text={transcript} compact />);
    await ready();
    expect(
      screen.getByRole("button", { name: "Start spoken interview" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Repeat question" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Mute voice" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Stop voice" })).toBeVisible();
    expect(screen.getByText(transcript)).not.toBeVisible();
    expect(screen.getByLabelText("Device voice")).not.toBeVisible();
    const settings = screen.getByText("Voice settings");
    const caption = screen.getByText("Interviewer transcript");
    expect(settings.tagName).toBe("SUMMARY");
    expect(caption.tagName).toBe("SUMMARY");
    settings.focus();
    expect(settings).toHaveFocus();
    fireEvent.click(settings);
    expect(settings.closest("details")).toHaveAttribute("open");
    expect(screen.getByLabelText("Device voice")).toBeVisible();
    expect(
      screen.getByText(/Synthetic character, not a human interviewer/),
    ).toBeVisible();
    fireEvent.change(screen.getByLabelText("Speech speed"), {
      target: { value: "0.8" },
    });
    expect(settings.closest("details")).toHaveAttribute("open");
    caption.focus();
    expect(caption).toHaveFocus();
    fireEvent.click(caption);
    expect(
      screen.getByRole("heading", { name: "Interviewer caption" }),
    ).toBeVisible();
    expect(screen.getByText(transcript)).toBeVisible();
    expect(speak).not.toHaveBeenCalled();
  });

  it("shows a real device-voice failure outside the closed compact disclosures", async () => {
    render(<InterviewerAvatar text="Read this authored turn." compact />);
    await ready();
    start();
    act(() =>
      spoken[0].onerror?.({
        error: "synthesis-failed",
      } as SpeechSynthesisErrorEvent),
    );
    expect(
      screen.getByText(
        "The device voice could not read this turn. Captions remain available.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText("Voice settings").closest("details"),
    ).not.toHaveAttribute("open");
    expect(
      screen.getByText("Interviewer transcript").closest("details"),
    ).not.toHaveAttribute("open");
    expect(screen.getByText("Read this authored turn.")).not.toBeVisible();
    fireEvent.click(screen.getByText("Interviewer transcript"));
    expect(screen.getByText("Read this authored turn.")).toBeVisible();
    expect(document.querySelector("canvas")?.dataset.speaking).toBe("false");
  });
});
