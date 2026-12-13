/* global AudioWorkletProcessor, registerProcessor, sampleRate */
// Raw mono PCM16 is sent in100ms frames. No audio is recorded or played locally.
class QuavikCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.active = true;
    this.muted = false;
    this.buffer = new Float32Array(1600);
    this.used = 0;
    this.inputPosition = 0;
    this.nextOutput = 0;
    this.previous = 0;
    this.ratio = sampleRate / 16000;
    this.port.onmessage = (event) => {
      if (event.data?.type === "stop") this.active = false;
      if (event.data?.type === "mute") {
        this.muted = Boolean(event.data.value);
        this.used = 0;
      }
    };
  }
  process(inputs) {
    if (!this.active) return false;
    const channels = inputs[0];
    if (!channels?.length || !channels[0]?.length) return true;
    const length = channels[0].length;
    for (let index = 0; index < length; index++) {
      let value = 0;
      if (!this.muted) {
        for (const channel of channels) value += channel[index] ?? 0;
        value /= channels.length;
      }
      while (this.nextOutput <= this.inputPosition) {
        const fraction = Math.max(
          0,
          Math.min(1, this.nextOutput - (this.inputPosition - 1)),
        );
        const sample = this.previous + (value - this.previous) * fraction;
        this.buffer[this.used++] = sample;
        this.nextOutput += this.ratio;
        if (this.used === this.buffer.length) {
          const bytes = new ArrayBuffer(this.buffer.length * 2);
          const view = new DataView(bytes);
          let squares = 0;
          for (let offset = 0; offset < this.buffer.length; offset++) {
            const bounded = Math.max(-1, Math.min(1, this.buffer[offset]));
            view.setInt16(
              offset * 2,
              Math.round(bounded * (bounded < 0 ? 32768 : 32767)),
              true,
            );
            squares += bounded * bounded;
          }
          if (!this.muted)
            this.port.postMessage(
              { pcm: bytes, level: Math.sqrt(squares / this.buffer.length) },
              [bytes],
            );
          else this.port.postMessage({ level: 0 });
          this.used = 0;
        }
      }
      this.previous = value;
      this.inputPosition++;
    }
    return true;
  }
}
registerProcessor("quavik-studio-capture", QuavikCaptureProcessor);
