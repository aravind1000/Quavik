import { useEffect, useRef, type PointerEvent } from "react";
import { Code2, FlaskConical, GitBranch, Layers3 } from "lucide-react";

/** Decorative CSS depth: no WebGL, timers, perpetual animation or remote assets. */
export function SpatialPreview() {
  const stage = useRef<HTMLDivElement>(null);
  const reduced = useRef(false);
  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      reduced.current = preference.matches;
      if (preference.matches) reset();
    };
    update();
    preference.addEventListener("change", update);
    return () => preference.removeEventListener("change", update);
  }, []);
  function reset() {
    stage.current?.style.removeProperty("--scene-x");
    stage.current?.style.removeProperty("--scene-y");
  }
  function tilt(event: PointerEvent<HTMLDivElement>) {
    if (reduced.current || event.pointerType !== "mouse") return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.max(
      -1,
      Math.min(1, ((event.clientX - bounds.left) / bounds.width) * 2 - 1),
    );
    const y = Math.max(
      -1,
      Math.min(1, ((event.clientY - bounds.top) / bounds.height) * 2 - 1),
    );
    stage.current?.style.setProperty("--scene-x", `${6 - y * 5}deg`);
    stage.current?.style.setProperty("--scene-y", `${-9 + x * 7}deg`);
  }
  return (
    <div
      className="spatial-preview"
      data-testid="hero-visual"
      aria-hidden="true"
      onPointerMove={tilt}
      onPointerLeave={reset}
    >
      <div className="scene-glow" />
      <div className="scene-entrance">
        <div className="spatial-stage" ref={stage}>
          <div className="scene-platform" />
          <div className="scene-orbit">
            <i />
            <i />
          </div>
          <div className="scene-orb" />
          <div className="scene-cube">
            <span className="cube-face cube-front">
              <Code2 size={30} />
            </span>
            <span className="cube-face cube-back" />
            <span className="cube-face cube-right" />
            <span className="cube-face cube-left" />
            <span className="cube-face cube-top" />
            <span className="cube-face cube-bottom" />
          </div>
          <div className="scene-window">
            <div className="scene-toolbar">
              <span className="scene-dots">
                <i />
                <i />
                <i />
              </span>
              <span>booking-service.java</span>
              <Code2 size={14} />
            </div>
            <div className="scene-code">
              <div>
                <span>01</span>
                <code>
                  <b>void</b> reserve(Seat seat) {"{"}
                </code>
              </div>
              <div>
                <span>02</span>
                <code>
                  {" "}
                  <b>if</b> (seat.available()) {"{"}
                </code>
              </div>
              <div className="scene-code-focus">
                <span>03</span>
                <code>
                  {" "}
                  booking.<em>reserve</em>(seat);
                </code>
                <i />
              </div>
              <div>
                <span>04</span>
                <code> {"}"}</code>
              </div>
              <div>
                <span>05</span>
                <code>{"}"}</code>
              </div>
            </div>
            <div className="scene-trace">
              <GitBranch size={15} />
              <span>Two requests. One seat.</span>
              <span className="scene-trace-tag">race condition?</span>
            </div>
          </div>
          <div className="scene-ticket">
            <span className="scene-ticket-icon">
              <FlaskConical size={22} />
            </span>
            <div>
              <small>INCIDENT 01</small>
              <strong>The Last Seat</strong>
              <span>Follow the evidence.</span>
            </div>
            <span className="scene-ticket-dot" />
          </div>
          <div className="scene-foundation">
            <span className="scene-foundation-icon">
              <Layers3 size={20} />
            </span>
            <div>
              <small>THINK IN SYSTEMS</small>
              <strong>From patterns to production thinking.</strong>
            </div>
          </div>
          <div className="scene-label">
            <span /> Fictional scenario preview
          </div>
        </div>
      </div>
    </div>
  );
}
