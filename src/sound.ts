/** Filtered noise whose loudness follows jet power and fades with the air that carries it. */
export class Rumble {
  enabled = true;
  private ctx?: AudioContext;
  private gain?: GainNode;
  private low?: BiquadFilterNode;
  private crackle?: GainNode;

  /** Browsers only allow audio after a user gesture, so call this from a click or key handler. */
  unlock() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    const length = ctx.sampleRate * 4;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < length; i++) {
      brown = (brown + 0.03 * (Math.random() * 2 - 1)) / 1.02;
      data[i] = brown * 6;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    this.low = ctx.createBiquadFilter();
    this.low.type = 'lowpass';
    const high = ctx.createBiquadFilter();
    high.type = 'bandpass';
    high.frequency.value = 900;
    high.Q.value = 0.5;
    this.crackle = ctx.createGain();
    this.crackle.gain.value = 0;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    const limiter = ctx.createDynamicsCompressor();
    source.connect(this.low).connect(this.gain);
    source.connect(high).connect(this.crackle).connect(this.gain);
    this.gain.connect(limiter).connect(ctx.destination);
    source.start();
    this.ctx = ctx;
  }

  update(level: number, ambient: number) {
    if (!this.ctx || !this.gain || !this.low || !this.crackle) return;
    const air = Math.min(1, ambient / 101325) ** 0.5;
    const t = this.ctx.currentTime;
    this.gain.gain.setTargetAtTime(this.enabled ? Math.min(1.1, level) * (0.04 + 0.5 * air) : 0, t, 0.05);
    this.low.frequency.setTargetAtTime(70 + 320 * level * air, t, 0.08);
    this.crackle.gain.setTargetAtTime(1.6 * level * air, t, 0.08);
  }
}
