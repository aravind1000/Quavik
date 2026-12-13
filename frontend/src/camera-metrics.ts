export type FrameMeasurement = {
  faceCount: number;
  centerX?: number;
  centerY?: number;
  width?: number;
  noseOffset?: number;
};
export type CameraSummary = {
  samples: number;
  facePresentSamples: number;
  multipleFacesSamples: number;
  awaySamples: number;
  movementEvents: number;
  durationSeconds: number;
};
export const emptyCameraSummary = (): CameraSummary => ({
  samples: 0,
  facePresentSamples: 0,
  multipleFacesSamples: 0,
  awaySamples: 0,
  movementEvents: 0,
  durationSeconds: 0,
});

// These are camera framing measurements, never an assessment of the person.
export class FramingCounter {
  summary: CameraSummary;
  private previous?: FrameMeasurement;
  private lastMovement = -Infinity;
  constructor(initial?: CameraSummary) {
    this.summary = { ...(initial ?? emptyCameraSummary()) };
  }
  sample(frame: FrameMeasurement, elapsedSeconds: number): CameraSummary {
    if (this.summary.samples >= 10000) return { ...this.summary };
    this.summary.samples++;
    this.summary.durationSeconds = Math.min(
      14400,
      Math.max(this.summary.durationSeconds, Math.floor(elapsedSeconds)),
    );
    if (frame.faceCount > 0) {
      this.summary.facePresentSamples++;
      if (frame.faceCount > 1) this.summary.multipleFacesSamples++;
      const x = frame.centerX ?? 0.5,
        y = frame.centerY ?? 0.5;
      if (x < 0.25 || x > 0.75 || y < 0.2 || y > 0.8)
        this.summary.awaySamples++;
      if (this.previous && (frame.width ?? 0) > 0.05) {
        const displacement =
          Math.hypot(
            x - (this.previous.centerX ?? x),
            y - (this.previous.centerY ?? y),
          ) / frame.width!;
        const turn = Math.abs(
          (frame.noseOffset ?? 0) - (this.previous.noseOffset ?? 0),
        );
        if (
          (displacement > 0.12 || turn > 0.12) &&
          elapsedSeconds - this.lastMovement >= 1
        ) {
          this.summary.movementEvents++;
          this.lastMovement = elapsedSeconds;
        }
      }
      this.previous = frame;
    } else this.previous = undefined;
    return { ...this.summary };
  }
}
